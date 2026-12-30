import { Injectable } from "@nestjs/common";
import { and, asc, count, desc, eq, gt, isNull, ne } from "drizzle-orm";
import {
  FEATURE_KEYS,
  type InviteMember,
  type MemberDirectory,
  type Permission,
  type SaveTeam,
  type SetRolePermissions,
  type UpdateMember,
  type UpdateSettings,
  type Workspace,
  type WorkspaceBilling,
  type WorkspaceOverview,
} from "@callcenter/contracts";
import { recordAudit } from "../audit/audit.js";
import { conflict, forbidden, notFound, violatedConstraint } from "../common/errors.js";
import type { Actor } from "../common/request-context.js";
import { Database, type Tx } from "../database/database.js";
import {
  assignmentSettings,
  invitations,
  invoices,
  memberships,
  plans,
  rolePermissions,
  roles,
  subscriptions,
  teams,
  tenants,
  users,
} from "../database/schema.js";
import { Invitations, lockMembers, requireFreeSeat, usedSeats } from "../identity/invitations.js";
import { releaseLeads } from "../leads/assignment.js";
import { readInvoices } from "../platform/invoices.service.js";
import { creditBalance } from "../platform/tenants.service.js";

const openInvitation = and(isNull(invitations.acceptedAt), isNull(invitations.revokedAt));

/** Every query here runs as `app_tenant`, so the database itself limits it to one call center. */
@Injectable()
export class WorkspaceService {
  constructor(
    private readonly database: Database,
    private readonly invitations: Invitations,
  ) {}

  overview(workspace: Workspace): Promise<WorkspaceOverview> {
    return this.database.tenant(workspace.id, async (tx) => {
      const plan = await currentPlan(tx);
      const [open] = await tx
        .select({ value: count() })
        .from(invitations)
        .where(and(openInvitation, gt(invitations.expiresAt, new Date())));
      const [unprotected] = await tx
        .select({ value: count() })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(and(eq(memberships.status, "active"), eq(users.twoFactorEnabled, false)));
      return {
        seats: plan.seats,
        seatsUsed: await usedSeats(tx, workspace.id),
        pendingInvitations: open!.value,
        withoutTwoFactor: unprotected!.value,
        teams: await readTeams(tx),
        features: FEATURE_KEYS.map((key) => ({
          key,
          enabled: workspace.features.includes(key),
        })),
      };
    });
  }

  members(workspace: Workspace): Promise<MemberDirectory> {
    return this.database.tenant(workspace.id, async (tx) => {
      const people = await tx
        .select({
          id: memberships.id,
          name: users.name,
          email: users.email,
          roleId: roles.id,
          roleKey: roles.key,
          roleName: roles.name,
          teamId: teams.id,
          teamName: teams.name,
          status: memberships.status,
          twoFactorEnabled: users.twoFactorEnabled,
        })
        .from(memberships)
        .innerJoin(users, eq(users.id, memberships.userId))
        .innerJoin(roles, eq(roles.id, memberships.roleId))
        .leftJoin(teams, eq(teams.id, memberships.teamId))
        .orderBy(asc(memberships.status), asc(users.name));
      const open = await tx
        .select({
          id: invitations.id,
          name: invitations.name,
          email: invitations.email,
          roleName: roles.name,
          expiresAt: invitations.expiresAt,
        })
        .from(invitations)
        .innerJoin(roles, eq(roles.id, invitations.roleId))
        .where(openInvitation)
        .orderBy(desc(invitations.id));
      const allRoles = await tx
        .select({ id: roles.id, key: roles.key, name: roles.name, members: count(memberships.id) })
        .from(roles)
        .leftJoin(memberships, eq(memberships.roleId, roles.id))
        .groupBy(roles.id)
        .orderBy(roles.id);
      const granted = await tx.select().from(rolePermissions);
      return {
        members: people,
        invitations: open.map((item) => ({
          ...item,
          expiresAt: item.expiresAt.toISOString(),
          expired: item.expiresAt <= new Date(),
        })),
        roles: allRoles.map((role) => ({
          ...role,
          permissions: granted.filter((item) => item.roleId === role.id).map((item) => item.permission),
        })),
        teams: await readTeams(tx),
        seats: (await currentPlan(tx)).seats,
      };
    });
  }

  async invite(workspace: Workspace, actor: Actor, input: InviteMember): Promise<{ emailSent: boolean }> {
    const invitation = await this.database
      .tenant(workspace.id, async (tx) => {
        await lockMembers(tx, workspace.id);
        await requireAssignable(tx, workspace, input.roleId);
        if (input.teamId) await requireTeam(tx, input.teamId);
        const [existing] = await tx
          .select({ id: memberships.id })
          .from(memberships)
          .innerJoin(users, eq(users.id, memberships.userId))
          .where(eq(users.email, input.email));
        if (existing) throw conflict("already_member", "Already a member", { email: "Already in this workspace" });
        await requireFreeSeat(tx, workspace.id);
        const issued = await this.invitations.issue(tx, {
          ...input,
          tenantId: workspace.id,
          invitedBy: actor.userId,
        });
        await recordAudit(tx, actor, { action: "member.invited", tenantId: workspace.id, target: input.email });
        return issued;
      })
      .catch((error: unknown) => {
        if (violatedConstraint(error) === "invitations_one_open") {
          throw conflict("already_invited", "Already invited", { email: "Already invited. Resend it instead" });
        }
        throw error;
      });
    return { emailSent: await this.invitations.deliver(invitation, workspace.name) };
  }

