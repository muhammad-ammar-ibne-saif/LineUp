import type { Metadata } from "next";
import Link from "next/link";
import { MARKETS, platformRoleCan, TENANT_STATUSES, type Me, type Page, type Plan, type TenantRow } from "@callcenter/contracts";
import { buttonClass, Empty, ListFilters, Pager, PageHeader, Status, Table } from "@/components/ui";
import { CreateTenant } from "@/features/tenant-actions";
import { formatDate } from "@/lib/format";
import { api, listQuery } from "@/lib/server-api";

export const metadata: Metadata = { title: "Call centers" };

export default async function Tenants({ searchParams }: PageProps<"/control/tenants">) {
  const query = await listQuery(searchParams);
  const [me, list, plans] = await Promise.all([
    api<Me>("/me"),
    api<Page<TenantRow>>(`/platform/tenants${query.string}`),
    api<Plan[]>("/platform/plans"),
  ]);
  const canCreate = platformRoleCan(me.platformRole!, "tenants.manage");
  const hasPlan = plans.some((plan) => plan.isActive);
  return (
    <>
      <PageHeader title="Call centers">
        {canCreate && (hasPlan ? <CreateTenant plans={plans} /> : <Link href="/control/plans" className={buttonClass()}>Create a plan first</Link>)}
      </PageHeader>
      <ListFilters search={query.search} status={query.status} statuses={TENANT_STATUSES} label="Search name or address" />
      {list.items.length === 0 ? (
        <Empty title="No call centers here">
          {query.string ? "Nothing matches these filters." : "Add your first customer to send their owner an invitation."}
        </Empty>
      ) : (
        <Table label="Call centers" head={<><th>Name</th><th>Status</th><th className="max-sm:hidden">Market</th><th className="max-sm:hidden">Plan</th><th className="text-right">Seats</th><th className="max-md:hidden">Added</th></>}>
          {list.items.map((tenant) => (
            <tr key={tenant.id} className="hover:bg-canvas">
              <td>
                <Link href={`/control/tenants/${tenant.id}`} className="font-semibold underline-offset-4 hover:underline">{tenant.name}</Link>
                <span className="block text-muted">{tenant.slug}</span>
              </td>
              <td><Status value={tenant.status} /></td>
              <td className="max-sm:hidden">{MARKETS[tenant.market]}</td>
              <td className="max-sm:hidden">{tenant.planName}</td>
              <td className="text-right whitespace-nowrap">{tenant.seatsUsed} of {tenant.seats}</td>
              <td className="whitespace-nowrap text-muted max-md:hidden">{formatDate(tenant.createdAt)}</td>
            </tr>
          ))}
        </Table>
      )}
      <Pager {...list} params={{ search: query.search, status: query.status }} />
    </>
  );
}
