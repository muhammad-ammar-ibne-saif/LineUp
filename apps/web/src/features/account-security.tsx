"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { QRCodeSVG } from "qrcode.react";
import { z } from "zod";
import { passwordSchema } from "@callcenter/contracts";
import { ActionButton, ActionDialog } from "@/components/action";
import { ActionForm, Field, text } from "@/components/form";
import { Button, panelClass, Status } from "@/components/ui";
import { cn } from "@/lib/cn";

const currentPassword = z.string().min(1, "Enter your password");

export function TwoFactor({ enabled }: { enabled: boolean }) {
  const [setup, setSetup] = useState<{ totpURI: string; backupCodes: string[] } | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const router = useRouter();

  if (setup && confirmed) {
    return (
      <div className={cn(panelClass, "grid gap-4 p-5")}>
        <div>
          <h3 className="font-semibold">Save your backup codes</h3>
          <p className="text-sm text-muted">Each one signs you in once if you lose your phone. They are not shown again.</p>
        </div>
        <ul className="grid grid-cols-2 gap-x-6 gap-y-1 font-mono text-sm">
          {setup.backupCodes.map((code) => <li key={code}>{code}</li>)}
        </ul>
        <div><Button onClick={() => { setSetup(null); router.replace("/"); router.refresh(); }}>I have saved them</Button></div>
      </div>
    );
  }
  if (setup) {
    return (
      <div className={cn(panelClass, "grid gap-6 p-5 sm:grid-cols-[auto_minmax(0,1fr)]")}>
        <div className="w-fit rounded-sm bg-white p-3"><QRCodeSVG value={setup.totpURI} size={168} title="Two-factor setup code" /></div>
        <ActionForm
          path="/auth/two-factor/verify-totp"
          schema={z.object({ code: z.string().regex(/^\d{6}$/, "Enter the 6 digits") })}
          read={(form) => ({ code: text(form, "code").replace(/\s/g, "") })}
          submitLabel="Turn on"
          onDone={() => setConfirmed(true)}
        >
          <p className="text-sm">Scan this with an authenticator app such as Google Authenticator or 1Password.</p>
          <details className="text-sm">
            <summary>Cannot scan it?</summary>
            <p className="mt-2 font-mono wrap-anywhere">{new URL(setup.totpURI).searchParams.get("secret")}</p>
          </details>
          <Field name="code" label="6-digit code" inputMode="numeric" autoComplete="one-time-code" maxLength={7} />
        </ActionForm>
      </div>
    );
  }
  if (enabled) {
    return (
      <div className={cn(panelClass, "flex flex-wrap items-center justify-between gap-4 p-5")}>
        <Status value="on" />
        <ActionDialog
          trigger="Turn off"
          look="danger"
          danger
          title="Turn off two-factor sign-in?"
          description="You will lose access to every workspace that requires it, until you turn it on again."
          path="/auth/two-factor/disable"
          schema={z.object({ password: currentPassword })}
          read={(form) => ({ password: text(form, "password") })}
          submitLabel="Turn off"
          done="Two-factor is off"
        >
          <Field name="password" label="Your password" type="password" autoComplete="current-password" />
        </ActionDialog>
      </div>
    );
  }
  return (
    <div className={cn(panelClass, "p-5")}>
      <ActionForm
        path="/auth/two-factor/enable"
        schema={z.object({ password: currentPassword })}
        read={(form) => ({ password: text(form, "password") })}
        submitLabel="Set up two-factor"
        onDone={setSetup}
      >
        <Field name="password" label="Confirm your password" type="password" autoComplete="current-password" />
      </ActionForm>
    </div>
  );
}

export function PasswordAndDevices() {
  return (
    <div className="flex flex-wrap gap-2">
      <ActionDialog
        trigger="Change password"
        title="Change password"
        description="Other devices will be signed out."
        path="/auth/change-password"
        schema={z.object({ currentPassword, newPassword: passwordSchema, revokeOtherSessions: z.literal(true) })}
        read={(form) => ({
          currentPassword: text(form, "currentPassword"),
          newPassword: text(form, "newPassword"),
          revokeOtherSessions: true,
        })}
        submitLabel="Change password"
        done="Password changed"
      >
        <Field name="currentPassword" label="Current password" type="password" autoComplete="current-password" />
        <Field name="newPassword" label="New password" type="password" autoComplete="new-password" hint="At least 12 characters" />
      </ActionDialog>
      <ActionButton path="/auth/revoke-other-sessions" done="Other devices are signed out">Sign out other devices</ActionButton>
    </div>
  );
}
