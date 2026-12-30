import type { Metadata } from "next";
import type { LeadSetup, Workspace } from "@callcenter/contracts";
import { Empty, PageHeader, panelClass, Section, Table } from "@/components/ui";
import { AssignmentForm, BlockNumber, OutcomesForm, StagesForm, UnblockNumber } from "@/features/lead-setup-forms";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Lead setup" };

export default async function LeadSetupPage({ params }: PageProps<"/w/[slug]/lead-setup">) {
  const { slug } = await params;
  const at = `/workspaces/${encodeURIComponent(slug)}`;
  const [workspace, setup] = await Promise.all([api<Workspace>(at), api<LeadSetup>(`${at}/lead-setup`)]);
  const form = cn(panelClass, "p-5");
  /** Starts an editor again from the saved list after it changes. */
  const revision = (items: { id: string; name: string }[]) => items.map((item) => item.id + item.name).join();
  return (
    <>
      <PageHeader title="Lead setup" note="How leads are shared, moved and closed in your call center." />
      <Section title="Sharing leads out" note="Used for imports and when you choose to share out leads.">
        <div className={form}><AssignmentForm at={at} setup={setup} /></div>
      </Section>
      <div className="grid gap-x-8 xl:grid-cols-2">
        <Section title="Pipeline stages" note="New leads start in the first stage in progress.">
          <div className={form}><StagesForm key={revision(setup.stages)} at={at} stages={setup.stages} /></div>
        </Section>
        <Section title="Call outcomes" note="Agents choose these with keys 1 to 9, in this order.">
          <div className={form}><OutcomesForm key={revision(setup.outcomes)} at={at} outcomes={setup.outcomes} /></div>
        </Section>
      </div>
      <Section
        title="Do not contact"
        note={setup.suppressionTotal > setup.suppressions.length ? `The latest ${setup.suppressions.length} of ${setup.suppressionTotal} numbers.` : "Numbers your call center must never contact."}
        action={<BlockNumber at={at} market={workspace.market} />}
      >
        {setup.suppressions.length === 0 ? (
          <Empty title="No blocked numbers">People who ask not to be called are added here automatically.</Empty>
        ) : (
          <Table label="Do not contact" head={<><th>Number</th><th>Reason</th><th className="max-sm:hidden">Added</th><th><span className="sr-only">Unblock</span></th></>}>
            {setup.suppressions.map((item) => (
              <tr key={item.number}>
                <td className="font-semibold whitespace-nowrap">{item.display}</td>
                <td className="wrap-anywhere">{item.reason}</td>
                <td className="whitespace-nowrap text-muted max-sm:hidden">{formatDate(item.createdAt, workspace.timezone)}</td>
                <td className="text-right"><UnblockNumber at={at} number={item.number} display={item.display} /></td>
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </>
  );
}
