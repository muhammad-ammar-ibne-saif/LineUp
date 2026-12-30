import type { Metadata } from "next";
import { MARKETS, platformRoleCan, type CallingStop, type CallRule, type Me } from "@callcenter/contracts";
import { ActionButton } from "@/components/action";
import { PageHeader, Section, Status, Table } from "@/components/ui";
import { PublishRule, StopCalling } from "@/features/call-rule-forms";
import { HoursText } from "@/features/hours-text";
import { formatDate, formatDateTime } from "@/lib/format";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Call rules" };

export default async function Calling() {
  const [me, { stop, rules }] = await Promise.all([
    api<Me>("/me"),
    api<{ stop: CallingStop | null; rules: CallRule[] }>("/platform/calling"),
  ]);
  const canManage = platformRoleCan(me.platformRole!, "tenants.manage");
  return (
    <>
      <PageHeader title="Call rules" note="The legal limits every call center works inside. Have a telemarketing lawyer approve them before live calls.">
        {canManage && !stop && <StopCalling trigger="Stop all calling" path="/platform/calling/stop" title="Stop calling for every call center?" text="Every new call on the platform is refused at once, until you allow it again." />}
      </PageHeader>
      {stop && (
        <div className="mb-8 flex flex-wrap items-center justify-between gap-3 rounded-md bg-stop-tint px-4 py-3 text-sm text-stop">
          <p><strong>All calling is stopped.</strong> {stop.reason} ({stop.startedBy}, {formatDateTime(stop.createdAt)})</p>
          {canManage && <ActionButton method="DELETE" path="/platform/calling/stop" done="Calling is allowed again">Allow calling</ActionButton>}
        </div>
      )}
      {Object.entries(MARKETS).map(([market, name]) => {
        const versions = rules.filter((rule) => rule.market === market);
        const current = versions.find((rule) => rule.current) ?? versions[0];
        return (
          <Section key={market} title={name} action={canManage && current && <PublishRule rule={current} />}>
            <Table label={`Rules for ${name}`} head={<><th>From</th><th>Hours</th><th className="max-md:hidden">Registry check</th><th className="max-sm:hidden">Approved by and source</th></>}>
              {versions.map((rule) => (
                <tr key={rule.id} className="align-top">
                  <td className="whitespace-nowrap"><span className="font-semibold">{formatDate(rule.effectiveFrom)}</span><span className="mt-1 block"><Status value={rule.current ? "In force" : new Date(rule.effectiveFrom) > new Date() ? "Planned" : "Replaced"} tone={rule.current ? "go" : "off"} /></span></td>
                  <td><HoursText hours={rule.hours} /></td>
                  <td className="whitespace-nowrap max-md:hidden">{rule.registryValidDays} days</td>
                  <td className="max-w-md max-sm:hidden">{rule.note}<span className="block text-muted">{rule.createdBy}</span></td>
                </tr>
              ))}
            </Table>
          </Section>
        );
      })}
    </>
  );
}
