import type { Metadata } from "next";
import Link from "next/link";
import type { ImportStatus, ImportSummary, Workspace } from "@callcenter/contracts";
import { PageHeader, Section, Status, Table, type Tone } from "@/components/ui";
import { UploadFile } from "@/features/import-actions";
import { formatDateTime } from "@/lib/format";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Imports" };

const LABELS: Record<ImportStatus, [string, Tone]> = {
  mapping: ["Not started", "wait"],
  queued: ["Waiting", "wait"],
  running: ["Running", "wait"],
  done: ["Done", "go"],
  failed: ["Stopped", "stop"],
  undone: ["Undone", "off"],
};

export default async function Imports({ params }: PageProps<"/w/[slug]/imports">) {
  const { slug } = await params;
  const at = `/workspaces/${encodeURIComponent(slug)}`;
  const [workspace, imports] = await Promise.all([api<Workspace>(at), api<ImportSummary[]>(`${at}/imports`)]);
  return (
    <>
      <PageHeader title="Imports" />
      <UploadFile at={at} slug={slug} />
      {imports.length > 0 && (
        <Section title="Earlier imports">
          <Table label="Earlier imports" head={<><th>File</th><th>Status</th><th className="text-right">Imported</th><th className="text-right">Left out</th><th className="max-md:hidden">Started by</th></>}>
            {imports.map((item) => {
              const [label, tone] = LABELS[item.status];
              return (
                <tr key={item.id} className="hover:bg-canvas">
                  <td><Link href={`/w/${slug}/imports/${item.id}`} className="font-semibold wrap-anywhere underline-offset-4 hover:underline">{item.fileName}</Link></td>
                  <td><Status value={label} tone={tone} /></td>
                  <td className="text-right">{item.rows.imported}</td>
                  <td className="text-right">{item.rows.duplicate + item.rows.blocked + item.rows.invalid}</td>
                  <td className="max-md:hidden">{item.createdBy}<span className="block text-muted">{formatDateTime(item.createdAt, workspace.timezone)}</span></td>
                </tr>
              );
            })}
          </Table>
        </Section>
      )}
    </>
  );
}
