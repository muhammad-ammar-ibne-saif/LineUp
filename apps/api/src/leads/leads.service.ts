import { HttpStatus, Injectable } from "@nestjs/common";
import { and, asc, count, desc, eq, gte, ilike, inArray, isNull, or, sql, type SQL } from "drizzle-orm";
import {
  LEAD_PAGE_SIZE,
  MARKET_CURRENCY,
  type AddNote,
  type BoardColumn,
  type CreateLead,
  type LeadDetail,
  type LeadList,
  type LeadOptions,
  type LeadReport,
  type LeadRow,
  type LogOutcome,
  type MoveLead,
  type Page,
  type QueueReason,
  type ScheduleFollowUp,
  type Stage,
  type UpdateLead,
  type WorkQueue,
  type Workspace,
} from "@callcenter/contracts";
import { readFacts } from "../calls/call-facts.js";
import { evaluateCall, validPermission } from "../calls/evaluate.js";
import { AppError, conflict, notFound } from "../common/errors.js";
import type { Actor } from "../common/request-context.js";
import { Database, type Tx } from "../database/database.js";
import {
  callOutcomes,
  calls,
  contactPhones,
  contacts,
  followUps,
  leadEvents,
  leads,
  leadSources,
  leadStages,
  memberships,
  teams,
  users,
} from "../database/schema.js";
import { containing } from "../database/search.js";
import { readAgents, readAssignment } from "./assignment.js";
import { createLeads } from "./create-leads.js";
import { canManage, changeStage, closeFollowUp, lockLead, recordEvents, touchLead, visibleLeads } from "./lead-access.js";
import { displayPhone, requirePhone } from "./phone.js";
import { readTransfers } from "./transfers.service.js";

const memberOf = (workspace: Workspace, actor: Actor) => ({ id: workspace.viewer.membershipId, name: actor.name });

const leadRow = {
  id: leads.id,
  name: contacts.name,
  company: contacts.company,
  phone: contactPhones.number,
  stage: { id: leadStages.id, name: leadStages.name, kind: leadStages.kind },
  ownerId: leads.ownerId,
  ownerName: users.name,
  source: leadSources.name,
  valueMinor: leads.valueMinor,
  followUpAt: followUps.dueAt,
  lastActivityAt: leads.lastActivityAt,
  createdAt: leads.createdAt,
  version: leads.version,
};

/** Each join finds at most one row, so counts and pages stay right. */
function selectLeads<T extends Record<string, SQL.Aliased | SQL>>(tx: Tx, extra: T = {} as T) {
  return tx
    .select({ ...leadRow, ...extra })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .innerJoin(leadStages, eq(leadStages.id, leads.stageId))
    .innerJoin(contactPhones, and(eq(contactPhones.contactId, leads.contactId), eq(contactPhones.isPrimary, true)))
    .leftJoin(leadSources, eq(leadSources.id, leads.sourceId))
    .leftJoin(followUps, and(eq(followUps.leadId, leads.id), eq(followUps.status, "open")))
    .leftJoin(memberships, eq(memberships.id, leads.ownerId))
    .leftJoin(users, eq(users.id, memberships.userId));
}

interface RawLead extends Omit<LeadRow, "owner" | "followUpAt" | "lastActivityAt" | "createdAt"> {
  ownerId: string | null;
  ownerName: string | null;
  followUpAt: Date | null;
  lastActivityAt: Date | null;
  createdAt: Date;
}

function toRow(raw: RawLead): LeadRow {
  return {
    id: raw.id,
    name: raw.name,
    company: raw.company,
    phone: displayPhone(raw.phone),
    stage: raw.stage,
    owner: raw.ownerId ? { id: raw.ownerId, name: raw.ownerName ?? "Unknown" } : null,
    source: raw.source,
    valueMinor: raw.valueMinor,
    followUpAt: raw.followUpAt?.toISOString() ?? null,
    lastActivityAt: raw.lastActivityAt?.toISOString() ?? null,
    createdAt: raw.createdAt.toISOString(),
    version: raw.version,
  };
}

