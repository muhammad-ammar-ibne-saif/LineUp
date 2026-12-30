import { HttpStatus, Injectable } from "@nestjs/common";
import { and, asc, count, desc, eq, gt, ilike, isNull, or, sql, sum } from "drizzle-orm";
import {
  DEFAULT_ROLES,
  FEATURE_KEYS,
  PAGE_SIZE,
  TENANT_STATUSES,
  TENANT_TRANSITIONS,
  type AdjustCredit,
  type ChangeSubscription,
  type ChangeTenantStatus,
  type CreateTenant,
  type Page,
  type PageQuery,
  type PlatformOverview,
  type RoleKey,
  type SetFeature,
  type StartSupport,
  type TenantDetail,
  type TenantRow,
  type TenantStatus,
} from "@callcenter/contracts";
import { recordAudit } from "../audit/audit.js";
import { toStop } from "../calls/call-setup.service.js";
import { AppError, conflict, notFound, violatedConstraint } from "../common/errors.js";
import type { Actor } from "../common/request-context.js";
import { Database, type Tx } from "../database/database.js";
import { containing } from "../database/search.js";
import {
  callingStops,
  creditEntries,
  invitations,
  memberships,
  planFeatures,
  plans,
  rolePermissions,
  roles,
  subscriptions,
  supportSessions,
  tenantFeatures,
  tenants,
  users,
} from "../database/schema.js";
import { Invitations, lockMembers, usedSeats } from "../identity/invitations.js";
import { outstandingByCurrency } from "./invoices.service.js";

const currentSubscription = and(eq(subscriptions.tenantId, tenants.id), isNull(subscriptions.endedAt));
// "tenants.id" is written out: see the note on totals in invoices.service.ts.
const activeMembers = sql<number>`(
  select count(*) from memberships m where m.tenant_id = tenants.id and m.status = 'active'
)`.mapWith(Number);

const row = {
  id: tenants.id,
  name: tenants.name,
  slug: tenants.slug,
  market: tenants.market,
  status: tenants.status,
  planName: plans.name,
  seats: subscriptions.seats,
  seatsUsed: activeMembers,
  createdAt: tenants.createdAt,
};

@Injectable()
export class TenantsService {
  constructor(
    private readonly database: Database,
    private readonly invitations: Invitations,
  ) {}

  overview(): Promise<PlatformOverview> {
    return this.database.platform(async (tx) => {
      const byStatus = await tx
        .select({ status: tenants.status, value: count() })
        .from(tenants)
        .groupBy(tenants.status);
      const recurring = await tx
        .select({
          currency: plans.currency,
          amountMinor: sql<number>`sum(${plans.baseMinor} + ${plans.seatMinor} * ${subscriptions.seats})`.mapWith(Number),
          seats: sum(subscriptions.seats).mapWith(Number),
          used: sql<number>`sum(${activeMembers})`.mapWith(Number),
        })
        .from(tenants)
        .innerJoin(subscriptions, currentSubscription)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .where(eq(tenants.status, "active"))
        .groupBy(plans.currency);
      const waiting = await tx
        .select({ tenantId: tenants.id, name: tenants.name })
        .from(tenants)
        .where(eq(tenants.status, "pending"))
        .orderBy(asc(tenants.createdAt))
        .limit(10);
      const { totals, overdue } = await outstandingByCurrency(tx);
      return {
        tenants: Object.fromEntries(
          TENANT_STATUSES.map((status) => [status, byStatus.find((item) => item.status === status)?.value ?? 0]),
        ) as Record<TenantStatus, number>,
        seatsSold: recurring.reduce((total, item) => total + item.seats, 0),
        seatsUsed: recurring.reduce((total, item) => total + item.used, 0),
        recurring: recurring.map(({ currency, amountMinor }) => ({ currency, amountMinor })),
        outstanding: totals,
        attention: [
          ...overdue.map((item) => ({ ...item, reason: "Overdue invoice" })),
          ...waiting.map((item) => ({ ...item, reason: "Waiting for approval" })),
        ],
      };
    });
  }

  list(query: PageQuery): Promise<Page<TenantRow>> {
    const search = query.search ? containing(query.search) : null;
    const status = TENANT_STATUSES.find((value) => value === query.status);
    const where = and(
      search ? or(ilike(tenants.name, search), ilike(tenants.slug, search)) : undefined,
      status ? eq(tenants.status, status) : undefined,
    );
    return this.database.platform(async (tx) => {
      const items = await tx
        .select(row)
        .from(tenants)
        .innerJoin(subscriptions, currentSubscription)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .where(where)
        .orderBy(desc(tenants.id))
        .limit(PAGE_SIZE)
        .offset((query.page - 1) * PAGE_SIZE);
      const [total] = await tx.select({ value: count() }).from(tenants).where(where);
      return {
        items: items.map((item) => ({ ...item, createdAt: item.createdAt.toISOString() })),
        total: total!.value,
        page: query.page,
        pageSize: PAGE_SIZE,
      };
    });
  }

