import { Injectable, type BeforeApplicationShutdown, type OnApplicationBootstrap } from "@nestjs/common";
import { waitUntil } from "@vercel/functions";
import { and, asc, eq, inArray, isNull, lt, or, sql } from "drizzle-orm";
import type { ImportRowStatus } from "@callcenter/contracts";
import { logger } from "../common/logger.js";
import { Database } from "../database/database.js";
import { importRows, leadImports } from "../database/schema.js";
import { createLeads, type NewLead } from "../leads/create-leads.js";
import { mapRow } from "./map-row.js";

const BATCH = 250;
const LEASE_MS = 60_000;
const MAX_ATTEMPTS = 5;
const POLL_MS = 5_000;

/**
 * Works through waiting imports. The database is the queue: each batch commits its leads and marks its rows
 * together, so a crash or restart continues at the next row, and several API instances never repeat one.
 */
@Injectable()
export class ImportRunner implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private timer: NodeJS.Timeout | undefined;
  private running: Promise<void> | undefined;
  private wokenWhileRunning = false;
  private stopping = false;

  constructor(private readonly database: Database) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => this.wake(), POLL_MS);
    this.wake();
  }

  async beforeApplicationShutdown(): Promise<void> {
    this.stopping = true;
    clearInterval(this.timer);
    await this.running;
  }

  wake(): void {
    if (this.stopping) return;
    if (this.running) {
      this.wokenWhileRunning = true;
      return;
    }
    this.running = this.drain()
      .catch((error: unknown) => logger.error({ err: error }, "import worker failed"))
      .finally(() => {
        this.running = undefined;
        if (this.wokenWhileRunning) {
          this.wokenWhileRunning = false;
          this.wake();
        }
      });
    // Serverless hosts pause a process once it has answered. This asks for time to finish; elsewhere it does nothing.
    waitUntil(this.running);
  }

  private async drain(): Promise<void> {
    for (let next = await this.claim(); next && !this.stopping; next = await this.claim()) {
      const { id, tenantId } = next;
      try {
        while (!this.stopping && (await this.runBatch(tenantId, id)));
        // Stopping early: give it back so another instance can continue at once.
        if (this.stopping) await this.release(id);
      } catch (error) {
        // The lease runs out by itself, which spaces the attempts.
        logger.error({ err: error, importId: id, tenantId }, "import batch failed");
      }
    }
  }

  /** Takes one import that nobody is working on. */
  private claim(): Promise<{ id: string; tenantId: string } | null> {
    const waiting = and(
      inArray(leadImports.status, ["queued", "running"]),
      or(isNull(leadImports.leaseUntil), lt(leadImports.leaseUntil, new Date())),
    );
    return this.database.platform(async (tx) => {
      const [found] = await tx
        .select({ id: leadImports.id, tenantId: leadImports.tenantId, attempts: leadImports.attempts })
        .from(leadImports)
        .where(waiting)
        .orderBy(asc(leadImports.id))
        .limit(1)
        .for("update", { skipLocked: true });
      if (!found) return null;
      const giveUp = found.attempts >= MAX_ATTEMPTS;
      await tx
        .update(leadImports)
        .set({
          status: giveUp ? "failed" : "running",
          leaseUntil: giveUp ? null : new Date(Date.now() + LEASE_MS),
          attempts: found.attempts + 1,
        })
        .where(eq(leadImports.id, found.id));
      return found;
    });
  }

  private async release(importId: string): Promise<void> {
    await this.database.platform((tx) =>
      tx
        .update(leadImports)
        .set({ leaseUntil: null, attempts: 0 })
        .where(and(eq(leadImports.id, importId), eq(leadImports.status, "running"))),
    );
  }

  /** Returns whether there is more to do. */
  private runBatch(tenantId: string, importId: string): Promise<boolean> {
    return this.database.tenant(tenantId, async (tx) => {
      const [job] = await tx.select().from(leadImports).where(eq(leadImports.id, importId)).for("update");
      if (job?.status !== "running") return false;
      const rows = await tx
        .select({ row: importRows.row, cells: importRows.cells })
        .from(importRows)
        .where(and(eq(importRows.importId, importId), eq(importRows.status, "pending")))
        .orderBy(asc(importRows.row))
        .limit(BATCH);
      if (rows.length === 0) {
        await tx
          .update(leadImports)
          .set({ status: "done", leaseUntil: null, finishedAt: new Date() })
          .where(eq(leadImports.id, importId));
        return false;
      }

      const done: { row: number; status: ImportRowStatus; problem: string | null; lead_id: string | null }[] = [];
      const valid: { row: number; lead: NewLead }[] = [];
      for (const { row, cells } of rows) {
        const mapped = mapRow(cells, job.mapping!, job.country!);
        if ("problem" in mapped) done.push({ row, status: "invalid", problem: mapped.problem, lead_id: null });
        else valid.push({ row, lead: mapped });
      }
      const results = await createLeads(
        tx,
        valid.map((item) => item.lead),
        {
          tenantId,
          actor: { id: job.createdBy, name: job.createdByName },
          sourceId: job.sourceId,
          importId,
          owner: job.share ? "share" : null,
          how: `Imported from ${job.fileName}`,
        },
      );
      for (const [index, result] of results.entries()) {
        const { row } = valid[index]!;
        if ("leadId" in result) done.push({ row, status: "imported", problem: null, lead_id: result.leadId });
        else if (result.refused === "blocked") {
          done.push({ row, status: "blocked", problem: "On your do-not-contact list", lead_id: null });
        } else done.push({ row, status: "duplicate", problem: "A lead already has this number", lead_id: null });
      }
      await tx.execute(sql`
        update import_rows set status = d.status, problem = d.problem, lead_id = d.lead_id
        from jsonb_to_recordset(${JSON.stringify(done)}::jsonb) as d("row" int, status text, problem text, lead_id uuid)
        where import_rows.import_id = ${importId} and import_rows."row" = d."row"`);
      await tx
        .update(leadImports)
        .set({ leaseUntil: new Date(Date.now() + LEASE_MS), attempts: 0 })
        .where(eq(leadImports.id, importId));
      return true;
    });
  }
}
