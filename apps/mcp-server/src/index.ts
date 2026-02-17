import { randomUUID } from "node:crypto";
import express from "express";
import cors from "cors";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { isInitializeRequest } from "@modelcontextprotocol/sdk/types.js";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { FlowEngine } from "./flow-engine.js";
import type { SubmitAction, ToolCallRequest } from "./types.js";

const app = express();
const port = Number(process.env.PORT ?? 4000);
const host = process.env.HOST ?? "127.0.0.1";
const engine = new FlowEngine();
const transports: Record<string, StreamableHTTPServerTransport> = {};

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
};

function ok(structuredContent: Record<string, unknown>, contentText?: string): ToolResult {
  return {
    content: [{ type: "text", text: contentText ?? "OK" }],
    structuredContent
  };
}

function err(message: string): ToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
    structuredContent: { message }
  };
}

function invokeTool(toolName: string, args: Record<string, unknown> | undefined): ToolResult {
  switch (toolName) {
    case "nf_start_case": {
      const created = engine.startCase();
      console.log(`[nf_start_case] caseId=${created.caseId} etapa=${created.currentTask}`);
      return ok(
        {
          caseId: created.caseId,
          currentTask: created.currentTask,
          status: created.status
        },
        `Caso ${created.caseId} iniciado na etapa ${created.currentTask}`
      );
    }

    case "nf_get_task_form": {
      const caseId = String(args?.caseId ?? "");
      const taskId = args?.taskId ? String(args.taskId) : undefined;
      if (!caseId) {
        throw new Error("caseId é obrigatório");
      }

      const data = engine.getTaskForm(caseId, taskId as never);
      console.log(`[nf_get_task_form] caseId=${caseId} etapa=${data.taskId}`);
      return ok(
        {
          caseId: data.caseId,
          taskId: data.taskId,
          status: data.status,
          formSpec: data.formSpec,
          caseSnapshot: data.caseSnapshot
        },
        `Formulário carregado para a etapa ${data.taskId}`
      );
    }

    case "nf_submit_task_form": {
      const caseId = String(args?.caseId ?? "");
      const taskId = String(args?.taskId ?? "") as "classificacao" | "fatos" | "envolvidos" | "revisao" | "encaminhamento";
      const payload = (args?.payload ?? {}) as Record<string, unknown>;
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
      return ok(
        {
          caseId: data.caseId,
          taskId: data.taskId,
          status: data.status,
          formSpec: data.formSpec,
          caseSnapshot: data.caseSnapshot
        },
        data.status === "done" ? `Caso ${caseId} finalizado` : `Etapa ${taskId} salva`
      );
    }

    default:
      throw new Error(`Ferramenta desconhecida: ${toolName}`);
  }
}

function createServer() {
  const server = new McpServer({
    name: "nf-mcp-server",
    version: "1.0.0"
  });

  server.registerTool(
    "nf_start_case",
    {
      title: "Iniciar caso",
      description: "Cria um caso e posiciona na etapa classificacao"
    },
    async () => invokeTool("nf_start_case", {})
  );

  registerAppTool(
    server,
    "nf_get_task_form",
    {
      title: "Carregar formulário da etapa",
      description: "Retorna FormSpec da etapa atual",
      _meta: {
        ui: {
          resourceUri: "ui://nf/forms"
        }
      }
    },
    async (args) => invokeTool("nf_get_task_form", args)
  );

  server.registerTool(
    "nf_submit_task_form",
    {
      title: "Enviar formulário da etapa",
      description: "Valida e salva os dados da etapa"
    },
    async (args) => invokeTool("nf_submit_task_form", args)
  );

  registerAppResource(
    server,
    "Formulário NF",
    "ui://nf/forms",
    {
      description: "Widget de formulário dinâmico da Notícia de Fato"
    },
    async () => ({
      contents: [
        {
          uri: "ui://nf/forms",
          mimeType: RESOURCE_MIME_TYPE,
          text: `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>NF Forms Widget</title>
  </head>
  <body style="font-family: sans-serif; padding: 16px;">
    <p>Recurso MCP UI registrado. No modo local use <a href="http://localhost:3000/widget">http://localhost:3000/widget</a>.</p>
  </body>
</html>`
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
    <h1>ui://nf/forms</h1>
    <p>Use o widget em <a href="http://localhost:3000/widget">http://localhost:3000/widget</a>.</p>
  </body>
</html>`);
});

app.post("/tools/call", (req, res) => {
  const body = req.body as ToolCallRequest;

  try {
    const result = invokeTool(body.toolName, body.arguments);
    const statusCode = result.isError ? 400 : 200;
    res.status(statusCode).json(result);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Erro inesperado";
    res.status(400).json(err(message));
  }
});

app.post("/mcp", async (req, res) => {
  const sessionId = req.headers["mcp-session-id"] as string | undefined;

  try {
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
        }
      });

      transport.onclose = () => {
        const sid = transport.sessionId;
        if (sid && transports[sid]) {
          delete transports[sid];
          console.log(`[mcp] sessão encerrada ${sid}`);
        }
      };

      const server = createServer();
      await server.connect(transport);
      await transport.handleRequest(req, res, req.body);
      return;
    }

    res.status(400).json({
      jsonrpc: "2.0",
      error: {
        code: -32000,
        message: "Requisição inválida: sessão MCP ausente"
      },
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
    res.status(400).send("Sessão MCP inválida ou ausente");
    return;
  }
  await transports[sessionId].handleRequest(req, res);
});

app.delete("/mcp", async (req, res) => {
  const sessionId = req.headers["mcp-session-id"] as string | undefined;
  if (!sessionId || !transports[sessionId]) {
    res.status(400).send("Sessão MCP inválida ou ausente");
    return;
  }
  await transports[sessionId].handleRequest(req, res);
});

app.listen(port, host, () => {
  console.log(`MCP server rodando em http://${host}:${port}`);
});
