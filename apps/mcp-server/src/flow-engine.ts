import type { CaseSnapshot, TaskId } from "@nf-poc/form-spec";
import { z } from "zod";
import { formForTask } from "./form-specs.js";
import type { CaseModel, SubmitAction, SubmitTaskResponse } from "./types.js";

const TASKS: TaskId[] = ["classificacao", "fatos", "envolvidos", "revisao", "encaminhamento", "done"];

function emptyCase(caseId: string): CaseModel {
  return {
    caseId,
    status: "active",
    currentTask: "classificacao",
    data: {
      classificacao: {},
      fatos: {},
      envolvidos: {},
      revisao: {},
      encaminhamento: {}
    }
  };
}

function nextTask(taskId: TaskId): TaskId {
  const idx = TASKS.indexOf(taskId);
  return TASKS[Math.min(idx + 1, TASKS.length - 1)] ?? "done";
}

function toSnapshot(model: CaseModel): CaseSnapshot {
  return {
    caseId: model.caseId,
    status: model.status,
    currentTask: model.currentTask,
    data: {
      classificacao: model.data.classificacao,
      fatos: model.data.fatos,
      envolvidos: model.data.envolvidos,
      revisao: model.data.revisao,
      encaminhamento: model.data.encaminhamento
    }
  };
}

const schemasComplete: Record<Exclude<TaskId, "done">, z.ZodObject<Record<string, z.ZodTypeAny>>> = {
  classificacao: z.object({
    assunto: z.enum(["Saúde", "Patrimônio Público", "Meio Ambiente"], { message: "Assunto inválido" }),
    sigilo: z.boolean().optional().default(false),
    justificativaSigilo: z.string().optional()
  }),
  fatos: z.object({
    resumoFatos: z.string().min(1, "Resumo dos fatos e obrigatorio"),
    dataFato: z.string().optional(),
    localFato: z.string().optional()
  }),
  envolvidos: z.object({
    noticianteAnonimo: z.boolean().optional().default(false),
    noticianteNome: z.string().optional(),
    representadoNome: z.string().min(1, "Nome do representado e obrigatorio"),
    observacoes: z.string().optional()
  }),
  revisao: z.object({
    confirmacao: z.literal(true, {
      errorMap: () => ({ message: "Voce precisa confirmar a revisao para finalizar" })
    })
  }),
  encaminhamento: z.object({
    destino: z.enum(["Promotoria Civel", "Promotoria Criminal", "GAECO", "Arquivamento"], {
      message: "Destino inválido"
    }),
    prioridade: z.enum(["Baixa", "Media", "Alta"], { message: "Prioridade inválida" }),
    observacaoEncaminhamento: z.string().optional(),
    confirmarEncaminhamento: z.literal(true, {
      errorMap: () => ({ message: "Confirme o encaminhamento para concluir" })
    })
  })
};

const schemasDraft: Record<Exclude<TaskId, "done">, z.ZodObject<Record<string, z.ZodTypeAny>>> = {
  classificacao: z.object({
    assunto: z.enum(["Saúde", "Patrimônio Público", "Meio Ambiente"], { message: "Assunto inválido" }).optional(),
    sigilo: z.boolean().optional(),
    justificativaSigilo: z.string().optional()
  }),
  fatos: z.object({
    resumoFatos: z.string().optional(),
    dataFato: z.string().optional(),
    localFato: z.string().optional()
  }),
  envolvidos: z.object({
    noticianteAnonimo: z.boolean().optional(),
    noticianteNome: z.string().optional(),
    representadoNome: z.string().optional(),
    observacoes: z.string().optional()
  }),
  revisao: z.object({
    confirmacao: z.boolean().optional()
  }),
  encaminhamento: z.object({
    destino: z.enum(["Promotoria Civel", "Promotoria Criminal", "GAECO", "Arquivamento"], { message: "Destino inválido" }).optional(),
    prioridade: z.enum(["Baixa", "Media", "Alta"], { message: "Prioridade inválida" }).optional(),
    observacaoEncaminhamento: z.string().optional(),
    confirmarEncaminhamento: z.boolean().optional()
  })
};

