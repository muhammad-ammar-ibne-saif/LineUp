import type { Metadata } from "next";
import Link from "next/link";
import type { LeadDetail, LeadOptions, Workspace } from "@callcenter/contracts";
import { LeadPanel } from "@/features/lead-panel";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Lead" };

export default async function Lead({ params }: PageProps<"/w/[slug]/leads/[id]">) {
  const { slug, id } = await params;
  const at = `/workspaces/${encodeURIComponent(slug)}`;
  const [workspace, options, lead] = await Promise.all([
    api<Workspace>(at),
    api<LeadOptions>(`${at}/lead-options`),
    api<LeadDetail>(`${at}/leads/${encodeURIComponent(id)}`),
  ]);
  return (
    <>
      <Link href={`/w/${slug}/leads`} className="mb-4 inline-flex min-h-11 items-center text-sm font-semibold underline-offset-4 hover:underline">All leads</Link>
      <LeadPanel at={at} workspace={workspace} lead={lead} options={options} heading="h1" />
    </>
  );
}
