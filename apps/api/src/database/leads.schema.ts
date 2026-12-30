import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type {
  ImportRowStatus,
  ImportStatus,
  LeadEventKind,
  Market,
  OutcomeEffect,
  StageKind,
  StartImport,
} from "@callcenter/contracts";
import { createdAt, id, moment, updatedAt } from "./columns.js";
import { tenantIsolation } from "./roles.js";
import { memberships, teams, tenants } from "./tenancy.schema.js";

const tenantId = () => uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "restrict" });

export const leadSources = pgTable(
  "lead_sources",
  { id: id(), tenantId: tenantId(), name: text().notNull(), createdAt: createdAt() },
  (t) => [
    uniqueIndex("lead_sources_name").on(t.tenantId, sql`lower(${t.name})`),
    unique("lead_sources_tenant_id").on(t.tenantId, t.id),
    ...tenantIsolation("lead_sources"),
  ],
);

/** Retired stages and outcomes stay, because history points at them. */
export const leadStages = pgTable(
  "lead_stages",
  {
    id: id(),
    tenantId: tenantId(),
    name: text().notNull(),
    kind: text().$type<StageKind>().notNull(),
    position: integer().notNull(),
    isActive: boolean().notNull().default(true),
  },
  (t) => [
    uniqueIndex("lead_stages_name").on(t.tenantId, sql`lower(${t.name})`).where(sql`is_active`),
    unique("lead_stages_tenant_id").on(t.tenantId, t.id),
    check("lead_stages_kind", sql`kind in ('open', 'won', 'lost')`),
    ...tenantIsolation("lead_stages"),
  ],
);

export const callOutcomes = pgTable(
  "call_outcomes",
  {
    id: id(),
    tenantId: tenantId(),
    name: text().notNull(),
    effect: text().$type<OutcomeEffect>().notNull(),
    position: integer().notNull(),
    isActive: boolean().notNull().default(true),
  },
  (t) => [
    uniqueIndex("call_outcomes_name").on(t.tenantId, sql`lower(${t.name})`).where(sql`is_active`),
    unique("call_outcomes_tenant_id").on(t.tenantId, t.id),
    check("call_outcomes_effect", sql`effect in ('none', 'follow_up', 'close_lost', 'close_won', 'suppress')`),
    ...tenantIsolation("call_outcomes"),
  ],
);

export const assignmentSettings = pgTable(
  "assignment_settings",
  {
    tenantId: tenantId().primaryKey(),
    automatic: boolean().notNull().default(false),
    strategy: text().$type<"round_robin" | "least_busy">().notNull().default("round_robin"),
    teamId: uuid(),
    maxOpenLeads: integer(),
  },
  (t) => [
    foreignKey({ columns: [t.tenantId, t.teamId], foreignColumns: [teams.tenantId, teams.id] }),
    check("assignment_settings_strategy", sql`strategy in ('round_robin', 'least_busy')`),
    check("assignment_settings_max", sql`max_open_leads > 0`),
    ...tenantIsolation("assignment_settings"),
  ],
);

/** The person or business. A lead is one attempt to sell to them. */
export const contacts = pgTable(
  "contacts",
  {
    id: id(),
    tenantId: tenantId(),
    name: text().notNull(),
    company: text(),
    email: text(),
    /** Set by an agent when the area code does not say where the person is. */
    timeZone: text(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [unique("contacts_tenant_id").on(t.tenantId, t.id), ...tenantIsolation("contacts")],
);

/** One number belongs to one contact, which is what makes duplicates impossible. */
export const contactPhones = pgTable(
  "contact_phones",
  {
    tenantId: tenantId(),
    /** International form, such as +442079460000. */
    number: text().notNull(),
    contactId: uuid().notNull(),
    isPrimary: boolean().notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.number] }),
    uniqueIndex("contact_phones_one_primary").on(t.contactId).where(sql`is_primary`),
    index().on(t.contactId),
    foreignKey({ columns: [t.tenantId, t.contactId], foreignColumns: [contacts.tenantId, contacts.id] }),
    check("contact_phones_format", sql`number ~ '^\\+[1-9][0-9]{6,14}$'`),
    ...tenantIsolation("contact_phones"),
  ],
);

