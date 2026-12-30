/** Every action a workspace member can be allowed to do. Seeded into `permissions` by migration. */
export const PERMISSIONS = {
  "workspace.read": "View the workspace overview",
  "settings.manage": "Change workspace settings",
  "members.read": "View members, teams and roles",
  "members.manage": "Invite, suspend and reassign members",
  "roles.manage": "Change what each role can do",
  "billing.read": "View plan, invoices and call credit",
  "audit.read": "View the audit history",
  "leads.work": "Work on their own leads",
  "leads.read_team": "View the leads of their team",
  "leads.read_all": "View every lead",
  "leads.manage": "Assign and edit the leads they can view",
  "leads.import": "Import leads and undo imports",
  "leads.setup": "Change lead setup, calling hours, registry checks and do-not-contact numbers",
} as const;

export type Permission = keyof typeof PERMISSIONS;
export const PERMISSION_KEYS = Object.keys(PERMISSIONS) as [Permission, ...Permission[]];

export const DEFAULT_ROLES = {
  owner: { name: "Owner", permissions: PERMISSION_KEYS },
  manager: {
    name: "Manager",
    permissions: [
      "workspace.read",
      "members.read",
      "members.manage",
      "audit.read",
      "leads.work",
      "leads.read_team",
      "leads.read_all",
      "leads.manage",
      "leads.import",
      "leads.setup",
    ],
  },
  team_lead: {
    name: "Team lead",
    permissions: ["workspace.read", "members.read", "leads.work", "leads.read_team", "leads.manage"],
  },
  quality: { name: "Quality and compliance", permissions: ["workspace.read", "members.read", "audit.read", "leads.read_all"] },
  agent: { name: "Agent", permissions: ["workspace.read", "leads.work"] },
} as const satisfies Record<string, { name: string; permissions: readonly Permission[] }>;

export type RoleKey = keyof typeof DEFAULT_ROLES;

/** What platform staff can do during a support session: look, never change, and never see leads. */
export const SUPPORT_PERMISSIONS: readonly Permission[] = [
  "workspace.read",
  "members.read",
  "billing.read",
  "audit.read",
];

export const PLATFORM_ROLES = ["owner", "billing", "support"] as const;
export type PlatformRole = (typeof PLATFORM_ROLES)[number];

export const PLATFORM_CAPABILITIES = {
  owner: ["platform.read", "tenants.manage", "billing.manage", "support.access"],
  billing: ["platform.read", "billing.manage"],
  support: ["platform.read", "support.access"],
} as const satisfies Record<PlatformRole, readonly string[]>;

export type PlatformCapability = (typeof PLATFORM_CAPABILITIES)["owner"][number];

export function platformRoleCan(role: PlatformRole, capability: PlatformCapability): boolean {
  return (PLATFORM_CAPABILITIES[role] as readonly PlatformCapability[]).includes(capability);
}

/** Capabilities a plan can include. A feature only appears here once it exists or has a build phase. */
export const FEATURES = {
  lead_management: "Lead management",
  calling: "Calling and recording",
  automation: "Automation rules",
  quality: "Quality reviews",
  academy: "Training academy",
  ai_assist: "AI assistance",
  ai_voice: "AI voice agents",
} as const;

export type FeatureKey = keyof typeof FEATURES;
export const FEATURE_KEYS = Object.keys(FEATURES) as [FeatureKey, ...FeatureKey[]];
