import type { Metadata } from "next";
import type { AuditRow, Page, Workspace } from "@callcenter/contracts";
import { ListFilters, Pager, PageHeader } from "@/components/ui";
import { AuditTable } from "@/features/audit-table";
import { api, listQuery } from "@/lib/server-api";

export const metadata: Metadata = { title: "History" };

export default async function WorkspaceAudit({ params, searchParams }: PageProps<"/w/[slug]/audit">) {
  const [{ slug }, query] = await Promise.all([params, listQuery(searchParams)]);
  const at = `/workspaces/${encodeURIComponent(slug)}`;
  const [workspace, list] = await Promise.all([api<Workspace>(at), api<Page<AuditRow>>(`${at}/audit${query.string}`)]);
  return (
    <>
      <PageHeader title="History" note="Every sensitive action in this workspace. It cannot be edited." />
      <ListFilters search={query.search} status="" label="Search person or target" />
      <AuditTable rows={list.items} timeZone={workspace.timezone} />
      <Pager {...list} params={{ search: query.search }} />
    </>
  );
}
