import type { FormFieldSpec, FormSpec, TaskId } from "@nf-poc/form-spec";
import type { CaseModel } from "./types.js";

const VERSION = "1.0.0";

function base(title: string, description?: string): Omit<FormSpec, "fields" | "layout"> {
  return { version: VERSION, title, description };
}

function withValues(fields: FormFieldSpec[], values: Record<string, unknown>, errors?: Record<string, string>) {
  return {
    defaults: {},
    values,
    errors
  } as Pick<FormSpec, "defaults" | "values" | "errors">;
}

export function formForTask(taskId: TaskId, model: CaseModel, errors?: Record<string, string>): FormSpec {
  if (taskId === "classificacao") {
    const values = model.data.classificacao;
    const fields: FormFieldSpec[] = [
      {
        id: "assunto",
        type: "select",
        label: "Assunto",
        required: true,
        options: ["Saúde", "Patrimônio Público", "Meio Ambiente"]
      },
      { id: "sigilo", type: "boolean", label: "Há sigilo?" },
      {
        id: "justificativaSigilo",
        type: "textarea",
        label: "Justificativa do sigilo",
        placeholder: "Explique por que o caso deve ter sigilo",
        visibleIf: { field: "sigilo", eq: true }
      }
    ];
    return {
      ...base("Classificação", "Etapa inicial de triagem simplificada"),
      fields,
      layout: [{ section: "Dados da classificação", fields: ["assunto", "sigilo", "justificativaSigilo"] }],
      ...withValues(fields, values, errors)
    };
  }

  if (taskId === "fatos") {
    const values = model.data.fatos;
    const fields: FormFieldSpec[] = [
      { id: "resumoFatos", type: "textarea", label: "Resumo dos fatos", required: true },
      { id: "dataFato", type: "text", label: "Data do fato", placeholder: "DD/MM/AAAA" },
      { id: "localFato", type: "text", label: "Local do fato" }
    ];
    return {
      ...base("Fatos", "Descreva o evento noticiado"),
      fields,
      layout: [{ section: "Descrição do fato", fields: ["resumoFatos", "dataFato", "localFato"] }],
      ...withValues(fields, values, errors)
    };
  }

  if (taskId === "envolvidos") {
    const values = model.data.envolvidos;
    const fields: FormFieldSpec[] = [
      { id: "noticianteNome", type: "text", label: "Nome do noticiante", visibleIf: { field: "noticianteAnonimo", eq: false } },
      { id: "noticianteAnonimo", type: "boolean", label: "Noticiante anônimo" },
      { id: "representadoNome", type: "text", label: "Nome do representado", required: true },
      { id: "observacoes", type: "textarea", label: "Observações" }
    ];
    return {
      ...base("Envolvidos", "Identifique os principais envolvidos"),
      fields,
      layout: [{ section: "Pessoas", fields: ["noticianteAnonimo", "noticianteNome", "representadoNome", "observacoes"] }],
      ...withValues(fields, values, errors)
    };
  }

  if (taskId === "revisao") {
    const values = model.data.revisao;
    const fields: FormFieldSpec[] = [
      { id: "confirmacao", type: "boolean", label: "Confirmo que revisei", required: true }
    ];
    return {
      ...base("Revisão", "Confira o resumo antes do encaminhamento"),
      fields,
      layout: [{ section: "Confirmação final", fields: ["confirmacao"] }],
      ...withValues(fields, values, errors)
    };
  }

  if (taskId === "encaminhamento") {
    const values = model.data.encaminhamento;
    const fields: FormFieldSpec[] = [
      {
        id: "destino",
        type: "select",
        label: "Destino do encaminhamento",
        required: true,
        options: ["Promotoria Civel", "Promotoria Criminal", "GAECO", "Arquivamento"]
      },
      {
        id: "prioridade",
        type: "select",
        label: "Prioridade",
        required: true,
        options: ["Baixa", "Media", "Alta"]
      },
      {
        id: "observacaoEncaminhamento",
        type: "textarea",
        label: "Observacao do encaminhamento",
        placeholder: "Detalhe a justificativa do destino e da prioridade"
      },
      {
        id: "confirmarEncaminhamento",
        type: "boolean",
        label: "Confirmo o encaminhamento",
        required: true
      }
    ];
    return {
      ...base("Encaminhamento", "Defina o destino e conclua o fluxo"),
      fields,
      layout: [
        {
          section: "Destino e prioridade",
          fields: ["destino", "prioridade", "observacaoEncaminhamento", "confirmarEncaminhamento"]
        }
      ],
      ...withValues(fields, values, errors)
    };
  }

  return {
    ...base("Fluxo finalizado"),
    fields: [],
    layout: [],
    values: {},
    errors: {}
  };
}
