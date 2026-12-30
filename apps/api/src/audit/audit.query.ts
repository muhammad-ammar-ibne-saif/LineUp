import { and, count, desc, eq, ilike, or, type SQL } from "drizzle-orm";
import { PAGE_SIZE, type AuditRow, type Page, type PageQuery } from "@callcenter/contracts";
import type { Tx } from "../database/database.js";
import { auditEvents, tenants } from "../database/schema.js";
import { containing } from "../database/search.js";

export async function readAudit(tx: Tx, query: PageQuery, scope?: SQL): Promise<Page<AuditRow>> {
  const search = query.search ? containing(query.search) : null;
  const where = and(
    scope,
    search
      ? or(ilike(auditEvents.action, search), ilike(auditEvents.actorName, search), ilike(auditEvents.target, search))
      : undefined,
  );
  const rows = await tx
    .select({
      id: auditEvents.id,
      action: auditEvents.action,
      actor: auditEvents.actorName,
      target: auditEvents.target,
      tenantName: tenants.name,
      detail: auditEvents.detail,
      ipAddress: auditEvents.ipAddress,
      createdAt: auditEvents.createdAt,
    })
    .from(auditEvents)
    .leftJoin(tenants, eq(tenants.id, auditEvents.tenantId))
    .where(where)
    .orderBy(desc(auditEvents.id))
    .limit(PAGE_SIZE)
    .offset((query.page - 1) * PAGE_SIZE);
  const [total] = await tx.select({ value: count() }).from(auditEvents).where(where);
  return {
    items: rows.map((row) => ({ ...row, createdAt: row.createdAt.toISOString() })),
    total: total!.value,
    page: query.page,
    pageSize: PAGE_SIZE,
  };
}