/** Numbers that must never be contacted, whether or not they belong to a lead. */
export const suppressions = pgTable(
  "suppressions",
  {
    tenantId: tenantId(),
    number: text().notNull(),
    reason: text().notNull(),
    createdBy: uuid().notNull(),
    createdAt: createdAt(),
  },
  (t) => [
    primaryKey({ columns: [t.tenantId, t.number] }),
    foreignKey({ columns: [t.tenantId, t.createdBy], foreignColumns: [memberships.tenantId, memberships.id] }),
    ...tenantIsolation("suppressions"),
  ],
);

export const leadImports = pgTable(
  "lead_imports",
  {
    id: id(),
    tenantId: tenantId(),
    fileName: text().notNull(),
    status: text().$type<ImportStatus>().notNull().default("mapping"),
    columns: jsonb().$type<string[]>().notNull(),
    mapping: jsonb().$type<StartImport["mapping"]>(),
    country: text().$type<Market>(),
    sourceId: uuid(),
    share: boolean().notNull().default(false),
    createdBy: uuid().notNull(),
    createdByName: text().notNull(),
    /** A worker holds the import until this moment. If it dies, another one continues after it. */
    leaseUntil: moment(),
    attempts: integer().notNull().default(0),
    createdAt: createdAt(),
    finishedAt: moment(),
  },
  (t) => [
    unique("lead_imports_tenant_id").on(t.tenantId, t.id),
    index("lead_imports_waiting").on(t.id).where(sql`status in ('queued', 'running')`),
    foreignKey({ columns: [t.tenantId, t.sourceId], foreignColumns: [leadSources.tenantId, leadSources.id] }),
    foreignKey({ columns: [t.tenantId, t.createdBy], foreignColumns: [memberships.tenantId, memberships.id] }),
    check("lead_imports_status", sql`status in ('mapping', 'queued', 'running', 'done', 'failed', 'undone')`),
    ...tenantIsolation("lead_imports"),
  ],
);