function normalizePayload(payload: Record<string, unknown> | undefined): Record<string, unknown> {
  if (!payload) return {};
  return payload;
}

function evaluateConditionalRules(
  taskId: Exclude<TaskId, "done">,
  payload: Record<string, unknown>,
  action: SubmitAction
): Record<string, string> {
  const errors: Record<string, string> = {};
  if (taskId === "classificacao" && action === "complete" && payload.sigilo === true) {
    if (typeof payload.justificativaSigilo !== "string" || payload.justificativaSigilo.trim().length === 0) {
      errors.justificativaSigilo = "Justificativa de sigilo é obrigatória quando há sigilo";
    }
  }
  if (taskId === "envolvidos" && payload.noticianteAnonimo === true) {
    delete payload.noticianteNome;
  }
  return errors;
}

function validateTaskPayload(
  taskId: Exclude<TaskId, "done">,
  payload: Record<string, unknown>,
  action: SubmitAction
): { ok: true; values: Record<string, unknown> } | { ok: false; errors: Record<string, string> } {
  const conditionalErrors = evaluateConditionalRules(taskId, payload, action);
  const schema = action === "complete" ? schemasComplete[taskId] : schemasDraft[taskId];
  const parsed = schema.safeParse(payload);
  const errors: Record<string, string> = { ...conditionalErrors };

  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "form");
      if (!errors[key]) errors[key] = issue.message;
    }
  }

  if (Object.keys(errors).length > 0) {
    return { ok: false, errors };
  }

  return { ok: true, values: parsed.success ? parsed.data : payload };
}

export class FlowEngine {
  private readonly cases = new Map<string, CaseModel>();

  startCase(): CaseModel {
    const caseId = `NF-${Date.now()}`;
    const model = emptyCase(caseId);
    this.cases.set(caseId, model);
    return model;
  }

  getCase(caseId: string): CaseModel {
    const model = this.cases.get(caseId);
    if (!model) {
      throw new Error(`Caso ${caseId} não encontrado`);
    }
    return model;
  }

  getTaskForm(caseId: string, taskId?: TaskId) {
    const model = this.getCase(caseId);
    const activeTask = model.currentTask;
    const targetTask = taskId ?? activeTask;

    if (targetTask !== activeTask && activeTask !== "done") {
      throw new Error(`A etapa atual é ${activeTask}; não é permitido abrir ${targetTask}`);
    }

    return {
      caseId,
      taskId: targetTask,
      formSpec: formForTask(targetTask, model),
      caseSnapshot: toSnapshot(model),
      status: model.status
    };
  }

  submitTask(params: { caseId: string; taskId: Exclude<TaskId, "done">; payload?: Record<string, unknown>; action: SubmitAction }): SubmitTaskResponse {
    const { caseId, taskId, action } = params;
    const model = this.getCase(caseId);

    if (model.currentTask !== taskId) {
      throw new Error(`A etapa atual é ${model.currentTask}; envio recebido para ${taskId}`);
    }

    const payload = normalizePayload(params.payload);
    const validated = validateTaskPayload(taskId, payload, action);

    if (!validated.ok) {
      return {
        caseId,
        taskId: model.currentTask,
        formSpec: formForTask(model.currentTask, model, validated.errors),
        caseSnapshot: toSnapshot(model),
        status: model.status
      };
    }

    model.data[taskId] = { ...model.data[taskId], ...validated.values };

    if (action === "complete") {
      const next = nextTask(model.currentTask);
      model.currentTask = next;
      if (next === "done") {
        model.status = "done";
      }
    }

    return {
      caseId,
      taskId: model.currentTask,
      formSpec: formForTask(model.currentTask, model),
      caseSnapshot: toSnapshot(model),
      status: model.status
    };
  }
}
