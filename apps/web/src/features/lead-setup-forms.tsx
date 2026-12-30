"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, X } from "lucide-react";
import {
  addSuppressionSchema,
  MARKETS,
  OUTCOME_EFFECTS,
  saveAssignmentSchema,
  saveOutcomesSchema,
  saveStagesSchema,
  STAGE_KINDS,
  type LeadSetup,
  type Market,
  type OutcomeEffect,
  type StageKind,
} from "@callcenter/contracts";
import { ActionDialog, useAnnounce } from "@/components/action";
import { ActionForm, Check, Field, number, Select, text } from "@/components/form";
import { Button, inputClass } from "@/components/ui";
import { cn } from "@/lib/cn";

interface Item {
  key: string;
  id: string | null;
  name: string;
  choice: string;
}

interface ListEditorProps {
  path: string;
  field: "stages" | "outcomes";
  noun: string;
  initial: Item[];
  choiceLabel: string;
  choices: Record<string, string>;
  /** A saved item's choice that must not change any more. */
  lockChoice?: boolean;
  done: string;
}

/** Edits an ordered list as a whole and saves it in one step. */
function ListEditor({ path, field, noun, initial, choiceLabel, choices, lockChoice, done }: ListEditorProps) {
  const [items, setItems] = useState(initial);
  const router = useRouter();
  const announce = useAnnounce();
  const change = (key: string, values: Partial<Item>) =>
    setItems(items.map((item) => (item.key === key ? { ...item, ...values } : item)));
  const move = (index: number, by: number) => {
    const next = [...items];
    const [item] = next.splice(index, 1);
    next.splice(index + by, 0, item!);
    setItems(next);
  };
  const schema = field === "stages" ? saveStagesSchema : saveOutcomesSchema;
  const choiceKey = field === "stages" ? "kind" : "effect";
  return (
    <ActionForm
      method="PUT"
      path={path}
      read={() => ({ [field]: items.map(({ id, name, choice }) => ({ id, name, [choiceKey]: choice })) })}
      check={(body) => {
        const result = schema.safeParse(body);
        return result.success ? null : (result.error.issues[0]?.message ?? "Check the list");
      }}
      submitLabel="Save"
      onDone={() => {
        announce(done);
        router.refresh();
      }}
    >
      <ol className="grid gap-2">
        {items.map((item, index) => (
          <li key={item.key} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto]">
            <input aria-label={`${noun} ${index + 1} name`} className={inputClass} value={item.name} maxLength={40} onChange={(event) => change(item.key, { name: event.target.value })} />
            <select aria-label={`${choiceLabel} of ${item.name || noun}`} className={cn(inputClass, "max-sm:col-span-2 max-sm:row-start-2")} value={item.choice} disabled={lockChoice && item.id !== null} onChange={(event) => change(item.key, { choice: event.target.value })}>
              {Object.entries(choices).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
            </select>
            <div className="flex">
              <Button look="quiet" className="px-2" aria-label={`Move ${item.name} up`} disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp aria-hidden className="size-4" /></Button>
              <Button look="quiet" className="px-2" aria-label={`Move ${item.name} down`} disabled={index === items.length - 1} onClick={() => move(index, 1)}><ArrowDown aria-hidden className="size-4" /></Button>
              <Button look="quiet" className="px-2" aria-label={`Remove ${item.name}`} onClick={() => setItems(items.filter((other) => other.key !== item.key))}><X aria-hidden className="size-4" /></Button>
            </div>
          </li>
        ))}
      </ol>
      <div>
        <Button look="outline" onClick={() => setItems([...items, { key: crypto.randomUUID(), id: null, name: "", choice: Object.keys(choices)[0]! }])}>Add {noun.toLowerCase()}</Button>
      </div>
    </ActionForm>
  );
}

export function StagesForm({ at, stages }: { at: string; stages: LeadSetup["stages"] }) {
  return (
    <ListEditor
      path={`${at}/lead-setup/stages`}
      field="stages"
      noun="Stage"
      choiceLabel="Type"
      choices={STAGE_KINDS satisfies Record<StageKind, string>}
      lockChoice
      done="Stages saved"
      initial={stages.map((stage) => ({ key: stage.id, id: stage.id, name: stage.name, choice: stage.kind }))}
    />
  );
}

export function OutcomesForm({ at, outcomes }: { at: string; outcomes: LeadSetup["outcomes"] }) {
  return (
    <ListEditor
      path={`${at}/lead-setup/outcomes`}
      field="outcomes"
      noun="Outcome"
      choiceLabel="Effect"
      choices={OUTCOME_EFFECTS satisfies Record<OutcomeEffect, string>}
      done="Outcomes saved"
      initial={outcomes.map((outcome) => ({ key: outcome.id, id: outcome.id, name: outcome.name, choice: outcome.effect }))}
    />
  );
}

export function AssignmentForm({ at, setup }: { at: string; setup: LeadSetup }) {
  const router = useRouter();
  const announce = useAnnounce();
  const { assignment, teams } = setup;
  return (
    <ActionForm
      method="PUT"
      path={`${at}/lead-setup/assignment`}
      schema={saveAssignmentSchema}
      read={(form) => ({
        automatic: form.has("automatic"),
        strategy: text(form, "strategy"),
        teamId: text(form, "teamId") || null,
        maxOpenLeads: text(form, "maxOpenLeads").trim() ? number(form, "maxOpenLeads") : null,
      })}
      submitLabel="Save"
      onDone={() => {
        announce("Assignment saved");
        router.refresh();
      }}
    >
      <div className="grid gap-5 sm:grid-cols-3">
        <Select name="strategy" label="How to share" defaultValue={assignment.strategy} options={[["round_robin", "Take turns"], ["least_busy", "Fewest open leads first"]]} />
        <Select name="teamId" label="Between" defaultValue={assignment.teamId ?? ""} options={[["", "All agents"], ...teams.map((team) => [team.id, team.name] as const)]} />
        <Field name="maxOpenLeads" label="Most open leads each" type="number" min={1} placeholder="No limit" defaultValue={assignment.maxOpenLeads ?? ""} />
      </div>
      <Check name="automatic" label="Assign leads that managers add" hint="Agents always keep the leads they add themselves." defaultChecked={assignment.automatic} />
    </ActionForm>
  );
}

export function BlockNumber({ at, market }: { at: string; market: Market }) {
  return (
    <ActionDialog
      trigger="Block a number"
      title="Block a number"
      description="Nobody can add or import a lead with this number."
      path={`${at}/lead-setup/suppressions`}
      schema={addSuppressionSchema}
      read={(form) => ({ phone: text(form, "phone"), country: text(form, "country"), reason: text(form, "reason") })}
      submitLabel="Block"
      done="Number blocked"
    >
      <div className="grid gap-5 sm:grid-cols-2">
        <Select name="country" label="Phone country" options={Object.entries(MARKETS)} defaultValue={market} />
        <Field name="phone" label="Phone" type="tel" />
      </div>
      <Field name="reason" label="Reason" />
    </ActionDialog>
  );
}

export function UnblockNumber({ at, number: blocked, display }: { at: string; number: string; display: string }) {
  return (
    <ActionDialog
      trigger="Unblock"
      look="quiet"
      danger
      title={`Unblock ${display}?`}
      description="Only do this if the person has asked to be contacted again. It is recorded in the history."
      method="DELETE"
      path={`${at}/lead-setup/suppressions/${encodeURIComponent(blocked)}`}
      read={() => ({})}
      submitLabel="Unblock"
      done="Number unblocked"
    />
  );
}
