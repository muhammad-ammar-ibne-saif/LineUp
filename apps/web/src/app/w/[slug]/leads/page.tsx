import type { Metadata } from "next";
import Link from "next/link";
import type { LeadOptions, LeadRow, Page, Workspace } from "@callcenter/contracts";
import { Button, buttonClass, Empty, inputClass, PageHeader, Pager } from "@/components/ui";
import { AddLead } from "@/features/lead-actions";
import { LeadTable } from "@/features/lead-table";
import { cn } from "@/lib/cn";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Leads" };

const FILTERS = ["search", "stage", "owner", "source", "page"] as const;

export default async function Leads({ params, searchParams }: PageProps<"/w/[slug]/leads">) {
  const [{ slug }, raw] = await Promise.all([params, searchParams]);
  const filters = Object.fromEntries(
    FILTERS.map((key) => [key, typeof raw[key] === "string" ? raw[key].trim() : ""]),
  ) as Record<(typeof FILTERS)[number], string>;
  const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value)).toString();
  const at = `/workspaces/${encodeURIComponent(slug)}`;
  const [workspace, options, list] = await Promise.all([
    api<Workspace>(at),
    api<LeadOptions>(`${at}/lead-options`),
    api<Page<LeadRow>>(`${at}/leads?${query}`),
  ]);
  const { permissions } = workspace.viewer;
  const { page: _page, ...kept } = filters;
  const filtered = Object.values(kept).some(Boolean);
  const seesOthers = permissions.includes("leads.read_all") || permissions.includes("leads.read_team");
  const select = cn(inputClass, "sm:w-auto sm:max-w-48");
  return (
    <>
      <PageHeader title="Leads" note={`${list.total.toLocaleString("en")} ${filtered ? "matching" : "in total"}`}>
        {permissions.includes("leads.import") && <Link href={`/w/${slug}/imports`} className={buttonClass("outline")}>Import</Link>}
        {permissions.includes("leads.work") && <AddLead at={at} slug={slug} options={options} market={workspace.market} />}
      </PageHeader>
      <form role="search" className="mb-4 grid grid-cols-2 gap-2 sm:flex sm:flex-wrap">
        <input type="search" name="search" defaultValue={filters.search} aria-label="Search leads" placeholder="Name, company, email or phone" className={cn(inputClass, "col-span-2 sm:w-72")} />
        <select name="stage" aria-label="Stage" defaultValue={filters.stage} className={select}>
          <option value="">Any stage</option>
          {options.stages.map((stage) => <option key={stage.id} value={stage.id}>{stage.name}</option>)}
        </select>
        {seesOthers && (
          <select name="owner" aria-label="Agent" defaultValue={filters.owner} className={select}>
            <option value="">Any agent</option>
            <option value="none">Unassigned</option>
            {options.agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}
          </select>
        )}
        <select name="source" aria-label="Source" defaultValue={filters.source} className={select}>
          <option value="">Any source</option>
          {options.sources.map((source) => <option key={source.id} value={source.id}>{source.name}</option>)}
        </select>
        <Button type="submit" look="outline" className="sm:min-h-10">Filter</Button>
        {filtered && <Link href={`/w/${slug}/leads`} className={buttonClass("quiet", "sm:min-h-10")}>Clear</Link>}
      </form>
      {list.items.length === 0 ? (
        <Empty title={filtered ? "No lead matches" : "No leads yet"}>
          {filtered ? "Try fewer filters." : permissions.includes("leads.import") ? "Import a spreadsheet or add your first lead." : "Leads appear here when they are assigned to you."}
        </Empty>
      ) : (
        <LeadTable at={at} slug={slug} leads={list.items} options={options} timeZone={workspace.timezone} canAssign={permissions.includes("leads.manage")} />
      )}
      <Pager {...list} params={kept} />
    </>
  );
}
