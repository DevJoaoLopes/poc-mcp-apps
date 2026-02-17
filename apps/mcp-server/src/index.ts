import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import express from "express";
import cors from "cors";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { registerAppResource, registerAppTool } from "@modelcontextprotocol/ext-apps/server";
import { FlowEngine } from "./flow-engine.js";
import type { SubmitAction, ToolCallRequest } from "./types.js";

function loadLocalEnv() {
  const candidates = [join(process.cwd(), ".env"), join(process.cwd(), "../../.env")];
  for (const envPath of candidates) {
    if (!existsSync(envPath)) continue;
    const content = readFileSync(envPath, "utf8");
    for (const line of content.split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) continue;
      const idx = trimmed.indexOf("=");
      if (idx <= 0) continue;
      const key = trimmed.slice(0, idx).trim();
      let value = trimmed.slice(idx + 1).trim();
      if ((value.startsWith("\"") && value.endsWith("\"")) || (value.startsWith("'") && value.endsWith("'"))) {
        value = value.slice(1, -1);
      }
      if (!(key in process.env)) process.env[key] = value;
    }
  }
}

loadLocalEnv();

const app = express();
const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST ?? "127.0.0.1";
const widgetUrl = process.env.UI_WIDGET_URL ?? "/widget";
const uiLocalUrl = process.env.UI_LOCAL_URL ?? "http://127.0.0.1:3000";
const publicBaseUrl = process.env.PUBLIC_BASE_URL;
const uiResourceUri = "ui://nf/forms.html";
const engine = new FlowEngine();
const transports: Record<string, StreamableHTTPServerTransport> = {};
const httpToolState: ToolSessionState = {};

app.use(express.json());
app.use(
  cors({
    origin: ["http://localhost:3000"],
    methods: ["GET", "POST", "DELETE", "OPTIONS"],
    allowedHeaders: ["Content-Type", "mcp-session-id"]
  })
);

type ToolResult = {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
};

