import type { Metadata } from "next";
import { formatMoney, type WorkspaceBilling } from "@callcenter/contracts";
import { Empty, Facts, PageHeader, Section, Status, Table } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Billing" };

export default async function Billing({ params }: PageProps<"/w/[slug]/billing">) {
  const { slug } = await params;
  const data = await api<WorkspaceBilling>(`/workspaces/${encodeURIComponent(slug)}/billing`);
  return (
    <>
      <PageHeader title="Billing" note="To change your plan or seats, contact the platform team." />
      <div className="grid gap-x-10 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Section title="Invoices">
          {data.invoices.length === 0 ? (
            <Empty title="No invoices yet" />
          ) : (
            <Table label="Invoices" head={<><th>Number</th><th>Status</th><th className="text-right">Total</th><th className="text-right">Due</th><th className="max-sm:hidden">Pay by</th></>}>
              {data.invoices.map((invoice) => (
                <tr key={invoice.id}>
                  <td className="font-semibold whitespace-nowrap">{invoice.number}</td>
                  <td><Status value={invoice.overdue ? "overdue" : invoice.status} /></td>
                  <td className="text-right">{formatMoney(invoice.totalMinor, invoice.currency)}</td>
                  <td className="text-right">{invoice.status === "issued" ? formatMoney(invoice.totalMinor - invoice.paidMinor, invoice.currency) : ""}</td>
                  <td className="whitespace-nowrap text-muted max-sm:hidden">{invoice.dueAt && formatDate(invoice.dueAt)}</td>
                </tr>
              ))}
            </Table>
          )}
        </Section>
        <Section title="Subscription">
          <Facts
            items={[
              ["Plan", data.planName],
              ["Seats", data.seats],
              ["Monthly total", formatMoney(data.monthlyMinor, data.currency)],
              ["Call credit", formatMoney(data.creditMinor, data.currency)],
            ]}
          />
        </Section>
      </div>
    </>
  );
}
