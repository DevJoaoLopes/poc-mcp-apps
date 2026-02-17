export type TaskId = "classificacao" | "fatos" | "envolvidos" | "revisao" | "encaminhamento" | "done";

export type FieldType = "text" | "textarea" | "select" | "boolean";

export type VisibleIf = {
  field: string;
  eq: string | boolean;
};

export type FormFieldSpec = {
  id: string;
  type: FieldType;
  label: string;
  required?: boolean;
  options?: string[];
  placeholder?: string;
  visibleIf?: VisibleIf;
};

export type FormLayoutSection = {
  section: string;
  fields: string[];
};

export type FormSpec = {
  version: string;
  title: string;
  description?: string;
  fields: FormFieldSpec[];
  layout: FormLayoutSection[];
  defaults?: Record<string, unknown>;
  values?: Record<string, unknown>;
  errors?: Record<string, string>;
};

export type CaseSnapshot = {
  caseId: string;
  status: "active" | "done";
  currentTask: TaskId;
  data: Record<string, Record<string, unknown>>;
};

export type ToolResult = {
  content?: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, unknown>;
  isError?: boolean;
  _meta?: Record<string, unknown>;
};