function resolveWidgetUrl() {
  if (/^https?:\/\//i.test(widgetUrl)) return widgetUrl;
  if (publicBaseUrl) return new URL(widgetUrl, publicBaseUrl).toString();
  return widgetUrl;
}

type ToolSessionState = {
  lastCaseId?: string;
  lastTaskId?: string;
};
const globalToolState: ToolSessionState = {};
const TASK_LABEL: Record<string, string> = {
  classificacao: "Classificação",
  fatos: "Fatos",
  envolvidos: "Envolvidos",
  revisao: "Revisão",
  encaminhamento: "Encaminhamento",
  done: "Concluído"
};

function asRecord(value: unknown): Record<string, unknown> | undefined {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : undefined;
}

function deepReadString(root: unknown, path: string[]): string {
  let current: unknown = root;
  for (const key of path) {
    const rec = asRecord(current);
    if (!rec) return "";
    current = rec[key];
  }
  return typeof current === "string" ? current : "";
}

function resolveCaseId(args: Record<string, unknown> | undefined, sessionState?: ToolSessionState): string {
  const candidates = [
    coerceString(args?.caseId),
    coerceString(args?.case_id),
    deepReadString(args, ["case", "id"]),
    deepReadString(args, ["context", "caseId"]),
    deepReadString(args, ["context", "case_id"]),
    deepReadString(args, ["payload", "caseId"]),
    deepReadString(args, ["payload", "case_id"]),
    sessionState?.lastCaseId ?? "",
    globalToolState.lastCaseId ?? ""
  ];
  return candidates.find((value) => value.length > 0) ?? "";
}

function resolveTaskId(args: Record<string, unknown> | undefined, sessionState?: ToolSessionState): string {
  const candidates = [
    coerceString(args?.taskId),
    coerceString(args?.task_id),
    deepReadString(args, ["context", "taskId"]),
    deepReadString(args, ["context", "task_id"]),
    deepReadString(args, ["payload", "taskId"]),
    deepReadString(args, ["payload", "task_id"]),
    sessionState?.lastTaskId ?? "",
    globalToolState.lastTaskId ?? ""
  ];
  return candidates.find((value) => value.length > 0) ?? "";
}

function resolvePayload(args: Record<string, unknown> | undefined): Record<string, unknown> {
  const direct = asRecord(args?.payload);
  if (direct) return direct;
  const nested = asRecord(args?.data);
  if (nested) return nested;
  return {};
}

function updateToolState(nextCaseId?: string, nextTaskId?: string, sessionState?: ToolSessionState) {
  if (nextCaseId) {
    globalToolState.lastCaseId = nextCaseId;
    if (sessionState) sessionState.lastCaseId = nextCaseId;
  }
  if (nextTaskId) {
    globalToolState.lastTaskId = nextTaskId;
    if (sessionState) sessionState.lastTaskId = nextTaskId;
  }
}

function taskHint(taskId: string): string {
  if (taskId === "classificacao") return "Preencha assunto e sigilo para avançar.";
  if (taskId === "fatos") return "Descreva o resumo dos fatos.";
  if (taskId === "envolvidos") return "Informe o representado e dados dos envolvidos.";
  if (taskId === "revisao") return "Revise os dados e confirme.";
  if (taskId === "encaminhamento") return "Defina destino, prioridade e confirme o encaminhamento.";
  return "Fluxo finalizado.";
}

async function proxyToUi(req: express.Request, res: express.Response) {
  try {
    const upstreamUrl = new URL(req.originalUrl, uiLocalUrl);
    const upstreamResponse = await fetch(upstreamUrl, {
      method: req.method,
      headers: {
        accept: req.headers.accept ?? "*/*",
        "user-agent": req.headers["user-agent"] ?? "nf-mcp-proxy"
      }
    });

    res.status(upstreamResponse.status);
    upstreamResponse.headers.forEach((value, key) => {
      if (key.toLowerCase() === "transfer-encoding") return;
      res.setHeader(key, value);
    });

    const body = Buffer.from(await upstreamResponse.arrayBuffer());
    res.send(body);
  } catch (error) {
    const message = error instanceof Error ? error.message : "erro desconhecido";
    res.status(502).json({ message: `Falha ao encaminhar para UI local (${uiLocalUrl}): ${message}` });
  }
}

function ok(structuredContent: Record<string, unknown>, contentText?: string, meta?: Record<string, unknown>): ToolResult {
  return {
    content: [{ type: "text", text: contentText ?? "OK" }],
    structuredContent,
    _meta: meta
  };
}

function err(message: string): ToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
    structuredContent: { message }
  };
}

