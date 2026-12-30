import type { Metadata } from "next";
import Link from "next/link";
import { CALL_REASONS, type CallRecord, type Page, type Workspace } from "@callcenter/contracts";
import { Empty, ListFilters, PageHeader, Pager, Status, Table } from "@/components/ui";
import { formatDateTime } from "@/lib/format";
import { api, listQuery } from "@/lib/server-api";

export const metadata: Metadata = { title: "Calls" };

export default async function Calls({ params, searchParams }: PageProps<"/w/[slug]/calls">) {
  const [{ slug }, query] = await Promise.all([params, listQuery(searchParams)]);
  const at = `/workspaces/${encodeURIComponent(slug)}`;
  const [workspace, list] = await Promise.all([api<Workspace>(at), api<Page<CallRecord>>(`${at}/calls${query.string}`)]);
  return (
    <>
      <PageHeader title="Calls" note="Every call started here and every one refused. These records cannot be edited." />
      <ListFilters search={query.search} status={query.status} statuses={["called", "blocked"]} label="Search lead name" />
      {list.items.length === 0 ? (
        <Empty title="No calls here">Calls appear when someone presses Call on a lead.</Empty>
      ) : (
        <Table label="Calls" head={<><th>When</th><th>Lead</th><th>Result</th><th className="max-sm:hidden">Agent</th></>}>
          {list.items.map((call) => (
            <tr key={call.id}>
              <td className="text-muted"><time dateTime={call.createdAt}>{formatDateTime(call.createdAt, workspace.timezone)}</time></td>
              <td>
                <Link href={`/w/${slug}/leads/${call.leadId}`} className="font-semibold underline-offset-4 hover:underline">{call.leadName}</Link>
                <span className="block text-muted">{call.number}</span>
              </td>
              <td>
                {call.allowed ? (
                  call.outcome ? <Status value={call.outcome} tone="off" /> : <Status value="Not logged" tone="wait" />
                ) : (
                  <><Status value="blocked" tone="stop" /><span className="mt-1 block text-muted">{call.reasons.map((reason) => CALL_REASONS[reason]).join(". ")}</span></>
                )}
              </td>
              <td className="max-sm:hidden">{call.agent}</td>
            </tr>
          ))}
        </Table>
      )}
      <Pager {...list} params={{ search: query.search, status: query.status }} />
    </>
  );
}
