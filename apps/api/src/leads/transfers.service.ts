import { Injectable } from "@nestjs/common";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { AssignLeads, RequestTransfer, Transfer, Workspace } from "@callcenter/contracts";
import { recordAudit } from "../audit/audit.js";
import { conflict, forbidden, notFound } from "../common/errors.js";
import type { Actor } from "../common/request-context.js";
import { Database, type Tx } from "../database/database.js";
import { contacts, leads, leadTransfers, memberships, users } from "../database/schema.js";
import { cancelTransfers, chooseAgents, lockAssignment, readAgents } from "./assignment.js";
import { lockLead, recordEvents, visibleLeads } from "./lead-access.js";

@Injectable()
export class TransfersService {
  constructor(private readonly database: Database) {}

  /** Managers assign directly. Returns how many leads found an owner, since agents can be full. */
  assign(workspace: Workspace, actor: Actor, input: AssignLeads): Promise<{ assigned: number; skipped: number }> {
    return this.database.tenant(workspace.id, async (tx) => {
      await lockAssignment(tx, workspace.id);
      const selected = await tx
        .select({ id: leads.id })
        .from(leads)
        .where(and(inArray(leads.id, input.leadIds), isNull(leads.closedAt), visibleLeads(tx, workspace)))
        .orderBy(leads.id)
        .for("update");
      const agents = await this.assignableAgents(tx, workspace);
      let owners: (string | null)[];
      if (input.to === "share") {
        if (!workspace.viewer.permissions.includes("leads.read_all")) {
          // A team lead shares out within their own team only.
          const team = agents.find((agent) => agent.id === workspace.viewer.membershipId)?.teamId;
          if (!team || (input.teamId && input.teamId !== team)) throw forbidden("other_team", "Choose your own team");
          owners = await chooseAgents(tx, workspace.id, selected.length, team);
        } else {
          owners = await chooseAgents(tx, workspace.id, selected.length, input.teamId);
        }
      } else if (input.to === "member") {
        if (!agents.some((agent) => agent.id === input.memberId)) throw notFound("Agent");
        owners = selected.map(() => input.memberId);
      } else {
        owners = selected.map(() => null);
      }

      const changes = selected.slice(0, owners.length).map((lead, index) => ({ leadId: lead.id, ownerId: owners[index]! }));
      for (const ownerId of new Set(changes.map((change) => change.ownerId))) {
        const ids = changes.filter((change) => change.ownerId === ownerId).map((change) => change.leadId);
        await tx
          .update(leads)
          .set({ ownerId, version: sql`${leads.version} + 1` })
          .where(inArray(leads.id, ids));
      }
      await cancelTransfers(tx, changes.map((change) => change.leadId));
      await recordEvents(
        tx,
        workspace.id,
        { id: workspace.viewer.membershipId, name: actor.name },
        changes.map(({ leadId, ownerId }) => ({
          leadId,
          kind: "assigned",
          title: ownerId ? `Assigned to ${agents.find((agent) => agent.id === ownerId)?.name}` : "Returned to unassigned",
        })),
      );
      if (changes.length > 0) {
        await recordAudit(tx, actor, {
          action: "leads.assigned",
          tenantId: workspace.id,
          target: `${changes.length} ${changes.length === 1 ? "lead" : "leads"}`,
        });
      }
      return { assigned: changes.length, skipped: input.leadIds.length - changes.length };
    });
  }

