"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { isRpcRequest, type JsonRpcRequest } from "@/lib/mcp-protocol";

const MCP_SERVER_URL = process.env.NEXT_PUBLIC_MCP_SERVER_URL ?? "http://localhost:4000";

type ToolResponse = Record<string, unknown>;

export function DevhostClient() {
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [caseId, setCaseId] = useState<string>("");
  const [currentTask, setCurrentTask] = useState<string>("");
  const [log, setLog] = useState<string[]>([]);

  const appendLog = (msg: string) => {
    setLog((prev) => [`${new Date().toLocaleTimeString()} ${msg}`, ...prev].slice(0, 12));
  };

  const postToWidget = (message: Record<string, unknown>) => {
    iframeRef.current?.contentWindow?.postMessage(message, window.location.origin);
  };

  const callToolHttp = async (toolName: string, args: Record<string, unknown>): Promise<ToolResponse> => {
    try {
      const response = await fetch(`${MCP_SERVER_URL}/tools/call`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ toolName, arguments: args })
      });
      const data = (await response.json()) as ToolResponse;
      if (!response.ok || data.isError === true) {
        const message = String((data.structuredContent as Record<string, unknown> | undefined)?.message ?? "Erro na tool");
        throw new Error(message);
      }
      return data;
    } catch (error) {
      const reason = error instanceof Error ? error.message : "falha desconhecida";
      throw new Error(
        `Não foi possível conectar ao MCP server em ${MCP_SERVER_URL}. Verifique se ele está rodando. Detalhe: ${reason}`
      );
    }
  };

  const notifyToolResult = (result: ToolResponse) => {
    postToWidget({
      jsonrpc: "2.0",
      method: "ui/notifications/tool-result",
      params: result
    });

    const structured = result.structuredContent as Record<string, unknown> | undefined;
    if (structured?.caseId) setCaseId(String(structured.caseId));
    if (structured?.taskId) setCurrentTask(String(structured.taskId));
  };

  const notifyToolInput = (args: Record<string, unknown>) => {
    postToWidget({
      jsonrpc: "2.0",
      method: "ui/notifications/tool-input",
      params: { arguments: args }
    });
  };

  const startCase = async () => {
    const args = {};
    notifyToolInput(args);
    const result = await callToolHttp("nf_start_case", args);
    appendLog("nf_start_case executada");

    const structured = result.structuredContent as Record<string, unknown>;
    const newCaseId = String(structured.caseId);
    const taskId = String(structured.currentTask ?? "classificacao");
    setCaseId(newCaseId);
    setCurrentTask(taskId);

    await loadCurrentForm(newCaseId, taskId);
  };

  const loadCurrentForm = async (forcedCaseId?: string, forcedTaskId?: string) => {
    const activeCaseId = forcedCaseId ?? caseId;
    const activeTask = forcedTaskId ?? currentTask;
    if (!activeCaseId) {
      appendLog("Inicie o caso antes de carregar o formulário");
      return;
    }

    const args = { caseId: activeCaseId, taskId: activeTask || undefined };
    notifyToolInput(args);
    const result = await callToolHttp("nf_get_task_form", args);
    notifyToolResult(result);
    appendLog("nf_get_task_form executada");
  };

  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (event.source !== iframeRef.current?.contentWindow) return;
      if (event.origin !== window.location.origin) return;
      const data = event.data;
      if (!isRpcRequest(data)) return;

      const request = data as JsonRpcRequest;

      if (request.method === "ui/initialize") {
        iframeRef.current?.contentWindow?.postMessage(
          {
            jsonrpc: "2.0",
            id: request.id,
            result: {
              protocolVersion: "2026-01-26",
              hostInfo: { name: "devhost-local", version: "1.0.0" },
              hostCapabilities: { serverTools: {} },
              hostContext: {
                theme: "dark",
                displayMode: "inline",
                availableDisplayModes: ["inline", "fullscreen"],
                locale: "pt-BR",
                userAgent: "devhost-local"
              }
            }
          },
          window.location.origin
        );
        appendLog("ui/initialize atendido");
        return;
      }

      if (request.method === "tools/call") {
        const params = (request.params ?? {}) as Record<string, unknown>;
        const toolName = String(params.name ?? "");
        const args = (params.arguments as Record<string, unknown> | undefined) ?? {};
        notifyToolInput(args);

        try {
          const result = await callToolHttp(toolName, args);
          notifyToolResult(result);
          iframeRef.current?.contentWindow?.postMessage(
            {
              jsonrpc: "2.0",
              id: request.id,
              result
            },
            window.location.origin
          );
          appendLog(`${toolName} via bridge`);
        } catch (error) {
          const message = error instanceof Error ? error.message : "Erro desconhecido";
          iframeRef.current?.contentWindow?.postMessage(
            {
              jsonrpc: "2.0",
              id: request.id,
              error: { code: -32000, message }
            },
            window.location.origin
          );
          appendLog(`erro ${toolName}: ${message}`);
        }
      }
    };

    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  }, [caseId, currentTask]);

  return (
    <main className="mx-auto min-h-screen max-w-6xl p-6">
      <div className="grid gap-4 lg:grid-cols-[340px_1fr]">
        <Card>
          <CardHeader>
            <CardTitle>Devhost MCP</CardTitle>
            <CardDescription>Simula o host OpenAI Apps: envia notificações e atende tools/call do componente</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button className="w-full" onClick={startCase}>
              Iniciar caso
            </Button>
            <Button className="w-full" variant="outline" onClick={() => loadCurrentForm()}>
              Carregar formulário atual
            </Button>
            <div className="rounded border bg-muted/30 p-3 text-xs">
              <div>caseId: {caseId || "-"}</div>
              <div>etapa: {currentTask || "-"}</div>
              <div>servidor: {MCP_SERVER_URL}</div>
            </div>
            <div className="max-h-60 space-y-1 overflow-auto rounded border bg-muted/20 p-2 text-xs">
              {log.map((entry) => (
                <div key={entry}>{entry}</div>
              ))}
            </div>
          </CardContent>
        </Card>

        <Card className="overflow-hidden p-0">
          <iframe
            ref={iframeRef}
            src="/widget"
            title="Componente MCP"
            className="h-[84vh] w-full border-0 bg-background"
            sandbox="allow-scripts allow-same-origin allow-forms"
          />
        </Card>
      </div>
    </main>
  );
}
