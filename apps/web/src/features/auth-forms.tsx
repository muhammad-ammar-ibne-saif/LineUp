"use client";

import { useState } from "react";
import Link from "next/link";
import { z } from "zod";
import { acceptInvitationSchema, emailSchema, passwordSchema, type InvitationPreview } from "@callcenter/contracts";
import { ActionForm, Field, text } from "@/components/form";
import { buttonClass } from "@/components/ui";

const linkClass = "text-sm underline underline-offset-4";
/** A full load, so the server sees the new session everywhere. */
const go = (path: string) => window.location.assign(path);

export function SignInForm({ next }: { next: string }) {
  return (
    <ActionForm
      wide
      path="/auth/sign-in/email"
      schema={z.object({ email: emailSchema, password: z.string().min(1, "Enter your password") })}
      read={(form) => ({ email: text(form, "email"), password: text(form, "password") })}
      submitLabel="Sign in"
      onDone={(result: { twoFactorRedirect?: boolean }) =>
        go(result.twoFactorRedirect ? `/sign-in/verify?next=${encodeURIComponent(next)}` : next)
      }
    >
      <Field name="email" label="Work email" type="email" autoComplete="username" />
      <Field name="password" label="Password" type="password" autoComplete="current-password" />
      <Link href="/forgot-password" className={linkClass}>Forgot your password?</Link>
    </ActionForm>
  );
}

export function VerifyForm({ next }: { next: string }) {
  const [backup, setBackup] = useState(false);
  return (
    <>
      <ActionForm
      wide
        key={String(backup)}
        path={backup ? "/auth/two-factor/verify-backup-code" : "/auth/two-factor/verify-totp"}
        schema={z.object({ code: backup ? z.string().min(5, "Enter a backup code") : z.string().regex(/^\d{6}$/, "Enter the 6 digits") })}
        read={(form) => ({ code: text(form, "code").replace(/\s/g, "") })}
        submitLabel="Continue"
        onDone={() => go(next)}
      >
        {backup ? (
          <Field name="code" label="Backup code" autoComplete="off" hint="Each backup code works once" />
        ) : (
          <Field name="code" label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} />
        )}
      </ActionForm>
      <button type="button" className={`${linkClass} min-h-11 justify-self-start`} onClick={() => setBackup(!backup)}>
        {backup ? "Use your authenticator app" : "Use a backup code"}
      </button>
    </>
  );
}

export function ForgotForm() {
  const [sent, setSent] = useState(false);
  if (sent) return <p role="status">If that address has an account, a reset link is on its way. It works for one hour.</p>;
  return (
    <ActionForm
      wide
      path="/auth/request-password-reset"
      schema={z.object({ email: emailSchema, redirectTo: z.string() })}
      read={(form) => ({ email: text(form, "email"), redirectTo: "/reset-password" })}
      submitLabel="Send reset link"
      onDone={() => setSent(true)}
    >
      <Field name="email" label="Work email" type="email" autoComplete="username" />
    </ActionForm>
  );
}

export function ResetForm({ token }: { token: string }) {
  const [done, setDone] = useState(false);
  if (done) {
    return (
      <>
        <p role="status">Your password is changed and other devices are signed out.</p>
        <Link href="/sign-in" className={buttonClass()}>Sign in</Link>
      </>
    );
  }
  return (
    <ActionForm
      wide
      path="/auth/reset-password"
      schema={z.object({ newPassword: passwordSchema, token: z.string() })}
      read={(form) => ({ newPassword: text(form, "newPassword"), token })}
      submitLabel="Change password"
      onDone={() => setDone(true)}
    >
      <Field name="newPassword" label="New password" type="password" autoComplete="new-password" hint="At least 12 characters" />
    </ActionForm>
  );
}

export function RegisterForm({ token, invitation }: { token: string; invitation: InvitationPreview }) {
  return (
    <ActionForm
      wide
      path={`/invitations/${token}/register`}
      schema={acceptInvitationSchema}
      read={(form) => ({ name: text(form, "name"), password: text(form, "password") })}
      submitLabel="Create account"
      onDone={() => go("/sign-in")}
    >
      <Field name="email" label="Email" type="email" autoComplete="username" value={invitation.email} readOnly />
      <Field name="name" label="Full name" autoComplete="name" defaultValue={invitation.name} />
      <Field name="password" label="Choose a password" type="password" autoComplete="new-password" hint="At least 12 characters" />
    </ActionForm>
  );
}

export function JoinForm({ token }: { token: string }) {
  return (
    <ActionForm
      wide
      path={`/invitations/${token}/join`}
      read={() => ({})}
      submitLabel="Join workspace"
      onDone={(result: { slug: string }) => go(`/w/${result.slug}`)}
    >
      {null}
    </ActionForm>
  );
}
