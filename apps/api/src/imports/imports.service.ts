import { Injectable } from "@nestjs/common";
import { and, asc, count, desc, eq, exists, inArray, isNull, notExists, sql } from "drizzle-orm";
import type {
  ImportDetail,
  ImportRowStatus,
  ImportSummary,
  StartImport,
  Workspace,
} from "@callcenter/contracts";
import { recordAudit } from "../audit/audit.js";
import { conflict, notFound } from "../common/errors.js";
import type { Actor } from "../common/request-context.js";
import { Database, type Tx } from "../database/database.js";
import { calls, importRows, leadImports, leads, leadSources, leadStages } from "../database/schema.js";
import { cancelTransfers } from "../leads/assignment.js";
import { ImportRunner } from "./import.runner.js";
import { suggestMapping } from "./map-row.js";
import { parseFile } from "./parse-file.js";

@Injectable()
export class ImportsService {
  constructor(
    private readonly database: Database,
    private readonly runner: ImportRunner,
  ) {}

  list(workspace: Workspace): Promise<ImportSummary[]> {
    return this.database.tenant(workspace.id, async (tx) => {
      const imports = await tx.select().from(leadImports).orderBy(desc(leadImports.id)).limit(50);
      const totals = await countRows(tx, imports.map((item) => item.id));
      return imports.map((item) => summarize(item, totals));
    });
  }

  detail(workspace: Workspace, importId: string): Promise<ImportDetail> {
    return this.database.tenant(workspace.id, async (tx) => {
      const [found] = await tx.select().from(leadImports).where(eq(leadImports.id, importId));
      if (!found) throw notFound("Import");
      // The page asks every moment while an import runs, which also restarts one that was cut off.
      if (found.status === "queued" || found.status === "running") this.runner.wake();
      const sample = await tx
        .select({ cells: importRows.cells })
        .from(importRows)
        .where(eq(importRows.importId, importId))
        .orderBy(asc(importRows.row))
        .limit(3);
      const problems = await tx
        .select({
          row: importRows.row,
          status: importRows.status,
          problem: importRows.problem,
          cells: importRows.cells,
        })
        .from(importRows)
        .where(and(eq(importRows.importId, importId), inArray(importRows.status, ["invalid", "duplicate", "blocked"])))
        .orderBy(asc(importRows.row))
        .limit(200);
      return {
        ...summarize(found, await countRows(tx, [importId])),
        columns: found.columns,
        sample: sample.map((row) => row.cells),
        suggested: suggestMapping(found.columns),
        problems,
      };
    });
  }

  async upload(workspace: Workspace, actor: Actor, fileName: string, file: Buffer): Promise<{ id: string }> {
    const { columns, rows } = await parseFile(file);
    return this.database.tenant(workspace.id, async (tx) => {
      const [created] = await tx
        .insert(leadImports)
        .values({
          tenantId: workspace.id,
          fileName,
          columns,
          createdBy: workspace.viewer.membershipId!,
          createdByName: actor.name,
        })
        .returning({ id: leadImports.id });
      const id = created!.id;
      await tx.execute(sql`
        insert into import_rows (tenant_id, import_id, "row", cells)
        select ${workspace.id}, ${id}, r."row", r.cells
        from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as r("row" int, cells jsonb)`);
      return { id };
    });
  }

  async start(workspace: Workspace, actor: Actor, importId: string, input: StartImport): Promise<void> {
    await this.database.tenant(workspace.id, async (tx) => {
      const found = await lockImport(tx, importId);
      if (found.status !== "mapping") throw conflict("import_started", "This import has already started");
      await tx
        .insert(leadSources)
        .values({ tenantId: workspace.id, name: input.sourceName })
        .onConflictDoNothing();
      const [source] = await tx
        .select({ id: leadSources.id })
        .from(leadSources)
        .where(sql`lower(${leadSources.name}) = lower(${input.sourceName})`);
      await tx
        .update(leadImports)
        .set({
          status: "queued",
          mapping: input.mapping,
          country: input.country,
          sourceId: source!.id,
          share: input.share,
        })
        .where(eq(leadImports.id, importId));
      await recordAudit(tx, actor, {
        action: "leads.import_started",
        tenantId: workspace.id,
        target: found.fileName,
        detail: { source: input.sourceName },
      });
    });
    this.runner.wake();
  }

  /** Removes the leads nobody has worked on yet, and keeps the rest. */
  undo(workspace: Workspace, actor: Actor, importId: string): Promise<{ removed: number; kept: number }> {
    return this.database.tenant(workspace.id, async (tx) => {
      const found = await lockImport(tx, importId);
      if (found.status !== "done" && found.status !== "failed") {
        throw conflict("import_status", "Only a finished import can be undone");
      }
      const removed = await tx
        .update(leads)
        .set({ archivedAt: new Date(), version: sql`${leads.version} + 1` })
        .where(
          and(
            eq(leads.importId, importId),
            isNull(leads.archivedAt),
            isNull(leads.lastActivityAt),
            notExists(tx.select({ one: sql`1` }).from(calls).where(eq(calls.leadId, leads.id))),
            exists(
              tx
                .select({ one: sql`1` })
                .from(leadStages)
                .where(and(eq(leadStages.id, leads.stageId), eq(leadStages.kind, "open"))),
            ),
          ),
        )
        .returning({ id: leads.id });
      await cancelTransfers(tx, removed.map((lead) => lead.id));
      const [kept] = await tx
        .select({ value: count() })
        .from(leads)
        .where(and(eq(leads.importId, importId), isNull(leads.archivedAt)));
      await tx.update(leadImports).set({ status: "undone" }).where(eq(leadImports.id, importId));
      await recordAudit(tx, actor, {
        action: "leads.import_undone",
        tenantId: workspace.id,
        target: found.fileName,
        detail: { removed: removed.length, kept: kept!.value },
      });
      return { removed: removed.length, kept: kept!.value };
    });
  }
}

async function lockImport(tx: Tx, importId: string) {
  const [found] = await tx.select().from(leadImports).where(eq(leadImports.id, importId)).for("update");
  if (!found) throw notFound("Import");
  return found;
}

function countRows(tx: Tx, importIds: string[]) {
  if (importIds.length === 0) return Promise.resolve([]);
  return tx
    .select({ importId: importRows.importId, status: importRows.status, value: count() })
    .from(importRows)
    .where(inArray(importRows.importId, importIds))
    .groupBy(importRows.importId, importRows.status);
}

function summarize(
  item: typeof leadImports.$inferSelect,
  totals: { importId: string; status: ImportRowStatus; value: number }[],
): ImportSummary {
  const rows: ImportSummary["rows"] = { pending: 0, imported: 0, duplicate: 0, blocked: 0, invalid: 0 };
  for (const total of totals) if (total.importId === item.id) rows[total.status] = total.value;
  return {
    id: item.id,
    fileName: item.fileName,
    status: item.status,
    createdBy: item.createdByName,
    createdAt: item.createdAt.toISOString(),
    rows,
  };
}
