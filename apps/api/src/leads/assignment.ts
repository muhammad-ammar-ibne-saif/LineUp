import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm";
import type { LeadAgent } from "@callcenter/contracts";
import type { Tx } from "../database/database.js";
import {
  assignmentSettings,
  leads,
  leadTransfers,
  memberships,
  rolePermissions,
  users,
} from "../database/schema.js";
import { recordEvents } from "./lead-access.js";

const openLeads = sql<number>`(
  select count(*) from leads l
  where l.tenant_id = memberships.tenant_id and l.owner_id = memberships.id
    and l.closed_at is null and l.archived_at is null
)`.mapWith(Number);

/**
 * Anything that changes who owns a lead takes this lock before locking any lead. Limits then hold, nobody is
 * given a lead while losing access, and two changes cannot wait for each other forever.
 */
export async function lockAssignment(tx: Tx, tenantId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`assign:${tenantId}`}, 0))`);
}

/** Active members whose role lets them work on leads. */
export function readAgents(tx: Tx): Promise<(LeadAgent & { lastAssignedAt: Date | null })[]> {
  return tx
    .select({
      id: memberships.id,
      name: users.name,
      teamId: memberships.teamId,
      openLeads,
      lastAssignedAt: memberships.lastAssignedAt,
    })
    .from(memberships)
    .innerJoin(users, eq(users.id, memberships.userId))
    .innerJoin(
      rolePermissions,
      and(eq(rolePermissions.roleId, memberships.roleId), eq(rolePermissions.permission, "leads.work")),
    )
    .where(eq(memberships.status, "active"))
    .orderBy(asc(users.name), asc(memberships.id));
}

export async function readAssignment(tx: Tx) {
  const [settings] = await tx.select().from(assignmentSettings);
  return settings!;
}

/** Gives each agent a turn, or picks whoever has least. Agents at their limit are skipped. */
export function shareOut(
  agents: Pick<LeadAgent, "id" | "openLeads">[],
  amount: number,
  { strategy, maxOpenLeads }: { strategy: "round_robin" | "least_busy"; maxOpenLeads: number | null },
): string[] {
  const queue = agents.map((agent) => ({ ...agent }));
  const hasRoom = (agent: { openLeads: number }) => maxOpenLeads === null || agent.openLeads < maxOpenLeads;
  const chosen: string[] = [];
  while (chosen.length < amount) {
    let next = -1;
    for (const [index, agent] of queue.entries()) {
      if (!hasRoom(agent)) continue;
      if (next === -1) next = index;
      if (strategy === "round_robin") break;
      if (agent.openLeads < queue[next]!.openLeads) next = index;
    }
    if (next === -1) break;
    const [agent] = queue.splice(next, 1);
    agent!.openLeads += 1;
    queue.push(agent!);
    chosen.push(agent!.id);
  }
  return chosen;
}

/**
 * Chooses an agent for each of `amount` leads. Returns fewer when everyone is full.
 */
export async function chooseAgents(tx: Tx, tenantId: string, amount: number, teamId?: string | null): Promise<string[]> {
  await lockAssignment(tx, tenantId);
  const settings = await readAssignment(tx);
  const team = teamId === undefined ? settings.teamId : teamId;
  const agents = (await readAgents(tx))
    .filter((agent) => team === null || agent.teamId === team)
    .sort((a, b) => (a.lastAssignedAt?.getTime() ?? 0) - (b.lastAssignedAt?.getTime() ?? 0));
  const chosen = shareOut(agents, amount, settings);
  // Later turns get a later time, so the order carries on from here next time.
  const lastTurn = new Map(chosen.map((id, turn) => [id, turn]));
  const now = Date.now();
  for (const [id, turn] of lastTurn) {
    await tx.update(memberships).set({ lastAssignedAt: new Date(now + turn) }).where(eq(memberships.id, id));
  }
  return chosen;
}

/** Offers that no longer make sense once a lead has changed hands. */
export async function cancelTransfers(tx: Tx, leadIds: string[]): Promise<void> {
  if (leadIds.length === 0) return;
  await tx
    .update(leadTransfers)
    .set({ status: "cancelled", resolvedAt: new Date() })
    .where(and(inArray(leadTransfers.leadId, leadIds), eq(leadTransfers.status, "pending")));
}

/**
 * Returns the open leads of anyone who can no longer work on leads, so none are stranded with someone who
 * left. Their follow-ups stay on the leads. Call after changing a member or role.
 */
export async function releaseLeads(tx: Tx, tenantId: string, actorName: string): Promise<void> {
  await lockAssignment(tx, tenantId);
  const working = (await readAgents(tx)).map((agent) => agent.id);
  const notWorking = sql`not (${sql.param(working)}::uuid[] @> array[x.id])`;
  const released = await tx
    .update(leads)
    .set({ ownerId: null, version: sql`${leads.version} + 1` })
    .where(
      and(
        isNull(leads.closedAt),
        isNull(leads.archivedAt),
        sql`${leads.ownerId} in (select x.id from memberships x where ${notWorking})`,
      ),
    )
    .returning({ id: leads.id });
  await tx
    .update(leadTransfers)
    .set({ status: "cancelled", resolvedAt: new Date() })
    .where(
      and(
        eq(leadTransfers.status, "pending"),
        or(
          sql`${leadTransfers.fromId} in (select x.id from memberships x where ${notWorking})`,
          sql`${leadTransfers.toId} in (select x.id from memberships x where ${notWorking})`,
        ),
      ),
    );
  await recordEvents(
    tx,
    tenantId,
    { id: null, name: actorName },
    released.map((lead) => ({
      leadId: lead.id,
      kind: "assigned",
      title: "Returned to unassigned because its agent lost access",
    })),
  );
}