const isOpen = isNull(leads.closedAt);

@Injectable()
export class LeadsService {
  constructor(private readonly database: Database) {}

  options(workspace: Workspace): Promise<LeadOptions> {
    return this.database.tenant(workspace.id, async (tx) => ({
      currency: MARKET_CURRENCY[workspace.market],
      stages: await activeStages(tx),
      outcomes: await tx
        .select({ id: callOutcomes.id, name: callOutcomes.name, effect: callOutcomes.effect })
        .from(callOutcomes)
        .where(eq(callOutcomes.isActive, true))
        .orderBy(callOutcomes.position),
      sources: await tx
        .select({ id: leadSources.id, name: leadSources.name })
        .from(leadSources)
        .orderBy(asc(leadSources.name)),
      agents: (await readAgents(tx)).map(({ lastAssignedAt: _lastAssignedAt, ...agent }) => agent),
      teams: await tx.select({ id: teams.id, name: teams.name }).from(teams).orderBy(asc(teams.name)),
    }));
  }

  list(workspace: Workspace, query: LeadList): Promise<Page<LeadRow>> {
    return this.database.tenant(workspace.id, async (tx) => {
      const where = and(
        visibleLeads(tx, workspace),
        query.search ? matches(tx, query.search) : undefined,
        query.stage ? eq(leads.stageId, query.stage) : undefined,
        query.source ? eq(leads.sourceId, query.source) : undefined,
        query.owner === "none" ? isNull(leads.ownerId) : query.owner ? eq(leads.ownerId, query.owner) : undefined,
      );
      const rows = await selectLeads(tx)
        .where(where)
        .orderBy(desc(leads.id))
        .limit(LEAD_PAGE_SIZE)
        .offset((query.page - 1) * LEAD_PAGE_SIZE);
      const [total] = await tx
        .select({ value: count() })
        .from(leads)
        .innerJoin(contacts, eq(contacts.id, leads.contactId))
        .where(where);
      return { items: rows.map(toRow), total: total!.value, page: query.page, pageSize: LEAD_PAGE_SIZE };
    });
  }

  board(workspace: Workspace): Promise<BoardColumn[]> {
    return this.database.tenant(workspace.id, async (tx) => {
      const visible = visibleLeads(tx, workspace);
      const totals = await tx
        .select({
          stageId: leads.stageId,
          count: count(),
          valueMinor: sql<number>`coalesce(sum(${leads.valueMinor}), 0)`.mapWith(Number),
        })
        .from(leads)
        .where(visible)
        .groupBy(leads.stageId);
      const columns: BoardColumn[] = [];
      for (const stage of await activeStages(tx)) {
        const total = totals.find((item) => item.stageId === stage.id);
        const rows = total
          ? await selectLeads(tx)
              .where(and(visible, eq(leads.stageId, stage.id)))
              .orderBy(sql`${leads.lastActivityAt} desc nulls last`, desc(leads.id))
              .limit(30)
          : [];
        columns.push({
          ...stage,
          count: total?.count ?? 0,
          valueMinor: total?.valueMinor ?? 0,
          leads: rows.map(toRow),
        });
      }
      return columns;
    });
  }

