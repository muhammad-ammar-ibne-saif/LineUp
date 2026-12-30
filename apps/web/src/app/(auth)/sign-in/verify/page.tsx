import type { Metadata } from "next";
import { VerifyForm } from "@/features/auth-forms";
import { safePath } from "@/lib/client-api";

export const metadata: Metadata = { title: "Two-factor sign-in" };

export default async function Verify({ searchParams }: PageProps<"/sign-in/verify">) {
  const { next } = await searchParams;
  return (
    <>
      <div>
        <h1 className="text-xl font-semibold tracking-tight">Check it is you</h1>
        <p className="mt-2 text-muted">Open your authenticator app and enter the current code.</p>
      </div>
      <VerifyForm next={safePath(typeof next === "string" ? next : null)} />
    </>
  );
}
