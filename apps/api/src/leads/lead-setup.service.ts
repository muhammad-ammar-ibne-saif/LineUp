import { Injectable } from "@nestjs/common";
import { and, asc, count, desc, eq, isNull } from "drizzle-orm";
import type {
  AddSuppression,
  LeadSetup,
  SaveAssignment,
  SaveOutcomes,
  SaveStages,
  Workspace,
} from "@callcenter/contracts";
import { recordAudit } from "../audit/audit.js";
import { conflict, notFound } from "../common/errors.js";
import type { Actor } from "../common/request-context.js";
import { Database } from "../database/database.js";
import { assignmentSettings, callOutcomes, leads, leadStages, suppressions, teams } from "../database/schema.js";
import { readAssignment } from "./assignment.js";
import { displayPhone, requirePhone } from "./phone.js";

@Injectable()
export class LeadSetupService {
  constructor(private readonly database: Database) {}

  read(workspace: Workspace): Promise<LeadSetup> {
    return this.database.tenant(workspace.id, async (tx) => {
      const { tenantId: _tenantId, ...assignment } = await readAssignment(tx);
      const blocked = await tx
        .select({ number: suppressions.number, reason: suppressions.reason, createdAt: suppressions.createdAt })
        .from(suppressions)
        .orderBy(desc(suppressions.createdAt))
        .limit(50);
      const [total] = await tx.select({ value: count() }).from(suppressions);
      return {
        stages: await tx
          .select({ id: leadStages.id, name: leadStages.name, kind: leadStages.kind, leads: count(leads.id) })
          .from(leadStages)
          .leftJoin(leads, and(eq(leads.stageId, leadStages.id), isNull(leads.archivedAt)))
          .where(eq(leadStages.isActive, true))
          .groupBy(leadStages.id)
          .orderBy(leadStages.position),
        outcomes: await tx
          .select({ id: callOutcomes.id, name: callOutcomes.name, effect: callOutcomes.effect })
          .from(callOutcomes)
          .where(eq(callOutcomes.isActive, true))
          .orderBy(callOutcomes.position),
        assignment,
        teams: await tx.select({ id: teams.id, name: teams.name }).from(teams).orderBy(asc(teams.name)),
        suppressions: blocked.map((item) => ({
          ...item,
          display: displayPhone(item.number),
          createdAt: item.createdAt.toISOString(),
        })),
        suppressionTotal: total!.value,
      };
    });
  }

  saveStages(workspace: Workspace, actor: Actor, { stages }: SaveStages): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      const current = await tx.select().from(leadStages).where(eq(leadStages.isActive, true)).for("update");
      for (const { id, kind } of stages) {
        const before = id && current.find((item) => item.id === id);
        if (id && !before) throw notFound("Stage");
        // Changing the kind would reopen or close every lead in it without a trace.
        if (before && before.kind !== kind) throw conflict("stage_kind", "A stage's type cannot change. Add a new stage");
      }
      // Free all names first, so two stages can swap theirs.
      await tx.update(leadStages).set({ isActive: false }).where(eq(leadStages.isActive, true));
      for (const [position, { id, name, kind }] of stages.entries()) {
        if (id) await tx.update(leadStages).set({ name, position, isActive: true }).where(eq(leadStages.id, id));
        else await tx.insert(leadStages).values({ tenantId: workspace.id, name, kind, position });
      }
      const [stranded] = await tx
        .select({ name: leadStages.name })
        .from(leads)
        .innerJoin(leadStages, eq(leadStages.id, leads.stageId))
        .where(and(isNull(leads.archivedAt), eq(leadStages.isActive, false)))
        .limit(1);
      if (stranded) throw conflict("stage_in_use", `Move the leads out of "${stranded.name}" before removing it`);
      await recordAudit(tx, actor, {
        action: "leads.stages_changed",
        tenantId: workspace.id,
        detail: { stages: stages.map((stage) => stage.name) },
      });
    });
  }

  saveOutcomes(workspace: Workspace, actor: Actor, { outcomes }: SaveOutcomes): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      const current = await tx.select().from(callOutcomes).where(eq(callOutcomes.isActive, true)).for("update");
      if (outcomes.some(({ id }) => id && !current.some((item) => item.id === id))) throw notFound("Outcome");
      await tx.update(callOutcomes).set({ isActive: false }).where(eq(callOutcomes.isActive, true));
      for (const [position, { id, name, effect }] of outcomes.entries()) {
        if (id) {
          await tx.update(callOutcomes).set({ name, effect, position, isActive: true }).where(eq(callOutcomes.id, id));
        } else {
          await tx.insert(callOutcomes).values({ tenantId: workspace.id, name, effect, position });
        }
      }
      await recordAudit(tx, actor, {
        action: "leads.outcomes_changed",
        tenantId: workspace.id,
        detail: { outcomes: outcomes.map((outcome) => outcome.name) },
      });
    });
  }

  saveAssignment(workspace: Workspace, actor: Actor, input: SaveAssignment): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      if (input.teamId) {
        const [team] = await tx.select({ id: teams.id }).from(teams).where(eq(teams.id, input.teamId));
        if (!team) throw notFound("Team");
      }
      await tx.update(assignmentSettings).set(input).where(eq(assignmentSettings.tenantId, workspace.id));
      await recordAudit(tx, actor, {
        action: "leads.assignment_changed",
        tenantId: workspace.id,
        detail: { ...input },
      });
    });
  }

  block(workspace: Workspace, actor: Actor, input: AddSuppression): Promise<void> {
    const number = requirePhone(input.phone, input.country);
    return this.database.tenant(workspace.id, async (tx) => {
      const added = await tx
        .insert(suppressions)
        .values({ tenantId: workspace.id, number, reason: input.reason, createdBy: workspace.viewer.membershipId! })
        .onConflictDoNothing()
        .returning({ number: suppressions.number });
      if (added.length === 0) throw conflict("already_blocked", "Already on the list", { phone: "Already on the list" });
      await recordAudit(tx, actor, {
        action: "leads.number_blocked",
        tenantId: workspace.id,
        target: number,
        detail: { reason: input.reason },
      });
    });
  }

  unblock(workspace: Workspace, actor: Actor, number: string): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      const removed = await tx
        .delete(suppressions)
        .where(eq(suppressions.number, number))
        .returning({ reason: suppressions.reason });
      if (removed.length === 0) throw notFound("Number");
      await recordAudit(tx, actor, {
        action: "leads.number_unblocked",
        tenantId: workspace.id,
        target: number,
        detail: { wasBlockedFor: removed[0]!.reason },
      });
    });
  }
}
