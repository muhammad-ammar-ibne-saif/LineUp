import type { Me, Permission, Workspace } from "@callcenter/contracts";
import { ActionButton } from "@/components/action";
import { Shell } from "@/components/shell";
import { KeepFresh, TimeLeft } from "@/components/shell-controls";
import { isAgentOnly } from "@/lib/access";
import { api } from "@/lib/server-api";

interface Entry {
  path: string;
  label: string;
  needs: Permission[];
  leads?: boolean;
  separate?: boolean;
}

/** Each entry shows when the person has any of the permissions it lists. */
const NAV: Entry[] = [
  { path: "/work", label: "Work", needs: ["leads.work"], leads: true },
  { path: "/leads", label: "Leads", needs: ["leads.work", "leads.read_all"], leads: true },
  { path: "/pipeline", label: "Pipeline", needs: ["leads.work", "leads.read_all"], leads: true },
  { path: "/calls", label: "Calls", needs: ["leads.work", "leads.read_all"], leads: true },
  { path: "/imports", label: "Imports", needs: ["leads.import"], leads: true },
  { path: "/members", label: "People", needs: ["members.read"], separate: true },
  { path: "/roles", label: "Roles", needs: ["members.read"] },
  { path: "/billing", label: "Billing", needs: ["billing.read"] },
  { path: "/audit", label: "History", needs: ["audit.read"] },
  { path: "/lead-setup", label: "Lead setup", needs: ["leads.setup"], leads: true },
  { path: "/call-rules", label: "Call rules", needs: ["leads.setup"], leads: true },
  { path: "/settings", label: "Settings", needs: ["settings.manage"] },
];

export default async function WorkspaceLayout({ children, params }: LayoutProps<"/w/[slug]">) {
  const { slug } = await params;
  const root = `/w/${encodeURIComponent(slug)}`;
  const [me, workspace] = await Promise.all([api<Me>("/me"), api<Workspace>(`/workspaces/${encodeURIComponent(slug)}`)]);
  const { support, viewer } = workspace;
  const hasLeads = workspace.features.includes("lead_management");
  const works = hasLeads && viewer.permissions.includes("leads.work");
  const alerts = works ? await api<{ waiting: number }>(`/workspaces/${encodeURIComponent(slug)}/work/alerts`) : null;
  const nav = NAV.filter(
    (item) => (hasLeads || !item.leads) && item.needs.some((permission) => viewer.permissions.includes(permission)),
  );
  return (
    <Shell
      name={workspace.name}
      me={me}
      nav={[
        ...(isAgentOnly(workspace) ? [] : [{ href: root, label: "Overview", exact: true }]),
        ...nav.map((item) => ({
          href: root + item.path,
          label: item.label,
          separate: item.separate,
          waiting: item.path === "/work" ? alerts?.waiting : undefined,
        })),
      ]}
      live={support && (
        <aside aria-label="Support access" className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-x-6 gap-y-1 bg-wait-tint px-4 py-2 text-sm text-wait sm:px-6 lg:h-10 lg:py-0">
          <p>
            <strong>{viewer.support ? "You are viewing as support" : `${support.adminName} from the platform team can view this workspace`}</strong>
            <span className="max-sm:block sm:before:content-['._']">{support.reason}</span>
          </p>
          <div className="flex items-center gap-3">
            <TimeLeft until={support.expiresAt} />
            {viewer.support && <ActionButton path={`/platform/tenants/${workspace.id}/support/end`} done="Support access ended" className="border-wait bg-transparent lg:min-h-8">End</ActionButton>}
          </div>
        </aside>
      )}
    >
      <KeepFresh />
      {children}
    </Shell>
  );
}
