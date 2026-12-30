"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import {
  addNoteSchema,
  createLeadSchema,
  logOutcomeSchema,
  MARKETS,
  parseMoney,
  requestTransferSchema,
  scheduleFollowUpSchema,
  updateLeadSchema,
  type LeadDetail,
  type LeadOptions,
  type LeadRow,
  type Market,
} from "@callcenter/contracts";
import { ActionDialog, useAnnounce } from "@/components/action";
import { ActionForm, Field, Select, text, TextArea } from "@/components/form";
import { Button, inputClass } from "@/components/ui";
import { RequestFailed, send } from "@/lib/client-api";
import { cn } from "@/lib/cn";
import { clockTime } from "@/lib/format";

const sourceOptions = (options: LeadOptions) =>
  [["", "No source"] as const, ...options.sources.map((source) => [source.id, source.name] as const)];
/** Empty means no value. Anything unreadable becomes NaN, which validation points at. */
const readValue = (form: FormData) =>
  text(form, "valueMinor").trim() ? (parseMoney(text(form, "valueMinor")) ?? Number.NaN) : null;
const readDetails = (form: FormData) => ({
  name: text(form, "name"),
  company: text(form, "company"),
  email: text(form, "email"),
  sourceId: text(form, "sourceId") || null,
  valueMinor: readValue(form),
});

function DetailFields({ options, lead }: { options: LeadOptions; lead?: LeadDetail }) {
  return (
    <>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field name="company" label="Company" defaultValue={lead?.company ?? ""} />
        <Field name="email" label="Email" type="email" defaultValue={lead?.email ?? ""} />
        <Select name="sourceId" label="Source" options={sourceOptions(options)} defaultValue={lead?.sourceId ?? ""} />
        <Field
          name="valueMinor"
          label={`Deal value (${options.currency})`}
          inputMode="decimal"
          placeholder="0.00"
          defaultValue={lead?.valueMinor == null ? "" : (lead.valueMinor / 100).toFixed(2)}
        />
      </div>
    </>
  );
}

export function AddLead({ at, slug, options, market }: { at: string; slug: string; options: LeadOptions; market: Market }) {
  const router = useRouter();
  return (
    <ActionDialog
      trigger="Add lead"
      look="solid"
      title="Add a lead"
      path={`${at}/leads`}
      schema={createLeadSchema}
      read={(form) => ({ ...readDetails(form), phone: text(form, "phone"), country: text(form, "country") })}
      submitLabel="Add lead"
      done="Lead added"
      onDone={(result: { id: string }) => router.push(`/w/${slug}/leads/${result.id}`)}
    >
      <Field name="name" label="Full name" />
      <div className="grid gap-5 sm:grid-cols-2">
        <Select name="country" label="Phone country" options={Object.entries(MARKETS)} defaultValue={market} />
        <Field name="phone" label="Phone" type="tel" />
      </div>
      <DetailFields options={options} />
    </ActionDialog>
  );
}

export function EditLead({ at, lead, options }: { at: string; lead: LeadDetail; options: LeadOptions }) {
  return (
    <ActionDialog
      trigger="Edit"
      title="Edit details"
      method="PATCH"
      path={`${at}/leads/${lead.id}`}
      schema={updateLeadSchema}
      read={(form) => ({ ...readDetails(form), version: lead.version })}
      submitLabel="Save"
      done="Details saved"
    >
      <Field name="name" label="Full name" defaultValue={lead.name} />
      <DetailFields options={options} lead={lead} />
    </ActionDialog>
  );
}

