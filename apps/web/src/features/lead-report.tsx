import Link from "next/link";
import type { LeadReport } from "@callcenter/contracts";
import { Empty, Section, Status, Table } from "@/components/ui";

export function LeadReportTable({ slug, report }: { slug: string; report: LeadReport }) {
  return (
    <Section
      title="Leads by agent"
      note="Won and lost cover the last 30 days."
      action={
        <div className="flex flex-wrap gap-2 text-sm">
          {report.overdue > 0 && <Status value={`${report.overdue} overdue`} tone="stop" />}
          {report.unassigned > 0 && (
            <Link href={`/w/${slug}/leads?owner=none`} className="underline underline-offset-4">
              {report.unassigned} unassigned
            </Link>
          )}
        </div>
      }
    >
      {report.agents.length === 0 ? (
        <Empty title="Nobody can work on leads yet">Invite an agent under People.</Empty>
      ) : (
        <Table
          label="Leads by agent"
          head={
            <>
              <th>Agent</th>
              <th className="text-right">Open</th>
              <th className="text-right">Overdue</th>
              <th className="text-right max-sm:hidden">Calls logged today</th>
              <th className="text-right">Won</th>
              <th className="text-right max-sm:hidden">Lost</th>
            </>
          }
        >
          {report.agents.map((agent) => (
            <tr key={agent.id}>
              <td>
                <Link href={`/w/${slug}/leads?owner=${agent.id}`} className="font-semibold underline-offset-4 hover:underline">{agent.name}</Link>
              </td>
              <td className="text-right">{agent.open}</td>
              <td className={agent.overdue > 0 ? "text-right font-semibold text-stop" : "text-right"}>{agent.overdue}</td>
              <td className="text-right max-sm:hidden">{agent.outcomesToday}</td>
              <td className="text-right">{agent.won}</td>
              <td className="text-right max-sm:hidden">{agent.lost}</td>
            </tr>
          ))}
        </Table>
      )}
    </Section>
  );
}
