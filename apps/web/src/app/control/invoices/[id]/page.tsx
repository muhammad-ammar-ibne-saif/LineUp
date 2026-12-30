import type { Metadata } from "next";
import Link from "next/link";
import { formatMoney, PAYMENT_METHODS, platformRoleCan, type InvoiceDetail, type Me } from "@callcenter/contracts";
import { Empty, Facts, PageHeader, Section, Status, Table } from "@/components/ui";
import { IssueInvoice, RecordPayment, VoidInvoice } from "@/features/invoice-actions";
import { formatDate } from "@/lib/format";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Invoice" };

export default async function Invoice({ params }: PageProps<"/control/invoices/[id]">) {
  const { id } = await params;
  const [me, invoice] = await Promise.all([api<Me>("/me"), api<InvoiceDetail>(`/platform/invoices/${encodeURIComponent(id)}`)]);
  const canBill = platformRoleCan(me.platformRole!, "billing.manage");
  const money = (minor: number) => formatMoney(minor, invoice.currency);
  const live = invoice.status === "draft" || invoice.status === "issued";
  return (
    <>
      <PageHeader
        title={invoice.number}
        note={<span className="flex items-center gap-2"><Status value={invoice.overdue ? "overdue" : invoice.status} /><Link href={`/control/tenants/${invoice.tenantId}`} className="underline underline-offset-4">{invoice.tenantName}</Link></span>}
      >
        {canBill && live && invoice.paidMinor === 0 && <VoidInvoice id={invoice.id} />}
        {canBill && invoice.status === "draft" && <IssueInvoice id={invoice.id} />}
        {canBill && invoice.status === "issued" && <RecordPayment invoice={invoice} />}
      </PageHeader>
      <div className="grid gap-x-8 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <div>
          <Section title="Items">
            <Table label="Items" head={<><th>Item</th><th className="text-right">Quantity</th><th className="text-right">Each</th><th className="text-right">Amount</th></>}>
              {invoice.lines.map((line) => (
                <tr key={line.id}>
                  <td>{line.description}</td>
                  <td className="text-right">{line.quantity}</td>
                  <td className="text-right">{money(line.unitMinor)}</td>
                  <td className="text-right font-medium">{money(line.quantity * line.unitMinor)}</td>
                </tr>
              ))}
            </Table>
          </Section>
          <Section title="Payments">
            {invoice.payments.length === 0 ? (
              <Empty title="No payments yet" />
            ) : (
              <Table label="Payments" head={<><th>Received</th><th>Method</th><th>Reference</th><th className="text-right">Amount</th></>}>
                {invoice.payments.map((payment) => (
                  <tr key={payment.id}>
                    <td className="whitespace-nowrap">{formatDate(payment.receivedAt)}</td>
                    <td>{PAYMENT_METHODS[payment.method]}</td>
                    <td className="wrap-anywhere">{payment.reference}</td>
                    <td className="text-right font-medium">{money(payment.amountMinor)}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Section>
        </div>
        <Section title="Summary">
          <Facts
            items={[
              ["Period", `${formatDate(invoice.periodStart)} to ${formatDate(invoice.periodEnd)}`],
              ["Issued", invoice.issuedAt ? formatDate(invoice.issuedAt) : "Not yet"],
              ["Pay by", invoice.dueAt ? formatDate(invoice.dueAt) : "Set when issued"],
              ["Total", money(invoice.totalMinor)],
              ["Paid", money(invoice.paidMinor)],
              ["Due", money(invoice.status === "void" ? 0 : invoice.totalMinor - invoice.paidMinor)],
            ]}
          />
        </Section>
      </div>
    </>
  );
}