  /** What one agent should do next: due callbacks, then new leads, then leads with nothing planned. */
  queue(workspace: Workspace): Promise<WorkQueue> {
    return this.database.tenant(workspace.id, async (tx) => {
      const me = workspace.viewer.membershipId!;
      const reason = sql<QueueReason>`case
        when ${followUps.dueAt} <= now() then 'due'
        when ${followUps.dueAt} is not null then 'later'
        when ${leads.lastActivityAt} is null then 'new'
        else 'open' end`;
      const order = sql`array_position(array['due', 'new', 'open', 'later'], ${reason})`;
      const mine = and(eq(leads.ownerId, me), isOpen, isNull(leads.archivedAt));
      const rows = await selectLeads(tx, { reason: reason.as("reason") })
        .where(mine)
        .orderBy(order, asc(followUps.dueAt), sql`${leads.lastActivityAt} asc nulls first`, asc(leads.id))
        .limit(100);
      const totals = await tx
        .select({ reason: reason.as("reason"), value: count() })
        .from(leads)
        .leftJoin(followUps, and(eq(followUps.leadId, leads.id), eq(followUps.status, "open")))
        .where(mine)
        .groupBy(sql`1`);
      const countOf = (key: QueueReason) => totals.find((item) => item.reason === key)?.value ?? 0;
      return {
        leads: rows.map((row) => ({ ...toRow(row), reason: row.reason as QueueReason })),
        counts: { due: countOf("due"), new: countOf("new"), open: countOf("open"), later: countOf("later") },
        received: (await readTransfers(tx, { toId: me })).map((item) => item.transfer),
      };
    });
  }

  /** The number shown beside "Work" in the menu. */
  alerts(workspace: Workspace): Promise<{ waiting: number }> {
    return this.database.tenant(workspace.id, async (tx) => {
      const me = workspace.viewer.membershipId!;
      const { rows } = await tx.execute<{ waiting: number }>(sql`
        select (
          (select count(*) from follow_ups f join leads l on l.id = f.lead_id
            where f.status = 'open' and f.due_at <= now() and l.owner_id = ${me} and l.archived_at is null)
          + (select count(*) from lead_transfers t where t.to_id = ${me} and t.status = 'pending')
        )::int as waiting`);
      return { waiting: rows[0]!.waiting };
    });
  }

  detail(workspace: Workspace, leadId: string): Promise<LeadDetail> {
    return this.database.tenant(workspace.id, async (tx) => {
      const [raw] = await selectLeads(tx, {
        contactId: sql<string>`${leads.contactId}`.as("contact_id"),
        sourceId: sql<string | null>`${leads.sourceId}`.as("lead_source_id"),
        email: sql<string | null>`${contacts.email}`.as("contact_email"),
        timeZone: sql<string | null>`${contacts.timeZone}`.as("contact_time_zone"),
        followUpId: sql<string | null>`${followUps.id}`.as("follow_up_id"),
        followUpNote: sql<string | null>`${followUps.note}`.as("follow_up_note"),
      }).where(and(eq(leads.id, leadId), visibleLeads(tx, workspace)));
      if (!raw) throw notFound("Lead");
      const phones = await tx
        .select({ number: contactPhones.number })
        .from(contactPhones)
        .where(eq(contactPhones.contactId, raw.contactId))
        .orderBy(desc(contactPhones.isPrimary));
      const facts = await readFacts(
        tx,
        phones.map((phone) => phone.number),
        { kind: "live", knownZone: raw.timeZone },
      );
      const [openCall] = await tx
        .select({ number: calls.number, startedAt: calls.startedAt })
        .from(calls)
        .where(
          and(eq(calls.leadId, leadId), eq(calls.agentId, workspace.viewer.membershipId!), isNull(calls.endedAt)),
        );
      const events = await tx
        .select({
          id: leadEvents.id,
          kind: leadEvents.kind,
          actor: leadEvents.actorName,
          title: leadEvents.title,
          body: leadEvents.body,
          createdAt: leadEvents.createdAt,
        })
        .from(leadEvents)
        .where(eq(leadEvents.leadId, leadId))
        .orderBy(desc(leadEvents.id))
        .limit(200);
      const [pending] = await readTransfers(tx, { leadId });
      const me = workspace.viewer.membershipId;
      return {
        ...toRow(raw),
        email: raw.email,
        sourceId: raw.sourceId,
        timeZone: raw.timeZone,
        openCall: openCall
          ? { number: displayPhone(openCall.number), startedAt: openCall.startedAt.toISOString() }
          : null,
        phones: phones.map(({ number }) => {
          const known = facts.get(number)!;
          const { allowed, reasons, nextAllowedAt, zones } = evaluateCall(known);
          const permission = validPermission(known);
          return {
            number,
            display: displayPhone(number),
            market: known.place.market,
            blocked: known.suppressed,
            check: { allowed, reasons, nextAllowedAt, zones },
            permission: permission
              ? { kind: permission.kind, basis: permission.basis!, givenOn: permission.givenOn }
              : null,
          };
        }),
        followUp: raw.followUpId
          ? { id: raw.followUpId, dueAt: raw.followUpAt!.toISOString(), note: raw.followUpNote }
          : null,
        transfer: pending
          ? {
              ...pending.transfer,
              mine: pending.toId === me ? "received" : pending.fromId === me ? "sent" : null,
            }
          : null,
        events: events.map((event) => ({ ...event, createdAt: event.createdAt.toISOString() })),
        canWork: raw.ownerId === me || canManage(workspace),
      };
    });
  }