  async resendInvitation(workspace: Workspace, actor: Actor, id: string): Promise<{ emailSent: boolean }> {
    const invitation = await this.database.tenant(workspace.id, async (tx) => {
      await lockMembers(tx, workspace.id);
      await requireInvitation(tx, workspace, id);
      // An expired invitation gave its seat back, so it needs a free one again.
      await requireFreeSeat(tx, workspace.id, id);
      const renewed = await this.invitations.renew(tx, id);
      if (!renewed) throw notFound("Invitation");
      await recordAudit(tx, actor, {
        action: "member.invitation_resent",
        tenantId: workspace.id,
        target: renewed.email,
      });
      return renewed;
    });
    return { emailSent: await this.invitations.deliver(invitation, workspace.name) };
  }

  revokeInvitation(workspace: Workspace, actor: Actor, id: string): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      await lockMembers(tx, workspace.id);
      const invitation = await requireInvitation(tx, workspace, id);
      await tx.update(invitations).set({ revokedAt: new Date() }).where(eq(invitations.id, id));
      await recordAudit(tx, actor, {
        action: "member.invitation_revoked",
        tenantId: workspace.id,
        target: invitation.email,
      });
    });
  }

  updateMember(workspace: Workspace, actor: Actor, memberId: string, input: UpdateMember): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      await lockMembers(tx, workspace.id);
      const [member] = await tx
        .select({
          roleId: memberships.roleId,
          status: memberships.status,
          roleKey: roles.key,
          email: users.email,
        })
        .from(memberships)
        .innerJoin(roles, eq(roles.id, memberships.roleId))
        .innerJoin(users, eq(users.id, memberships.userId))
        .where(eq(memberships.id, memberId));
      if (!member) throw notFound("Member");

      const changesAccess =
        (input.roleId !== undefined && input.roleId !== member.roleId) ||
        (input.status !== undefined && input.status !== member.status);
      if (changesAccess) {
        if (memberId === workspace.viewer.membershipId) {
          throw forbidden("own_access", "You cannot change your own role or status");
        }
        // Nobody can act on someone with more access than they have.
        await requireAssignable(tx, workspace, member.roleId);
        if (input.roleId) await requireAssignable(tx, workspace, input.roleId);
      }
      if (input.teamId) await requireTeam(tx, input.teamId);
      if (input.status === "active" && member.status === "suspended") await requireFreeSeat(tx, workspace.id);

      await tx.update(memberships).set(input).where(eq(memberships.id, memberId));
      if (changesAccess && member.roleKey === "owner") await requireAnOwner(tx);
      if (changesAccess) await releaseLeads(tx, workspace.id, actor.name);
      await recordAudit(tx, actor, {
        action: input.status && input.status !== member.status ? `member.${input.status}` : "member.updated",
        tenantId: workspace.id,
        target: member.email,
        detail: { roleChanged: input.roleId !== undefined && input.roleId !== member.roleId },
      });
    });
  }

  setRolePermissions(workspace: Workspace, actor: Actor, roleId: string, input: SetRolePermissions): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      const [role] = await tx.select().from(roles).where(eq(roles.id, roleId)).for("update");
      if (!role) throw notFound("Role");
      if (role.key === "owner") throw conflict("owner_role", "The owner role always has full access");
      if (role.name === workspace.viewer.role) {
        throw forbidden("own_access", "You cannot change the role you have");
      }
      const current = await permissionsOf(tx, roleId);
      const wanted = new Set<Permission>([...input.permissions, "workspace.read"]);
      const changed = [
        ...[...wanted].filter((item) => !current.includes(item)),
        ...current.filter((item) => !wanted.has(item)),
      ];
      if (changed.some((item) => !workspace.viewer.permissions.includes(item))) {
        throw forbidden("beyond_own_access", "You can only give or remove access that you have yourself");
      }
      await tx.delete(rolePermissions).where(eq(rolePermissions.roleId, roleId));
      await tx
        .insert(rolePermissions)
        .values([...wanted].map((permission) => ({ tenantId: workspace.id, roleId, permission })));
      if (current.includes("leads.work") && !wanted.has("leads.work")) {
        await releaseLeads(tx, workspace.id, actor.name);
      }
      await recordAudit(tx, actor, {
        action: "role.updated",
        tenantId: workspace.id,
        target: role.name,
        detail: { permissions: [...wanted] },
      });
    });
  }

  saveTeam(workspace: Workspace, actor: Actor, teamId: string | null, input: SaveTeam): Promise<void> {
    return this.database
      .tenant(workspace.id, async (tx) => {
        if (teamId) {
          await requireTeam(tx, teamId);
          await tx.update(teams).set(input).where(eq(teams.id, teamId));
        } else {
          await tx.insert(teams).values({ ...input, tenantId: workspace.id });
        }
        await recordAudit(tx, actor, {
          action: teamId ? "team.renamed" : "team.created",
          tenantId: workspace.id,
          target: input.name,
        });
      })
      .catch((error: unknown) => {
        if (violatedConstraint(error) === "teams_tenant_name") {
          throw conflict("team_name_taken", "Another team has this name", { name: "Already used" });
        }
        throw error;
      });
  }

  deleteTeam(workspace: Workspace, actor: Actor, teamId: string): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      const team = await requireTeam(tx, teamId);
      await tx.update(memberships).set({ teamId: null }).where(eq(memberships.teamId, teamId));
      await tx.update(assignmentSettings).set({ teamId: null }).where(eq(assignmentSettings.teamId, teamId));
      await tx.update(invitations).set({ teamId: null }).where(eq(invitations.teamId, teamId));
      await tx.delete(teams).where(eq(teams.id, teamId));
      await recordAudit(tx, actor, { action: "team.deleted", tenantId: workspace.id, target: team.name });
    });
  }

  updateSettings(workspace: Workspace, actor: Actor, input: UpdateSettings): Promise<void> {
    return this.database.tenant(workspace.id, async (tx) => {
      await tx.update(tenants).set(input).where(eq(tenants.id, workspace.id));
      await recordAudit(tx, actor, {
        action: "settings.updated",
        tenantId: workspace.id,
        target: input.name,
        detail: { ...input },
      });
    });
  }

  billing(workspace: Workspace): Promise<WorkspaceBilling> {
    return this.database.tenant(workspace.id, async (tx) => {
      const plan = await currentPlan(tx);
      const rows = await readInvoices(tx, ne(invoices.status, "draft"));
      return {
        planName: plan.name,
        currency: plan.currency,
        seats: plan.seats,
        monthlyMinor: plan.baseMinor + plan.seatMinor * plan.seats,
        creditMinor: await creditBalance(tx, workspace.id),
        invoices: rows.map(({ tenantId: _tenantId, tenantName: _tenantName, ...invoice }) => invoice),
      };
    });
  }
}

