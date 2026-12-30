import type { Metadata } from "next";
import type { BoardColumn, LeadOptions, Workspace } from "@callcenter/contracts";
import { PageHeader } from "@/components/ui";
import { LeadBoard } from "@/features/lead-board";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Pipeline" };

export default async function Pipeline({ params }: PageProps<"/w/[slug]/pipeline">) {
  const { slug } = await params;
  const at = `/workspaces/${encodeURIComponent(slug)}`;
  const [workspace, options, columns] = await Promise.all([
    api<Workspace>(at),
    api<LeadOptions>(`${at}/lead-options`),
    api<BoardColumn[]>(`${at}/leads/board`),
  ]);
  return (
    <>
      <PageHeader title="Pipeline" />
      <LeadBoard at={at} slug={slug} columns={columns} options={options} canMove={workspace.viewer.permissions.includes("leads.work")} />
    </>
  );
}
