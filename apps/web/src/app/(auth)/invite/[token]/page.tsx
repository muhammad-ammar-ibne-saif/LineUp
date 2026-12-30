import type { Metadata } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import type { InvitationPreview } from "@callcenter/contracts";
import { buttonClass } from "@/components/ui";
import { apiUrl } from "@/lib/api-url";
import { JoinForm, RegisterForm } from "@/features/auth-forms";

export const metadata: Metadata = { title: "Invitation" };

export default async function Invite({ params }: PageProps<"/invite/[token]">) {
  const { token } = await params;
  const response = await fetch(apiUrl(`/api/invitations/${encodeURIComponent(token)}`), { cache: "no-store" });
  if (!response.ok) {
    return (
      <>
        <h1 className="text-xl font-semibold tracking-tight">This invitation no longer works</h1>
        <p>It has expired, was replaced by a newer one, or was already used. Ask for a new invitation.</p>
        <Link href="/sign-in" className={buttonClass("outline")}>Sign in instead</Link>
      </>
    );
  }
  const invitation = (await response.json()) as InvitationPreview;
  const signedIn = (await cookies()).getAll().some(({ name }) => name.endsWith("callcenter.session_token"));
  return (
    <>
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Join {invitation.workspaceName}</h1>
        <p className="mt-2 text-muted">You were invited as {invitation.roleName}.</p>
      </div>
      {!invitation.hasAccount ? (
        <RegisterForm token={token} invitation={invitation} />
      ) : signedIn ? (
        <JoinForm token={token} />
      ) : (
        <>
          <p>You already have an account for {invitation.email}. Sign in to join.</p>
          <Link href={`/sign-in?next=/invite/${token}`} className={buttonClass()}>Sign in</Link>
        </>
      )}
    </>
  );
}
