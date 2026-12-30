import type { Metadata } from "next";
import { redirect } from "next/navigation";
import type { Workspace } from "@callcenter/contracts";
import { PageHeader } from "@/components/ui";
import { WorkspaceSettings } from "@/features/workspace-settings";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Settings" };

export default async function Settings({ params }: PageProps<"/w/[slug]/settings">) {
  const { slug } = await params;
  const workspace = await api<Workspace>(`/workspaces/${encodeURIComponent(slug)}`);
  if (!workspace.viewer.permissions.includes("settings.manage")) redirect("/unavailable");
  return (
    <>
      <PageHeader title="Settings" />
      <WorkspaceSettings workspace={workspace} />
    </>
  );
}
