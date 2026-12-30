import { HttpStatus, Injectable } from "@nestjs/common";
import { and, count, desc, eq, exists, ilike, isNull, sql } from "drizzle-orm";
import {
  PAGE_SIZE,
  permissionCounts,
  type CallCheck,
  type CallList,
  type CallRecord,
  type Page,
  type RecordPermission,
  type SetPlace,
  type StartCall,
  type WithdrawPermission,
  type Workspace,
} from "@callcenter/contracts";
import { AppError, conflict, forbidden, notFound } from "../common/errors.js";
import type { Actor } from "../common/request-context.js";
import { Database, type Tx } from "../database/database.js";
import {
  callChecks,
  callOutcomes,
  callPermissions,
  calls,
  contactPhones,
  contacts,
  leads,
} from "../database/schema.js";
import { containing } from "../database/search.js";
import { canManage, lockLead, recordEvents, visibleLeads } from "../leads/lead-access.js";
import { displayPhone } from "../leads/phone.js";
import { readFacts } from "./call-facts.js";
import { evaluateCall } from "./evaluate.js";
import { placeOf } from "./number-place.js";

@Injectable()
export class CallsService {
  constructor(private readonly database: Database) {}

  /**
   * The only way to begin a call. The decision is saved whether or not it is allowed, and a call record can
   * only be made from an allowed one. A refusal is a normal answer, not an error, so that it is kept.
   */
  start(workspace: Workspace, actor: Actor, leadId: string, { number }: StartCall): Promise<CallCheck> {
    return this.database.tenant(workspace.id, async (tx) => {
      const lead = await lockLead(tx, workspace, leadId);
      if (lead.stageKind !== "open") throw conflict("lead_closed", "Reopen this lead before calling");
      await requireNumber(tx, lead.contactId, number);
      // Two people calling one number take turns, so the daily limit cannot be passed together.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`call:${workspace.id}:${number}`}, 0))`);
      const [contact] = await tx
        .select({ timeZone: contacts.timeZone })
        .from(contacts)
        .where(eq(contacts.id, lead.contactId));
      const facts = await readFacts(tx, [number], { kind: "live", knownZone: contact!.timeZone });
      const { ruleId, permissionId, screeningId, ...check } = evaluateCall(facts.get(number)!);
      const agentId = workspace.viewer.membershipId!;
      const [saved] = await tx
        .insert(callChecks)
        .values({
          tenantId: workspace.id,
          leadId,
          number,
          kind: "live",
          agentId,
          agentName: actor.name,
          allowed: check.allowed,
          reasons: check.reasons,
          zones: check.zones,
          ruleId,
          permissionId,
          screeningId,
        })
        .returning({ id: callChecks.id });
      if (check.allowed) {
        await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`agent-call:${agentId}`}, 0))`);
        // Starting another call means the last one is over, logged or not.
        await tx
          .update(calls)
          .set({ endedAt: new Date() })
          .where(and(eq(calls.agentId, agentId), isNull(calls.endedAt)));
        await tx.insert(calls).values({ tenantId: workspace.id, checkId: saved!.id, leadId, agentId, number });
      }
      return check;
    });
  }

  recordPermission(workspace: Workspace, actor: Actor, leadId: string, input: RecordPermission): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      // It can open a number the registry blocks, so agents cannot grant it to themselves.
      if (!canManage(workspace)) throw forbidden("forbidden", "Ask a manager to record permission");
      const lead = await lockLead(tx, workspace, leadId);
      await requireNumber(tx, lead.contactId, input.number);
      const { market } = placeOf(input.number);
      if (!market || !permissionCounts(input.basis, input.kind, market)) {
        throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, "permission_invalid", "That reason does not count here", {
          basis: input.kind === "automated" ? "Automated calls need written consent" : "This does not count in that country",
        });
      }
      await this.savePermission(tx, workspace, actor, leadId, { ...input, granted: true });
    });
  }

  /** Anyone working the lead can record this at once: it only ever makes calling stricter. */
  withdrawPermission(workspace: Workspace, actor: Actor, leadId: string, input: WithdrawPermission): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      const lead = await lockLead(tx, workspace, leadId);
      await requireNumber(tx, lead.contactId, input.number);
      const givenOn = new Date().toISOString().slice(0, 10);
      for (const kind of ["live", "automated"] as const) {
        await this.savePermission(tx, workspace, actor, leadId, { ...input, kind, givenOn, basis: null, granted: false });
      }
    });
  }

  setPlace(workspace: Workspace, actor: Actor, leadId: string, { timeZone }: SetPlace): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      const lead = await lockLead(tx, workspace, leadId);
      await tx.update(contacts).set({ timeZone }).where(eq(contacts.id, lead.contactId));
      await recordEvents(tx, workspace.id, { id: workspace.viewer.membershipId, name: actor.name }, [
        {
          leadId,
          kind: "edited",
          title: timeZone ? `Location time set to ${timeZone.replaceAll("_", " ")}` : "Location time removed",
        },
      ]);
    });
  }

  list(workspace: Workspace, query: CallList): Promise<Page<CallRecord>> {
    return this.database.tenant(workspace.id, async (tx) => {
      const where = and(
        exists(
          tx
            .select({ one: sql`1` })
            .from(leads)
            .where(and(eq(leads.id, callChecks.leadId), visibleLeads(tx, workspace))),
        ),
        query.status ? eq(callChecks.allowed, query.status === "called") : undefined,
        query.search ? ilike(contacts.name, containing(query.search)) : undefined,
      );
      const rows = await tx
        .select({
          id: callChecks.id,
          leadId: callChecks.leadId,
          leadName: contacts.name,
          number: callChecks.number,
          agent: callChecks.agentName,
          createdAt: callChecks.createdAt,
          allowed: callChecks.allowed,
          reasons: callChecks.reasons,
          outcome: callOutcomes.name,
        })
        .from(callChecks)
        .innerJoin(leads, eq(leads.id, callChecks.leadId))
        .innerJoin(contacts, eq(contacts.id, leads.contactId))
        .leftJoin(calls, eq(calls.checkId, callChecks.id))
        .leftJoin(callOutcomes, eq(callOutcomes.id, calls.outcomeId))
        .where(where)
        .orderBy(desc(callChecks.id))
        .limit(PAGE_SIZE)
        .offset((query.page - 1) * PAGE_SIZE);
      const [total] = await tx
        .select({ value: count() })
        .from(callChecks)
        .innerJoin(leads, eq(leads.id, callChecks.leadId))
        .innerJoin(contacts, eq(contacts.id, leads.contactId))
        .where(where);
      return {
        items: rows.map((row) => ({
          ...row,
          number: displayPhone(row.number),
          createdAt: row.createdAt.toISOString(),
        })),
        total: total!.value,
        page: query.page,
        pageSize: PAGE_SIZE,
      };
    });
  }

  private async savePermission(
    tx: Tx,
    workspace: Workspace,
    actor: Actor,
    leadId: string,
    input: Omit<RecordPermission, "basis"> & { basis: RecordPermission["basis"] | null; granted: boolean },
  ): Promise<void> {
    const recordedBy = workspace.viewer.membershipId!;
    await tx
      .insert(callPermissions)
      .values({ ...input, tenantId: workspace.id, recordedBy, recordedByName: actor.name });
    if (!input.granted && input.kind === "automated") return;
    await recordEvents(tx, workspace.id, { id: recordedBy, name: actor.name }, [
      {
        leadId,
        kind: "edited",
        title: `${input.granted ? "Permission to call recorded" : "Permission to call withdrawn"} for ${displayPhone(input.number)}`,
        body: input.evidence,
      },
    ]);
  }
}

async function requireNumber(tx: Tx, contactId: string, number: string): Promise<void> {
  const [phone] = await tx
    .select({ number: contactPhones.number })
    .from(contactPhones)
    .where(and(eq(contactPhones.contactId, contactId), eq(contactPhones.number, number)));
  if (!phone) throw notFound("Number");
}
