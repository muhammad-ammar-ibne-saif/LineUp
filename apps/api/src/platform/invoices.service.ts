import { Injectable } from "@nestjs/common";
import { and, count, desc, eq, ilike, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import {
  INVOICE_STATUSES,
  PAGE_SIZE,
  type CreateInvoice,
  type InvoiceDetail,
  type InvoiceRow,
  type Page,
  type PageQuery,
  type PlatformOverview,
  type RecordPayment,
} from "@callcenter/contracts";
import { recordAudit } from "../audit/audit.js";
import { conflict, notFound, violatedConstraint } from "../common/errors.js";
import type { Actor } from "../common/request-context.js";
import { Database, type Tx } from "../database/database.js";
import { containing } from "../database/search.js";
import { invoiceLines, invoices, payments, plans, subscriptions, tenants } from "../database/schema.js";

// Table names are written out: Drizzle shortens columns to "id" in single-table queries, which would
// then mean the inner table.
const total = sql<number>`(
  select coalesce(sum(l.quantity * l.unit_minor), 0) from invoice_lines l where l.invoice_id = invoices.id
)`.mapWith(Number);
const paid = sql<number>`(
  select coalesce(sum(p.amount_minor), 0) from payments p where p.invoice_id = invoices.id
)`.mapWith(Number);
const overdue = sql<boolean>`(invoices.status = 'issued' and invoices.due_at < now())`;

/** Works for the platform and, limited by row-level security, inside one call center. */
export async function readInvoices(tx: Tx, where: SQL | undefined, page = 1): Promise<InvoiceRow[]> {
  const rows = await tx
    .select({
      id: invoices.id,
      number: invoices.number,
      tenantId: invoices.tenantId,
      tenantName: tenants.name,
      status: invoices.status,
      currency: invoices.currency,
      totalMinor: total,
      paidMinor: paid,
      issuedAt: invoices.issuedAt,
      dueAt: invoices.dueAt,
      overdue,
    })
    .from(invoices)
    .innerJoin(tenants, eq(tenants.id, invoices.tenantId))
    .where(where)
    .orderBy(desc(invoices.id))
    .limit(PAGE_SIZE)
    .offset((page - 1) * PAGE_SIZE);
  return rows.map((row) => ({
    ...row,
    issuedAt: row.issuedAt?.toISOString() ?? null,
    dueAt: row.dueAt?.toISOString() ?? null,
  }));
}

export async function outstandingByCurrency(tx: Tx): Promise<{
  totals: PlatformOverview["outstanding"];
  overdue: { tenantId: string; name: string }[];
}> {
  const totals = await tx
    .select({
      currency: invoices.currency,
      amountMinor: sql<number>`sum(${total} - ${paid})`.mapWith(Number),
      overdueMinor: sql<number>`coalesce(sum(${total} - ${paid}) filter (where ${overdue}), 0)`.mapWith(Number),
    })
    .from(invoices)
    .where(eq(invoices.status, "issued"))
    .groupBy(invoices.currency);
  const late = await tx
    .selectDistinct({ tenantId: tenants.id, name: tenants.name })
    .from(invoices)
    .innerJoin(tenants, eq(tenants.id, invoices.tenantId))
    .where(overdue)
    .orderBy(tenants.name)
    .limit(10);
  return { totals, overdue: late };
}

@Injectable()
export class InvoicesService {
  constructor(private readonly database: Database) {}

  list(query: PageQuery): Promise<Page<InvoiceRow>> {
    const search = query.search ? containing(query.search) : null;
    const status = INVOICE_STATUSES.find((value) => value === query.status);
    const where = and(
      search ? or(ilike(invoices.number, search), ilike(tenants.name, search)) : undefined,
      status ? eq(invoices.status, status) : undefined,
      query.status === "overdue" ? overdue : undefined,
    );
    return this.database.platform(async (tx) => {
      const [matching] = await tx
        .select({ value: count() })
        .from(invoices)
        .innerJoin(tenants, eq(tenants.id, invoices.tenantId))
        .where(where);
      const items = await readInvoices(tx, where, query.page);
      return { items, total: matching!.value, page: query.page, pageSize: PAGE_SIZE };
    });
  }

  detail(invoiceId: string): Promise<InvoiceDetail> {
    return this.database.platform(async (tx) => {
      const [invoice] = await readInvoices(tx, eq(invoices.id, invoiceId));
      if (!invoice) throw notFound("Invoice");
      const [period] = await tx
        .select({ periodStart: invoices.periodStart, periodEnd: invoices.periodEnd })
        .from(invoices)
        .where(eq(invoices.id, invoiceId));
      const lines = await tx
        .select({
          id: invoiceLines.id,
          description: invoiceLines.description,
          quantity: invoiceLines.quantity,
          unitMinor: invoiceLines.unitMinor,
        })
        .from(invoiceLines)
        .where(eq(invoiceLines.invoiceId, invoiceId))
        .orderBy(invoiceLines.id);
      const received = await tx
        .select({
          id: payments.id,
          amountMinor: payments.amountMinor,
          method: payments.method,
          reference: payments.reference,
          receivedAt: payments.receivedAt,
        })
        .from(payments)
        .where(eq(payments.invoiceId, invoiceId))
        .orderBy(payments.receivedAt);
      return {
        ...invoice,
        ...period!,
        lines,
        payments: received.map((item) => ({ ...item, receivedAt: item.receivedAt.toISOString() })),
      };
    });
  }

  /** Drafts this month's invoice from the current plan. Prices are copied, so later changes do not alter it. */
  create(actor: Actor, input: CreateInvoice): Promise<{ id: string }> {
    return this.database
      .platform(async (tx) => {
        const [billed] = await tx
          .select({ tenant: tenants, plan: plans, seats: subscriptions.seats })
          .from(tenants)
          .innerJoin(subscriptions, and(eq(subscriptions.tenantId, tenants.id), isNull(subscriptions.endedAt)))
          .innerJoin(plans, eq(plans.id, subscriptions.planId))
          .where(and(eq(tenants.id, input.tenantId), ne(tenants.status, "closed")));
        if (!billed) throw notFound("Open call center");
        const now = new Date();
        const day = (month: number, date: number) =>
          new Date(Date.UTC(now.getUTCFullYear(), month, date)).toISOString().slice(0, 10);
        const [invoice] = await tx
          .insert(invoices)
          .values({
            tenantId: input.tenantId,
            currency: billed.plan.currency,
            periodStart: day(now.getUTCMonth(), 1),
            periodEnd: day(now.getUTCMonth() + 1, 0),
            dueInDays: input.dueInDays,
          })
          .returning({ id: invoices.id, number: invoices.number });
        const { id, number } = invoice!;
        const lines = [
          { description: `${billed.plan.name} plan`, quantity: 1, unitMinor: billed.plan.baseMinor },
          { description: "Agent seats", quantity: billed.seats, unitMinor: billed.plan.seatMinor },
          ...input.extraLines,
        ].filter((line) => line.unitMinor > 0);
        if (lines.length === 0) throw conflict("invoice_empty", "This plan is free, so there is nothing to invoice");
        await tx
          .insert(invoiceLines)
          .values(lines.map((line) => ({ ...line, tenantId: input.tenantId, invoiceId: id })));
        await recordAudit(tx, actor, { action: "invoice.created", tenantId: input.tenantId, target: number });
        return { id };
      })
      .catch((error: unknown) => {
        if (violatedConstraint(error) === "invoices_one_per_period") {
          throw conflict("invoice_exists", "This call center already has an invoice for this month");
        }
        throw error;
      });
  }

  issue(actor: Actor, invoiceId: string): Promise<void> {
    return this.database.platform(async (tx) => {
      const invoice = await lockInvoice(tx, invoiceId);
      if (invoice.status !== "draft") throw conflict("invoice_status", "Only a draft can be issued");
      const issuedAt = new Date();
      await tx
        .update(invoices)
        .set({ status: "issued", issuedAt, dueAt: new Date(issuedAt.getTime() + invoice.dueInDays * 86_400_000) })
        .where(eq(invoices.id, invoiceId));
      await recordAudit(tx, actor, { action: "invoice.issued", tenantId: invoice.tenantId, target: invoice.number });
    });
  }

  void(actor: Actor, invoiceId: string): Promise<void> {
    return this.database.platform(async (tx) => {
      const invoice = await lockInvoice(tx, invoiceId);
      if (invoice.status !== "draft" && invoice.status !== "issued") {
        throw conflict("invoice_status", `A ${invoice.status} invoice cannot be voided`);
      }
      const { paidMinor } = await amounts(tx, invoiceId);
      if (paidMinor > 0) throw conflict("invoice_has_payments", "An invoice with payments cannot be voided");
      await tx.update(invoices).set({ status: "void" }).where(eq(invoices.id, invoiceId));
      await recordAudit(tx, actor, { action: "invoice.voided", tenantId: invoice.tenantId, target: invoice.number });
    });
  }

  recordPayment(actor: Actor, invoiceId: string, input: RecordPayment): Promise<void> {
    return this.database.platform(async (tx) => {
      const invoice = await lockInvoice(tx, invoiceId);
      const [repeat] = await tx
        .select({ invoiceId: payments.invoiceId })
        .from(payments)
        .where(eq(payments.id, input.idempotencyKey));
      // The same form sent twice: the first one already counted.
      if (repeat?.invoiceId === invoiceId) return;
      if (invoice.status !== "issued") throw conflict("invoice_status", "Only an issued invoice can take a payment");
      const { totalMinor, paidMinor } = await amounts(tx, invoiceId);
      const due = totalMinor - paidMinor;
      if (input.amountMinor > due) {
        throw conflict("payment_too_large", "The payment is more than the amount due", {
          amountMinor: "More than the amount due",
        });
      }
      await tx.insert(payments).values({
        id: input.idempotencyKey,
        tenantId: invoice.tenantId,
        invoiceId,
        amountMinor: input.amountMinor,
        method: input.method,
        reference: input.reference,
        recordedBy: actor.userId,
      });
      if (input.amountMinor === due) {
        await tx.update(invoices).set({ status: "paid" }).where(eq(invoices.id, invoiceId));
      }
      await recordAudit(tx, actor, {
        action: "payment.recorded",
        tenantId: invoice.tenantId,
        target: invoice.number,
        detail: { amountMinor: input.amountMinor, method: input.method, reference: input.reference },
      });
    });
  }
}

async function lockInvoice(tx: Tx, invoiceId: string) {
  const [invoice] = await tx.select().from(invoices).where(eq(invoices.id, invoiceId)).for("update");
  if (!invoice) throw notFound("Invoice");
  return invoice;
}

async function amounts(tx: Tx, invoiceId: string): Promise<{ totalMinor: number; paidMinor: number }> {
  const [row] = await tx
    .select({ totalMinor: total, paidMinor: paid })
    .from(invoices)
    .where(eq(invoices.id, invoiceId));
  return row!;
}