function coerceString(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function invokeTool(toolName: string, args: Record<string, unknown> | undefined, sessionState?: ToolSessionState): ToolResult {
  console.log(`[tool-call] ${toolName} args=${JSON.stringify(args ?? {})}`);
  switch (toolName) {
    case "nf_start_case": {
      const created = engine.startCase();
      console.log(`[nf_start_case] caseId=${created.caseId} etapa=${created.currentTask}`);
      const initial = engine.getTaskForm(created.caseId, created.currentTask);
      updateToolState(created.caseId, created.currentTask, sessionState);
      return ok(
        {
          caseId: created.caseId,
          currentTask: created.currentTask,
          status: created.status,
          taskId: initial.taskId,
          formSpec: initial.formSpec,
          caseSnapshot: initial.caseSnapshot
        },
        `Caso ${created.caseId} iniciado. Etapa atual: ${TASK_LABEL[created.currentTask] ?? created.currentTask}. ${taskHint(created.currentTask)}`,
        {
          "openai/outputTemplate": uiResourceUri,
          "ui/resourceUri": uiResourceUri
        }
      );
    }

    case "nf_get_task_form": {
      const caseId = resolveCaseId(args, sessionState);
      const taskId = resolveTaskId(args, sessionState);
      if (!caseId) {
        throw new Error("caseId é obrigatório");
      }

      const data = engine.getTaskForm(caseId, taskId as never);
      console.log(`[nf_get_task_form] caseId=${caseId} etapa=${data.taskId}`);
      updateToolState(data.caseId, data.taskId, sessionState);
      return ok(
        {
          caseId: data.caseId,
          taskId: data.taskId,
          status: data.status,
          formSpec: data.formSpec,
          caseSnapshot: data.caseSnapshot
        },
        `Etapa atual: ${TASK_LABEL[data.taskId] ?? data.taskId}. ${taskHint(data.taskId)}`,
        {
          "openai/outputTemplate": uiResourceUri,
          "ui/resourceUri": uiResourceUri
        }
      );
    }

    case "nf_submit_task_form": {
      const caseId = resolveCaseId(args, sessionState);
      const taskId = resolveTaskId(args, sessionState) as "classificacao" | "fatos" | "envolvidos" | "revisao" | "encaminhamento";
      const payload = resolvePayload(args);
      const action = String(args?.action ?? "draft") as SubmitAction;

      if (!caseId) {
        throw new Error("caseId é obrigatório");
      }
      if (!["classificacao", "fatos", "envolvidos", "revisao", "encaminhamento"].includes(taskId)) {
        throw new Error("taskId inválido");
      }
      if (!["draft", "complete"].includes(action)) {
        throw new Error("action deve ser draft ou complete");
      }

      const data = engine.submitTask({ caseId, taskId, payload, action });
      console.log(`[nf_submit_task_form] caseId=${caseId} etapa=${taskId} acao=${action} proxima=${data.taskId}`);
      updateToolState(data.caseId, data.taskId, sessionState);
      const message =
        data.status === "done"
          ? `Caso ${caseId} finalizado com sucesso. Status: done.`
          : action === "complete"
            ? `Etapa ${TASK_LABEL[taskId] ?? taskId} concluída. Próxima etapa: ${TASK_LABEL[data.taskId] ?? data.taskId}. ${taskHint(data.taskId)}`
            : `Rascunho salvo na etapa ${TASK_LABEL[taskId] ?? taskId}.`;
      return ok(
        {
          caseId: data.caseId,
          taskId: data.taskId,
          status: data.status,
          formSpec: data.formSpec,
          caseSnapshot: data.caseSnapshot
        },
        message,
        {
          "openai/outputTemplate": uiResourceUri,
          "ui/resourceUri": uiResourceUri
        }
      );
    }

    case "nf_get_case_status": {
      const caseId = resolveCaseId(args, sessionState);
      if (!caseId) throw new Error("caseId é obrigatório");
      const model = engine.getCase(caseId);
      const snapshot = {
        caseId: model.caseId,
        status: model.status,
        currentTask: model.currentTask,
        data: model.data
      };
      updateToolState(model.caseId, model.currentTask, sessionState);
      return ok(
        {
          caseId: model.caseId,
          status: model.status,
          currentTask: model.currentTask,
          caseSnapshot: snapshot
        },
        model.status === "done"
          ? `Status do caso ${caseId}: concluído.`
          : `Status do caso ${caseId}: em andamento. Etapa atual: ${TASK_LABEL[model.currentTask] ?? model.currentTask}. ${taskHint(model.currentTask)}`
      );
    }

    default:
      throw new Error(`Ferramenta desconhecida: ${toolName}`);
  }
}

function createServer() {
  const sessionState: ToolSessionState = {};
  const server = new McpServer({
    name: "nf-mcp-server",
    version: "1.0.0"
  });

  registerAppTool(
    server,
    "nf_start_case",
    {
      title: "Iniciar caso",
      description: "Cria um caso e retorna o primeiro formulário para preenchimento",
      _meta: {
        "openai/outputTemplate": uiResourceUri,
        ui: {
          resourceUri: uiResourceUri,
          visibility: ["model", "app"]
        }
      }
    },
    async () => invokeTool("nf_start_case", {}, sessionState)
  );

  registerAppTool(
    server,
    "nf_get_task_form",
    {
      title: "Carregar formulário da etapa",
      description: "Retorna FormSpec da etapa atual",
      inputSchema: {
        caseId: z.string().optional(),
        case_id: z.string().optional(),
        taskId: z.string().optional(),
        task_id: z.string().optional(),
        context: z
          .object({
            caseId: z.string().optional(),
            case_id: z.string().optional(),
            taskId: z.string().optional(),
            task_id: z.string().optional()
          })
          .optional()
      },
      _meta: {
        "openai/outputTemplate": uiResourceUri,
        ui: {
          resourceUri: uiResourceUri,
          visibility: ["model", "app"]
        }
      }
    },
    async (args) => invokeTool("nf_get_task_form", args, sessionState)
  );

  registerAppTool(
    server,
    "nf_submit_task_form",
    {
      title: "Enviar formulário da etapa",
      description: "Valida e salva os dados da etapa",
      inputSchema: {
        caseId: z.string().optional(),
        case_id: z.string().optional(),
        taskId: z.string().optional(),
        task_id: z.string().optional(),
        action: z.enum(["draft", "complete"]).optional(),
        payload: z.record(z.unknown()).optional(),
        data: z.record(z.unknown()).optional(),
        context: z
          .object({
            caseId: z.string().optional(),
            case_id: z.string().optional(),
            taskId: z.string().optional(),
            task_id: z.string().optional()
          })
          .optional()
      },
      _meta: {
        "openai/outputTemplate": uiResourceUri,
        ui: {
          resourceUri: uiResourceUri,
          visibility: ["model", "app"]
        }
      }
    },
    async (args) => invokeTool("nf_submit_task_form", args, sessionState)
  );

  registerAppTool(
    server,
    "nf_get_case_status",
    {
      title: "Consultar status do caso",
      description: "Retorna um resumo textual do status e etapa atual do caso",
      inputSchema: {
        caseId: z.string().optional(),
        case_id: z.string().optional(),
        context: z
          .object({
            caseId: z.string().optional(),
            case_id: z.string().optional()
          })
          .optional()
      },
      _meta: {
        ui: {
          visibility: ["model", "app"]
        }
      }
    },
    async (args) => invokeTool("nf_get_case_status", args, sessionState)
  );

  registerAppResource(
    server,
    "Formulário NF",
    uiResourceUri,
    {
      description: "Widget de formulário dinâmico da Notícia de Fato"
    },
    async () => ({
      contents: [
        {
          uri: uiResourceUri,
          mimeType: "text/html",
          text: `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>NF Forms Widget</title>
    <style>
      :root { color-scheme: dark; font-family: ui-sans-serif, system-ui, -apple-system, Segoe UI, Roboto, Helvetica, Arial; }
      html, body { margin: 0; padding: 0; background: #0f172a; color: #e2e8f0; }
      .wrap { padding: 16px; }
      .card { background: #111827; border: 1px solid #334155; border-radius: 10px; padding: 12px; margin-bottom: 12px; }
      .title { font-weight: 700; font-size: 18px; margin-bottom: 6px; }
      .muted { color: #94a3b8; font-size: 13px; }
      label { display: block; margin: 10px 0 4px; font-size: 13px; }
      input[type="text"], textarea, select { width: 100%; box-sizing: border-box; border: 1px solid #475569; background: #0b1220; color: #e2e8f0; border-radius: 8px; padding: 8px; }
      textarea { min-height: 90px; resize: vertical; }
      .row { display: grid; gap: 6px; }
      .actions { display: flex; gap: 8px; margin-top: 12px; }
      button { border: 0; border-radius: 8px; padding: 8px 12px; cursor: pointer; }
      .btn-primary { background: #2563eb; color: #fff; }
      .btn-secondary { background: #334155; color: #fff; }
      .error { color: #f87171; font-size: 12px; margin-top: 4px; }
      .badge { font-size: 12px; color: #94a3b8; margin-top: 4px; }
    </style>
  </head>
  <body>
    <div class="wrap" id="app"></div>
    <script>
	      const state = { caseId: "", taskId: "", status: "", formSpec: null, values: {}, errors: {}, caseSnapshot: null, uiMessage: "", busy: false };
	      const inflight = new Map();
	      const app = document.getElementById("app");

	      function esc(value) {
	        return String(value == null ? "" : value)
	          .replaceAll("&", "&amp;")
	          .replaceAll("<", "&lt;")
	          .replaceAll(">", "&gt;")
	          .replaceAll('"', "&quot;")
	          .replaceAll("'", "&#39;");
	      }

      function visible(field) {
        if (!field.visibleIf) return true;
        return state.values[field.visibleIf.field] === field.visibleIf.eq;
      }

	      function callTool(name, args) {
	        const id = "id_" + Date.now() + "_" + Math.random().toString(36).slice(2);
	        const payload = { jsonrpc: "2.0", id, method: "tools/call", params: { name, arguments: args } };
	        window.parent.postMessage(payload, "*");
	        return new Promise((resolve, reject) => {
	          const t = setTimeout(() => { inflight.delete(id); reject(new Error("timeout")); }, 30000);
	          inflight.set(id, (msg) => { clearTimeout(t); resolve(msg); });
	        });
	      }

      function setUiMessage(message) {
        state.uiMessage = message || "";
      }

	      function applyResult(params) {
	        const result = params && params.result ? params.result : params;
	        const sc = (result && result.structuredContent) || {};
        state.caseId = String(sc.caseId || state.caseId || "");
        state.taskId = String(sc.taskId || state.taskId || "");
        state.status = String(sc.status || state.status || "");
        state.formSpec = sc.formSpec || state.formSpec;
        state.caseSnapshot = sc.caseSnapshot || state.caseSnapshot;
	        state.values = Object.assign({}, (state.formSpec && state.formSpec.values) || state.values || {});
	        state.errors = Object.assign({}, (state.formSpec && state.formSpec.errors) || {});

	        if (!state.caseId && result && Array.isArray(result.content)) {
	          const firstText = result.content.find((c) => c && c.type === "text" && typeof c.text === "string");
	          const match = firstText && firstText.text ? firstText.text.match(/NF-\\d+/) : null;
	          if (match) state.caseId = match[0];
	        }
	        render();
	      }

	      function tryApplyAnyPayload(payload) {
	        const candidates = [
	          payload,
	          payload && payload.result,
	          payload && payload.params,
	          payload && payload.params && payload.params.result,
	          payload && payload.output,
	          payload && payload.params && payload.params.output,
	          payload && payload.data,
	          payload && payload.data && payload.data.result
	        ];
        for (const c of candidates) {
          if (c && c.structuredContent) {
            applyResult(c);
            return true;
          }
        }
        return false;
      }

      async function submit(action) {
        if (!state.caseId || !state.taskId) {
          setUiMessage("Não foi possível enviar: caseId ou etapa ausentes.");
          render();
          return;
        }
        state.busy = true;
        setUiMessage(action === "complete" ? "Enviando conclusão..." : "Salvando rascunho...");
        render();
        try {
          const res = await callTool("nf_submit_task_form", { caseId: state.caseId, taskId: state.taskId, payload: state.values, action });
          if (res && res.error) {
            setUiMessage("Falha ao chamar tool: " + (res.error.message || "erro desconhecido"));
            return;
          }
          const result = (res && (res.result || res)) || {};
          if (result.isError) {
            const msg = (result.structuredContent && result.structuredContent.message) || "Validação falhou.";
            setUiMessage(String(msg));
            if (result.structuredContent && result.structuredContent.formSpec) applyResult(result);
            return;
          }
          applyResult(result);
          setUiMessage(action === "complete" ? "Etapa concluída com sucesso." : "Rascunho salvo.");
        } catch (e) {
          setUiMessage("Erro de comunicação com o host: " + (e && e.message ? e.message : "erro desconhecido"));
        } finally {
          state.busy = false;
          render();
        }
      }

	      function renderReviewPreview() {
	        if (!state.caseSnapshot || !state.caseSnapshot.data) return "";
	        const d = state.caseSnapshot.data;
	        return '<div class="card"><div class="title">Resumo</div><div class="badge">Assunto: ' + esc((d.classificacao && d.classificacao.assunto) || '-') + '</div><div class="badge">Representado: ' + esc((d.envolvidos && d.envolvidos.representadoNome) || '-') + '</div></div>';
	      }

      function render() {
        if (!state.formSpec) {
          app.innerHTML = '<div class="card"><div class="title">Aguardando formulário</div><div class="muted">Esperando tool-result do host.</div>' + (state.uiMessage ? '<div class="error">' + state.uiMessage + '</div>' : '') + '<div class="actions"><button class="btn-primary" id="startInWidgetBtn">Iniciar caso aqui</button></div></div>';
          const startBtn = document.getElementById("startInWidgetBtn");
          if (startBtn) {
            startBtn.onclick = async () => {
              state.busy = true;
              setUiMessage("Iniciando caso...");
              render();
              try {
                const res = await callTool("nf_start_case", {});
                if (res && res.error) {
                  setUiMessage("Falha ao iniciar: " + (res.error.message || "erro desconhecido"));
                } else {
                  applyResult((res && (res.result || res)) || {});
                  setUiMessage("");
                }
              } catch (e) {
                setUiMessage("Erro ao iniciar caso: " + (e && e.message ? e.message : "erro desconhecido"));
              } finally {
                state.busy = false;
                render();
              }
            };
          }
          return;
        }
        if (state.status === "done" || state.taskId === "done") {
          app.innerHTML = '<div class="card"><div class="title">Caso finalizado</div><div class="muted">Status: done</div></div>';
          return;
        }
        const fs = state.formSpec;
        const fields = {};
        (fs.fields || []).forEach((f) => fields[f.id] = f);
	        let html = '<div class="card"><div class="title">' + esc(fs.title || "Formulário") + '</div><div class="muted">caseId: ' + esc(state.caseId || '-') + ' | etapa: ' + esc(state.taskId || '-') + '</div></div>';
	        if ((fs.title || "").toLowerCase().indexOf("revis") >= 0) html += renderReviewPreview();
	        (fs.layout || []).forEach((sec) => {
	          html += '<div class="card"><div class="title" style="font-size:15px">' + esc(sec.section) + '</div>';
	          (sec.fields || []).forEach((id) => {
	            const f = fields[id];
	            if (!f || !visible(f)) return;
	            const v = state.values[id];
	            html += '<div class="row"><label>' + esc(f.label) + (f.required ? ' *' : '') + '</label>';
	            if (f.type === "text") html += '<input data-id="' + esc(id) + '" type="text" value="' + esc(v) + '" />';
	            if (f.type === "textarea") html += '<textarea data-id="' + esc(id) + '">' + esc(v) + '</textarea>';
	            if (f.type === "select") {
	              html += '<select data-id="' + esc(id) + '"><option value="">Selecione...</option>';
	              (f.options || []).forEach((o) => { html += '<option value="' + esc(o) + '"' + (v === o ? ' selected' : '') + '>' + esc(o) + '</option>'; });
	              html += '</select>';
	            }
	            if (f.type === "boolean") html += '<input data-id="' + esc(id) + '" type="checkbox" ' + (v ? 'checked' : '') + ' />';
	            if (state.errors && state.errors[id]) html += '<div class="error">' + esc(state.errors[id]) + '</div>';
	            html += '</div>';
	          });
	          html += '</div>';
	        });
	        if (state.uiMessage) html += '<div class="card"><div class="error">' + esc(state.uiMessage) + '</div></div>';
	        html += '<div class="actions"><button class="btn-secondary" id="draftBtn"' + (state.busy ? ' disabled' : '') + '>Salvar rascunho</button><button class="btn-primary" id="completeBtn"' + (state.busy ? ' disabled' : '') + '>Concluir etapa</button></div>';
	        app.innerHTML = html;

        app.querySelectorAll('[data-id]').forEach((el) => {
          el.addEventListener('change', (e) => {
            const id = e.target.getAttribute('data-id');
            const type = e.target.type;
            state.values[id] = type === 'checkbox' ? e.target.checked : e.target.value;
            render();
          });
        });
	        const draftBtn = document.getElementById("draftBtn");
	        const completeBtn = document.getElementById("completeBtn");
	        if (draftBtn) draftBtn.onclick = () => submit("draft");
	        if (completeBtn) completeBtn.onclick = () => submit("complete");
	      }

      window.addEventListener("message", (event) => {
        const data = event.data || {};
        if (data && data.id != null && (data.result || data.error)) {
          const cb = inflight.get(data.id);
          if (cb) { inflight.delete(data.id); cb(data); }
          tryApplyAnyPayload(data);
          return;
        }
        if (data.method === "ui/notifications/tool-input") {
          return;
        }
        if (data.method === "ui/notifications/tool-result") {
          if (!tryApplyAnyPayload(data.params || {})) {
            applyResult(data.params || {});
          }
          return;
        }
        tryApplyAnyPayload(data);
      });

      render();
    </script>
  </body>
</html>`,
          _meta: {
            "openai/widgetDescription": "Formulário dinâmico da Notícia de Fato",
            "openai/widgetPrefersBorder": true
          }
        }
      ]
    })
  );

  return server;
}

app.get("/health", (_req, res) => {
  res.json({ status: "ok" });
});

app.get("/ui", (_req, res) => {
  res.type("text/html").send(`<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>NF Widget Resource</title>
  </head>
  <body style="font-family: sans-serif; padding: 24px;">
    <h1>ui://nf/forms.html</h1>
    <p>Use o widget em <a href="http://localhost:3000/widget">http://localhost:3000/widget</a>.</p>
  </body>
</html>`);
});

app.get("/widget", proxyToUi);
app.get("/_next/*", proxyToUi);
app.get("/favicon.ico", proxyToUi);
app.get("/devhost", proxyToUi);

app.post("/tools/call", (req, res) => {
  const body = req.body as ToolCallRequest;

  try {
    const result = invokeTool(body.toolName, body.arguments, httpToolState);
    const statusCode = result.isError ? 400 : 200;
    res.status(statusCode).json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erro inesperado";
    res.status(400).json(err(message));
  }
});

app.post("/mcp", async (req, res) => {
  try {
    const sessionId = req.headers["mcp-session-id"] as string | undefined;

    if (sessionId && transports[sessionId]) {
      await transports[sessionId].handleRequest(req, res, req.body);
      return;
    }

    if (!sessionId && isInitializeRequest(req.body)) {
      let transport: StreamableHTTPServerTransport;
      transport = new StreamableHTTPServerTransport({
        sessionIdGenerator: () => randomUUID(),
        onsessioninitialized: (initializedSessionId) => {
          transports[initializedSessionId] = transport;
          console.log(`[mcp] sessão iniciada ${initializedSessionId}`);
        },
        enableJsonResponse: true
      });

      const server = createServer();
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      return;
    }

    res.status(404).json({
      jsonrpc: "2.0",
      error: { code: -32001, message: "Session terminated" },
      id: null
    });
  } catch (error) {
    console.error("Erro no endpoint /mcp", error);
    if (!res.headersSent) {
      res.status(500).json({
        jsonrpc: "2.0",
        error: {
          code: -32603,
          message: "Erro interno"
        },
        id: null
      });
    }
  }
});

app.get("/mcp", async (req, res) => {
  const sessionId = req.headers["mcp-session-id"] as string | undefined;
  if (!sessionId || !transports[sessionId]) {
    res.status(404).json({
      jsonrpc: "2.0",
      error: { code: -32001, message: "Session terminated" },
      id: null
    });
    return;
  }
  await transports[sessionId].handleRequest(req, res);
});

app.delete("/mcp", async (req, res) => {
  const sessionId = req.headers["mcp-session-id"] as string | undefined;
  if (!sessionId || !transports[sessionId]) {
    res.status(404).json({
      jsonrpc: "2.0",
      error: { code: -32001, message: "Session terminated" },
      id: null
    });
    return;
  }

  const transport = transports[sessionId];
  await transport.handleRequest(req, res);
  delete transports[sessionId];
  console.log(`[mcp] sessão removida ${sessionId}`);
});

app.listen(port, host, () => {
  console.log(`MCP server rodando em http://${host}:${port}`);
  console.log(`[config] UI_WIDGET_URL=${widgetUrl}`);
  console.log(`[config] PUBLIC_BASE_URL=${publicBaseUrl ?? "(unset)"}`);
  console.log(`[config] UI_WIDGET_URL_RESOLVED=${resolveWidgetUrl()}`);
  console.log(`[config] UI_LOCAL_URL=${uiLocalUrl}`);
});
