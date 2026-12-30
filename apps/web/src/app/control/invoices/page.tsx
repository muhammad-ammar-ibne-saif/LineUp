import type { Metadata } from "next";
import Link from "next/link";
import { formatMoney, INVOICE_STATUSES, type InvoiceRow, type Page } from "@callcenter/contracts";
import { Empty, ListFilters, Pager, PageHeader, Status, Table } from "@/components/ui";
import { formatDate } from "@/lib/format";
import { api, listQuery } from "@/lib/server-api";

export const metadata: Metadata = { title: "Invoices" };

export default async function Invoices({ searchParams }: PageProps<"/control/invoices">) {
  const query = await listQuery(searchParams);
  const list = await api<Page<InvoiceRow>>(`/platform/invoices${query.string}`);
  return (
    <>
      <PageHeader title="Invoices" note="Draft an invoice from a call center's page." />
      <ListFilters search={query.search} status={query.status} statuses={[...INVOICE_STATUSES, "overdue"]} label="Search number or name" />
      {list.items.length === 0 ? (
        <Empty title="No invoices here" />
      ) : (
        <Table label="Invoices" head={<><th>Number</th><th>Call center</th><th>Status</th><th className="text-right">Total</th><th className="text-right max-sm:hidden">Due</th><th className="max-sm:hidden">Pay by</th></>}>
          {list.items.map((invoice) => (
            <tr key={invoice.id} className="hover:bg-canvas">
              <td><Link href={`/control/invoices/${invoice.id}`} className="font-semibold whitespace-nowrap underline-offset-4 hover:underline">{invoice.number}</Link></td>
              <td>{invoice.tenantName}</td>
              <td><Status value={invoice.overdue ? "overdue" : invoice.status} /></td>
              <td className="text-right">{formatMoney(invoice.totalMinor, invoice.currency)}</td>
              <td className="text-right max-sm:hidden">{invoice.status === "issued" ? formatMoney(invoice.totalMinor - invoice.paidMinor, invoice.currency) : ""}</td>
              <td className="whitespace-nowrap text-muted max-sm:hidden">{invoice.dueAt && formatDate(invoice.dueAt)}</td>
            </tr>
          ))}
        </Table>
      )}
      <Pager {...list} params={{ search: query.search, status: query.status }} />
    </>
  );
}
