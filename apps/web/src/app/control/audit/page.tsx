import type { Metadata } from "next";
import type { AuditRow, Page } from "@callcenter/contracts";
import { ListFilters, Pager, PageHeader } from "@/components/ui";
import { AuditTable } from "@/features/audit-table";
import { api, listQuery } from "@/lib/server-api";

export const metadata: Metadata = { title: "History" };

export default async function Audit({ searchParams }: PageProps<"/control/audit">) {
  const query = await listQuery(searchParams);
  const list = await api<Page<AuditRow>>(`/platform/audit${query.string}`);
  return (
    <>
      <PageHeader title="History" note="Every sensitive action, across all call centers. It cannot be edited." />
      <ListFilters search={query.search} status="" label="Search person or target" />
      <AuditTable rows={list.items} showTenant />
      <Pager {...list} params={{ search: query.search }} />
    </>
  );
}
