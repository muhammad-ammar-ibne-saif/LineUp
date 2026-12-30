import { Injectable } from "@nestjs/common";
import { and, eq, gt, isNull } from "drizzle-orm";
import { FEATURE_KEYS, SUPPORT_PERMISSIONS, type Me, type PlatformRole, type Workspace } from "@callcenter/contracts";
import { forbidden, notFound } from "../common/errors.js";
import type { Viewer } from "../common/request-context.js";
import { Database, type Tx } from "../database/database.js";
import {
  memberships,
  planFeatures,
  platformAdmins,
  rolePermissions,
  roles,
  subscriptions,
  supportSessions,
  tenantFeatures,
  tenants,
} from "../database/schema.js";

const CLOSED_DOORS = {
  pending: "This workspace is waiting for approval",
  suspended: "This workspace is suspended. Contact the platform team",
  closed: "This workspace is closed",
} as const;

@Injectable()
export class AccessService {
  constructor(private readonly database: Database) {}

  platformRole(userId: string): Promise<PlatformRole | null> {
    return this.database.platform((tx) => findPlatformRole(tx, userId));
  }

  me(viewer: Viewer): Promise<Me> {
    return this.database.platform(async (tx) => ({
      user: viewer,
      platformRole: await findPlatformRole(tx, viewer.id),
      workspaces: await tx
        .select({ slug: tenants.slug, name: tenants.name, role: roles.name, status: tenants.status })
        .from(memberships)
        .innerJoin(tenants, eq(tenants.id, memberships.tenantId))
        .innerJoin(roles, eq(roles.id, memberships.roleId))
        .where(and(eq(memberships.userId, viewer.id), eq(memberships.status, "active")))
        .orderBy(tenants.name),
    }));
  }

  /** Decides on every request whether someone may enter a workspace, and what they can do there. */
  async enterWorkspace(viewer: Viewer, slug: string): Promise<Workspace> {
    const workspace = await this.database.platform(async (tx): Promise<Workspace | null> => {
      const [tenant] = await tx.select().from(tenants).where(eq(tenants.slug, slug));
      if (!tenant) return null;
      const base = {
        id: tenant.id,
        name: tenant.name,
        slug: tenant.slug,
        market: tenant.market,
        timezone: tenant.timezone,
        status: tenant.status,
        requireTwoFactor: tenant.requireTwoFactor,
        features: await enabledFeatures(tx, tenant.id),
      };
      const [support] = await tx
        .select()
        .from(supportSessions)
        .where(
          and(
            eq(supportSessions.tenantId, tenant.id),
            isNull(supportSessions.endedAt),
            gt(supportSessions.expiresAt, new Date()),
          ),
        );
      const notice = support
        ? { adminName: support.adminName, reason: support.reason, expiresAt: support.expiresAt.toISOString() }
        : null;

      const [membership] = await tx
        .select({ id: memberships.id, roleId: roles.id, roleName: roles.name })
        .from(memberships)
        .innerJoin(roles, eq(roles.id, memberships.roleId))
        .where(
          and(
            eq(memberships.tenantId, tenant.id),
            eq(memberships.userId, viewer.id),
            eq(memberships.status, "active"),
          ),
        );
      if (membership) {
        const granted = await tx
          .select({ permission: rolePermissions.permission })
          .from(rolePermissions)
          .where(eq(rolePermissions.roleId, membership.roleId));
        return {
          ...base,
          support: notice,
          viewer: {
            membershipId: membership.id,
            role: membership.roleName,
            permissions: granted.map((row) => row.permission),
            support: false,
          },
        };
      }
      // Support access also ends the moment the person stops being platform staff.
      const [ownSupport] = await tx
        .select({ id: supportSessions.id })
        .from(supportSessions)
        .innerJoin(platformAdmins, eq(platformAdmins.userId, supportSessions.adminUserId))
        .where(
          and(
            eq(supportSessions.tenantId, tenant.id),
            eq(supportSessions.adminUserId, viewer.id),
            isNull(supportSessions.endedAt),
            gt(supportSessions.expiresAt, new Date()),
          ),
        );
      if (!ownSupport) return null;
      return {
        ...base,
        support: notice,
        viewer: { membershipId: null, role: "Support", permissions: [...SUPPORT_PERMISSIONS], support: true },
      };
    });

    // Same answer for "does not exist" and "not yours", so names cannot be probed.
    if (!workspace) throw notFound("Workspace");
    if (workspace.status !== "active" && !workspace.viewer.support) {
      throw forbidden(`workspace_${workspace.status}`, CLOSED_DOORS[workspace.status]);
    }
    if ((workspace.requireTwoFactor || workspace.viewer.support) && !viewer.twoFactorEnabled) {
      throw forbidden("two_factor_required", "Turn on two-factor sign-in to continue");
    }
    return workspace;
  }
}

/** The plan's features, with this call center's exceptions applied. */
async function enabledFeatures(tx: Tx, tenantId: string): Promise<Workspace["features"]> {
  const included = await tx
    .select({ feature: planFeatures.feature })
    .from(planFeatures)
    .innerJoin(subscriptions, eq(subscriptions.planId, planFeatures.planId))
    .where(and(eq(subscriptions.tenantId, tenantId), isNull(subscriptions.endedAt)));
  const exceptions = await tx.select().from(tenantFeatures).where(eq(tenantFeatures.tenantId, tenantId));
  return FEATURE_KEYS.filter(
    (key) =>
      exceptions.find((item) => item.feature === key)?.enabled ?? included.some((item) => item.feature === key),
  );
}

async function findPlatformRole(tx: Tx, userId: string): Promise<PlatformRole | null> {
  const [admin] = await tx
    .select({ role: platformAdmins.role })
    .from(platformAdmins)
    .where(eq(platformAdmins.userId, userId));
  return admin?.role ?? null;
}
