import type { AuditRow } from "@callcenter/contracts";
import { Empty, Table } from "@/components/ui";
import { describeAction, formatDateTime } from "@/lib/format";

export function AuditTable({ rows, timeZone, showTenant }: { rows: AuditRow[]; timeZone?: string; showTenant?: boolean }) {
  if (rows.length === 0) return <Empty title="Nothing recorded">No event matches this search.</Empty>;
  return (
    <Table label="History" head={<><th>When</th><th>Who</th><th>What</th><th>On</th>{showTenant && <th>Call center</th>}<th>Address</th></>}>
      {rows.map((row) => (
        <tr key={row.id}>
          <td className="whitespace-nowrap text-muted"><time dateTime={row.createdAt}>{formatDateTime(row.createdAt, timeZone)}</time></td>
          <td className="font-medium">{row.actor}</td>
          <td>
            {describeAction(row.action)}
            {typeof row.detail.reason === "string" && <span className="block text-muted">{row.detail.reason}</span>}
          </td>
          <td className="wrap-anywhere">{row.target}</td>
          {showTenant && <td>{row.tenantName}</td>}
          <td className="text-muted">{row.ipAddress}</td>
        </tr>
      ))}
    </Table>
  );
}
