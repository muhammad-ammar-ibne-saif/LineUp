import { createHash, randomBytes } from "node:crypto";
import { HttpStatus, Inject, Injectable } from "@nestjs/common";
import { and, count, eq, gt, isNull, ne, sql } from "drizzle-orm";
import type { AcceptInvitation, InvitationPreview } from "@callcenter/contracts";
import { recordAudit } from "../audit/audit.js";
import { CONFIG, type Config } from "../common/config.js";
import { AppError, conflict, forbidden } from "../common/errors.js";
import type { Actor, Viewer } from "../common/request-context.js";
import { Database, type Tx } from "../database/database.js";
import { accounts, invitations, memberships, roles, subscriptions, tenants, users } from "../database/schema.js";
import { Mailer } from "../mail/mailer.js";
import { AUTH, type Auth } from "./auth.js";

const VALID_DAYS = 7;
const hash = (token: string) => createHash("sha256").update(token).digest("hex");
const expiry = () => new Date(Date.now() + VALID_DAYS * 86_400_000);
const gone = () =>
  new AppError(HttpStatus.GONE, "invitation_gone", "This invitation has expired or was already used");

type Origin = Pick<Actor, "ipAddress" | "requestId">;
export interface IssuedInvitation {
  id: string;
  token: string;
  email: string;
  name: string;
}

