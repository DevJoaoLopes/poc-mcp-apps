import type { CaseSnapshot, FormSpec, TaskId, ToolResult } from "@nf-poc/form-spec";

export type SubmitAction = "draft" | "complete";

export type CaseModel = {
  caseId: string;
  status: "active" | "done";
  currentTask: TaskId;
  data: Record<Exclude<TaskId, "done">, Record<string, unknown>>;
};

export type ToolCallRequest = {
  toolName: string;
  arguments?: Record<string, unknown>;
};

export type StartCaseResponse = {
  caseId: string;
  currentTask: TaskId;
};

export type TaskFormResponse = {
  caseId: string;
  taskId: TaskId;
  formSpec: FormSpec;
  caseSnapshot: CaseSnapshot;
  status: "active" | "done";
};

export type SubmitTaskResponse = TaskFormResponse;

export type ToolHandler = (args: Record<string, unknown> | undefined) => ToolResult;
