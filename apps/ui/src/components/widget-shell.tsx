"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { App, PostMessageTransport } from "@modelcontextprotocol/ext-apps";
import type { FormSpec } from "@nf-poc/form-spec";
import { DynamicFormRenderer } from "@/components/dynamic-form-renderer";

type ToolState = {
  caseId?: string;
  taskId?: string;
  status?: string;
  formSpec?: FormSpec;
  caseSnapshot?: Record<string, unknown>;
};

type ToolResultLike = {
  isError?: boolean;
  structuredContent?: Record<string, unknown>;
};

export function WidgetShell() {
  const [toolInput, setToolInput] = useState<Record<string, unknown> | undefined>();
  const [state, setState] = useState<ToolState>({});
  const [values, setValues] = useState<Record<string, unknown>>({});
  const [busy, setBusy] = useState(false);
  const appRef = useRef<App | null>(null);

  useEffect(() => {
    let mounted = true;

    const app = new App({ name: "nf-widget", version: "1.0.0" }, {});

    app.ontoolinput = (params) => {
      if (!mounted) return;
      setToolInput((params.arguments as Record<string, unknown> | undefined) ?? {});
    };

    app.ontoolresult = (params) => {
      if (!mounted) return;
      const result = params as ToolResultLike;
      const structured = (result.structuredContent ?? {}) as Record<string, unknown>;
      const formSpec = structured.formSpec as FormSpec | undefined;

      setState({
        caseId: String(structured.caseId ?? ""),
        taskId: String(structured.taskId ?? ""),
        status: String(structured.status ?? ""),
        formSpec,
        caseSnapshot: (structured.caseSnapshot as Record<string, unknown> | undefined) ?? undefined
      });

      if (formSpec?.values) {
        setValues(formSpec.values as Record<string, unknown>);
      }
    };

    app
      .connect(new PostMessageTransport(window.parent, window.parent))
      .then(() => {
        if (!mounted) return;
        appRef.current = app;
      })
      .catch((error: unknown) => {
        console.error("Falha ao conectar App SDK", error);
      });

    return () => {
      mounted = false;
      app.close().catch(() => {});
      appRef.current = null;
    };
  }, []);

  const submit = async (action: "draft" | "complete") => {
    if (!state.caseId || !state.taskId || !appRef.current) return;

    setBusy(true);
    try {
      const result = (await appRef.current.callServerTool({
        name: "nf_submit_task_form",
        arguments: {
          caseId: state.caseId,
          taskId: state.taskId,
          action,
          payload: values
        }
      })) as ToolResultLike;

      const structured = (result.structuredContent ?? {}) as Record<string, unknown>;
      const formSpec = structured.formSpec as FormSpec | undefined;
      setState({
        caseId: String(structured.caseId ?? state.caseId),
        taskId: String(structured.taskId ?? state.taskId),
        status: String(structured.status ?? state.status ?? ""),
        formSpec,
        caseSnapshot: (structured.caseSnapshot as Record<string, unknown> | undefined) ?? state.caseSnapshot
      });
      if (formSpec?.values) setValues(formSpec.values as Record<string, unknown>);
    } finally {
      setBusy(false);
    }
  };

  const done = state.status === "done" || state.taskId === "done";

  const header = useMemo(() => {
    return {
      caseId: state.caseId ?? "-",
      task: state.taskId ?? "-",
      status: state.status ?? "aguardando"
    };
  }, [state.caseId, state.taskId, state.status]);

  return (
    <main className="mx-auto min-h-screen max-w-3xl p-4 sm:p-6">
      <div className="mb-4 rounded-lg border bg-card px-4 py-3 text-sm text-muted-foreground">
        <div>Componente MCP (resourceUri: ui://nf/forms.html)</div>
        <div>caseId: {header.caseId}</div>
        <div>etapa: {header.task}</div>
        <div>situação: {header.status}</div>
        <div className="mt-1">último tool-input: {JSON.stringify(toolInput ?? {})}</div>
      </div>

      {state.formSpec ? (
        <DynamicFormRenderer
          formSpec={state.formSpec}
          values={values}
          caseSnapshot={state.caseSnapshot}
          onChange={(fieldId, value) => setValues((prev) => ({ ...prev, [fieldId]: value }))}
          onSubmit={submit}
          disabled={busy}
          done={done}
        />
      ) : (
        <div className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">
          Aguardando notificações do host (`ui/notifications/tool-input` e `ui/notifications/tool-result`).
        </div>
      )}
    </main>
  );
}
