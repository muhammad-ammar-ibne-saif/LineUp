import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  jsonb,
  pgPolicy,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { CallKind, CallReason, DayGroup, Market, PermissionBasis } from "@callcenter/contracts";
import { createdAt, id, moment } from "./columns.js";
import { users } from "./identity.schema.js";
import { callOutcomes, leads } from "./leads.schema.js";
import { currentTenant, platformRole, tenantIsolation, tenantRole } from "./roles.js";
import { memberships, tenants } from "./tenancy.schema.js";

const tenantId = () => uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "restrict" });
const validWindow = sql`opens >= 0 and closes <= 1440 and opens < closes`;
const validDay = sql`day in ('weekday', 'saturday', 'sunday')`;

/** The law for one country from one moment on. Never edited: a change is a new row, so old decisions stay provable. */
export const callRules = pgTable(
  "call_rules",
  {
    id: id(),
    market: text().$type<Market>().notNull(),
    effectiveFrom: moment().notNull(),
    registryValidDays: integer().notNull(),
    note: text().notNull(),
    createdBy: uuid().references(() => users.id),
    createdByName: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.market, t.effectiveFrom.desc()),
    check("call_rules_market", sql`market in ('GB', 'US', 'CA')`),
    check("call_rules_days", sql`registry_valid_days > 0`),
  ],
);

export const callRuleHours = pgTable(
  "call_rule_hours",
  {
    ruleId: uuid().notNull().references(() => callRules.id),
    day: text().$type<DayGroup>().notNull(),
    opens: integer().notNull(),
    closes: integer().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.ruleId, t.day] }),
    check("call_rule_hours_window", validWindow),
    check("call_rule_hours_day", validDay),
  ],
);

/** The call center's own hours. They can only narrow the law, because both must allow a call. */
export const callHours = pgTable(
  "call_hours",
  { tenantId: tenantId(), day: text().$type<DayGroup>().notNull(), opens: integer().notNull(), closes: integer().notNull() },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.day] }),
    check("call_hours_window", validWindow),
    check("call_hours_day", validDay),
    ...tenantIsolation("call_hours"),
  ],
);

export const callSettings = pgTable(
  "call_settings",
  { tenantId: tenantId().primaryKey(), maxCallsPerDay: integer().notNull().default(3) },
  () => [check("call_settings_max", sql`max_calls_per_day between 1 and 10`), ...tenantIsolation("call_settings")],
);

/** An open row stops calls. No tenant means every call center. */
export const callingStops = pgTable(
  "calling_stops",
  {
    id: id(),
    tenantId: uuid().references(() => tenants.id, { onDelete: "restrict" }),
    byPlatform: boolean().notNull(),
    reason: text().notNull(),
    startedByName: text().notNull(),
    createdAt: createdAt(),
    endedAt: moment(),
  },
  (t) => [
    uniqueIndex("calling_stops_one_open")
      .on(sql`coalesce(${t.tenantId}, '00000000-0000-0000-0000-000000000000')`, t.byPlatform)
      .where(sql`ended_at is null`),
    check("calling_stops_scope", sql`by_platform or tenant_id is not null`),
    pgPolicy("calling_stops_tenant_read", {
      to: tenantRole,
      for: "select",
      using: sql`tenant_id is null or tenant_id = ${currentTenant}`,
    }),
    // A call center manages its own pause and can never lift the platform's.
    pgPolicy("calling_stops_tenant_insert", {
      to: tenantRole,
      for: "insert",
      withCheck: sql`tenant_id = ${currentTenant} and not by_platform`,
    }),
    pgPolicy("calling_stops_tenant_update", {
      to: tenantRole,
      for: "update",
      using: sql`tenant_id = ${currentTenant} and not by_platform`,
      withCheck: sql`tenant_id = ${currentTenant} and not by_platform`,
    }),
    pgPolicy("calling_stops_platform", { to: platformRole, for: "all", using: sql`true`, withCheck: sql`true` }),
  ],
);

/** Append-only. A withdrawal is a row too, and cancels everything given before it. */
export const callPermissions = pgTable(
  "call_permissions",
  {
    id: id(),
    tenantId: tenantId(),
    number: text().notNull(),
    kind: text().$type<CallKind>().notNull(),
    granted: boolean().notNull(),
    basis: text().$type<PermissionBasis>(),
    givenOn: date().notNull(),
    evidence: text().notNull(),
    recordedBy: uuid().notNull(),
    recordedByName: text().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.tenantId, t.number, t.id),
    foreignKey({ columns: [t.tenantId, t.recordedBy], foreignColumns: [memberships.tenantId, memberships.id] }),
    check("call_permissions_kind", sql`kind in ('live', 'automated')`),
    check("call_permissions_basis", sql`granted = (basis is not null)`),
    ...tenantIsolation("call_permissions"),
  ],
);

