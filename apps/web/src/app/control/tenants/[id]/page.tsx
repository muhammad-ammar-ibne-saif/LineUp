import type { Metadata } from "next";
import Link from "next/link";
import {
  FEATURES,
  formatMoney,
  MARKETS,
  platformRoleCan,
  TENANT_TRANSITIONS,
  type Me,
  type Plan,
  type TenantDetail,
} from "@callcenter/contracts";
import { ActionButton } from "@/components/action";
import { TimeLeft } from "@/components/shell-controls";
import { buttonClass, Facts, PageHeader, Section, Status, Table } from "@/components/ui";
import { CreateInvoice } from "@/features/invoice-actions";
import { StopCalling } from "@/features/call-rule-forms";
import { AdjustCredit, ChangeFeature, ChangeStatus, ChangeSubscription, StartSupport } from "@/features/tenant-actions";
import { formatDate } from "@/lib/format";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Call center" };

export default async function Tenant({ params }: PageProps<"/control/tenants/[id]">) {
  const { id } = await params;
  const [me, tenant, plans] = await Promise.all([
    api<Me>("/me"),
    api<TenantDetail>(`/platform/tenants/${encodeURIComponent(id)}`),
    api<Plan[]>("/platform/plans"),
  ]);
  const role = me.platformRole!;
  const open = tenant.status !== "closed";
  const canManage = platformRoleCan(role, "tenants.manage");
  const canBill = platformRoleCan(role, "billing.manage") && open;
  const money = (minor: number) => formatMoney(minor, tenant.currency);

  return (
    <>
      <PageHeader title={tenant.name} note={<span className="flex items-center gap-2"><Status value={tenant.status} /> {tenant.slug}</span>}>
        {platformRoleCan(role, "support.access") && open && <StartSupport tenantId={tenant.id} />}
        {canManage && open && !tenant.callingStop && (
          <StopCalling path={`/platform/tenants/${tenant.id}/calling-stop`} title={`Stop calling at ${tenant.name}?`} text="Every new call is refused at once. The call center cannot lift this." />
        )}
        {canManage && TENANT_TRANSITIONS[tenant.status].toReversed().map((to) => to !== "pending" && <ChangeStatus key={to} tenantId={tenant.id} to={to} />)}
      </PageHeader>

      {tenant.callingStop && (
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3 rounded-md bg-stop-tint px-4 py-3 text-sm text-stop">
          <p><strong>Calling is stopped.</strong> {tenant.callingStop.reason} ({tenant.callingStop.startedBy})</p>
          {canManage && <ActionButton method="DELETE" path={`/platform/tenants/${tenant.id}/calling-stop`} done="Calling is allowed again">Allow calling</ActionButton>}
        </div>
      )}

      {tenant.support && (
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3 rounded-md bg-wait-tint px-4 py-3 text-sm text-wait">
          <p><strong>{tenant.support.adminName}</strong> has support access: {tenant.support.reason}. <TimeLeft until={tenant.support.expiresAt} /></p>
          <div className="flex gap-2">
            <Link href={`/w/${tenant.slug}`} className={buttonClass("quiet")}>Open workspace</Link>
            <ActionButton path={`/platform/tenants/${tenant.id}/support/end`} done="Support access ended">End access</ActionButton>
          </div>
        </div>
      )}

      <div className="grid gap-x-8 lg:grid-cols-2">
        <Section title="Subscription" action={canBill && <ChangeSubscription tenant={tenant} plans={plans} />}>
          <Facts
            items={[
              ["Plan", tenant.planName],
              ["Seats in use", `${tenant.seatsUsed} of ${tenant.seats}`],
              ["Monthly total", money(tenant.baseMinor + tenant.seatMinor * tenant.seats)],
            ]}
          />
        </Section>
        <Section title="Billing" action={canBill && <div className="flex gap-2"><AdjustCredit tenant={tenant} /><CreateInvoice tenant={tenant} /></div>}>
          <Facts
            items={[
              ["Call credit", money(tenant.creditMinor)],
              ["Invoices", <Link key="invoices" className="underline underline-offset-4" href={`/control/invoices?search=${encodeURIComponent(tenant.name)}`}>View invoices</Link>],
            ]}
          />
        </Section>
        <Section
          title="Owner"
          action={canManage && open && tenant.owner?.state === "invited" && (
            <ActionButton path={`/platform/tenants/${tenant.id}/owner-invitation`} done="A new invitation was issued">Resend invitation</ActionButton>
          )}
        >
          <Facts
            items={tenant.owner
              ? [["Name", tenant.owner.name], ["Email", tenant.owner.email], ["Status", <Status key="state" value={tenant.owner.state} />]]
              : [["Owner", "None"]]}
          />
        </Section>
        <Section title="Location">
          <Facts items={[["Main market", MARKETS[tenant.market]], ["Timezone", tenant.timezone.replaceAll("_", " ")], ["Added", formatDate(tenant.createdAt)]]} />
        </Section>
      </div>

      <Section title="Features" note="Exceptions here win over the plan.">
        <Table label="Features" head={<><th>Feature</th><th className="max-sm:hidden">Plan</th><th>This call center</th><th><span className="sr-only">Change</span></th></>}>
          {tenant.features.map((feature) => {
            const enabled = feature.override ?? feature.inPlan;
            return (
              <tr key={feature.key}>
                <td className="font-medium">{FEATURES[feature.key]}</td>
                <td className="text-muted max-sm:hidden">{feature.inPlan ? "Included" : "Not included"}</td>
                <td><Status value={enabled ? "on" : "off"} />{feature.override !== null && <span className="ml-2 text-muted">Exception</span>}</td>
                <td className="text-right">{canManage && open && <ChangeFeature tenantId={tenant.id} feature={feature} />}</td>
              </tr>
            );
          })}
        </Table>
      </Section>
    </>
  );
}
