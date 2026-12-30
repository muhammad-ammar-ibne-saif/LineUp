import type { Metadata } from "next";
import Link from "next/link";
import { formatMoney, type CallingStop, type PlatformOverview } from "@callcenter/contracts";
import { Empty, PageHeader, panelClass, Section, Status } from "@/components/ui";
import { cn } from "@/lib/cn";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Overview" };

export default async function Overview() {
  const [data, { stop }] = await Promise.all([
    api<PlatformOverview>("/platform/overview"),
    api<{ stop: CallingStop | null }>("/platform/calling"),
  ]);
  const board = [
    ["active", data.tenants.active, "bg-go"],
    ["pending", data.tenants.pending, "bg-wait"],
    ["suspended", data.tenants.suspended, "bg-stop"],
    ["closed", data.tenants.closed, "bg-edge"],
  ] as const;
  return (
    <>
      <PageHeader title="Overview" />
      {stop && (
        <Link href="/control/calling" className="mb-8 block rounded-md bg-stop-tint px-4 py-3 text-sm text-stop">
          <strong>All calling is stopped.</strong> {stop.reason}
        </Link>
      )}
      <section aria-label="Call centers by status" className={cn(panelClass, "mb-10 grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x")}>
        {board.map(([status, value, bar]) => (
          <Link key={status} href={`/control/tenants?status=${status}`} className="relative px-5 pt-6 pb-5 hover:bg-canvas">
            <span aria-hidden className={cn("absolute inset-x-0 top-0 h-1", value > 0 ? bar : "bg-line")} />
            <span className="block text-figure font-semibold tracking-tight">{value}</span>
            <span className="mt-1 block text-sm text-muted first-letter:uppercase">{status}</span>
          </Link>
        ))}
      </section>
      <div className="grid gap-x-10 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Section title="Needs your attention">
          {data.attention.length === 0 ? (
            <Empty title="All clear">No approvals are waiting and no invoice is overdue.</Empty>
          ) : (
            <ul className={cn(panelClass, "divide-y divide-line")}>
              {data.attention.map((item) => (
                <li key={`${item.tenantId}-${item.reason}`}>
                  <Link href={`/control/tenants/${item.tenantId}`} className="flex items-center justify-between gap-4 px-4 py-3 text-sm hover:bg-canvas">
                    <span className="font-medium">{item.name}</span>
                    <Status value={item.reason} tone={item.reason === "Overdue invoice" ? "stop" : "wait"} />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <Section title="Money and seats">
          <dl className={cn(panelClass, "divide-y divide-line text-sm")}>
            <Row label="Seats in use">{data.seatsUsed} of {data.seatsSold}</Row>
            {data.recurring.map((item) => (
              <Row key={item.currency} label={`Monthly, ${item.currency}`}>{formatMoney(item.amountMinor, item.currency)}</Row>
            ))}
            {data.outstanding.map((item) => (
              <Row key={item.currency} label={`Unpaid, ${item.currency}`}>
                {formatMoney(item.amountMinor, item.currency)}
                {item.overdueMinor > 0 && <span className="block text-stop">{formatMoney(item.overdueMinor, item.currency)} overdue</span>}
              </Row>
            ))}
          </dl>
        </Section>
      </div>
    </>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex justify-between gap-4 px-4 py-3">
      <dt className="text-muted">{label}</dt>
      <dd className="text-right font-semibold">{children}</dd>
    </div>
  );
}
