import type { Metadata } from "next";
import { MARKETS, REGISTRIES, type CallSetup, type Market, type Workspace } from "@callcenter/contracts";
import { ActionButton } from "@/components/action";
import { buttonClass, PageHeader, panelClass, Section, Status, Table } from "@/components/ui";
import { CallHoursForm, FinishScreening, StopCalling } from "@/features/call-rule-forms";
import { HoursText } from "@/features/hours-text";
import { cn } from "@/lib/cn";
import { formatDate } from "@/lib/format";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Call rules" };

export default async function CallRules({ params }: PageProps<"/w/[slug]/call-rules">) {
  const { slug } = await params;
  const at = `/workspaces/${encodeURIComponent(slug)}`;
  const [workspace, setup] = await Promise.all([api<Workspace>(at), api<CallSetup>(`${at}/call-setup`)]);
  const paused = setup.stops.find((stop) => !stop.byPlatform);
  const stopped = setup.stops.find((stop) => stop.byPlatform);
  const day = (value: string) => formatDate(value, workspace.timezone);
  return (
    <>
      <PageHeader title="Call rules" note="Every call is checked against these before it can start.">
        {!paused && <StopCalling trigger="Pause calling" path={`${at}/call-setup/pause`} title="Pause all calling?" text="Your agents cannot start new calls until someone resumes." />}
      </PageHeader>

      {stopped && (
        <p className="mb-6 rounded-md bg-stop-tint px-4 py-3 text-sm text-stop"><strong>The platform team has stopped calling.</strong> {stopped.reason}. Contact them to continue.</p>
      )}
      {paused && (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3 rounded-md bg-stop-tint px-4 py-3 text-sm text-stop">
          <p><strong>Calling is paused.</strong> {paused.reason} ({paused.startedBy})</p>
          <ActionButton method="DELETE" path={`${at}/call-setup/pause`} done="Calling resumed">Resume calling</ActionButton>
        </div>
      )}

      <Section title="Registry checks" note="Numbers need a recent check against the national do-not-call registry, using your own registry access.">
        <Table label="Numbers to check" head={<><th>Country</th><th className="max-sm:hidden">Registry</th><th className="text-right">To check</th><th><span className="sr-only">Start</span></th></>}>
          {(Object.keys(MARKETS) as Market[]).map((market) => {
            const open = setup.screenings.some((item) => item.market === market && item.status === "open");
            return (
              <tr key={market}>
                <td className="font-semibold">{MARKETS[market]}</td>
                <td className="max-sm:hidden">{REGISTRIES[market]}</td>
                <td className="text-right">{setup.toScreen[market].toLocaleString("en")}</td>
                <td className="text-right">
                  {open ? <Status value="In progress" tone="wait" /> : setup.toScreen[market] > 0 && (
                    <ActionButton path={`${at}/screenings`} body={{ market }} done="Check started. Download the numbers next">Start check</ActionButton>
                  )}
                </td>
              </tr>
            );
          })}
        </Table>
        {setup.screenings.length > 0 && (
          <div className="mt-4">
            <Table label="Registry checks" head={<><th>Check</th><th>Status</th><th className="text-right max-sm:hidden">Numbers</th><th className="text-right max-sm:hidden">On registry</th><th><span className="sr-only">Actions</span></th></>}>
              {setup.screenings.map((item) => (
                <tr key={item.id}>
                  <td>
                    <span className="font-semibold">{MARKETS[item.market]}, {day(item.createdAt)}</span>
                    <span className="block text-muted">{item.reference ? `${item.reference}, checked ${day(item.checkedOn!)}` : `Started by ${item.createdBy}`}</span>
                  </td>
                  <td><Status value={item.status === "open" ? "Waiting for result" : item.status === "done" ? "Done" : "Discarded"} tone={item.status === "open" ? "wait" : item.status === "done" ? "go" : "off"} /></td>
                  <td className="text-right max-sm:hidden">{item.numbers.toLocaleString("en")}</td>
                  <td className="text-right max-sm:hidden">{item.status === "done" ? item.listed.toLocaleString("en") : ""}</td>
                  <td>
                    <div className="flex flex-wrap justify-end gap-2">
                      {item.status === "open" && <a href={`/api${at}/screenings/${item.id}/file`} download className={buttonClass("outline")}>Download</a>}
                      {item.status === "open" && <FinishScreening at={at} screening={item} />}
                      {item.status !== "cancelled" && <ActionButton look="quiet" method="DELETE" path={`${at}/screenings/${item.id}`} done="Check discarded. Its numbers need a new one">Discard</ActionButton>}
                    </div>
                  </td>
                </tr>
              ))}
            </Table>
          </div>
        )}
      </Section>

      <div className="grid gap-x-8 lg:grid-cols-2">
        <Section title="Your calling hours" note="You can be stricter than the law, never looser.">
          <div className={cn(panelClass, "p-5")}><CallHoursForm key={JSON.stringify(setup.hours) + setup.maxCallsPerDay} at={at} setup={setup} /></div>
        </Section>
        <Section title="Rules in force" note="Set by the platform. Some US states are stricter.">
          <ul className={cn(panelClass, "divide-y divide-line text-sm")}>
            {setup.rules.map((rule) => (
              <li key={rule.id} className="px-5 py-4">
                <p className="font-semibold">{MARKETS[rule.market]}</p>
                <HoursText hours={rule.hours} />
                <p className="mt-1 text-muted">Registry check every {rule.registryValidDays} days</p>
              </li>
            ))}
          </ul>
        </Section>
      </div>
    </>
  );
}
