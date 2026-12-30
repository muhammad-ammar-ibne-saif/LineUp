import type { Metadata } from "next";
import Link from "next/link";
import { ResetForm } from "@/features/auth-forms";

export const metadata: Metadata = { title: "New password" };

export default async function ResetPassword({ searchParams }: PageProps<"/reset-password">) {
  const { token } = await searchParams;
  return (
    <>
      <h1 className="text-xl font-semibold tracking-tight">Choose a new password</h1>
      {typeof token === "string" ? (
        <ResetForm token={token} />
      ) : (
        <p>
          This link has expired or was already used.{" "}
          <Link href="/forgot-password" className="underline underline-offset-4">Ask for a new one</Link>
        </p>
      )}
    </>
  );
}
