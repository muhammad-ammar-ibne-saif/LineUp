"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Phone } from "lucide-react";
import {
  CALL_KINDS,
  CALL_REASONS,
  PERMISSION_BASES,
  PERMISSION_BASIS_KEYS,
  permissionCounts,
  recordPermissionSchema,
  REGISTRIES,
  setPlaceSchema,
  withdrawPermissionSchema,
  type CallCheck,
  type LeadDetail,
  type PhoneStatus,
} from "@callcenter/contracts";
import { ActionDialog, useAnnounce } from "@/components/action";
import { Field, Select, text, TextArea } from "@/components/form";
import { Button, panelClass, Status } from "@/components/ui";
import { RequestFailed, send } from "@/lib/client-api";
import { cn } from "@/lib/cn";
import { formatDate, formatDateTime } from "@/lib/format";
import { timezoneOptions } from "./tenant-actions";

interface PhoneListProps {
  at: string;
  lead: LeadDetail;
  timeZone: string;
  canPermit: boolean;
}

/** Every number with a clear answer: call now, or exactly why not. */
export function PhoneList({ at, lead, timeZone, canPermit }: PhoneListProps) {
  const open = lead.stage.kind === "open";
  return (
    <ul className={cn(panelClass, "mb-5 divide-y divide-line")}>
      {lead.phones.map((phone) => (
        <li key={phone.number} className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3 px-5 py-4">
          <div className="min-w-0">
            <p className={cn("text-lg font-semibold", phone.blocked && "font-normal text-muted line-through")}>{phone.display}</p>
            <PhoneNote phone={phone} timeZone={timeZone} />
          </div>
          {lead.canWork && open && (
            <div className="flex flex-wrap items-center gap-2">
              {phone.check.reasons.includes("place_unknown") || lead.timeZone ? <SetPlace at={at} lead={lead} /> : null}
              {phone.permission ? (
                <Withdraw at={at} leadId={lead.id} phone={phone} />
              ) : (
                canPermit && phone.market && !phone.blocked && <Permit at={at} leadId={lead.id} phone={phone} />
              )}
              <CallButton at={at} leadId={lead.id} phone={phone} />
            </div>
          )}
        </li>
      ))}
    </ul>
  );
}

function PhoneNote({ phone, timeZone }: { phone: PhoneStatus; timeZone: string }) {
  const { check, permission } = phone;
  return (
    <div className="mt-1 grid gap-1 text-sm">
      {check.reasons.length > 0 ? (
        <ul className="grid gap-0.5 font-medium text-stop">
          {check.reasons.map((reason) => <li key={reason}>{CALL_REASONS[reason]}</li>)}
        </ul>
      ) : (
        <p className="font-medium text-go">You can call now</p>
      )}
      {check.nextAllowedAt && <p>Opens {formatDateTime(check.nextAllowedAt, timeZone)}</p>}
      <p className="text-muted">
        {check.zones.length > 0 && <LocalTimes zones={check.zones} />}
        {permission && ` ${PERMISSION_BASES[permission.basis]!.label}, ${formatDate(permission.givenOn)}.`}
      </p>
    </div>
  );
}

/** Drawn in the browser as well, where the minute may differ, so React is told not to compare. */
function LocalTimes({ zones }: { zones: string[] }) {
  const clock = (zone: string) =>
    new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", weekday: "short", timeZone: zone }).format(new Date());
  const city = (zone: string) => zone.split("/").at(-1)!.replaceAll("_", " ");
  return (
    <span suppressHydrationWarning>
      {zones.length > 1 ? "Could be " : "Local time "}
      {zones.map((zone) => `${clock(zone)} (${city(zone)})`).join(" or ")}.
    </span>
  );
}

function CallButton({ at, leadId, phone }: { at: string; leadId: string; phone: PhoneStatus }) {
  const [pending, setPending] = useState(false);
  const router = useRouter();
  const announce = useAnnounce();
  async function call() {
    setPending(true);
    try {
      // Checked again now: the page may be minutes old.
      const check = await send<CallCheck>("POST", `${at}/leads/${leadId}/calls`, { number: phone.number });
      if (check.allowed) {
        announce("Call recorded. Save the outcome when you finish");
        window.location.href = `tel:${phone.number}`;
      } else {
        announce(CALL_REASONS[check.reasons[0]!]);
      }
    } catch (error) {
      if (!(error instanceof RequestFailed)) throw error;
      announce(error.message);
    } finally {
      setPending(false);
      router.refresh();
    }
  }
  return (
    <Button onClick={call} disabled={pending || !phone.check.allowed} aria-busy={pending} aria-label={`Call ${phone.display}`}>
      <Phone aria-hidden className="size-4" />
      Call
    </Button>
  );
}

function Permit({ at, leadId, phone }: { at: string; leadId: string; phone: PhoneStatus }) {
  const market = phone.market!;
  return (
    <ActionDialog
      trigger="Record permission"
      title="Record permission to call"
      description={`Use this only with proof you can show later. It allows calls even if the number is on the ${REGISTRIES[market]}.`}
      path={`${at}/leads/${leadId}/permissions`}
      schema={recordPermissionSchema}
      read={(form) => ({
        number: phone.number,
        kind: text(form, "kind"),
        basis: text(form, "basis"),
        givenOn: text(form, "givenOn"),
        evidence: text(form, "evidence"),
      })}
      submitLabel="Record"
      done="Permission recorded"
    >
      <Select
        name="basis"
        label="Reason"
        options={PERMISSION_BASIS_KEYS.filter((basis) => permissionCounts(basis, "live", market)).map((basis) => {
          const { label, months } = PERMISSION_BASES[basis]!;
          const lasts = months[market];
          return [basis, typeof lasts === "number" ? `${label}, counts for ${lasts} months` : label] as const;
        })}
      />
      <div className="grid gap-5 sm:grid-cols-2">
        <Select name="kind" label="For" options={Object.entries(CALL_KINDS)} />
        <Field name="givenOn" label="Given on" type="date" />
      </div>
      <TextArea name="evidence" label="Proof" hint="Where the form, recording or order can be found" />
    </ActionDialog>
  );
}

function Withdraw({ at, leadId, phone }: { at: string; leadId: string; phone: PhoneStatus }) {
  return (
    <ActionDialog
      trigger="Withdraw permission"
      look="quiet"
      danger
      title="Withdraw permission to call?"
      description="Use this when they take their consent back. If they want no contact at all, save the outcome Do not call instead."
      path={`${at}/leads/${leadId}/permissions/withdraw`}
      schema={withdrawPermissionSchema}
      read={(form) => ({ number: phone.number, evidence: text(form, "evidence") })}
      submitLabel="Withdraw"
      done="Permission withdrawn"
    >
      <Field name="evidence" label="How did they tell you?" />
    </ActionDialog>
  );
}

function SetPlace({ at, lead }: { at: string; lead: LeadDetail }) {
  return (
    <ActionDialog
      trigger="Set location"
      title="Where are they?"
      description="Calls then also follow the hours there. The area code's own hours still apply."
      method="PUT"
      path={`${at}/leads/${lead.id}/place`}
      schema={setPlaceSchema}
      read={(form) => ({ timeZone: text(form, "timeZone") || null })}
      submitLabel="Save"
      done="Location saved"
    >
      <Select name="timeZone" label="Timezone" options={[["", "Use the area code only"], ...timezoneOptions]} defaultValue={lead.timeZone ?? ""} />
    </ActionDialog>
  );
}
