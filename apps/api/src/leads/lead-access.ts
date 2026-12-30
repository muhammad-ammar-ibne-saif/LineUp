import { and, eq, exists, isNull, or, sql, type SQL } from "drizzle-orm";
import type { LeadEventKind, StageKind, Workspace } from "@callcenter/contracts";
import { conflict, forbidden, notFound } from "../common/errors.js";
import type { Tx } from "../database/database.js";
import {
  contacts,
  followUps,
  leadEvents,
  leads,
  leadStages,
  leadTransfers,
  memberships,
} from "../database/schema.js";

/** Which leads this person may see. Every lead query uses it; the tenant limit is the database's job. */
export function visibleLeads(tx: Tx, { viewer }: Workspace): SQL {
  const live = isNull(leads.archivedAt);
  if (viewer.permissions.includes("leads.read_all")) return live;
  const me = viewer.membershipId!;
  const offered = exists(
    tx
      .select({ one: sql`1` })
      .from(leadTransfers)
      .where(
        and(eq(leadTransfers.leadId, leads.id), eq(leadTransfers.toId, me), eq(leadTransfers.status, "pending")),
      ),
  );
  const team = viewer.permissions.includes("leads.read_team")
    ? sql`${leads.ownerId} in (
        select mate.id from memberships mate join memberships self on self.team_id = mate.team_id where self.id = ${me}
      )`
    : undefined;
  return and(live, or(eq(leads.ownerId, me), offered, team))!;
}

export const canManage = (workspace: Workspace) => workspace.viewer.permissions.includes("leads.manage");

export interface LockedLead {
  id: string;
  version: number;
  ownerId: string | null;
  contactId: string;
  contactName: string;
  stageId: string;
  stageName: string;
  stageKind: StageKind;
}

/** Locks a lead for a change. Seeing it is not enough: it must be yours, or you must manage leads. */
export async function lockLead(tx: Tx, workspace: Workspace, leadId: string, version?: number): Promise<LockedLead> {
  // On its own first: after waiting for someone else, a joined query would drop a lead whose stage changed.
  await tx.select({ id: leads.id }).from(leads).where(eq(leads.id, leadId)).for("update");
  const [lead] = await tx
    .select({
      id: leads.id,
      version: leads.version,
      ownerId: leads.ownerId,
      contactId: leads.contactId,
      contactName: contacts.name,
      stageId: leads.stageId,
      stageName: leadStages.name,
      stageKind: leadStages.kind,
    })
    .from(leads)
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .innerJoin(leadStages, eq(leadStages.id, leads.stageId))
    .where(and(eq(leads.id, leadId), visibleLeads(tx, workspace)));
  if (!lead) throw notFound("Lead");
  if (lead.ownerId !== workspace.viewer.membershipId && !canManage(workspace)) {
    throw forbidden("not_your_lead", "Only the person who has this lead can change it");
  }
  if (version !== undefined && lead.version !== version) {
    throw conflict("lead_changed", "Someone else changed this lead. Reload the page and try again");
  }
  return lead;
}

export interface EventEntry {
  leadId: string;
  kind: LeadEventKind;
  title: string;
  body?: string | null;
  outcomeId?: string;
}

/** `actorId` is empty when the system did it. */
export async function recordEvents(
  tx: Tx,
  tenantId: string,
  actor: { id: string | null; name: string },
  entries: EventEntry[],
): Promise<void> {
  if (entries.length === 0) return;
  await tx
    .insert(leadEvents)
    .values(entries.map((entry) => ({ ...entry, tenantId, actorId: actor.id, actorName: actor.name })));
}

/** Marks a lead as worked on, with any other changes. */
export async function touchLead(tx: Tx, leadId: string, values: Partial<typeof leads.$inferInsert> = {}) {
  await tx
    .update(leads)
    .set({ ...values, lastActivityAt: new Date(), version: sql`${leads.version} + 1` })
    .where(eq(leads.id, leadId));
}

/** Moves a lead and finishes what a closed lead no longer needs. */
export async function changeStage(tx: Tx, lead: LockedLead, stage: { id: string; kind: StageKind }): Promise<void> {
  const closed = stage.kind !== "open";
  await touchLead(tx, lead.id, { stageId: stage.id, closedAt: closed ? new Date() : null });
  if (!closed) return;
  await closeFollowUp(tx, lead.id, "cancelled");
  await tx
    .update(leadTransfers)
    .set({ status: "cancelled", resolvedAt: new Date() })
    .where(and(eq(leadTransfers.leadId, lead.id), eq(leadTransfers.status, "pending")));
}

export async function closeFollowUp(tx: Tx, leadId: string, status: "done" | "cancelled"): Promise<boolean> {
  const closed = await tx
    .update(followUps)
    .set({ status, closedAt: new Date() })
    .where(and(eq(followUps.leadId, leadId), eq(followUps.status, "open")))
    .returning({ id: followUps.id });
  return closed.length > 0;
}

export async function memberName(tx: Tx, memberId: string): Promise<string> {
  const [member] = await tx
    .select({ name: sql<string>`(select u.name from users u where u.id = ${memberships.userId})` })
    .from(memberships)
    .where(eq(memberships.id, memberId));
  return member?.name ?? "Unknown";
}