  create(workspace: Workspace, actor: Actor, input: CreateLead): Promise<{ id: string }> {
    const phone = requirePhone(input.phone, input.country);
    return this.database.tenant(workspace.id, async (tx) => {
      if (input.sourceId) await requireSource(tx, input.sourceId);
      const { automatic } = await readAssignment(tx);
      // An agent keeps a lead they add. A manager's goes to the rules, or waits to be assigned.
      const owner = !canManage(workspace) ? { id: workspace.viewer.membershipId! } : automatic ? "share" : null;
      const [result] = await createLeads(tx, [{ ...input, phones: [phone] }], {
        tenantId: workspace.id,
        actor: memberOf(workspace, actor),
        sourceId: input.sourceId,
        owner,
        how: "Lead added",
      });
      if ("leadId" in result!) return { id: result.leadId };
      throw result!.refused === "blocked"
        ? conflict("number_blocked", "This number must not be contacted", { phone: "On your do-not-contact list" })
        : conflict("duplicate_lead", "A lead with this number already exists", { phone: "Already used by a lead" });
    });
  }

  update(workspace: Workspace, actor: Actor, leadId: string, input: UpdateLead): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      const lead = await lockLead(tx, workspace, leadId, input.version);
      if (input.sourceId) await requireSource(tx, input.sourceId);
      await tx
        .update(contacts)
        .set({ name: input.name, company: input.company, email: input.email })
        .where(eq(contacts.id, lead.contactId));
      await touchLead(tx, leadId, { sourceId: input.sourceId, valueMinor: input.valueMinor });
      await recordEvents(tx, workspace.id, memberOf(workspace, actor), [
        { leadId, kind: "edited", title: "Details changed" },
      ]);
    });
  }

  move(workspace: Workspace, actor: Actor, leadId: string, input: MoveLead): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      const lead = await lockLead(tx, workspace, leadId, input.version);
      if (lead.stageId === input.stageId) return;
      const stage = (await activeStages(tx)).find((item) => item.id === input.stageId);
      if (!stage) throw notFound("Stage");
      await changeStage(tx, lead, stage);
      await recordEvents(tx, workspace.id, memberOf(workspace, actor), [
        { leadId, kind: "stage", title: `Moved from ${lead.stageName} to ${stage.name}` },
      ]);
    });
  }

  addNote(workspace: Workspace, actor: Actor, leadId: string, input: AddNote): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      await lockLead(tx, workspace, leadId);
      await touchLead(tx, leadId);
      await recordEvents(tx, workspace.id, memberOf(workspace, actor), [
        { leadId, kind: "note", title: "Note", body: input.body },
      ]);
    });
  }

  /** Records how a call went and does what that outcome is set up to do. */
  logOutcome(workspace: Workspace, actor: Actor, leadId: string, input: LogOutcome): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      const lead = await lockLead(tx, workspace, leadId, input.version);
      if (lead.stageKind !== "open") throw conflict("lead_closed", "Reopen this lead before logging a call");
      const [outcome] = await tx
        .select()
        .from(callOutcomes)
        .where(and(eq(callOutcomes.id, input.outcomeId), eq(callOutcomes.isActive, true)));
      if (!outcome) throw notFound("Outcome");
      if (outcome.effect === "follow_up" && !input.followUpAt) {
        throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, "follow_up_needed", "Choose when to call back", {
          followUpAt: "Choose a date and time",
        });
      }
      const member = memberOf(workspace, actor);
      await recordEvents(tx, workspace.id, member, [
        { leadId, kind: "outcome", title: outcome.name, body: input.note, outcomeId: outcome.id },
      ]);
      // Ties the result to the call this person started, if they started one from here.
      await tx
        .update(calls)
        .set({ outcomeId: outcome.id, endedAt: new Date() })
        .where(and(eq(calls.leadId, leadId), eq(calls.agentId, member.id!), isNull(calls.endedAt)));
      // The planned call has now happened, whatever came of it.
      await closeFollowUp(tx, leadId, "done");

      const closesAs = outcome.effect === "close_won" ? "won" : outcome.effect === "none" || outcome.effect === "follow_up" ? null : "lost";
      if (closesAs) {
        const stage = (await activeStages(tx)).find((item) => item.kind === closesAs)!;
        await changeStage(tx, lead, stage);
        await recordEvents(tx, workspace.id, member, [
          { leadId, kind: "stage", title: `Moved from ${lead.stageName} to ${stage.name}` },
        ]);
      } else {
        await touchLead(tx, leadId);
        if (input.followUpAt) await schedule(tx, workspace, member, leadId, input.followUpAt, input.note);
      }
      if (outcome.effect === "suppress") {
        await tx.execute(sql`
          insert into suppressions (tenant_id, number, reason, created_by)
          select tenant_id, number, ${`Asked not to be contacted (${outcome.name})`}, ${member.id}
          from contact_phones where contact_id = ${lead.contactId}
          on conflict do nothing`);
      }
    });
  }

  scheduleFollowUp(workspace: Workspace, actor: Actor, leadId: string, input: ScheduleFollowUp): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      const lead = await lockLead(tx, workspace, leadId);
      if (lead.stageKind !== "open") throw conflict("lead_closed", "Reopen this lead before planning a call");
      await closeFollowUp(tx, leadId, "cancelled");
      await schedule(tx, workspace, memberOf(workspace, actor), leadId, input.dueAt, input.note);
      await touchLead(tx, leadId);
    });
  }

  cancelFollowUp(workspace: Workspace, actor: Actor, leadId: string): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      await lockLead(tx, workspace, leadId);
      if (!(await closeFollowUp(tx, leadId, "cancelled"))) return;
      await touchLead(tx, leadId);
      await recordEvents(tx, workspace.id, memberOf(workspace, actor), [
        { leadId, kind: "follow_up", title: "Follow-up cancelled" },
      ]);
    });
  }

  report(workspace: Workspace): Promise<LeadReport> {
    return this.database.tenant(workspace.id, async (tx) => {
      const visible = visibleLeads(tx, workspace);
      const monthAgo = new Date(Date.now() - 30 * 86_400_000);
      const isOverdue = sql`${isOpen} and ${followUps.dueAt} <= now()`;
      const rows = await tx
        .select({
          ownerId: leads.ownerId,
          open: sql<number>`count(*) filter (where ${isOpen})`.mapWith(Number),
          overdue: sql<number>`count(*) filter (where ${isOverdue})`.mapWith(Number),
          won: sql<number>`count(*) filter (where ${leadStages.kind} = 'won' and ${leads.closedAt} >= ${monthAgo})`.mapWith(Number),
          lost: sql<number>`count(*) filter (where ${leadStages.kind} = 'lost' and ${leads.closedAt} >= ${monthAgo})`.mapWith(Number),
        })
        .from(leads)
        .innerJoin(leadStages, eq(leadStages.id, leads.stageId))
        .leftJoin(followUps, and(eq(followUps.leadId, leads.id), eq(followUps.status, "open")))
        .where(visible)
        .groupBy(leads.ownerId);
      const today = await tx
        .select({ actorId: leadEvents.actorId, value: count() })
        .from(leadEvents)
        .where(
          and(
            eq(leadEvents.kind, "outcome"),
            gte(
              leadEvents.createdAt,
              sql`date_trunc('day', now() at time zone ${workspace.timezone}) at time zone ${workspace.timezone}`,
            ),
          ),
        )
        .groupBy(leadEvents.actorId);
      const agents = await readAgents(tx);
      const me = agents.find((agent) => agent.id === workspace.viewer.membershipId);
      const everyone = workspace.viewer.permissions.includes("leads.read_all");
      return {
        unassigned: rows.find((row) => row.ownerId === null)?.open ?? 0,
        overdue: rows.reduce((total, row) => total + row.overdue, 0),
        agents: agents
          .filter((agent) => everyone || agent.id === me?.id || (agent.teamId !== null && agent.teamId === me?.teamId))
          .map((agent) => {
            const row = rows.find((item) => item.ownerId === agent.id);
            return {
              id: agent.id,
              name: agent.name,
              open: row?.open ?? 0,
              overdue: row?.overdue ?? 0,
              outcomesToday: today.find((item) => item.actorId === agent.id)?.value ?? 0,
              won: row?.won ?? 0,
              lost: row?.lost ?? 0,
            };
          }),
      };
    });
  }
}

