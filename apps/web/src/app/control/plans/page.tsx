import type { Metadata } from "next";
import { FEATURES, formatMoney, platformRoleCan, type Me, type Plan } from "@callcenter/contracts";
import { Empty, PageHeader, Status, Table } from "@/components/ui";
import { SavePlan } from "@/features/save-plan";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Plans" };

export default async function Plans() {
  const [me, plans] = await Promise.all([api<Me>("/me"), api<Plan[]>("/platform/plans")]);
  const canBill = platformRoleCan(me.platformRole!, "billing.manage");
  return (
    <>
      <PageHeader title="Plans">{canBill && <SavePlan />}</PageHeader>
      {plans.length === 0 ? (
        <Empty title="No plans yet">A plan sets the price, the seat limit and the features a call center gets.</Empty>
      ) : (
        <Table label="Plans" head={<><th>Plan</th><th className="text-right">Monthly</th><th className="text-right">Per seat</th><th className="text-right max-sm:hidden">Used by</th><th className="max-md:hidden">Features</th><th><span className="sr-only">Edit</span></th></>}>
          {plans.map((plan) => (
            <tr key={plan.id}>
              <td><span className="font-semibold">{plan.name}</span> {!plan.isActive && <Status value="retired" />}<span className="block text-muted">Up to {plan.maxSeats} seats</span></td>
              <td className="text-right">{formatMoney(plan.baseMinor, plan.currency)}</td>
              <td className="text-right">{formatMoney(plan.seatMinor, plan.currency)}</td>
              <td className="text-right max-sm:hidden">{plan.tenantCount}</td>
              <td className="text-muted max-md:hidden">{plan.features.map((key) => FEATURES[key]).join(", ") || "None"}</td>
              <td className="text-right">{canBill && <SavePlan plan={plan} />}</td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
