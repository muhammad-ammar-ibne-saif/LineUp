import type { Metadata } from "next";
import Link from "next/link";
import type { ImportDetail, Workspace } from "@callcenter/contracts";
import { buttonClass, Facts, PageHeader, Section, Status, Table } from "@/components/ui";
import { ImportProgress, StartImport, UndoImport } from "@/features/import-actions";
import { formatDateTime } from "@/lib/format";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Import" };

export default async function Import({ params }: PageProps<"/w/[slug]/imports/[id]">) {
  const { slug, id } = await params;
  const at = `/workspaces/${encodeURIComponent(slug)}`;
  const [workspace, detail] = await Promise.all([
    api<Workspace>(at),
    api<ImportDetail>(`${at}/imports/${encodeURIComponent(id)}`),
  ]);
  const { rows, status } = detail;
  const total = Object.values(rows).reduce((sum, value) => sum + value, 0);
  const leftOut = rows.duplicate + rows.blocked + rows.invalid;
  const active = status === "queued" || status === "running";
  const finished = status === "done" || status === "failed";
  return (
    <>
      <PageHeader title={detail.fileName} note={`${total.toLocaleString("en")} rows, uploaded by ${detail.createdBy}, ${formatDateTime(detail.createdAt, workspace.timezone)}`}>
        {finished && rows.imported > 0 && <UndoImport at={at} id={id} />}
        {status === "done" && <Link href={`/w/${slug}/leads`} className={buttonClass()}>View leads</Link>}
      </PageHeader>
      {status === "mapping" && <StartImport at={at} detail={detail} market={workspace.market} />}
      {active && (
        <div className="mb-10 max-w-2xl" role="status">
          <ImportProgress />
          <p className="mb-2 font-semibold">{(total - rows.pending).toLocaleString("en")} of {total.toLocaleString("en")} rows done</p>
          <progress className="h-2 w-full overflow-hidden rounded-sm bg-line [&::-moz-progress-bar]:bg-ink [&::-webkit-progress-bar]:bg-line [&::-webkit-progress-value]:bg-ink" value={total - rows.pending} max={total} aria-label="Import progress" />
          <p className="mt-2 text-sm text-muted">You can leave this page. The import carries on.</p>
        </div>
      )}
      {status === "failed" && <p className="mb-8 rounded-md bg-stop-tint px-4 py-3 text-sm text-stop">This import stopped after repeated errors. The leads already imported are safe. Undo it and try again.</p>}
      {status === "undone" && <p className="mb-8 rounded-md border border-line px-4 py-3 text-sm">This import was undone. Leads that had been worked on were kept.</p>}
      {status !== "mapping" && !active && (
        <div className="max-w-md">
          <Section title="Result">
            <Facts
              items={[
                ["Imported", rows.imported],
                ["Already have a lead", rows.duplicate],
                ["On your do-not-contact list", rows.blocked],
                ["Missing or wrong details", rows.invalid],
              ]}
            />
          </Section>
        </div>
      )}
      {detail.problems.length > 0 && (
        <Section title="Rows left out" note={leftOut > detail.problems.length ? `The first ${detail.problems.length} of ${leftOut}.` : undefined}>
          <Table label="Rows left out" head={<><th className="text-right">Row</th><th>Reason</th><th>Content</th></>}>
            {detail.problems.map((item) => (
              <tr key={item.row}>
                <td className="text-right text-muted">{item.row}</td>
                <td><Status value={item.problem ?? item.status} tone={item.status === "duplicate" ? "off" : "stop"} /></td>
                <td className="text-muted wrap-anywhere">{item.cells.filter(Boolean).slice(0, 5).join(", ")}</td>
              </tr>
            ))}
          </Table>
        </Section>
      )}
    </>
  );
}