/** One round of checking numbers against a national registry. */
export const screenings = pgTable(
  "screenings",
  {
    id: id(),
    tenantId: tenantId(),
    market: text().$type<Market>().notNull(),
    status: text().$type<"open" | "done" | "cancelled">().notNull().default("open"),
    /** The call center's own registry subscription, kept as proof. */
    reference: text(),
    checkedOn: date(),
    createdBy: uuid().notNull(),
    createdByName: text().notNull(),
    createdAt: createdAt(),
    finishedAt: moment(),
  },
  (t) => [
    unique("screenings_tenant_id").on(t.tenantId, t.id),
    uniqueIndex("screenings_one_open").on(t.tenantId, t.market).where(sql`status = 'open'`),
    foreignKey({ columns: [t.tenantId, t.createdBy], foreignColumns: [memberships.tenantId, memberships.id] }),
    check("screenings_status", sql`status in ('open', 'done', 'cancelled')`),
    check("screenings_proof", sql`status <> 'done' or (reference is not null and checked_on is not null)`),
    ...tenantIsolation("screenings"),
  ],
);

export const screeningNumbers = pgTable(
  "screening_numbers",
  {
    tenantId: tenantId(),
    screeningId: uuid().notNull(),
    number: text().notNull(),
    /** Empty until the result is uploaded. */
    listed: boolean(),
  },
  (t) => [
    primaryKey({ columns: [t.screeningId, t.number] }),
    index().on(t.tenantId, t.number),
    foreignKey({ columns: [t.tenantId, t.screeningId], foreignColumns: [screenings.tenantId, screenings.id] }),
    ...tenantIsolation("screening_numbers"),
  ],
);

/** Every decision, allowed or refused, with the rule and proof behind it. Append-only. */
export const callChecks = pgTable(
  "call_checks",
  {
    id: id(),
    tenantId: tenantId(),
    leadId: uuid().notNull(),
    number: text().notNull(),
    kind: text().$type<CallKind>().notNull(),
    agentId: uuid().notNull(),
    agentName: text().notNull(),
    allowed: boolean().notNull(),
    reasons: jsonb().$type<CallReason[]>().notNull(),
    zones: jsonb().$type<string[]>().notNull(),
    ruleId: uuid().references(() => callRules.id),
    permissionId: uuid().references(() => callPermissions.id),
    screeningId: uuid(),
    createdAt: createdAt(),
  },
  (t) => [
    unique("call_checks_tenant_id").on(t.tenantId, t.id),
    index().on(t.tenantId, t.id.desc()),
    index().on(t.leadId),
    foreignKey({ columns: [t.tenantId, t.leadId], foreignColumns: [leads.tenantId, leads.id] }),
    foreignKey({ columns: [t.tenantId, t.agentId], foreignColumns: [memberships.tenantId, memberships.id] }),
    foreignKey({ columns: [t.tenantId, t.screeningId], foreignColumns: [screenings.tenantId, screenings.id] }),
    check("call_checks_reasons", sql`allowed = (jsonb_array_length(reasons) = 0)`),
    ...tenantIsolation("call_checks"),
  ],
);

/** A call cannot exist without a check, and one check allows one call. */
export const calls = pgTable(
  "calls",
  {
    id: id(),
    tenantId: tenantId(),
    checkId: uuid().notNull(),
    leadId: uuid().notNull(),
    agentId: uuid().notNull(),
    number: text().notNull(),
    startedAt: createdAt(),
    endedAt: moment(),
    outcomeId: uuid(),
  },
  (t) => [
    unique("calls_check").on(t.checkId),
    index().on(t.tenantId, t.number, t.startedAt),
    index().on(t.leadId),
    uniqueIndex("calls_one_open_per_agent").on(t.agentId).where(sql`ended_at is null`),
    foreignKey({ columns: [t.tenantId, t.checkId], foreignColumns: [callChecks.tenantId, callChecks.id] }),
    foreignKey({ columns: [t.tenantId, t.leadId], foreignColumns: [leads.tenantId, leads.id] }),
    foreignKey({ columns: [t.tenantId, t.agentId], foreignColumns: [memberships.tenantId, memberships.id] }),
    foreignKey({ columns: [t.tenantId, t.outcomeId], foreignColumns: [callOutcomes.tenantId, callOutcomes.id] }),
    ...tenantIsolation("calls"),
  ],
);