  request(workspace: Workspace, actor: Actor, leadId: string, input: RequestTransfer): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      await lockAssignment(tx, workspace.id);
      const lead = await lockLead(tx, workspace, leadId);
      const me = workspace.viewer.membershipId!;
      if (lead.ownerId !== me) throw forbidden("not_your_lead", "You can only hand over your own leads");
      if (lead.stageKind !== "open") throw conflict("lead_closed", "This lead is closed");
      const agent = (await readAgents(tx)).find((item) => item.id === input.toMemberId);
      if (!agent || agent.id === me) throw notFound("Colleague");
      const [created] = await tx
        .insert(leadTransfers)
        .values({ tenantId: workspace.id, leadId, fromId: me, toId: agent.id, reason: input.reason })
        .onConflictDoNothing()
        .returning({ id: leadTransfers.id });
      if (!created) throw conflict("transfer_pending", "This lead is already waiting for an answer");
      await recordEvents(tx, workspace.id, { id: me, name: actor.name }, [
        { leadId, kind: "transfer", title: `Offered to ${agent.name}`, body: input.reason },
      ]);
    });
  }

  resolve(
    workspace: Workspace,
    actor: Actor,
    transferId: string,
    answer: "accepted" | "declined" | "cancelled",
  ): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      const me = workspace.viewer.membershipId!;
      await lockAssignment(tx, workspace.id);
      const [found] = await tx
        .select({ leadId: leadTransfers.leadId })
        .from(leadTransfers)
        .where(eq(leadTransfers.id, transferId));
      if (!found) throw notFound("Transfer");
      // Lead first, then transfer: the order every other change uses, so two of them cannot block each other.
      await tx.select({ id: leads.id }).from(leads).where(eq(leads.id, found.leadId)).for("update");
      const [transfer] = await tx
        .select()
        .from(leadTransfers)
        .where(
          and(eq(leadTransfers.id, transferId), eq(answer === "cancelled" ? leadTransfers.fromId : leadTransfers.toId, me)),
        );
      if (!transfer) throw notFound("Transfer");
      if (transfer.status !== "pending") throw conflict("transfer_over", "This transfer is no longer open");
      await tx
        .update(leadTransfers)
        .set({ status: answer, resolvedAt: new Date() })
        .where(eq(leadTransfers.id, transferId));
      if (answer === "accepted") {
        // They may have lost access between opening the page and answering.
        if (!(await readAgents(tx)).some((agent) => agent.id === me)) throw forbidden("forbidden", "Your role does not allow this");
        await tx
          .update(leads)
          .set({ ownerId: me, version: sql`${leads.version} + 1` })
          .where(eq(leads.id, transfer.leadId));
      }
      const title = { accepted: "Accepted the transfer", declined: "Declined the transfer", cancelled: "Took back the transfer" };
      await recordEvents(tx, workspace.id, { id: me, name: actor.name }, [
        { leadId: transfer.leadId, kind: "transfer", title: title[answer] },
      ]);
    });
  }

  private async assignableAgents(tx: Tx, workspace: Workspace) {
    const agents = await readAgents(tx);
    if (workspace.viewer.permissions.includes("leads.read_all")) return agents;
    const me = agents.find((agent) => agent.id === workspace.viewer.membershipId);
    return agents.filter((agent) => agent.id === me?.id || (agent.teamId !== null && agent.teamId === me?.teamId));
  }
}

export async function readTransfers(tx: Tx, filter: { toId: string } | { leadId: string }) {
  const [fromMember, toMember] = [alias(memberships, "from_member"), alias(memberships, "to_member")];
  const [fromUser, toUser] = [alias(users, "from_user"), alias(users, "to_user")];
  const rows = await tx
    .select({
      id: leadTransfers.id,
      leadId: leadTransfers.leadId,
      leadName: contacts.name,
      from: fromUser.name,
      to: toUser.name,
      reason: leadTransfers.reason,
      createdAt: leadTransfers.createdAt,
      fromId: leadTransfers.fromId,
      toId: leadTransfers.toId,
    })
    .from(leadTransfers)
    .innerJoin(leads, eq(leads.id, leadTransfers.leadId))
    .innerJoin(contacts, eq(contacts.id, leads.contactId))
    .innerJoin(fromMember, eq(fromMember.id, leadTransfers.fromId))
    .innerJoin(fromUser, eq(fromUser.id, fromMember.userId))
    .innerJoin(toMember, eq(toMember.id, leadTransfers.toId))
    .innerJoin(toUser, eq(toUser.id, toMember.userId))
    .where(
      and(
        eq(leadTransfers.status, "pending"),
        "toId" in filter ? eq(leadTransfers.toId, filter.toId) : eq(leadTransfers.leadId, filter.leadId),
      ),
    )
    .orderBy(desc(leadTransfers.id));
  return rows.map(({ fromId, toId, createdAt, ...row }) => ({
    fromId,
    toId,
    transfer: { ...row, createdAt: createdAt.toISOString() } satisfies Transfer,
  }));
}
