"use client";

import { createContext, useContext, useId, useState, type ComponentProps, type FormEvent, type ReactNode } from "react";
import type { ZodType } from "zod";
import { RequestFailed, send } from "@/lib/client-api";
import { cn } from "@/lib/cn";
import { Button, inputClass } from "./ui";

const Errors = createContext<Record<string, string>>({});

interface ActionFormProps {
  method?: "POST" | "PUT" | "PATCH" | "DELETE";
  /** Can depend on the form, for requests whose body is a file. */
  path: string | ((form: FormData) => string);
  /** The same schema the API uses, so most mistakes show without a round trip. */
  schema?: ZodType;
  /** For forms without named fields: returns one message, or null when all is well. */
  check?: (body: unknown) => string | null;
  read: (form: FormData) => unknown;
  onDone: (result: any) => void;
  submitLabel: string;
  danger?: boolean;
  /** Full-width button, for pages that are only a form. */
  wide?: boolean;
  onCancel?: () => void;
  className?: string;
  children: ReactNode;
}

export function ActionForm({ method = "POST", path, schema, check, read, onDone, submitLabel, danger, wide, onCancel, className, children }: ActionFormProps) {
  const [state, setState] = useState<{ pending: boolean; message: string; fields: Record<string, string> }>({
    pending: false,
    message: "",
    fields: {},
  });

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (state.pending) return;
    const form = event.currentTarget;
    const fail = (message: string, fields: Record<string, string>) => {
      setState({ pending: false, message, fields });
      const first = Object.keys(fields)[0];
      if (first) (form.elements.namedItem(first) as HTMLElement | null)?.focus?.();
    };
    const values = new FormData(form);
    let body = read(values);
    const refusal = check?.(body);
    if (refusal) return fail(refusal, {});
    if (schema) {
      const parsed = schema.safeParse(body);
      if (!parsed.success) {
        const fields: Record<string, string> = {};
        for (const issue of parsed.error.issues) {
          // "Expected number, received NaN" means nothing to the person typing.
          fields[issue.path.join(".")] ??= issue.code === "invalid_type" ? "Enter a valid value" : issue.message;
        }
        return fail("Check the highlighted fields", fields);
      }
      body = parsed.data;
    }
    setState({ pending: true, message: "", fields: {} });
    try {
      onDone(await send(method, typeof path === "string" ? path : path(values), body));
      setState({ pending: false, message: "", fields: {} });
    } catch (error) {
      if (!(error instanceof RequestFailed)) throw error;
      fail(error.message, error.fields);
    }
  }

  /** A field stops being marked wrong as soon as it is edited. */
  function clearError(event: FormEvent<HTMLFormElement>) {
    const { name } = event.target as HTMLInputElement;
    if (!state.fields[name]) return;
    const { [name]: _fixed, ...fields } = state.fields;
    setState({ ...state, fields, message: Object.keys(fields).length > 0 ? state.message : "" });
  }

  return (
    <form noValidate onSubmit={submit} onInput={clearError} className={cn("grid gap-5", className)}>
      <Errors value={state.fields}>{children}</Errors>
      <p role="alert" className="text-sm font-medium text-stop empty:hidden">{state.message}</p>
      <div className="flex justify-end gap-2">
        {onCancel && <Button look="quiet" onClick={onCancel}>Cancel</Button>}
        <Button type="submit" look={danger ? "danger" : "solid"} disabled={state.pending} aria-busy={state.pending} className={wide ? "w-full" : undefined}>
          {state.pending ? "Working…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}

function useField(name: string) {
  const id = useId();
  const error = useContext(Errors)[name];
  return {
    error,
    input: { id, name, "aria-invalid": error ? true : undefined, "aria-describedby": `${id}-note` },
  };
}

function Frame({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string; children: ReactNode }) {
  return (
    <div className="grid content-start gap-1.5">
      <label htmlFor={id} className="text-sm font-medium">{label}</label>
      {children}
      <p id={`${id}-note`} className={cn("text-sm empty:hidden", error ? "text-stop" : "text-muted")}>{error ?? hint}</p>
    </div>
  );
}

interface FieldProps {
  name: string;
  label: string;
  hint?: string;
}

export function Field({ name, label, hint, className, ...props }: FieldProps & ComponentProps<"input">) {
  const { error, input } = useField(name);
  return (
    <Frame id={input.id} label={label} hint={hint} error={error}>
      <input className={cn(inputClass, className)} {...props} {...input} />
    </Frame>
  );
}

export function TextArea({ name, label, hint, ...props }: FieldProps & ComponentProps<"textarea">) {
  const { error, input } = useField(name);
  return (
    <Frame id={input.id} label={label} hint={hint} error={error}>
      <textarea rows={3} className={cn(inputClass, "py-2")} {...props} {...input} />
    </Frame>
  );
}

export function Select({ name, label, hint, options, ...props }: FieldProps & ComponentProps<"select"> & { options: readonly (readonly [value: string, label: string])[] }) {
  const { error, input } = useField(name);
  return (
    <Frame id={input.id} label={label} hint={hint} error={error}>
      <select className={inputClass} {...props} {...input}>
        {options.map(([value, text]) => <option key={value} value={value}>{text}</option>)}
      </select>
    </Frame>
  );
}

export function Check({ label, hint, ...props }: ComponentProps<"input"> & { label: string; hint?: string }) {
  return (
    <label className="flex min-h-11 items-start gap-3 py-1.5 text-sm sm:min-h-0">
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-ink" {...props} />
      <span>
        <span className="font-medium">{label}</span>
        {hint && <span className="block text-muted">{hint}</span>}
      </span>
    </label>
  );
}

/** Shows a problem that belongs to a group of fields rather than one. */
export function GroupError({ name }: { name: string }) {
  const error = useContext(Errors)[name];
  return error ? <p className="text-sm text-stop">{error}</p> : null;
}

/** Text of a form field. Files are never expected. */
export const text = (form: FormData, name: string) => String(form.get(name) ?? "");
/** Number from a form field, or NaN so validation can point at it. */
export const number = (form: FormData, name: string) => (text(form, name).trim() ? Number(text(form, name)) : Number.NaN);