/** Changes that depend on how many people or owners there are must queue behind each other. */
export async function lockMembers(tx: Tx, tenantId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`members:${tenantId}`}, 0))`);
}

/** Open invitations hold a seat, so accepting one never fails for lack of room. Call after `lockMembers`. */
export async function requireFreeSeat(tx: Tx, tenantId: string, exceptInvitation?: string): Promise<void> {
  const [plan] = await tx
    .select({ seats: subscriptions.seats })
    .from(subscriptions)
    .where(and(eq(subscriptions.tenantId, tenantId), isNull(subscriptions.endedAt)));
  if ((await usedSeats(tx, tenantId, exceptInvitation)) >= (plan?.seats ?? 0)) {
    throw conflict("no_seats", "Every seat is taken. Free a seat or ask for more");
  }
}

export async function usedSeats(tx: Tx, tenantId: string, exceptInvitation?: string): Promise<number> {
  const [members] = await tx
    .select({ value: count() })
    .from(memberships)
    .where(and(eq(memberships.tenantId, tenantId), eq(memberships.status, "active")));
  const [open] = await tx
    .select({ value: count() })
    .from(invitations)
    .where(
      and(
        eq(invitations.tenantId, tenantId),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
        gt(invitations.expiresAt, new Date()),
        exceptInvitation ? ne(invitations.id, exceptInvitation) : undefined,
      ),
    );
  return members!.value + open!.value;
}

@Injectable()
export class Invitations {
  constructor(
    private readonly database: Database,
    private readonly mailer: Mailer,
    @Inject(CONFIG) private readonly config: Config,
    @Inject(AUTH) private readonly auth: Auth,
  ) {}

  /** Saves an invitation inside the caller's transaction. Send it once that has committed. */
  async issue(
    tx: Tx,
    input: { tenantId: string; name: string; email: string; roleId: string; teamId: string | null; invitedBy: string },
  ): Promise<IssuedInvitation> {
    const token = randomBytes(32).toString("base64url");
    const [row] = await tx
      .insert(invitations)
      .values({ ...input, tokenHash: hash(token), expiresAt: expiry() })
      .returning({ id: invitations.id });
    return { id: row!.id, token, email: input.email, name: input.name };
  }

  /** Replaces the token, so any earlier link stops working. */
  async renew(tx: Tx, invitationId: string): Promise<IssuedInvitation | null> {
    const token = randomBytes(32).toString("base64url");
    const [row] = await tx
      .update(invitations)
      .set({ tokenHash: hash(token), expiresAt: expiry() })
      .where(and(eq(invitations.id, invitationId), isNull(invitations.acceptedAt), isNull(invitations.revokedAt)))
      .returning({ id: invitations.id, email: invitations.email, name: invitations.name });
    return row ? { ...row, token } : null;
  }

  deliver(invitation: IssuedInvitation, workspaceName: string): Promise<boolean> {
    return this.mailer.send({
      to: invitation.email,
      subject: `Join ${workspaceName}`,
      text: `Hello ${invitation.name},\n\nYou have been invited to join ${workspaceName}. Accept here:\n${this.config.WEB_URL}/invite/${invitation.token}\n\nThe link works for ${VALID_DAYS} days.`,
    });
  }

  preview(token: string): Promise<InvitationPreview> {
    return this.database.platform(async (tx) => {
      const { invitation, tenant, role } = await findOpen(tx, token);
      const [account] = await tx.select({ id: users.id }).from(users).where(eq(users.email, invitation.email));
      return {
        workspaceName: tenant.name,
        email: invitation.email,
        name: invitation.name,
        roleName: role.name,
        hasAccount: Boolean(account),
      };
    });
  }

  /** For someone new: account and membership are created together or not at all. */
  async register(token: string, input: AcceptInvitation, origin: Origin): Promise<{ email: string }> {
    // Check first, so an invalid link does not cost a password hash.
    await this.preview(token);
    const password = await (await this.auth.$context).password.hash(input.password);
    return this.database.platform(async (tx) => {
      const found = await claim(tx, token);
      const { email } = found.invitation;
      await tx.execute(sql`set local role app_auth`);
      const [user] = await tx
        .insert(users)
        .values({ name: input.name, email, emailVerified: true })
        .onConflictDoNothing()
        .returning({ id: users.id });
      if (!user) throw conflict("account_exists", "You already have an account. Sign in to accept");
      await tx
        .insert(accounts)
        .values({ userId: user.id, accountId: user.id, providerId: "credential", password });
      await tx.execute(sql`set local role app_platform`);
      await join(tx, found, { ...origin, userId: user.id, name: input.name });
      return { email };
    });
  }

  /** For someone who already has an account and is signed in to it. */
  joinAs(token: string, viewer: Viewer, origin: Origin): Promise<{ slug: string }> {
    return this.database.platform(async (tx) => {
      const found = await claim(tx, token);
      if (found.invitation.email !== viewer.email) {
        throw forbidden("wrong_account", `This invitation is for ${found.invitation.email}`);
      }
      await join(tx, found, { ...origin, userId: viewer.id, name: viewer.name });
      return { slug: found.tenant.slug };
    });
  }
}

async function findOpen(tx: Tx, token: string) {
  const [found] = await tx
    .select({ invitation: invitations, tenant: tenants, role: roles })
    .from(invitations)
    .innerJoin(tenants, eq(tenants.id, invitations.tenantId))
    .innerJoin(roles, eq(roles.id, invitations.roleId))
    .where(
      and(
        eq(invitations.tokenHash, hash(token)),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
        gt(invitations.expiresAt, new Date()),
        ne(tenants.status, "closed"),
      ),
    );
  if (!found) throw gone();
  return found;
}

/** Reads again after waiting for the lock: someone may have used or revoked it meanwhile. */
async function claim(tx: Tx, token: string) {
  const { tenant } = await findOpen(tx, token);
  await lockMembers(tx, tenant.id);
  return findOpen(tx, token);
}

async function join(tx: Tx, { invitation }: Awaited<ReturnType<typeof findOpen>>, actor: Actor): Promise<void> {
  const { tenantId } = invitation;
  await requireFreeSeat(tx, tenantId, invitation.id);
  const [joined] = await tx
    .insert(memberships)
    .values({ tenantId, userId: actor.userId, roleId: invitation.roleId, teamId: invitation.teamId })
    .onConflictDoNothing()
    .returning({ id: memberships.id });
  if (!joined) throw conflict("already_member", "You already belong to this workspace");
  await tx.update(invitations).set({ acceptedAt: new Date() }).where(eq(invitations.id, invitation.id));
  await recordAudit(tx, actor, { action: "member.joined", tenantId, target: invitation.email });
}