/** Saves as soon as a stage is chosen. */
export function MoveLead({ at, lead, options, label, className }: { at: string; lead: LeadRow; options: LeadOptions; label: string; className?: string }) {
  const [pending, setPending] = useState(false);
  const router = useRouter();
  const announce = useAnnounce();
  async function move(stageId: string) {
    setPending(true);
    try {
      await send("PUT", `${at}/leads/${lead.id}/stage`, { stageId, version: lead.version });
      announce(`Moved to ${options.stages.find((stage) => stage.id === stageId)?.name}`);
    } catch (error) {
      if (!(error instanceof RequestFailed)) throw error;
      announce(error.message);
    } finally {
      setPending(false);
      router.refresh();
    }
  }
  return (
    <select aria-label={label} className={cn(inputClass, className)} value={lead.stage.id} disabled={pending} onChange={(event) => move(event.target.value)}>
      {options.stages.map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
    </select>
  );
}

export function TransferLead({ at, lead, options, me }: { at: string; lead: LeadDetail; options: LeadOptions; me: string }) {
  const colleagues = options.agents.filter((agent) => agent.id !== me);
  if (colleagues.length === 0) return null;
  return (
    <ActionDialog
      trigger="Hand over"
      title={`Hand over ${lead.name}`}
      description="The lead stays yours until your colleague accepts. Its history and follow-up go with it."
      path={`${at}/leads/${lead.id}/transfers`}
      schema={requestTransferSchema}
      read={(form) => ({ toMemberId: text(form, "toMemberId"), reason: text(form, "reason") })}
      submitLabel="Send"
      done="Sent to your colleague"
    >
      <Select name="toMemberId" label="Colleague" options={colleagues.map((agent) => [agent.id, `${agent.name}, ${agent.openLeads} open`] as const)} />
      <TextArea name="reason" label="Reason" hint="What should they know?" />
    </ActionDialog>
  );
}

function DueField({ name, label, timeZone, optional }: { name: string; label: string; timeZone: string; optional?: boolean }) {
  const [value, setValue] = useState("");
  const inHours = (hours: number) => clockTime(new Date(Date.now() + hours * 3_600_000), timeZone);
  const quick = [
    ["In 1 hour", () => inHours(1)],
    ["In 4 hours", () => inHours(4)],
    ["Tomorrow 10:00", () => `${inHours(24).slice(0, 10)}T10:00`],
  ] as const;
  return (
    <div className="grid gap-2">
      <Field
        name={name}
        label={optional ? `${label} (optional)` : label}
        type="datetime-local"
        value={value}
        onChange={(event) => setValue(event.target.value)}
        hint={`${timeZone.replaceAll("_", " ")} time`}
      />
      <div className="flex flex-wrap gap-1.5">
        {quick.map(([text, pick]) => (
          <Button key={text} look="outline" className="font-medium" onClick={() => setValue(pick())}>{text}</Button>
        ))}
      </div>
    </div>
  );
}

export function PlanFollowUp({ at, lead, timeZone }: { at: string; lead: LeadDetail; timeZone: string }) {
  return (
    <ActionDialog
      trigger={lead.followUp ? "Change follow-up" : "Plan follow-up"}
      title="Plan a follow-up"
      description={lead.followUp ? "This replaces the one already planned." : undefined}
      method="PUT"
      path={`${at}/leads/${lead.id}/follow-up`}
      schema={scheduleFollowUpSchema}
      read={(form) => ({ dueAt: text(form, "dueAt"), note: text(form, "note") })}
      submitLabel="Save"
      done="Follow-up planned"
    >
      <DueField name="dueAt" label="When" timeZone={timeZone} />
      <Field name="note" label="Reminder (optional)" defaultValue={lead.followUp?.note ?? ""} />
    </ActionDialog>
  );
}

export function NoteForm({ at, leadId }: { at: string; leadId: string }) {
  const [round, setRound] = useState(0);
  const router = useRouter();
  const announce = useAnnounce();
  return (
    <ActionForm
      key={round}
      className="gap-3"
      path={`${at}/leads/${leadId}/notes`}
      schema={addNoteSchema}
      read={(form) => ({ body: text(form, "body") })}
      submitLabel="Add note"
      onDone={() => {
        setRound(round + 1);
        announce("Note added");
        router.refresh();
      }}
    >
      <TextArea name="body" label="Note" rows={2} />
    </ActionForm>
  );
}

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.matches("input:not([type=radio]), textarea, select, [contenteditable]");

/** Number keys choose an outcome and Enter saves it, so a call can be logged without the mouse. */
export function OutcomeForm({ at, lead, options, timeZone, next }: { at: string; lead: LeadDetail; options: LeadOptions; timeZone: string; next?: string }) {
  const [round, setRound] = useState(0);
  const [chosen, setChosen] = useState("");
  const router = useRouter();
  const announce = useAnnounce();
  const { outcomes } = options;
  const outcome = outcomes.find((item) => item.id === chosen);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target) || document.querySelector("dialog[open]")) return;
      const picked = outcomes[Number(event.key) - 1];
      if (!picked) return;
      setChosen(picked.id);
      document.getElementById(`outcome-${picked.id}`)?.focus();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [outcomes]);

  return (
    <ActionForm
      key={round}
      path={`${at}/leads/${lead.id}/outcomes`}
      schema={logOutcomeSchema}
      read={(form) => ({
        outcomeId: chosen,
        note: text(form, "note"),
        followUpAt: text(form, "followUpAt") || null,
        version: lead.version,
      })}
      submitLabel={next ? "Save and next" : "Save call"}
      onDone={() => {
        announce(`${outcome?.name} saved for ${lead.name}`);
        setChosen("");
        setRound(round + 1);
        if (next) router.push(next);
        router.refresh();
      }}
    >
      <fieldset>
        <legend className="mb-2 text-sm font-medium">How did the call go?</legend>
        <div className="grid gap-1.5 sm:grid-cols-2">
          {outcomes.map((item, index) => (
            <label
              key={item.id}
              className="flex min-h-11 cursor-pointer items-center gap-3 rounded-md border border-line px-3 text-sm font-medium hover:border-edge has-checked:border-ink has-checked:bg-ink has-checked:text-canvas has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-(--focus)"
            >
              <input
                type="radio"
                name="outcomeId"
                id={`outcome-${item.id}`}
                value={item.id}
                checked={chosen === item.id}
                onChange={() => setChosen(item.id)}
                className="sr-only"
              />
              {index < 9 && <kbd className="font-sans text-xs opacity-70">{index + 1}</kbd>}
              {item.name}
            </label>
          ))}
        </div>
      </fieldset>
      {outcome?.effect === "suppress" && (
        <p className="rounded-md bg-stop-tint px-3 py-2 text-sm text-stop">This closes the lead and blocks its numbers for the whole call center.</p>
      )}
      {(outcome?.effect === "none" || outcome?.effect === "follow_up") && (
        <DueField name="followUpAt" label={outcome.effect === "none" ? "Try again" : "Call back"} timeZone={timeZone} optional={outcome.effect === "none"} />
      )}
      <TextArea name="note" label="Note (optional)" rows={2} />
    </ActionForm>
  );
}
