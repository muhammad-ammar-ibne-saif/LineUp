import { Injectable } from "@nestjs/common";
import { and, count, desc, eq, inArray, isNull, notExists, sql } from "drizzle-orm";
import {
  DAY_KEYS,
  REGISTRIES,
  type CallingStop,
  type CallRule,
  type CallSetup,
  type FinishScreening,
  type Hours,
  type Market,
  type SaveCallRule,
  type SaveCallSettings,
  type Screening,
  type StopCalling,
  type Workspace,
} from "@callcenter/contracts";
import { recordAudit } from "../audit/audit.js";
import { conflict, notFound, violatedConstraint } from "../common/errors.js";
import type { Actor } from "../common/request-context.js";
import { Database, type Tx } from "../database/database.js";
import {
  callHours,
  callingStops,
  callRuleHours,
  callRules,
  callSettings,
  contactPhones,
  leads,
  screeningNumbers,
  screenings,
  suppressions,
  tenants,
} from "../database/schema.js";
import { readTable } from "../imports/parse-file.js";
import { normalizePhone } from "../leads/phone.js";
import { readOpenStops, readOwnHours, readRule } from "./call-facts.js";
import { placeOf } from "./number-place.js";

const MARKETS: Market[] = ["GB", "US", "CA"];
/** One round stays small enough to download, check and upload in one go. */
const MAX_NUMBERS = 20_000;
/** Ask for a new check this many days before the old one runs out. */
const EARLY_DAYS = 5;

const hourRows = (hours: Hours) => DAY_KEYS.flatMap((day) => (hours[day] ? [{ day, ...hours[day] }] : []));
const alreadyStopped = (error: unknown) => {
  if (violatedConstraint(error) === "calling_stops_one_open") throw conflict("already_stopped", "Calling is already stopped");
  throw error;
};

@Injectable()
export class CallSetupService {
  constructor(private readonly database: Database) {}

  read(workspace: Workspace): Promise<CallSetup> {
    return this.database.tenant(workspace.id, async (tx) => {
      const [settings] = await tx.select().from(callSettings);
      const toScreen = { GB: 0, US: 0, CA: 0 };
      for (const market of MARKETS) toScreen[market] = (await numbersToScreen(tx, market)).length;
      return {
        hours: await readOwnHours(tx),
        maxCallsPerDay: settings!.maxCallsPerDay,
        stops: (await readOpenStops(tx)).map(toStop),
        rules: (await readRules(tx)).filter((rule) => rule.current),
        toScreen,
        screenings: await readScreenings(tx),
      };
    });
  }

