import { Injectable } from "@nestjs/common";
import { and, asc, desc, eq, isNull, max, sql } from "drizzle-orm";
import type { Plan, SavePlan } from "@callcenter/contracts";
import { recordAudit } from "../audit/audit.js";
import { conflict, notFound, violatedConstraint } from "../common/errors.js";
import type { Actor } from "../common/request-context.js";
import { Database, type Tx } from "../database/database.js";
import { planFeatures, plans, subscriptions } from "../database/schema.js";

@Injectable()
export class PlansService {
  constructor(private readonly database: Database) {}

  list(): Promise<Plan[]> {
    return this.database.platform(async (tx) => {
      const rows = await tx
        .select({
          id: plans.id,
          name: plans.name,
          currency: plans.currency,
          baseMinor: plans.baseMinor,
          seatMinor: plans.seatMinor,
          maxSeats: plans.maxSeats,
          isActive: plans.isActive,
          tenantCount: sql<number>`(
            select count(*) from subscriptions s where s.plan_id = plans.id and s.ended_at is null
          )`.mapWith(Number),
        })
        .from(plans)
        .orderBy(desc(plans.isActive), asc(plans.name));
      const included = await tx.select().from(planFeatures);
      return rows.map((plan) => ({
        ...plan,
        features: included.filter((item) => item.planId === plan.id).map((item) => item.feature),
      }));
    });
  }

  save(actor: Actor, planId: string | null, input: SavePlan): Promise<{ id: string }> {
    const { features, ...values } = input;
    return this.database
      .platform(async (tx) => {
        const id = planId ? await this.update(tx, planId, values) : await this.insert(tx, values);
        await tx.delete(planFeatures).where(eq(planFeatures.planId, id));
        const unique = [...new Set(features)];
        if (unique.length > 0) await tx.insert(planFeatures).values(unique.map((feature) => ({ planId: id, feature })));
        await recordAudit(tx, actor, {
          action: planId ? "plan.updated" : "plan.created",
          target: input.name,
          detail: { ...values, features: unique },
        });
        return { id };
      })
      .catch((error: unknown) => {
        if (violatedConstraint(error) === "plans_name") {
          throw conflict("plan_name_taken", "Another plan has this name", { name: "Already used" });
        }
        throw error;
      });
  }

  private async insert(tx: Tx, values: Omit<SavePlan, "features">): Promise<string> {
    const [created] = await tx.insert(plans).values(values).returning({ id: plans.id });
    return created!.id;
  }

  private async update(tx: Tx, planId: string, values: Omit<SavePlan, "features">): Promise<string> {
    const [plan] = await tx.select().from(plans).where(eq(plans.id, planId)).for("update");
    if (!plan) throw notFound("Plan");
    const [usage] = await tx
      .select({ mostSeats: max(subscriptions.seats) })
      .from(subscriptions)
      .where(and(eq(subscriptions.planId, planId), isNull(subscriptions.endedAt)));
    const mostSeats = usage?.mostSeats ?? 0;
    if (mostSeats > 0 && plan.currency !== values.currency) {
      throw conflict("plan_in_use", "A plan in use cannot change currency", { currency: "Create a new plan instead" });
    }
    if (values.maxSeats < mostSeats) {
      throw conflict("plan_in_use", `A call center on this plan has ${mostSeats} seats`, {
        maxSeats: `Use at least ${mostSeats}`,
      });
    }
    await tx.update(plans).set(values).where(eq(plans.id, planId));
    return planId;
  }
}
