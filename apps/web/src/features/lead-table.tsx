"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { formatMoney, type LeadOptions, type LeadRow } from "@callcenter/contracts";
import { useAnnounce } from "@/components/action";
import { Button, inputClass, Status, Table } from "@/components/ui";
import { RequestFailed, send } from "@/lib/client-api";
import { cn } from "@/lib/cn";
import { formatDate, formatDateTime } from "@/lib/format";

const TONES = { open: "off", won: "go", lost: "stop" } as const;

interface LeadTableProps {
  at: string;
  slug: string;
  leads: LeadRow[];
  options: LeadOptions;
  timeZone: string;
  canAssign: boolean;
}

export function LeadTable({ at, slug, leads, options, timeZone, canAssign }: LeadTableProps) {
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());
  const [pending, setPending] = useState(false);
  const router = useRouter();
  const announce = useAnnounce();
  // Leads that left the page since they were ticked do not count.
  const chosen = leads.filter((lead) => selected.has(lead.id));
  const assignable = leads.filter((lead) => lead.stage.kind === "open");

  function toggle(id: string) {
    const next = new Set(selected);
    if (!next.delete(id)) next.add(id);
    setSelected(next);
  }

  async function assign(form: FormData) {
    const [to, id] = String(form.get("to")).split(":");
    const leadIds = chosen.map((lead) => lead.id);
    setPending(true);
    try {
      const result = await send<{ assigned: number; skipped: number }>("POST", `${at}/leads/assign`, {
        to,
        leadIds,
        ...(to === "member" && { memberId: id }),
        ...(to === "share" && { teamId: id || null }),
      });
      setSelected(new Set());
      announce(
        `${result.assigned} ${result.assigned === 1 ? "lead" : "leads"} updated` +
          (result.skipped > 0 ? `, ${result.skipped} skipped because agents are full or the lead is closed` : ""),
      );
      router.refresh();
    } catch (error) {
      if (!(error instanceof RequestFailed)) throw error;
      announce(error.message);
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      {chosen.length > 0 && (
        <form action={assign} className="sticky top-2 z-10 mb-3 flex flex-wrap items-center gap-3 rounded-md border border-ink bg-panel p-3 text-sm">
          <strong>{chosen.length} selected</strong>
          <select name="to" aria-label="Assign to" className={cn(inputClass, "w-auto min-w-0 flex-1 sm:max-w-72")}>
            <option value="share:">Share out between all agents</option>
            {options.teams.map((team) => <option key={team.id} value={`share:${team.id}`}>Share out in {team.name}</option>)}
            {options.agents.map((agent) => <option key={agent.id} value={`member:${agent.id}`}>{agent.name}, {agent.openLeads} open</option>)}
            <option value="nobody:">Return to unassigned</option>
          </select>
          <Button type="submit" disabled={pending}>Assign</Button>
          <Button look="quiet" onClick={() => setSelected(new Set())}>Clear</Button>
        </form>
      )}
      <Table
        label="Leads"
        head={
          <>
            {canAssign && (
              <th className="w-0">
                <input
                  type="checkbox"
                  aria-label="Select all on this page"
                  className="block size-4 accent-ink"
                  checked={assignable.length > 0 && chosen.length === assignable.length}
                  onChange={(event) => setSelected(new Set(event.target.checked ? assignable.map((lead) => lead.id) : []))}
                />
              </th>
            )}
            <th>Lead</th>
            <th>Stage</th>
            <th className="max-sm:hidden">Agent</th>
            <th className="max-lg:hidden">Next follow-up</th>
            <th className="text-right max-md:hidden">Value</th>
            <th className="max-xl:hidden">Added</th>
          </>
        }
      >
        {leads.map((lead) => (
          <tr key={lead.id} className="hover:bg-canvas">
            {canAssign && (
              <td>
                <input type="checkbox" aria-label={`Select ${lead.name}`} className="block size-4 accent-ink" disabled={lead.stage.kind !== "open"} checked={selected.has(lead.id)} onChange={() => toggle(lead.id)} />
              </td>
            )}
            <td>
              <Link href={`/w/${slug}/leads/${lead.id}`} className="font-semibold underline-offset-4 hover:underline">{lead.name}</Link>
              <span className="block text-muted">{lead.phone}{lead.company && <span className="max-sm:hidden">, {lead.company}</span>}</span>
            </td>
            <td><Status value={lead.stage.name} tone={TONES[lead.stage.kind]} /></td>
            <td className="max-sm:hidden">{lead.owner?.name ?? <Status value="Unassigned" tone="wait" />}</td>
            <td className="whitespace-nowrap text-muted max-lg:hidden">{lead.followUpAt && formatDateTime(lead.followUpAt, timeZone)}</td>
            <td className="text-right max-md:hidden">{lead.valueMinor !== null && formatMoney(lead.valueMinor, options.currency)}</td>
            <td className="whitespace-nowrap text-muted max-xl:hidden">{formatDate(lead.createdAt, timeZone)}</td>
          </tr>
        ))}
      </Table>
    </>
  );
}