  detail(tenantId: string): Promise<TenantDetail> {
    return this.database.platform(async (tx) => {
      const [found] = await tx
        .select({
          ...row,
          timezone: tenants.timezone,
          planId: plans.id,
          currency: plans.currency,
          baseMinor: plans.baseMinor,
          seatMinor: plans.seatMinor,
        })
        .from(tenants)
        .innerJoin(subscriptions, currentSubscription)
        .innerJoin(plans, eq(plans.id, subscriptions.planId))
        .where(eq(tenants.id, tenantId));
      if (!found) throw notFound("Call center");

      const included = await tx
        .select({ feature: planFeatures.feature })
        .from(planFeatures)
        .where(eq(planFeatures.planId, found.planId));
      const overrides = await tx.select().from(tenantFeatures).where(eq(tenantFeatures.tenantId, tenantId));
      const [support] = await tx
        .select()
        .from(supportSessions)
        .where(
          and(
            eq(supportSessions.tenantId, tenantId),
            isNull(supportSessions.endedAt),
            gt(supportSessions.expiresAt, new Date()),
          ),
        )
        .orderBy(desc(supportSessions.expiresAt));
      const [stop] = await tx
        .select()
        .from(callingStops)
        .where(
          and(eq(callingStops.tenantId, tenantId), eq(callingStops.byPlatform, true), isNull(callingStops.endedAt)),
        );
      return {
        ...found,
        callingStop: stop ? toStop(stop) : null,
        createdAt: found.createdAt.toISOString(),
        creditMinor: await creditBalance(tx, tenantId),
        owner: await findOwner(tx, tenantId),
        features: FEATURE_KEYS.map((key) => ({
          key,
          inPlan: included.some((item) => item.feature === key),
          override: overrides.find((item) => item.feature === key)?.enabled ?? null,
        })),
        support: support
          ? {
              id: support.id,
              adminName: support.adminName,
              reason: support.reason,
              expiresAt: support.expiresAt.toISOString(),
            }
          : null,
      };
    });
  }

  async create(actor: Actor, input: CreateTenant): Promise<{ id: string; emailSent: boolean }> {
    try {
      const { id, invitation } = await this.database.platform(async (tx) => {
        await requireSeatsInPlan(tx, input.planId, input.seats);
        const [tenant] = await tx
          .insert(tenants)
          .values({ name: input.name, slug: input.slug, market: input.market, timezone: input.timezone })
          .returning({ id: tenants.id });
        const id = tenant!.id;
        await tx.insert(subscriptions).values({ tenantId: id, planId: input.planId, seats: input.seats });
        const roleIds = await createDefaultRoles(tx, id);
        await tx.execute(sql`select prepare_lead_workspace(${id}), prepare_calling(${id})`);
        const invitation = await this.invitations.issue(tx, {
          tenantId: id,
          name: input.ownerName,
          email: input.ownerEmail,
          roleId: roleIds.owner,
          teamId: null,
          invitedBy: actor.userId,
        });
        await recordAudit(tx, actor, {
          action: "tenant.created",
          tenantId: id,
          target: input.name,
          detail: { market: input.market, seats: input.seats, owner: input.ownerEmail },
        });
        return { id, invitation };
      });
      return { id, emailSent: await this.invitations.deliver(invitation, input.name) };
    } catch (error) {
      if (violatedConstraint(error)?.startsWith("tenants_slug")) {
        throw conflict("slug_taken", "That address is already used", { slug: "Already used. Choose another" });
      }
      throw error;
    }
  }

  async resendOwnerInvitation(actor: Actor, tenantId: string): Promise<{ emailSent: boolean }> {
    const { invitation, name } = await this.database.platform(async (tx) => {
      await lockMembers(tx, tenantId);
      const [open] = await tx
        .select({ id: invitations.id, name: tenants.name })
        .from(invitations)
        .innerJoin(roles, eq(roles.id, invitations.roleId))
        .innerJoin(tenants, eq(tenants.id, invitations.tenantId))
        .where(
          and(
            eq(invitations.tenantId, tenantId),
            eq(roles.key, "owner"),
            isNull(invitations.acceptedAt),
            isNull(invitations.revokedAt),
          ),
        );
      const invitation = open && (await this.invitations.renew(tx, open.id));
      if (!open || !invitation) throw notFound("Open owner invitation");
      await recordAudit(tx, actor, { action: "member.invitation_resent", tenantId, target: invitation.email });
      return { invitation, name: open.name };
    });
    return { emailSent: await this.invitations.deliver(invitation, name) };
  }

