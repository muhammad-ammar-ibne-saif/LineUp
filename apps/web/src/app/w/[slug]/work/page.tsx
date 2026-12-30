import type { Metadata } from "next";
import Link from "next/link";
import type { LeadDetail, LeadOptions, QueueReason, WorkQueue, Workspace } from "@callcenter/contracts";
import { Empty, panelClass, Status } from "@/components/ui";
import { KeepLead } from "@/features/keep-lead";
import { LeadPanel, TransferAnswer } from "@/features/lead-panel";
import { cn } from "@/lib/cn";
import { formatDateTime } from "@/lib/format";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Work" };

const GROUPS: [QueueReason, string][] = [
  ["due", "Call back now"],
  ["new", "New"],
  ["open", "Nothing planned"],
  ["later", "Planned"],
];

export default async function Work({ params, searchParams }: PageProps<"/w/[slug]/work">) {
  const [{ slug }, { lead: wanted }] = await Promise.all([params, searchParams]);
  const at = `/workspaces/${encodeURIComponent(slug)}`;
  const [workspace, options, queue] = await Promise.all([
    api<Workspace>(at),
    api<LeadOptions>(`${at}/lead-options`),
    api<WorkQueue>(`${at}/work`),
  ]);
  // Only leads in this queue, so an old address falls back to the next lead.
  const picked = queue.leads.find((lead) => lead.id === wanted);
  const current = picked ?? queue.leads[0];
  const lead = current ? await api<LeadDetail>(`${at}/leads/${current.id}`) : null;
  const total = GROUPS.reduce((sum, [reason]) => sum + queue.counts[reason], 0);

  return (
    <div className="grid gap-8 lg:grid-cols-[17rem_minmax(0,1fr)]">
      <div className={cn(picked && "max-lg:hidden")}>
        <h1 className="mb-1 text-xl font-semibold tracking-tight">Work</h1>
        <p className="mb-5 text-sm text-muted">{total} open {total === 1 ? "lead" : "leads"}</p>
        {queue.received.length > 0 && (
          <section aria-label="Handed to you" className="mb-6 grid gap-2">
            {queue.received.map((transfer) => (
              <div key={transfer.id} className="rounded-md bg-wait-tint p-3 text-sm text-wait">
                <p><strong>{transfer.from}</strong> offers you <Link href={`/w/${slug}/leads/${transfer.leadId}`} className="font-semibold underline underline-offset-4">{transfer.leadName}</Link></p>
                <p className="mt-1 mb-3">{transfer.reason}</p>
                <TransferAnswer at={at} id={transfer.id} />
              </div>
            ))}
          </section>
        )}
        <nav aria-label="Your leads" className="grid gap-5">
          {GROUPS.map(([reason, title]) => {
            const leads = queue.leads.filter((item) => item.reason === reason);
            if (leads.length === 0) return null;
            return (
              <section key={reason}>
                <h2 className="mb-1.5 flex items-center justify-between text-sm font-semibold">
                  {title}
                  <Status value={String(queue.counts[reason])} tone={reason === "due" ? "stop" : "off"} />
                </h2>
                <ul className={cn(panelClass, "divide-y divide-line overflow-hidden")}>
                  {leads.map((item) => (
                    <li key={item.id}>
                      <Link
                        href={`/w/${slug}/work?lead=${item.id}`}
                        aria-current={item.id === current?.id ? "true" : undefined}
                        className="block border-l-4 border-transparent px-3 py-2.5 text-sm hover:bg-canvas aria-[current]:border-ink aria-[current]:bg-canvas"
                      >
                        <span className="block truncate font-medium">{item.name}</span>
                        <span className="block truncate text-muted">
                          {item.followUpAt ? formatDateTime(item.followUpAt, workspace.timezone) : (item.company ?? item.phone)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </nav>
      </div>
      <div className={cn(!picked && "max-lg:hidden")}>
        <Link href={`/w/${slug}/work`} className="mb-4 flex min-h-11 items-center text-sm font-semibold lg:hidden">Back to your leads</Link>
        {lead && !picked && <KeepLead id={lead.id} />}
        {lead ? (
          <LeadPanel at={at} workspace={workspace} lead={lead} options={options} next={`/w/${slug}/work`} heading="h2" />
        ) : (
          <Empty title="Your queue is empty">New leads appear here when they are assigned to you.</Empty>
        )}
      </div>
      {!lead && <p className="text-sm text-muted lg:hidden">New leads appear here when they are assigned to you.</p>}
    </div>
  );
}