export const leads = pgTable(
  "leads",
  {
    id: id(),
    tenantId: tenantId(),
    contactId: uuid().notNull(),
    stageId: uuid().notNull(),
    sourceId: uuid(),
    /** The member responsible. Empty means nobody yet. */
    ownerId: uuid(),
    importId: uuid(),
    valueMinor: bigint({ mode: "number" }),
    /** Goes up with every change, so two people cannot overwrite each other. */
    version: integer().notNull().default(1),
    lastActivityAt: moment(),
    closedAt: moment(),
    archivedAt: moment(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("leads_tenant_id").on(t.tenantId, t.id),
    uniqueIndex("leads_one_per_contact").on(t.tenantId, t.contactId).where(sql`archived_at is null`),
    index().on(t.tenantId, t.id.desc()),
    index().on(t.tenantId, t.stageId),
    index("leads_open_by_owner").on(t.tenantId, t.ownerId).where(sql`closed_at is null and archived_at is null`),
    index().on(t.importId),
    foreignKey({ columns: [t.tenantId, t.contactId], foreignColumns: [contacts.tenantId, contacts.id] }),
    foreignKey({ columns: [t.tenantId, t.stageId], foreignColumns: [leadStages.tenantId, leadStages.id] }),
    foreignKey({ columns: [t.tenantId, t.sourceId], foreignColumns: [leadSources.tenantId, leadSources.id] }),
    foreignKey({ columns: [t.tenantId, t.ownerId], foreignColumns: [memberships.tenantId, memberships.id] }),
    foreignKey({ columns: [t.tenantId, t.importId], foreignColumns: [leadImports.tenantId, leadImports.id] }),
    check("leads_value", sql`value_minor >= 0`),
    ...tenantIsolation("leads"),
  ],
);

export const importRows = pgTable(
  "import_rows",
  {
    tenantId: tenantId(),
    importId: uuid().notNull(),
    /** Row in the original file, counting its header as 1. */
    row: integer().notNull(),
    cells: jsonb().$type<string[]>().notNull(),
    status: text().$type<ImportRowStatus>().notNull().default("pending"),
    problem: text(),
    leadId: uuid(),
  },
  (t) => [
    primaryKey({ columns: [t.importId, t.row] }),
    index("import_rows_status").on(t.importId, t.status, t.row),
    foreignKey({ columns: [t.tenantId, t.importId], foreignColumns: [leadImports.tenantId, leadImports.id] }),
    foreignKey({ columns: [t.tenantId, t.leadId], foreignColumns: [leads.tenantId, leads.id] }),
    check("import_rows_state", sql`status in ('pending', 'imported', 'duplicate', 'blocked', 'invalid')`),
    ...tenantIsolation("import_rows"),
  ],
);

/** The lead's history. Append-only, like the audit log. */
export const leadEvents = pgTable(
  "lead_events",
  {
    id: id(),
    tenantId: tenantId(),
    leadId: uuid().notNull(),
    kind: text().$type<LeadEventKind>().notNull(),
    actorId: uuid(),
    actorName: text().notNull(),
    outcomeId: uuid(),
    /** One readable line, written with the names used at the time. */
    title: text().notNull(),
    body: text(),
    createdAt: createdAt(),
  },
  (t) => [
    index().on(t.leadId, t.id.desc()),
    index().on(t.tenantId, t.kind, t.createdAt),
    foreignKey({ columns: [t.tenantId, t.leadId], foreignColumns: [leads.tenantId, leads.id] }),
    foreignKey({ columns: [t.tenantId, t.actorId], foreignColumns: [memberships.tenantId, memberships.id] }),
    foreignKey({ columns: [t.tenantId, t.outcomeId], foreignColumns: [callOutcomes.tenantId, callOutcomes.id] }),
    ...tenantIsolation("lead_events"),
  ],
);

/** Belongs to the lead, not a person: whoever owns the lead makes the call. */
export const followUps = pgTable(
  "follow_ups",
  {
    id: id(),
    tenantId: tenantId(),
    leadId: uuid().notNull(),
    dueAt: moment().notNull(),
    note: text(),
    status: text().$type<"open" | "done" | "cancelled">().notNull().default("open"),
    createdAt: createdAt(),
    closedAt: moment(),
  },
  (t) => [
    uniqueIndex("follow_ups_one_open").on(t.leadId).where(sql`status = 'open'`),
    index("follow_ups_due").on(t.tenantId, t.dueAt).where(sql`status = 'open'`),
    foreignKey({ columns: [t.tenantId, t.leadId], foreignColumns: [leads.tenantId, leads.id] }),
    check("follow_ups_status", sql`status in ('open', 'done', 'cancelled')`),
    ...tenantIsolation("follow_ups"),
  ],
);

export const leadTransfers = pgTable(
  "lead_transfers",
  {
    id: id(),
    tenantId: tenantId(),
    leadId: uuid().notNull(),
    fromId: uuid().notNull(),
    toId: uuid().notNull(),
    reason: text().notNull(),
    status: text().$type<"pending" | "accepted" | "declined" | "cancelled">().notNull().default("pending"),
    createdAt: createdAt(),
    resolvedAt: moment(),
  },
  (t) => [
    uniqueIndex("lead_transfers_one_pending").on(t.leadId).where(sql`status = 'pending'`),
    index("lead_transfers_received").on(t.tenantId, t.toId).where(sql`status = 'pending'`),
    foreignKey({ columns: [t.tenantId, t.leadId], foreignColumns: [leads.tenantId, leads.id] }),
    foreignKey({ columns: [t.tenantId, t.fromId], foreignColumns: [memberships.tenantId, memberships.id] }),
    foreignKey({ columns: [t.tenantId, t.toId], foreignColumns: [memberships.tenantId, memberships.id] }),
    check("lead_transfers_people", sql`from_id <> to_id`),
    check("lead_transfers_status", sql`status in ('pending', 'accepted', 'declined', 'cancelled')`),
    ...tenantIsolation("lead_transfers"),
  ],
);