  changeStatus(actor: Actor, tenantId: string, input: ChangeTenantStatus): Promise<void> {
    return this.database.platform(async (tx) => {
      const tenant = await lockTenant(tx, tenantId);
      if (!TENANT_TRANSITIONS[tenant.status].includes(input.status)) {
        throw conflict("invalid_status", `A ${tenant.status} call center cannot become ${input.status}`);
      }
      await tx.update(tenants).set({ status: input.status }).where(eq(tenants.id, tenantId));
      if (input.status === "closed") {
        const now = new Date();
        await tx
          .update(invitations)
          .set({ revokedAt: now })
          .where(
            and(
              eq(invitations.tenantId, tenantId),
              isNull(invitations.acceptedAt),
              isNull(invitations.revokedAt),
            ),
          );
        await tx
          .update(supportSessions)
          .set({ endedAt: now })
          .where(and(eq(supportSessions.tenantId, tenantId), isNull(supportSessions.endedAt)));
      }
      await recordAudit(tx, actor, {
        action: `tenant.${input.status}`,
        tenantId,
        target: tenant.name,
        detail: { from: tenant.status, reason: input.reason },
      });
    });
  }

  changeSubscription(actor: Actor, tenantId: string, input: ChangeSubscription): Promise<void> {
    return this.database.platform(async (tx) => {
      const tenant = await lockTenant(tx, tenantId);
      if (tenant.status === "closed") throw conflict("tenant_closed", "This call center is closed");
      await lockMembers(tx, tenantId);
      const [current] = await tx
        .select()
        .from(subscriptions)
        .where(and(eq(subscriptions.tenantId, tenantId), isNull(subscriptions.endedAt)));
      if (current!.planId === input.planId && current!.seats === input.seats) return;
      await requireSeatsInPlan(tx, input.planId, input.seats, current!.planId);
      if ((await planCurrency(tx, input.planId)) !== (await planCurrency(tx, current!.planId))) {
        const balance = await creditBalance(tx, tenantId);
        if (balance !== 0) {
          throw conflict("credit_currency", "Bring call credit to zero before moving to another currency");
        }
      }
      const used = await usedSeats(tx, tenantId);
      if (input.seats < used) {
        throw conflict("seats_in_use", `${used} seats are in use`, { seats: `Use at least ${used}` });
      }
      await tx.update(subscriptions).set({ endedAt: new Date() }).where(eq(subscriptions.id, current!.id));
      await tx.insert(subscriptions).values({ tenantId, planId: input.planId, seats: input.seats });
      await recordAudit(tx, actor, {
        action: "subscription.changed",
        tenantId,
        target: tenant.name,
        detail: { seatsFrom: current!.seats, seatsTo: input.seats, planChanged: current!.planId !== input.planId },
      });
    });
  }

  setFeature(actor: Actor, tenantId: string, { feature, enabled }: SetFeature): Promise<void> {
    return this.database.platform(async (tx) => {
      const tenant = await lockTenant(tx, tenantId);
      if (enabled === null) {
        await tx
          .delete(tenantFeatures)
          .where(and(eq(tenantFeatures.tenantId, tenantId), eq(tenantFeatures.feature, feature)));
      } else {
        await tx
          .insert(tenantFeatures)
          .values({ tenantId, feature, enabled })
          .onConflictDoUpdate({ target: [tenantFeatures.tenantId, tenantFeatures.feature], set: { enabled } });
      }
      await recordAudit(tx, actor, {
        action: "feature.changed",
        tenantId,
        target: tenant.name,
        detail: { feature, setting: enabled === null ? "plan" : enabled ? "on" : "off" },
      });
    });
  }

  adjustCredit(actor: Actor, tenantId: string, input: AdjustCredit): Promise<void> {
    return this.database.platform(async (tx) => {
      const tenant = await lockTenant(tx, tenantId);
      const [entry] = await tx
        .insert(creditEntries)
        .values({
          id: input.idempotencyKey,
          tenantId,
          amountMinor: input.amountMinor,
          reason: input.reason,
          createdBy: actor.userId,
        })
        .onConflictDoNothing()
        .returning({ id: creditEntries.id });
      // The same form sent twice: the first one already counted.
      if (!entry) return;
      if ((await creditBalance(tx, tenantId)) < 0) {
        throw conflict("credit_negative", "Credit cannot go below zero", { amountMinor: "More than the balance" });
      }
      await recordAudit(tx, actor, {
        action: "credit.adjusted",
        tenantId,
        target: tenant.name,
        detail: { amountMinor: input.amountMinor, reason: input.reason },
      });
    });
  }

