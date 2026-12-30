"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import {
  IMPORT_FIELD_KEYS,
  IMPORT_FIELDS,
  IMPORT_LIMITS,
  MARKETS,
  startImportSchema,
  type ImportDetail,
  type Market,
} from "@callcenter/contracts";
import { ActionDialog, useAnnounce } from "@/components/action";
import { ActionForm, Check, Field, Select, text } from "@/components/form";
import { Button } from "@/components/ui";
import { RequestFailed, send } from "@/lib/client-api";

export function UploadFile({ at, slug }: { at: string; slug: string }) {
  const [state, setState] = useState({ pending: false, message: "" });
  const input = useRef<HTMLInputElement>(null);
  const router = useRouter();

  async function upload(file: File | undefined) {
    if (!file) return;
    if (file.size > IMPORT_LIMITS.bytes) return setState({ pending: false, message: "Files can be up to 5 MB. Split this one" });
    setState({ pending: true, message: "" });
    try {
      const { id } = await send<{ id: string }>("POST", `${at}/imports?name=${encodeURIComponent(file.name)}`, file);
      router.push(`/w/${slug}/imports/${id}`);
    } catch (error) {
      if (!(error instanceof RequestFailed)) throw error;
      setState({ pending: false, message: error.message });
    } finally {
      // Lets the same file be chosen again after it is corrected.
      if (input.current) input.current.value = "";
    }
  }

  return (
    <div
      onDragOver={(event) => event.preventDefault()}
      onDrop={(event) => {
        event.preventDefault();
        if (!state.pending) void upload(event.dataTransfer.files[0]);
      }}
      className="mb-10 rounded-md border border-dashed border-edge px-6 py-8"
    >
      <p className="font-semibold">Upload a spreadsheet</p>
      <p className="mt-1 mb-4 text-sm text-muted">
        Excel (.xlsx) or CSV, up to {IMPORT_LIMITS.rows.toLocaleString("en")} rows. The first row must hold the column names.
      </p>
      <input ref={input} type="file" accept=".xlsx,.csv,.txt" className="hidden" aria-label="Spreadsheet" onChange={(event) => upload(event.target.files?.[0])} />
      <Button disabled={state.pending} aria-busy={state.pending} onClick={() => input.current?.click()}>{state.pending ? "Reading the file…" : "Choose a file"}</Button>
      <p role="alert" className="mt-3 text-sm font-medium text-stop empty:hidden">{state.message}</p>
    </div>
  );
}

export function StartImport({ at, detail, market }: { at: string; detail: ImportDetail; market: Market }) {
  const router = useRouter();
  const announce = useAnnounce();
  const columns = [
    ["", "Not in this file"] as const,
    ...detail.columns.map((column, index) => {
      const example = detail.sample.map((row) => row[index]).find(Boolean);
      return [String(index), example ? `${column} (${example.slice(0, 30)})` : column] as const;
    }),
  ];
  return (
    <ActionForm
      className="max-w-2xl"
      path={`${at}/imports/${detail.id}/start`}
      schema={startImportSchema}
      read={(form) => ({
        mapping: Object.fromEntries(
          IMPORT_FIELD_KEYS.map((key) => [key, text(form, `mapping.${key}`)] as const)
            .filter(([, column]) => column !== "")
            .map(([key, column]) => [key, Number(column)]),
        ),
        country: text(form, "country"),
        sourceName: text(form, "sourceName"),
        share: form.has("share"),
      })}
      submitLabel="Start import"
      onDone={() => {
        announce("Import started");
        router.refresh();
      }}
    >
      <fieldset>
        <legend className="mb-1 font-semibold">Match your columns</legend>
        <p className="mb-4 text-sm text-muted">A phone column is needed, and a full name or first name. Check our guesses.</p>
        <div className="grid gap-5 sm:grid-cols-2">
          {IMPORT_FIELD_KEYS.map((key) => (
            <Select key={key} name={`mapping.${key}`} label={IMPORT_FIELDS[key]} options={columns} defaultValue={detail.suggested[key] ?? ""} />
          ))}
        </div>
      </fieldset>
      <div className="grid gap-5 border-t border-line pt-5 sm:grid-cols-2">
        <Select name="country" label="Phone country" options={Object.entries(MARKETS)} defaultValue={market} hint="For numbers without a country code" />
        <Field name="sourceName" label="Source" placeholder="Spring trade show" hint="Shows later which lists sell" />
      </div>
      <Check name="share" label="Share out to agents now" hint="Uses the rules in Lead setup. Otherwise leads wait as unassigned." />
    </ActionForm>
  );
}

/** Reloads the page while the import runs. */
export function ImportProgress() {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => router.refresh(), 1500);
    return () => clearInterval(timer);
  }, [router]);
  return null;
}

export function UndoImport({ at, id }: { at: string; id: string }) {
  return (
    <ActionDialog
      trigger="Undo import"
      look="danger"
      danger
      title="Undo this import?"
      description="Removes the leads nobody has worked on yet. Leads with calls, notes or changes are kept."
      path={`${at}/imports/${id}/undo`}
      read={() => ({})}
      submitLabel="Undo import"
      done={(result: { removed: number; kept: number }) => `${result.removed} removed, ${result.kept} kept`}
    />
  );
}
