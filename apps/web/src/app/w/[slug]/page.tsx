import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { FEATURES, type LeadReport, type Workspace, type WorkspaceOverview } from "@callcenter/contracts";
import { Empty, Facts, PageHeader, panelClass, Section, Status } from "@/components/ui";
import { cn } from "@/lib/cn";
import { LeadReportTable } from "@/features/lead-report";
import { isAgentOnly } from "@/lib/access";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Overview" };

export default async function WorkspaceHome({ params }: PageProps<"/w/[slug]">) {
  const { slug } = await params;
  const path = `/workspaces/${encodeURIComponent(slug)}`;
  const [workspace, data] = await Promise.all([api<Workspace>(path), api<WorkspaceOverview>(`${path}/overview`)]);
  if (isAgentOnly(workspace)) redirect(`/w/${slug}/work`);
  const { permissions } = workspace.viewer;
  const seesLeads =
    workspace.features.includes("lead_management") &&
    (permissions.includes("leads.read_all") || permissions.includes("leads.read_team"));
  const report = seesLeads ? await api<LeadReport>(`${path}/leads/report`) : null;
  const free = Math.max(0, data.seats - data.seatsUsed);
  const people = permissions.includes("members.read");
  return (
    <>
      <PageHeader title="Overview" note={`You are signed in as ${workspace.viewer.role}`} />
      {report && <LeadReportTable slug={slug} report={report} />}
      <div className="grid gap-x-10 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div>
          <Section title="Seats">
            <div className={cn(panelClass, "p-5")}>
              <p className="flex items-baseline gap-2">
                <span className="text-figure font-semibold tracking-tight">{data.seatsUsed}</span>
                <span className="text-muted">of {data.seats} in use, {free} free</span>
              </p>
              <progress className="mt-4 h-2 w-full overflow-hidden rounded-sm bg-line [&::-moz-progress-bar]:bg-ink [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:bg-ink" value={data.seatsUsed} max={data.seats} aria-label="Seats in use" />
            </div>
          </Section>
          <Section title="Teams">
            {data.teams.length === 0 ? (
              <Empty title="No teams yet">
                {people && <Link href={`/w/${slug}/members`} className="underline underline-offset-4">Set up teams under People</Link>}
              </Empty>
            ) : (
              <Facts items={data.teams.map((team) => [team.name, `${team.members} ${team.members === 1 ? "person" : "people"}`])} />
            )}
          </Section>
        </div>
        <div>
          {people && (
            <Section title="Security">
              <Facts
                items={[
                  ["Two-factor", <Status key="required" value={workspace.requireTwoFactor ? "Required" : "Optional"} tone={workspace.requireTwoFactor ? "go" : "wait"} />],
                  ["Without two-factor", data.withoutTwoFactor],
                  ["Open invitations", data.pendingInvitations],
                ]}
              />
            </Section>
          )}
          <Section title="Your plan includes">
            <Facts items={data.features.map(({ key, enabled }) => [FEATURES[key], <Status key={key} value={enabled ? "on" : "off"} />])} />
          </Section>
        </div>
      </div>
    </>
  );
}