  saveSettings(workspace: Workspace, actor: Actor, input: SaveCallSettings): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      await tx.update(callSettings).set({ maxCallsPerDay: input.maxCallsPerDay }).where(eq(callSettings.tenantId, workspace.id));
      await tx.delete(callHours).where(eq(callHours.tenantId, workspace.id));
      const rows = hourRows(input.hours);
      if (rows.length > 0) await tx.insert(callHours).values(rows.map((row) => ({ ...row, tenantId: workspace.id })));
      await recordAudit(tx, actor, { action: "calls.settings_changed", tenantId: workspace.id, detail: { ...input } });
    });
  }

  pause(workspace: Workspace, actor: Actor, input: StopCalling): Promise<void> {
    return this.database
      .tenant(workspace.id, async (tx) => {
        await tx
          .insert(callingStops)
          .values({ tenantId: workspace.id, byPlatform: false, reason: input.reason, startedByName: actor.name });
        await recordAudit(tx, actor, { action: "calls.paused", tenantId: workspace.id, detail: { ...input } });
      })
      .catch(alreadyStopped);
  }

  resume(workspace: Workspace, actor: Actor): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      const ended = await tx
        .update(callingStops)
        .set({ endedAt: new Date() })
        .where(and(eq(callingStops.tenantId, workspace.id), eq(callingStops.byPlatform, false), isNull(callingStops.endedAt)))
        .returning({ id: callingStops.id });
      if (ended.length > 0) await recordAudit(tx, actor, { action: "calls.resumed", tenantId: workspace.id });
    });
  }

  /** Collects the numbers that need a registry check. The call center checks them with its own subscription. */
  startScreening(workspace: Workspace, actor: Actor, market: Market): Promise<{ id: string }> {
    return this.database
      .tenant(workspace.id, async (tx) => {
        const numbers = (await numbersToScreen(tx, market)).slice(0, MAX_NUMBERS);
        if (numbers.length === 0) throw conflict("nothing_to_screen", "Every number already has a recent check");
        const [created] = await tx
          .insert(screenings)
          .values({
            tenantId: workspace.id,
            market,
            createdBy: workspace.viewer.membershipId!,
            createdByName: actor.name,
          })
          .returning({ id: screenings.id });
        const id = created!.id;
        await tx.execute(sql`
          insert into screening_numbers (tenant_id, screening_id, number)
          select ${workspace.id}, ${id}, value from jsonb_array_elements_text(${JSON.stringify(numbers)}::jsonb)`);
        await recordAudit(tx, actor, {
          action: "calls.screening_started",
          tenantId: workspace.id,
          target: REGISTRIES[market],
          detail: { numbers: numbers.length },
        });
        return { id };
      })
      .catch((error: unknown) => {
        if (violatedConstraint(error) === "screenings_one_open") {
          throw conflict("screening_open", "Finish or cancel the check that is already open");
        }
        throw error;
      });
  }

  /** National form without symbols, which is what registries accept and spreadsheets leave alone. */
  screeningFile(workspace: Workspace, id: string): Promise<string> {
    return this.database.tenant(workspace.id, async (tx) => {
      const { market } = await lockOpenScreening(tx, id);
      const rows = await tx
        .select({ number: screeningNumbers.number })
        .from(screeningNumbers)
        .where(eq(screeningNumbers.screeningId, id))
        .orderBy(screeningNumbers.number);
      const national = (number: string) => (market === "GB" ? `0${number.slice(3)}` : number.slice(2));
      return ["Phone", ...rows.map((row) => national(row.number))].join("\r\n");
    });
  }

  async finishScreening(
    workspace: Workspace,
    actor: Actor,
    id: string,
    input: FinishScreening,
    file: Buffer,
  ): Promise<{ listed: number; clear: number; unknown: number }> {
    const table = input.meaning === "none" ? [] : await readTable(file);
    return this.database.tenant(workspace.id, async (tx) => {
      const { market } = await lockOpenScreening(tx, id);
      const rule = await readRule(tx, market, new Date());
      const age = (Date.now() - Date.parse(input.checkedOn)) / 86_400_000;
      if (rule && age > rule.registryValidDays + 1) {
        throw conflict("check_too_old", "That check is already too old", {
          checkedOn: `Use a check from the last ${rule.registryValidDays} days`,
        });
      }
      const asked = new Set(
        (
          await tx
            .select({ number: screeningNumbers.number })
            .from(screeningNumbers)
            .where(eq(screeningNumbers.screeningId, id))
        ).map((row) => row.number),
      );
      const found = new Set<string>();
      const unknown = new Set<string>();
      for (const cell of table.flat()) {
        const number = cell && normalizePhone(cell, market);
        if (number) (asked.has(number) ? found : unknown).add(number);
      }
      // The wrong file must never clear anything.
      if (input.meaning !== "none" && found.size === 0) {
        throw conflict("no_matches", "None of the numbers from this check are in that file. Upload the registry's answer");
      }
      const listed = [...asked].filter((number) => (input.meaning === "clear" ? !found.has(number) : found.has(number)));
      await tx.update(screeningNumbers).set({ listed: false }).where(eq(screeningNumbers.screeningId, id));
      await tx.execute(sql`
        update screening_numbers set listed = true
        from jsonb_array_elements_text(${JSON.stringify(listed)}::jsonb) as l(number)
        where screening_numbers.screening_id = ${id} and screening_numbers.number = l.number`);
      await tx
        .update(screenings)
        .set({ status: "done", reference: input.reference, checkedOn: input.checkedOn, finishedAt: new Date() })
        .where(eq(screenings.id, id));
      const result = { listed: listed.length, clear: asked.size - listed.length, unknown: unknown.size };
      await recordAudit(tx, actor, {
        action: "calls.screening_finished",
        tenantId: workspace.id,
        target: REGISTRIES[market],
        detail: { ...input, ...result },
      });
      return result;
    });
  }

  /** Also undoes a finished check, for when the wrong file was uploaded. Its numbers then need a new one. */
  cancelScreening(workspace: Workspace, actor: Actor, id: string): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      const { market, status } = await lockScreening(tx, id);
      if (status === "cancelled") throw conflict("screening_closed", "This check was already discarded");
      await tx.update(screenings).set({ status: "cancelled", finishedAt: new Date() }).where(eq(screenings.id, id));
      await recordAudit(tx, actor, {
        action: "calls.screening_cancelled",
        tenantId: workspace.id,
        target: REGISTRIES[market],
      });
    });
  }

  platformRead(): Promise<{ stop: CallingStop | null; rules: CallRule[] }> {
    return this.database.platform(async (tx) => {
      const [stop] = await tx
        .select()
        .from(callingStops)
        .where(and(isNull(callingStops.tenantId), isNull(callingStops.endedAt)));
      return { stop: stop ? toStop(stop) : null, rules: await readRules(tx) };
    });
  }

  publishRule(actor: Actor, input: SaveCallRule): Promise<void> {
    const now = new Date();
    // "Today" starts now: calls made this morning were decided by the old rule.
    const isToday = input.effectiveFrom === now.toISOString().slice(0, 10);
    return this.database.platform(async (tx) => {
      const [created] = await tx
        .insert(callRules)
        .values({
          market: input.market,
          effectiveFrom: isToday ? now : new Date(`${input.effectiveFrom}T00:00:00Z`),
          registryValidDays: input.registryValidDays,
          note: input.note,
          createdBy: actor.userId,
          createdByName: actor.name,
        })
        .returning({ id: callRules.id });
      await tx.insert(callRuleHours).values(hourRows(input.hours).map((row) => ({ ...row, ruleId: created!.id })));
      await recordAudit(tx, actor, { action: "calls.rule_published", target: input.market, detail: { ...input } });
    });
  }

  /** `tenantId` empty stops every call center at once. */
  platformStop(actor: Actor, tenantId: string | null, input: StopCalling): Promise<void> {
    return this.database
      .platform(async (tx) => {
        const name = tenantId ? await tenantName(tx, tenantId) : "All call centers";
        await tx
          .insert(callingStops)
          .values({ tenantId, byPlatform: true, reason: input.reason, startedByName: actor.name });
        await recordAudit(tx, actor, { action: "calls.stopped", tenantId, target: name, detail: { ...input } });
      })
      .catch(alreadyStopped);
  }

  platformResume(actor: Actor, tenantId: string | null): Promise<void> {
    return this.database.platform(async (tx) => {
      const ended = await tx
        .update(callingStops)
        .set({ endedAt: new Date() })
        .where(
          and(
            tenantId ? eq(callingStops.tenantId, tenantId) : isNull(callingStops.tenantId),
            eq(callingStops.byPlatform, true),
            isNull(callingStops.endedAt),
          ),
        )
        .returning({ id: callingStops.id });
      if (ended.length === 0) return;
      const target = tenantId ? await tenantName(tx, tenantId) : "All call centers";
      await recordAudit(tx, actor, { action: "calls.allowed_again", tenantId, target });
    });
  }
}

