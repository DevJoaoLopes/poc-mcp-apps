"use client";

import { useMemo } from "react";
import type { FormFieldSpec, FormSpec } from "@nf-poc/form-spec";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

type SubmitAction = "draft" | "complete";

type Props = {
  formSpec: FormSpec;
  values: Record<string, unknown>;
  caseSnapshot?: Record<string, unknown>;
  onChange: (fieldId: string, value: unknown) => void;
  onSubmit: (action: SubmitAction) => void;
  disabled?: boolean;
  done?: boolean;
};

function isVisible(field: FormFieldSpec, values: Record<string, unknown>) {
  if (!field.visibleIf) return true;
  return values[field.visibleIf.field] === field.visibleIf.eq;
}

function ReviewPreview({ caseSnapshot }: { caseSnapshot?: Record<string, unknown> }) {
  if (!caseSnapshot) return null;
  const data = (caseSnapshot.data ?? {}) as Record<string, Record<string, unknown>>;
  const rows: Array<{ label: string; value: string }> = [
    { label: "Assunto", value: String(data.classificacao?.assunto ?? "-") },
    { label: "Sigilo", value: data.classificacao?.sigilo === true ? "Sim" : "Não" },
    { label: "Resumo dos fatos", value: String(data.fatos?.resumoFatos ?? "-") },
    { label: "Representado", value: String(data.envolvidos?.representadoNome ?? "-") }
  ];

  return (
    <Card className="mb-4 border-dashed">
      <CardHeader>
        <CardTitle>Resumo para revisão</CardTitle>
        <CardDescription>Visualização montada dinamicamente a partir do resumo do caso</CardDescription>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {rows.map((row) => (
          <div key={row.label} className="grid grid-cols-[140px_1fr] gap-3 rounded bg-muted/40 p-2">
            <div className="font-medium">{row.label}</div>
            <div>{row.value}</div>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

export function DynamicFormRenderer({ formSpec, values, caseSnapshot, onChange, onSubmit, disabled, done }: Props) {
  const errors = formSpec.errors ?? {};

  const sectionMap = useMemo(() => {
    return new Map(formSpec.fields.map((f) => [f.id, f]));
  }, [formSpec.fields]);

  if (done) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Caso finalizado</CardTitle>
          <CardDescription>Status final: concluído</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>{formSpec.title}</CardTitle>
          {formSpec.description ? <CardDescription>{formSpec.description}</CardDescription> : null}
        </CardHeader>
      </Card>

      {formSpec.title.toLowerCase() === "revisão" ? <ReviewPreview caseSnapshot={caseSnapshot} /> : null}

      {formSpec.layout.map((section) => (
        <Card key={section.section}>
          <CardHeader>
            <CardTitle className="text-base">{section.section}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {section.fields.map((fieldId) => {
              const field = sectionMap.get(fieldId);
              if (!field) return null;
              if (!isVisible(field, values)) return null;

              const error = (errors[field.id] as string | undefined) ?? undefined;
              const commonLabel = (
                <label htmlFor={field.id} className="mb-1 block text-sm font-medium">
                  {field.label}
                  {field.required ? " *" : ""}
                </label>
              );

              return (
                <div key={field.id}>
                  {commonLabel}
                  {field.type === "text" ? (
                    <Input
                      id={field.id}
                      value={String(values[field.id] ?? "")}
                      placeholder={field.placeholder}
                      onChange={(e) => onChange(field.id, e.target.value)}
                    />
                  ) : null}
                  {field.type === "textarea" ? (
                    <Textarea
                      id={field.id}
                      value={String(values[field.id] ?? "")}
                      placeholder={field.placeholder}
                      onChange={(e) => onChange(field.id, e.target.value)}
                    />
                  ) : null}
                  {field.type === "select" ? (
                    <Select
                      id={field.id}
                      options={field.options ?? []}
                      value={String(values[field.id] ?? "")}
                      onChange={(e) => onChange(field.id, e.target.value)}
                    />
                  ) : null}
                  {field.type === "boolean" ? (
                    <div className="pt-1">
                      <Switch id={field.id} checked={Boolean(values[field.id])} onCheckedChange={(next) => onChange(field.id, next)} />
                    </div>
                  ) : null}

                  {error ? <p className="mt-1 text-sm text-destructive">{error}</p> : null}
                </div>
              );
            })}
          </CardContent>
        </Card>
      ))}

      <div className="flex gap-2">
        <Button variant="outline" onClick={() => onSubmit("draft")} disabled={disabled}>
          Salvar rascunho
        </Button>
        <Button onClick={() => onSubmit("complete")} disabled={disabled}>
          Concluir etapa
        </Button>
      </div>
    </div>
  );
}