async function currentPlan(tx: Tx) {
  const [plan] = await tx
    .select({
      id: plans.id,
      name: plans.name,
      currency: plans.currency,
      baseMinor: plans.baseMinor,
      seatMinor: plans.seatMinor,
      seats: subscriptions.seats,
    })
    .from(subscriptions)
    .innerJoin(plans, eq(plans.id, subscriptions.planId))
    .where(isNull(subscriptions.endedAt));
  if (!plan) throw notFound("Subscription");
  return plan;
}

function readTeams(tx: Tx) {
  return tx
    .select({ id: teams.id, name: teams.name, members: count(memberships.id) })
    .from(teams)
    .leftJoin(memberships, and(eq(memberships.teamId, teams.id), eq(memberships.status, "active")))
    .groupBy(teams.id)
    .orderBy(asc(teams.name));
}

async function permissionsOf(tx: Tx, roleId: string): Promise<Permission[]> {
  const rows = await tx
    .select({ permission: rolePermissions.permission })
    .from(rolePermissions)
    .where(eq(rolePermissions.roleId, roleId));
  return rows.map((row) => row.permission);
}

/** Someone can only hand out, or act on, a role whose access they fully have themselves. */
async function requireAssignable(tx: Tx, workspace: Workspace, roleId: string): Promise<void> {
  const [role] = await tx.select({ id: roles.id }).from(roles).where(eq(roles.id, roleId));
  if (!role) throw notFound("Role");
  const needed = await permissionsOf(tx, roleId);
  if (needed.some((permission) => !workspace.viewer.permissions.includes(permission))) {
    throw forbidden("beyond_own_access", "That role has more access than you do");
  }
}

async function requireTeam(tx: Tx, teamId: string) {
  const [team] = await tx.select().from(teams).where(eq(teams.id, teamId));
  if (!team) throw notFound("Team");
  return team;
}

async function requireInvitation(tx: Tx, workspace: Workspace, id: string) {
  const [invitation] = await tx
    .select()
    .from(invitations)
    .where(and(eq(invitations.id, id), openInvitation));
  if (!invitation) throw notFound("Invitation");
  await requireAssignable(tx, workspace, invitation.roleId);
  return invitation;
}

async function requireAnOwner(tx: Tx): Promise<void> {
  const [owners] = await tx
    .select({ value: count() })
    .from(memberships)
    .innerJoin(roles, eq(roles.id, memberships.roleId))
    .where(and(eq(roles.key, "owner"), eq(memberships.status, "active")));
  if (owners!.value === 0) throw conflict("last_owner", "A workspace needs at least one active owner");
}