export const toStop = (stop: typeof callingStops.$inferSelect): CallingStop => ({
  id: stop.id,
  byPlatform: stop.byPlatform,
  reason: stop.reason,
  startedBy: stop.startedByName,
  createdAt: stop.createdAt.toISOString(),
});

async function tenantName(tx: Tx, tenantId: string): Promise<string> {
  const [tenant] = await tx.select({ name: tenants.name }).from(tenants).where(eq(tenants.id, tenantId));
  if (!tenant) throw notFound("Call center");
  return tenant.name;
}

async function readRules(tx: Tx): Promise<CallRule[]> {
  const rows = await tx.select().from(callRules).orderBy(callRules.market, desc(callRules.effectiveFrom), desc(callRules.id));
  const hours = await tx.select().from(callRuleHours);
  const now = new Date();
  const inForce = new Map<Market, string>();
  for (const row of rows) if (row.effectiveFrom <= now && !inForce.has(row.market)) inForce.set(row.market, row.id);
  return rows.map((row) => ({
    id: row.id,
    market: row.market,
    hours: Object.fromEntries(
      hours.filter((item) => item.ruleId === row.id).map(({ day, opens, closes }) => [day, { opens, closes }]),
    ),
    registryValidDays: row.registryValidDays,
    effectiveFrom: row.effectiveFrom.toISOString(),
    note: row.note,
    createdBy: row.createdByName,
    current: inForce.get(row.market) === row.id,
  }));
}

