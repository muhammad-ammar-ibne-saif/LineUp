import { waitUntil } from "@vercel/functions";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { twoFactor } from "better-auth/plugins";
import { and, count, eq, gt } from "drizzle-orm";
import type { Config } from "../common/config.js";
import { logger } from "../common/logger.js";
import type { Database } from "../database/database.js";
import { accounts, auditEvents, rateLimits, sessions, twoFactors, users, verifications } from "../database/schema.js";
import type { Mailer } from "../mail/mailer.js";

const HOUR = 60 * 60;
/** Wrong passwords allowed for one account, from anywhere, before it pauses. */
const ACCOUNT_LIMIT = { failures: 10, minutes: 15 };

/** Security events worth keeping, by the Better Auth path that causes them. */
const AUDITED: Record<string, string> = {
  "/two-factor/verify-totp": "auth.signed_in",
  "/two-factor/verify-backup-code": "auth.signed_in_with_backup_code",
  "/two-factor/enable": "auth.two_factor_started",
  "/two-factor/disable": "auth.two_factor_disabled",
  "/change-password": "auth.password_changed",
  "/revoke-other-sessions": "auth.sessions_revoked",
};

export function createAuth(config: Config, database: Database, mailer: Mailer) {
  const secure = config.WEB_URL.startsWith("https://");
  return betterAuth({
    appName: "Call Center Platform",
    baseURL: config.WEB_URL,
    basePath: "/api/auth",
    secret: config.AUTH_SECRET,
    trustedOrigins: [config.WEB_URL],
    telemetry: { enabled: false },
    logger: { disabled: config.NODE_ENV === "test" },
    database: drizzleAdapter(database.auth, {
      provider: "pg",
      schema: {
        user: users,
        session: sessions,
        account: accounts,
        verification: verifications,
        twoFactor: twoFactors,
        rateLimit: rateLimits,
      },
    }),
    emailAndPassword: {
      enabled: true,
      // Accounts exist only through an invitation.
      disableSignUp: true,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      revokeSessionsOnPasswordReset: true,
      resetPasswordTokenExpiresIn: HOUR,
      sendResetPassword: async ({ user, url }) => {
        // Not awaited: the response time must not show whether the address has an account.
        const sending = mailer.send({
          to: user.email,
          subject: "Reset your password",
          text: `Hello ${user.name},\n\nChoose a new password here:\n${url}\n\nThe link works for one hour. If you did not ask for it, you can ignore this email.`,
        });
        waitUntil(sending);
      },
    },
    session: { expiresIn: 12 * HOUR, updateAge: HOUR },
    rateLimit: {
      enabled: config.NODE_ENV !== "test",
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/two-factor/*": { window: 60, max: 5 },
        "/request-password-reset": { window: 300, max: 3 },
      },
    },
    advanced: {
      database: { generateId: "uuid" },
      cookiePrefix: "callcenter",
      useSecureCookies: secure,
      // Express has already worked out the real address and overwritten this header.
      ipAddress: { ipAddressHeaders: ["x-forwarded-for"] },
    },
    plugins: [twoFactor({ issuer: "Call Center Platform" })],
    hooks: {
      // Limits by address can be dodged by changing address, so each account has its own limit too.
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-in/email" || typeof ctx.body?.email !== "string") return;
        const email = ctx.body.email.trim().toLowerCase();
        const [recent] = await database.platform((tx) =>
          tx
            .select({ failures: count() })
            .from(auditEvents)
            .where(
              and(
                eq(auditEvents.action, "auth.sign_in_failed"),
                eq(auditEvents.target, email),
                gt(auditEvents.createdAt, new Date(Date.now() - ACCOUNT_LIMIT.minutes * 60_000)),
              ),
            ),
        );
        if (recent!.failures >= ACCOUNT_LIMIT.failures) {
          throw new APIError("TOO_MANY_REQUESTS", { message: "Too many attempts. Try again in 15 minutes" });
        }
      }),
      after: createAuthMiddleware(async (ctx) => {
        const failed = ctx.context.returned instanceof APIError;
        const account = ctx.context.newSession?.user ?? ctx.context.session?.user;
        let action = failed ? undefined : AUDITED[ctx.path];
        if (ctx.path === "/sign-in/email") {
          if (failed) {
            // A refused attempt is not counted again, or the pause would never end.
            if ((ctx.context.returned as APIError).statusCode !== 429) action = "auth.sign_in_failed";
          }
          // With two-factor on, signing in only finishes at the verify step.
          else if (account && !account.twoFactorEnabled) action = "auth.signed_in";
        }
        if (!action) return;
        const attempted = typeof ctx.body?.email === "string" ? ctx.body.email.trim().toLowerCase().slice(0, 254) : null;
        try {
          await database.platform((tx) =>
            tx.insert(auditEvents).values({
              actorUserId: failed ? null : (account?.id ?? null),
              actorName: failed ? "Unknown" : (account?.name ?? "Unknown"),
              action,
              target: failed ? attempted : (account?.email ?? null),
              ipAddress: ctx.headers?.get("x-forwarded-for") ?? null,
              requestId: ctx.headers?.get("x-request-id") ?? "",
            }),
          );
        } catch (error) {
          logger.error({ err: error, action }, "could not record a sign-in event");
        }
      }),
    },
  });
}

export type Auth = ReturnType<typeof createAuth>;
export const AUTH = Symbol("AUTH");
