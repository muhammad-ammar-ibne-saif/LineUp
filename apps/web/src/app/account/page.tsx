import type { Metadata } from "next";
import Link from "next/link";
import type { Me } from "@callcenter/contracts";
import { Announcer } from "@/components/action";
import { SignOut } from "@/components/shell-controls";
import { PageHeader, Section } from "@/components/ui";
import { PasswordAndDevices, TwoFactor } from "@/features/account-security";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Your account" };

export default async function Account({ searchParams }: PageProps<"/account">) {
  const [{ user }, { setup }] = await Promise.all([api<Me>("/me"), searchParams]);
  const required = setup === "required" && !user.twoFactorEnabled;
  return (
    <Announcer>
      <main className="mx-auto max-w-2xl px-4 py-10">
        <PageHeader title={required ? "One step before you start" : "Your account"} note={`${user.name}, ${user.email}`}>
          {!required && <Link href="/" className="flex min-h-11 items-center px-3 text-sm font-semibold">Back to work</Link>}
          <SignOut />
        </PageHeader>
        <Section
          title="Two-factor sign-in"
          note={required ? "Your workspace requires it. It takes about a minute." : "A code from your phone protects you if your password leaks."}
        >
          <TwoFactor enabled={user.twoFactorEnabled} />
        </Section>
        {!required && <Section title="Password and devices"><PasswordAndDevices /></Section>}
      </main>
    </Announcer>
  );
}
