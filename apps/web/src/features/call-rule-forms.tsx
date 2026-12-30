"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  DAY_GROUPS,
  DAY_KEYS,
  formatMinute,
  MARKETS,
  REGISTRIES,
  saveCallRuleSchema,
  saveCallSettingsSchema,
  stopCallingSchema,
  type CallRule,
  type CallSetup,
  type Hours,
  type Market,
  type Screening,
} from "@callcenter/contracts";
import { ActionDialog, useAnnounce } from "@/components/action";
import { ActionForm, Field, GroupError, number, Select, text, TextArea } from "@/components/form";
import { inputClass } from "@/components/ui";

const toMinute = (value: string) => {
  const [hours, minutes] = value.split(":").map(Number);
  return hours === undefined || minutes === undefined ? Number.NaN : hours * 60 + minutes;
};
const readHours = (form: FormData): Hours =>
  Object.fromEntries(
    DAY_KEYS.filter((day) => form.has(`${day}.open`)).map((day) => [
      day,
      { opens: toMinute(text(form, `${day}.opens`)), closes: toMinute(text(form, `${day}.closes`)) },
    ]),
  );

function HoursFields({ hours }: { hours: Hours }) {
  const [open, setOpen] = useState(() => new Set(DAY_KEYS.filter((day) => hours[day])));
  const toggle = (day: (typeof DAY_KEYS)[number]) => {
    const next = new Set(open);
    if (!next.delete(day)) next.add(day);
    setOpen(next);
  };
  return (
    <fieldset className="grid gap-3">
      <legend className="mb-3 text-sm font-medium">Hours, where the person is</legend>
      {DAY_KEYS.map((day) => (
        <div key={day}>
          <div className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3">
            <label className="flex min-h-11 items-center gap-3 text-sm font-medium">
              <input type="checkbox" name={`${day}.open`} className="size-4 accent-ink" checked={open.has(day)} onChange={() => toggle(day)} />
              {DAY_GROUPS[day]}
            </label>
            {open.has(day) ? (
              <>
                <input type="time" step={900} name={`${day}.opens`} aria-label={`${DAY_GROUPS[day]} from`} defaultValue={formatMinute(hours[day]?.opens ?? 540)} className={inputClass} />
                <input type="time" step={900} name={`${day}.closes`} aria-label={`${DAY_GROUPS[day]} until`} defaultValue={formatMinute(hours[day]?.closes ?? 1200)} className={inputClass} />
              </>
            ) : (
              <span className="col-span-2 text-sm text-muted">No calls</span>
            )}
          </div>
          <GroupError name={`hours.${day}`} />
        </div>
      ))}
      <GroupError name="hours" />
    </fieldset>
  );
}

export function CallHoursForm({ at, setup }: { at: string; setup: CallSetup }) {
  const router = useRouter();
  const announce = useAnnounce();
  return (
    <ActionForm
      method="PUT"
      path={`${at}/call-setup`}
      schema={saveCallSettingsSchema}
      read={(form) => ({ hours: readHours(form), maxCallsPerDay: number(form, "maxCallsPerDay") })}
      submitLabel="Save"
      onDone={() => {
        announce("Calling hours saved");
        router.refresh();
      }}
    >
      <HoursFields hours={setup.hours} />
      <Field name="maxCallsPerDay" label="Most calls to one number in 24 hours" type="number" min={1} max={10} defaultValue={setup.maxCallsPerDay} />
    </ActionForm>
  );
}

export function StopCalling({ path, title, text: description, trigger = "Stop calling" }: { path: string; title: string; text: string; trigger?: string }) {
  return (
    <ActionDialog
      trigger={trigger}
      look="danger"
      danger
      title={title}
      description={description}
      path={path}
      schema={stopCallingSchema}
      read={(form) => ({ reason: text(form, "reason") })}
      submitLabel={trigger}
      done="Calling is stopped"
    >
      <Field name="reason" label="Reason" hint="Shown to the people affected" />
    </ActionDialog>
  );
}

export function PublishRule({ rule }: { rule: CallRule }) {
  return (
    <ActionDialog
      trigger="Publish a change"
      title={`New rule for ${MARKETS[rule.market]}`}
      description="It applies to every call center from its date. The old rule is kept as proof of past decisions."
      path="/platform/calling/rules"
      schema={saveCallRuleSchema}
      read={(form) => ({
        market: rule.market,
        hours: readHours(form),
        registryValidDays: number(form, "registryValidDays"),
        effectiveFrom: text(form, "effectiveFrom"),
        note: text(form, "note"),
      })}
      submitLabel="Publish"
      done="Rule published"
    >
      <HoursFields hours={rule.hours} />
      <div className="grid gap-5 sm:grid-cols-2">
        <Field name="registryValidDays" label="Registry check lasts (days)" type="number" min={1} max={90} defaultValue={rule.registryValidDays} />
        <Field name="effectiveFrom" label="From" type="date" defaultValue={new Date().toISOString().slice(0, 10)} hint="Today starts now. Later dates start at midnight UTC" />
      </div>
      <TextArea name="note" label="Approved by and source" />
    </ActionDialog>
  );
}

export function FinishScreening({ at, screening }: { at: string; screening: Screening }) {
  const [meaning, setMeaning] = useState("listed");
  return (
    <ActionDialog
      trigger="Add result"
      look="solid"
      title="Add the registry's answer"
      description={`Check the ${screening.numbers.toLocaleString("en")} downloaded numbers with your own ${REGISTRIES[screening.market]} access first.`}
      path={(form) =>
        `${at}/screenings/${screening.id}/result?${new URLSearchParams({
          meaning: text(form, "meaning"),
          reference: text(form, "reference"),
          checkedOn: text(form, "checkedOn"),
        })}`
      }
      check={(body) => (meaning !== "none" && !(body instanceof File && body.size > 0) ? "Choose the file with the answer" : null)}
      read={(form) => form.get("file") ?? {}}
      submitLabel="Save result"
      done={(result: { listed: number; clear: number }) => `${result.clear} can be called, ${result.listed} are on the registry`}
    >
      <Select
        name="meaning"
        label="What did you get?"
        value={meaning}
        onChange={(event) => setMeaning(event.target.value)}
        options={[["listed", "A file of numbers that ARE on the registry"], ["clear", "A file of numbers that are safe to call"], ["none", "None of the numbers are on the registry"]]}
      />
      {meaning !== "none" && <Field name="file" label="File" type="file" accept=".csv,.txt,.xlsx" className="py-2" hint="Choosing the wrong kind above would swap blocked and safe numbers" />}
      <div className="grid gap-5 sm:grid-cols-2">
        <Field name="reference" label="Your subscription or licence number" />
        <Field name="checkedOn" label="Checked on" type="date" />
      </div>
    </ActionDialog>
  );
}

