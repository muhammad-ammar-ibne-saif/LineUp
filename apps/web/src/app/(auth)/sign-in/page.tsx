import type { Metadata } from "next";
import { SignInForm } from "@/features/auth-forms";
import { safePath } from "@/lib/client-api";

export const metadata: Metadata = { title: "Sign in" };

export default async function SignIn({ searchParams }: PageProps<"/sign-in">) {
  const { next } = await searchParams;
  return (
    <>
      <h1 className="text-xl font-semibold tracking-tight">Sign in</h1>
      <SignInForm next={safePath(typeof next === "string" ? next : null)} />
      <p className="text-sm text-muted">Accounts are created by invitation. Ask your manager if you need one.</p>
    </>
  );
}