export function activeStages(tx: Tx): Promise<Stage[]> {
  return tx
    .select({ id: leadStages.id, name: leadStages.name, kind: leadStages.kind })
    .from(leadStages)
    .where(eq(leadStages.isActive, true))
    .orderBy(leadStages.position);
}

/** Name, company, email, or any part of a phone number however it is typed. */
function matches(tx: Tx, search: string): SQL {
  const pattern = containing(search);
  const digits = search.replace(/\D/g, "").replace(/^0+/, "");
  return or(
    ilike(contacts.name, pattern),
    ilike(contacts.company, pattern),
    ilike(contacts.email, pattern),
    digits.length >= 4
      ? inArray(
          leads.contactId,
          tx
            .select({ id: contactPhones.contactId })
            .from(contactPhones)
            .where(sql`${contactPhones.number} like ${`%${digits}%`}`),
        )
      : undefined,
  )!;
}

async function requireSource(tx: Tx, sourceId: string): Promise<void> {
  const [source] = await tx.select({ id: leadSources.id }).from(leadSources).where(eq(leadSources.id, sourceId));
  if (!source) throw notFound("Source");
}

/** `local` is a time on the workspace's clock. PostgreSQL knows its daylight-saving rules. */
async function schedule(
  tx: Tx,
  workspace: Workspace,
  member: { id: string | null; name: string },
  leadId: string,
  local: string,
  note: string | null,
): Promise<void> {
  const { rows } = await tx.execute<{ due: string; ok: boolean }>(sql`
    select due, due > now() - interval '1 minute' and due < now() + interval '2 years' as ok
    from (select ${local}::timestamp at time zone ${workspace.timezone} as due) t`);
  const { due, ok } = rows[0]!;
  if (!ok) {
    throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, "invalid_time", "Choose a time in the future", {
      dueAt: "Choose a time in the future",
      followUpAt: "Choose a time in the future",
    });
  }
  await tx.insert(followUps).values({ tenantId: workspace.id, leadId, dueAt: new Date(due), note });
  await recordEvents(tx, workspace.id, member, [
    { leadId, kind: "follow_up", title: `Follow-up planned for ${local.replace("T", " at ")}` },
  ]);
}