  startSupport(actor: Actor, tenantId: string, input: StartSupport): Promise<{ slug: string }> {
    return this.database.platform(async (tx) => {
      const tenant = await lockTenant(tx, tenantId);
      if (tenant.status === "closed") throw conflict("tenant_closed", "This call center is closed");
      const mine = and(
        eq(supportSessions.tenantId, tenantId),
        eq(supportSessions.adminUserId, actor.userId),
        isNull(supportSessions.endedAt),
      );
      await tx.update(supportSessions).set({ endedAt: new Date() }).where(mine);
      await tx.insert(supportSessions).values({
        tenantId,
        adminUserId: actor.userId,
        adminName: actor.name,
        reason: input.reason,
        expiresAt: new Date(Date.now() + input.minutes * 60_000),
      });
      await recordAudit(tx, actor, {
        action: "support.started",
        tenantId,
        target: tenant.name,
        detail: { reason: input.reason, minutes: input.minutes },
      });
      return { slug: tenant.slug };
    });
  }

  endSupport(actor: Actor, tenantId: string): Promise<void> {
    return this.database.platform(async (tx) => {
      const ended = await tx
        .update(supportSessions)
        .set({ endedAt: new Date() })
        .where(and(eq(supportSessions.tenantId, tenantId), isNull(supportSessions.endedAt)))
        .returning({ id: supportSessions.id });
      if (ended.length > 0) await recordAudit(tx, actor, { action: "support.ended", tenantId });
    });
  }
}

export async function lockTenant(tx: Tx, tenantId: string) {
  const [tenant] = await tx.select().from(tenants).where(eq(tenants.id, tenantId)).for("update");
  if (!tenant) throw notFound("Call center");
  return tenant;
}

export async function creditBalance(tx: Tx, tenantId: string): Promise<number> {
  const [balance] = await tx
    .select({ value: sql<number>`coalesce(sum(${creditEntries.amountMinor}), 0)`.mapWith(Number) })
    .from(creditEntries)
    .where(eq(creditEntries.tenantId, tenantId));
  return balance!.value;
}

async function planCurrency(tx: Tx, planId: string) {
  const [plan] = await tx.select({ currency: plans.currency }).from(plans).where(eq(plans.id, planId));
  return plan?.currency;
}

async function requireSeatsInPlan(tx: Tx, planId: string, seats: number, currentPlanId?: string): Promise<void> {
  const [plan] = await tx.select().from(plans).where(eq(plans.id, planId));
  // A retired plan stays valid for call centers already on it.
  if (!plan || (!plan.isActive && plan.id !== currentPlanId)) {
    throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, "plan_unavailable", "That plan is not available", {
      planId: "Choose an active plan",
    });
  }
  if (seats > plan.maxSeats) {
    throw new AppError(HttpStatus.UNPROCESSABLE_ENTITY, "too_many_seats", "Too many seats for this plan", {
      seats: `${plan.name} allows up to ${plan.maxSeats}`,
    });
  }
}

async function createDefaultRoles(tx: Tx, tenantId: string): Promise<Record<RoleKey, string>> {
  const keys = Object.keys(DEFAULT_ROLES) as RoleKey[];
  const created = await tx
    .insert(roles)
    .values(keys.map((key) => ({ tenantId, key, name: DEFAULT_ROLES[key].name })))
    .returning({ id: roles.id, key: roles.key });
  const ids = Object.fromEntries(created.map((role) => [role.key, role.id])) as Record<RoleKey, string>;
  await tx.insert(rolePermissions).values(
    keys.flatMap((key) =>
      DEFAULT_ROLES[key].permissions.map((permission) => ({ tenantId, roleId: ids[key], permission })),
    ),
  );
  return ids;
}

async function findOwner(tx: Tx, tenantId: string): Promise<TenantDetail["owner"]> {
  const [member] = await tx
    .select({ name: users.name, email: users.email })
    .from(memberships)
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .innerJoin(users, eq(users.id, memberships.userId))
    .where(and(eq(memberships.tenantId, tenantId), eq(roles.key, "owner"), eq(memberships.status, "active")))
    .orderBy(asc(memberships.createdAt))
    .limit(1);
  if (member) return { ...member, state: "active" };
  const [invited] = await tx
    .select({ name: invitations.name, email: invitations.email })
    .from(invitations)
    .innerJoin(roles, eq(roles.id, invitations.roleId))
    .where(
      and(
        eq(invitations.tenantId, tenantId),
        eq(roles.key, "owner"),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
      ),
    )
    .limit(1);
  return invited ? { ...invited, state: "invited" } : null;
}
