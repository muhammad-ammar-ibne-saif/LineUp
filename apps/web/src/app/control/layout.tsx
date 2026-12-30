import type { Me } from "@callcenter/contracts";
import { redirect } from "next/navigation";
import { Shell } from "@/components/shell";
import { api } from "@/lib/server-api";

const NAV = [
  { href: "/control", label: "Overview", exact: true },
  { href: "/control/tenants", label: "Call centers" },
  { href: "/control/plans", label: "Plans" },
  { href: "/control/invoices", label: "Invoices" },
  { href: "/control/calling", label: "Call rules" },
  { href: "/control/audit", label: "History" },
];

export default async function ControlLayout({ children }: LayoutProps<"/control">) {
  const me = await api<Me>("/me");
  if (!me.platformRole) redirect("/");
  return <Shell name="Control center" me={me} nav={NAV}>{children}</Shell>;
}