async function readScreenings(tx: Tx): Promise<Screening[]> {
  const rows = await tx.select().from(screenings).orderBy(desc(screenings.id)).limit(20);
  if (rows.length === 0) return [];
  const totals = await tx
    .select({
      id: screeningNumbers.screeningId,
      numbers: count(),
      listed: sql<number>`count(*) filter (where ${screeningNumbers.listed})`.mapWith(Number),
    })
    .from(screeningNumbers)
    .where(inArray(screeningNumbers.screeningId, rows.map((row) => row.id)))
    .groupBy(screeningNumbers.screeningId);
  return rows.map((row) => {
    const total = totals.find((item) => item.id === row.id);
    return {
      id: row.id,
      market: row.market,
      status: row.status,
      numbers: total?.numbers ?? 0,
      listed: total?.listed ?? 0,
      reference: row.reference,
      checkedOn: row.checkedOn,
      createdBy: row.createdByName,
      createdAt: row.createdAt.toISOString(),
    };
  });
}

/** Numbers on open leads that are not blocked and whose last check is missing or nearly out of date. */
async function numbersToScreen(tx: Tx, market: Market): Promise<string[]> {
  const rule = await readRule(tx, market, new Date());
  const keepFor = Math.max(0, (rule?.registryValidDays ?? 0) - EARLY_DAYS);
  const rows = await tx
    .select({ number: contactPhones.number })
    .from(contactPhones)
    .innerJoin(leads, eq(leads.contactId, contactPhones.contactId))
    .where(
      and(
        isNull(leads.closedAt),
        isNull(leads.archivedAt),
        sql`${contactPhones.number} like ${market === "GB" ? "+44%" : "+1%"}`,
        notExists(tx.select({ one: sql`1` }).from(suppressions).where(eq(suppressions.number, contactPhones.number))),
        notExists(
          tx
            .select({ one: sql`1` })
            .from(screeningNumbers)
            .innerJoin(screenings, eq(screenings.id, screeningNumbers.screeningId))
            .where(
              and(
                eq(screeningNumbers.number, contactPhones.number),
                eq(screenings.market, market),
                eq(screenings.status, "done"),
                sql`${screenings.checkedOn} >= current_date - ${keepFor}::int`,
              ),
            ),
        ),
      ),
    )
    .orderBy(contactPhones.number);
  // The US and Canada share +1, so the area code decides.
  return rows.map((row) => row.number).filter((number) => placeOf(number).market === market);
}

async function lockScreening(tx: Tx, id: string) {
  const [found] = await tx.select().from(screenings).where(eq(screenings.id, id)).for("update");
  if (!found) throw notFound("Registry check");
  return found;
}

async function lockOpenScreening(tx: Tx, id: string) {
  const found = await lockScreening(tx, id);
  if (found.status !== "open") throw conflict("screening_closed", "This check is already finished");
  return found;
}
