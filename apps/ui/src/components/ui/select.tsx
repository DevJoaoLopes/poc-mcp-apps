import type { SelectHTMLAttributes } from "react";
import { cn } from "@/lib-utils";

type Props = SelectHTMLAttributes<HTMLSelectElement> & { options: string[] };

export function Select({ className, options, ...props }: Props) {
  return (
    <select
      className={cn(
        "flex h-10 w-full rounded-md border bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
      {...props}
    >
      <option value="">Selecione...</option>
      {options.map((option) => (
        <option key={option} value={option}>
          {option}
        </option>
      ))}
    </select>
  );
}
