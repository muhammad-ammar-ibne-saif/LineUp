import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  foreignKey,
  index,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { Market, MemberStatus, Permission, TenantStatus } from "@callcenter/contracts";
import { createdAt, id, moment, updatedAt } from "./columns.js";
import { users } from "./identity.schema.js";
import { currentTenant, platformRole, tenantIsolation, tenantRole } from "./roles.js";

export const tenants = pgTable(
  "tenants",
  {
    id: id(),
    name: text().notNull(),
    slug: text().notNull().unique(),
    market: text().$type<Market>().notNull(),
    timezone: text().notNull(),
    status: text().$type<TenantStatus>().notNull().default("pending"),
    requireTwoFactor: boolean("require_two_factor").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  () => [
    check("tenants_status", sql`status in ('pending', 'active', 'suspended', 'closed')`),
    check("tenants_market", sql`market in ('GB', 'US', 'CA')`),
    pgPolicy("tenants_tenant_read", { to: tenantRole, for: "select", using: sql`id = ${currentTenant}` }),
    pgPolicy("tenants_tenant_update", {
      to: tenantRole,
      for: "update",
      using: sql`id = ${currentTenant}`,
      withCheck: sql`id = ${currentTenant}`,
    }),
    pgPolicy("tenants_platform", { to: platformRole, for: "all", using: sql`true`, withCheck: sql`true` }),
  ],
);

const tenantId = () => uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "restrict" });

export const permissions = pgTable("permissions", {
  key: text().$type<Permission>().primaryKey(),
  description: text().notNull(),
});

export const roles = pgTable(
  "roles",
  { id: id(), tenantId: tenantId(), key: text().notNull(), name: text().notNull(), createdAt: createdAt() },
  (t) => [
    unique("roles_tenant_key").on(t.tenantId, t.key),
    // Target for composite foreign keys, so a row can never point at another tenant's role.
    unique("roles_tenant_id").on(t.tenantId, t.id),
    ...tenantIsolation("roles"),
  ],
);

export const rolePermissions = pgTable(
  "role_permissions",
  {
    tenantId: tenantId(),
    roleId: uuid("role_id").notNull(),
    permission: text().$type<Permission>().notNull().references(() => permissions.key),
  },
  (t) => [
    primaryKey({ columns: [t.roleId, t.permission] }),
    foreignKey({ columns: [t.tenantId, t.roleId], foreignColumns: [roles.tenantId, roles.id] }).onDelete("cascade"),
    ...tenantIsolation("role_permissions"),
  ],
);

export const teams = pgTable(
  "teams",
  { id: id(), tenantId: tenantId(), name: text().notNull(), createdAt: createdAt() },
  (t) => [
    uniqueIndex("teams_tenant_name").on(t.tenantId, sql`lower(${t.name})`),
    unique("teams_tenant_id").on(t.tenantId, t.id),
    ...tenantIsolation("teams"),
  ],
);

export const memberships = pgTable(
  "memberships",
  {
    id: id(),
    tenantId: tenantId(),
    userId: uuid("user_id").notNull().references(() => users.id, { onDelete: "restrict" }),
    roleId: uuid("role_id").notNull(),
    teamId: uuid("team_id"),
    status: text().$type<MemberStatus>().notNull().default("active"),
    /** Whose turn is next when leads are shared out. */
    lastAssignedAt: moment(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("memberships_tenant_user").on(t.tenantId, t.userId),
    unique("memberships_tenant_id").on(t.tenantId, t.id),
    index().on(t.userId),
    index().on(t.tenantId, t.roleId),
    index().on(t.tenantId, t.teamId),
    foreignKey({ columns: [t.tenantId, t.roleId], foreignColumns: [roles.tenantId, roles.id] }),
    foreignKey({ columns: [t.tenantId, t.teamId], foreignColumns: [teams.tenantId, teams.id] }),
    check("memberships_status", sql`status in ('active', 'suspended')`),
    ...tenantIsolation("memberships"),
  ],
);

export const invitations = pgTable(
  "invitations",
  {
    id: id(),
    tenantId: tenantId(),
    name: text().notNull(),
    email: text().notNull(),
    roleId: uuid("role_id").notNull(),
    teamId: uuid("team_id"),
    /** SHA-256 of the emailed token. The token itself is never stored. */
    tokenHash: text("token_hash").notNull().unique(),
    invitedBy: uuid("invited_by").notNull().references(() => users.id),
    expiresAt: moment().notNull(),
    acceptedAt: moment(),
    revokedAt: moment(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("invitations_one_open").on(t.tenantId, t.email).where(sql`accepted_at is null and revoked_at is null`),
    foreignKey({ columns: [t.tenantId, t.roleId], foreignColumns: [roles.tenantId, roles.id] }),
    foreignKey({ columns: [t.tenantId, t.teamId], foreignColumns: [teams.tenantId, teams.id] }),
    check("invitations_email_lowercase", sql`email = lower(email)`),
    ...tenantIsolation("invitations"),
  ],
);

export const supportSessions = pgTable(
  "support_sessions",
  {
    id: id(),
    tenantId: tenantId(),
    adminUserId: uuid("admin_user_id").notNull().references(() => users.id),
    adminName: text("admin_name").notNull(),
    reason: text().notNull(),
    expiresAt: moment().notNull(),
    endedAt: moment(),
    createdAt: createdAt(),
  },
  (t) => [
    uniqueIndex("support_sessions_one_open").on(t.tenantId, t.adminUserId).where(sql`ended_at is null`),
    ...tenantIsolation("support_sessions"),
  ],
);

/** Append-only: the application roles may insert and read, and a trigger refuses everything else. */
export const auditEvents = pgTable(
  "audit_events",
  {
    id: id(),
    /** Empty for platform-only events such as a plan change. */
    tenantId: uuid("tenant_id").references(() => tenants.id, { onDelete: "restrict" }),
    actorUserId: uuid("actor_user_id").references(() => users.id, { onDelete: "restrict" }),
    /** Name at the time, so history stays readable after a rename. */
    actorName: text("actor_name").notNull(),
    action: text().notNull(),
    target: text(),
    detail: jsonb().$type<Record<string, unknown>>().notNull().default({}),
    ipAddress: text("ip_address"),
    requestId: text("request_id").notNull(),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.tenantId, t.id.desc()), index().on(t.action, t.target, t.createdAt), ...tenantIsolation("audit_events")],
);
