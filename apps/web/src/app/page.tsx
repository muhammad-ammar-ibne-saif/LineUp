import Link from "next/link";
import { redirect } from "next/navigation";
import type { Me } from "@callcenter/contracts";
import { SignOut } from "@/components/shell-controls";
import { Status } from "@/components/ui";
import { api } from "@/lib/server-api";

export default async function Home() {
  const me = await api<Me>("/me");
  const doors = [
    ...(me.platformRole ? [{ href: "/control", name: "Control center", note: "All call centers", status: "active" }] : []),
    ...me.workspaces.map((item) => ({ href: `/w/${item.slug}`, name: item.name, note: item.role, status: item.status })),
  ];
  if (doors.length === 1) redirect(doors[0]!.href);

  return (
    <main className="mx-auto grid min-h-dvh max-w-lg content-center gap-6 px-4 py-12">
      <h1 className="text-xl font-semibold tracking-tight">
        {doors.length > 0 ? "Where do you want to work?" : "You are not in a workspace"}
      </h1>
      {doors.length === 0 && <p className="text-muted">Ask your call center to invite {me.user.email}.</p>}
      <ul className="divide-y divide-line border-y border-line">
        {doors.map((door) => (
          <li key={door.href}>
            <Link href={door.href} className="flex items-center justify-between gap-4 px-1 py-4 hover:bg-line/40">
              <span>
                <span className="block font-semibold">{door.name}</span>
                <span className="block text-sm text-muted">{door.note}</span>
              </span>
              {door.status !== "active" && <Status value={door.status} />}
            </Link>
          </li>
        ))}
      </ul>
      <div className="flex justify-between">
        <Link href="/account" className="flex min-h-11 items-center px-1 text-sm underline underline-offset-4">Your account</Link>
        <SignOut />
      </div>
    </main>
  );
}
