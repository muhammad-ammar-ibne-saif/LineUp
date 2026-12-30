import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  date,
  foreignKey,
  index,
  integer,
  pgSequence,
  pgTable,
  primaryKey,
  text,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import type { Currency, FeatureKey, InvoiceStatus, PaymentMethod } from "@callcenter/contracts";
import { createdAt, id, moment, updatedAt } from "./columns.js";
import { users } from "./identity.schema.js";
import { tenantIsolation } from "./roles.js";
import { tenants } from "./tenancy.schema.js";

const tenantId = () => uuid("tenant_id").notNull().references(() => tenants.id, { onDelete: "restrict" });
const money = (name: string) => bigint(name, { mode: "number" }).notNull();

export const features = pgTable("features", { key: text().$type<FeatureKey>().primaryKey(), name: text().notNull() });

export const plans = pgTable(
  "plans",
  {
    id: id(),
    name: text().notNull(),
    currency: text().$type<Currency>().notNull(),
    baseMinor: money("base_minor"),
    seatMinor: money("seat_minor"),
    maxSeats: integer("max_seats").notNull(),
    isActive: boolean("is_active").notNull().default(true),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    uniqueIndex("plans_name").on(sql`lower(${t.name})`),
    check("plans_amounts", sql`base_minor >= 0 and seat_minor >= 0 and max_seats > 0`),
    check("plans_currency", sql`currency in ('USD', 'GBP', 'CAD')`),
  ],
);

export const planFeatures = pgTable(
  "plan_features",
  {
    planId: uuid("plan_id").notNull().references(() => plans.id, { onDelete: "cascade" }),
    feature: text().$type<FeatureKey>().notNull().references(() => features.key),
  },
  (t) => [primaryKey({ columns: [t.planId, t.feature] })],
);

/** Exceptions to the plan for one call center. No row means "whatever the plan says". */
export const tenantFeatures = pgTable(
  "tenant_features",
  {
    tenantId: tenantId(),
    feature: text().$type<FeatureKey>().notNull().references(() => features.key),
    enabled: boolean().notNull(),
  },
  (t) => [primaryKey({ columns: [t.tenantId, t.feature] }), ...tenantIsolation("tenant_features")],
);

/** Changing plan or seats ends one row and starts another, so billing history is kept. */
export const subscriptions = pgTable(
  "subscriptions",
  {
    id: id(),
    tenantId: tenantId(),
    planId: uuid("plan_id").notNull().references(() => plans.id, { onDelete: "restrict" }),
    seats: integer().notNull(),
    startedAt: createdAt(),
    endedAt: moment(),
  },
  (t) => [
    uniqueIndex("subscriptions_one_current").on(t.tenantId).where(sql`ended_at is null`),
    index().on(t.planId),
    check("subscriptions_seats", sql`seats > 0`),
    ...tenantIsolation("subscriptions"),
  ],
);

export const invoiceNumbers = pgSequence("invoice_numbers", { startWith: 1001 });

/** Totals and amounts paid are always calculated from lines and payments, never stored. */
export const invoices = pgTable(
  "invoices",
  {
    id: id(),
    tenantId: tenantId(),
    number: text().notNull().unique().default(sql`'INV-' || nextval('invoice_numbers')`),
    status: text().$type<InvoiceStatus>().notNull().default("draft"),
    currency: text().$type<Currency>().notNull(),
    periodStart: date("period_start").notNull(),
    periodEnd: date("period_end").notNull(),
    dueInDays: integer("due_in_days").notNull(),
    issuedAt: moment(),
    dueAt: moment(),
    createdAt: createdAt(),
    updatedAt: updatedAt(),
  },
  (t) => [
    unique("invoices_tenant_id").on(t.tenantId, t.id),
    // One live invoice per call center per month: clicking twice cannot bill twice.
    uniqueIndex("invoices_one_per_period").on(t.tenantId, t.periodStart).where(sql`status <> 'void'`),
    check("invoices_status", sql`status in ('draft', 'issued', 'paid', 'void')`),
    check("invoices_issued", sql`status in ('draft', 'void') or (issued_at is not null and due_at is not null)`),
    ...tenantIsolation("invoices"),
  ],
);

export const invoiceLines = pgTable(
  "invoice_lines",
  {
    id: id(),
    tenantId: tenantId(),
    invoiceId: uuid("invoice_id").notNull(),
    description: text().notNull(),
    quantity: integer().notNull(),
    unitMinor: money("unit_minor"),
  },
  (t) => [
    index().on(t.invoiceId),
    foreignKey({ columns: [t.tenantId, t.invoiceId], foreignColumns: [invoices.tenantId, invoices.id] }),
    check("invoice_lines_amounts", sql`quantity > 0 and unit_minor >= 0`),
    ...tenantIsolation("invoice_lines"),
  ],
);

export const payments = pgTable(
  "payments",
  {
    /** Supplied by the form as an idempotency key. */
    id: uuid().primaryKey(),
    tenantId: tenantId(),
    invoiceId: uuid("invoice_id").notNull(),
    amountMinor: money("amount_minor"),
    method: text().$type<PaymentMethod>().notNull(),
    reference: text().notNull(),
    recordedBy: uuid("recorded_by").notNull().references(() => users.id),
    receivedAt: createdAt(),
  },
  (t) => [
    index().on(t.invoiceId),
    foreignKey({ columns: [t.tenantId, t.invoiceId], foreignColumns: [invoices.tenantId, invoices.id] }),
    check("payments_amount", sql`amount_minor > 0`),
    check("payments_method", sql`method in ('bank_transfer', 'cash', 'cheque', 'other')`),
    ...tenantIsolation("payments"),
  ],
);

/** Call credit is a ledger. The balance is the sum of its entries. */
export const creditEntries = pgTable(
  "credit_entries",
  {
    id: uuid().primaryKey(),
    tenantId: tenantId(),
    amountMinor: money("amount_minor"),
    reason: text().notNull(),
    createdBy: uuid("created_by").notNull().references(() => users.id),
    createdAt: createdAt(),
  },
  (t) => [index().on(t.tenantId), check("credit_entries_amount", sql`amount_minor <> 0`), ...tenantIsolation("credit_entries")],
);
