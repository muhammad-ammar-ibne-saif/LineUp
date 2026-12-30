import type { LeadDetail, LeadEventKind, LeadOptions, Workspace } from "@callcenter/contracts";
import { formatMoney } from "@callcenter/contracts";
import { ActionButton } from "@/components/action";
import { Facts, panelClass, Status } from "@/components/ui";
import { cn } from "@/lib/cn";
import { formatDate, formatDateTime } from "@/lib/format";
import { PhoneList } from "./phone-list";
import { EditLead, MoveLead, NoteForm, OutcomeForm, PlanFollowUp, TransferLead } from "./lead-actions";

const MARKS: Partial<Record<LeadEventKind, string>> = { outcome: "bg-ink", note: "bg-ink", stage: "bg-edge", transfer: "bg-edge" };

interface LeadPanelProps {
  at: string;
  workspace: Workspace;
  lead: LeadDetail;
  options: LeadOptions;
  /** Where to go after saving a call, when working through a queue. */
  next?: string;
  heading: "h1" | "h2";
}

/** Everything about one lead: used in the agent's queue and on the lead's own page. */
export function LeadPanel({ at, workspace, lead, options, next, heading: Heading }: LeadPanelProps) {
  const SubHeading = Heading === "h1" ? "h2" : "h3";
  const me = workspace.viewer.membershipId;
  const { timezone } = workspace;
  const canManage = workspace.viewer.permissions.includes("leads.manage");
  const open = lead.stage.kind === "open";
  const blocked = lead.phones.some((phone) => phone.blocked);
  const overdue = lead.followUp !== null && new Date(lead.followUp.dueAt) <= new Date();
  return (
    <article>
      <header className="mb-5 flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          <Heading className="text-xl font-semibold tracking-tight wrap-anywhere">{lead.name}</Heading>
          {lead.company && <p className="mt-1 text-muted">{lead.company}</p>}
        </div>
        {lead.canWork && (
          <div className="flex flex-wrap gap-2">
            <EditLead at={at} lead={lead} options={options} />
            {open && <PlanFollowUp at={at} lead={lead} timeZone={timezone} />}
            {open && !lead.transfer && lead.owner?.id === me && me && <TransferLead at={at} lead={lead} options={options} me={me} />}
          </div>
        )}
      </header>

      <PhoneList at={at} lead={lead} timeZone={timezone} canPermit={canManage} />

      {lead.openCall && (
        <p className="mb-5 rounded-md bg-wait-tint px-4 py-3 text-sm text-wait">
          <strong>You called {lead.openCall.number} at {formatDateTime(lead.openCall.startedAt, timezone)}.</strong> Save how it went.
        </p>
      )}

      {lead.transfer && (
        <div className="mb-5 flex flex-wrap items-center justify-between gap-3 rounded-md bg-wait-tint px-4 py-3 text-sm text-wait">
          <p>
            <strong>{lead.transfer.mine === "received" ? `${lead.transfer.from} wants to hand this to you.` : `Waiting for ${lead.transfer.to} to accept.`}</strong>{" "}
            {lead.transfer.reason}
          </p>
          {lead.transfer.mine === "received" && <TransferAnswer at={at} id={lead.transfer.id} />}
          {lead.transfer.mine === "sent" && <ActionButton path={`${at}/transfers/${lead.transfer.id}/cancel`} done="Transfer taken back">Take back</ActionButton>}
        </div>
      )}

      {lead.followUp && (
        <div className={cn("mb-5 flex flex-wrap items-center justify-between gap-3 rounded-md px-4 py-3 text-sm", overdue ? "bg-stop-tint text-stop" : "border border-line")}>
          <p>
            <strong>{overdue ? "Call back now, planned for" : "Follow up"} {formatDateTime(lead.followUp.dueAt, timezone)}</strong>
            {lead.followUp.note && <span className="block">{lead.followUp.note}</span>}
          </p>
          {lead.canWork && <ActionButton method="DELETE" look="quiet" path={`${at}/leads/${lead.id}/follow-up`} done="Follow-up cancelled">Cancel</ActionButton>}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="grid content-start gap-6">
          {lead.canWork && open && !blocked && (
            <section aria-label="Log a call" className={cn(panelClass, "p-5")}>
              <OutcomeForm key={lead.id} at={at} lead={lead} options={options} timeZone={timezone} next={next} />
            </section>
          )}
          {lead.canWork && !open && <p className={cn(panelClass, "px-5 py-4 text-sm text-muted")}>This lead is closed. Move it to another stage to reopen it.</p>}
          {lead.canWork && open && blocked && <p className="rounded-md bg-stop-tint px-5 py-4 text-sm text-stop">One of these numbers is on the do-not-contact list, so calls cannot be logged. Close this lead as lost.</p>}
          <section aria-label="History">
            <SubHeading className="mb-3 font-semibold">History</SubHeading>
            {lead.canWork && (
              <details className="mb-5">
                <summary className="w-fit py-2 text-sm font-medium underline-offset-4 hover:underline">Add a note without a call</summary>
                <div className="mt-2"><NoteForm key={lead.id} at={at} leadId={lead.id} /></div>
              </details>
            )}
            <ol className="ml-1 border-l border-line">
              {lead.events.map((event) => (
                <li key={event.id} className="relative pb-5 pl-5 text-sm last:pb-0">
                  <span aria-hidden className={cn("absolute top-1.5 -left-1 size-2 rounded-full", MARKS[event.kind] ?? "bg-line")} />
                  <p className="font-medium wrap-anywhere">{event.title}</p>
                  {event.body && <p className="mt-0.5 whitespace-pre-wrap wrap-anywhere">{event.body}</p>}
                  <p className="mt-0.5 text-muted">{event.actor}, <time dateTime={event.createdAt}>{formatDateTime(event.createdAt, timezone)}</time></p>
                </li>
              ))}
            </ol>
          </section>
        </div>
        <div className="grid content-start gap-4">
          {lead.canWork && (
            <div className="grid gap-1.5">
              <span className="text-sm font-medium" aria-hidden>Stage</span>
              <MoveLead at={at} lead={lead} options={options} label="Stage" />
            </div>
          )}
          <Facts
            items={[
              ...(lead.canWork ? [] : [["Stage", lead.stage.name] as [string, string]]),
              ["Agent", lead.owner?.name ?? "Unassigned"],
              ["Email", lead.email ? <a key="email" href={`mailto:${lead.email}`} className="underline underline-offset-4">{lead.email}</a> : "None"],
              ["Deal value", lead.valueMinor === null ? "Not set" : formatMoney(lead.valueMinor, options.currency)],
              ["Source", lead.source ?? "None"],
              ["Added", formatDate(lead.createdAt, timezone)],
            ]}
          />
        </div>
      </div>
    </article>
  );
}

export function TransferAnswer({ at, id }: { at: string; id: string }) {
  return (
    <div className="flex gap-2">
      <ActionButton look="solid" path={`${at}/transfers/${id}/accept`} done="The lead is yours">Accept</ActionButton>
      <ActionButton path={`${at}/transfers/${id}/decline`} done="Transfer declined">Decline</ActionButton>
    </div>
  );
}
