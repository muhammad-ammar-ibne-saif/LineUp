import type { Workspace } from "@callcenter/contracts";

/** People who only work their own leads start at their queue and have no use for the overview. */
export function isAgentOnly({ features, viewer: { permissions } }: Workspace): boolean {
  return (
    features.includes("lead_management") &&
    permissions.includes("leads.work") &&
    !permissions.some((item) => item === "leads.read_team" || item === "leads.read_all" || item === "members.read")
  );
}
