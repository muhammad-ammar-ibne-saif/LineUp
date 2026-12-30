import type { Metadata } from "next";
import { Check } from "lucide-react";
import { PERMISSION_KEYS, PERMISSIONS, type MemberDirectory, type Workspace } from "@callcenter/contracts";
import { PageHeader, Table } from "@/components/ui";
import { EditRole } from "@/features/edit-role";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "Roles" };

export default async function Roles({ params }: PageProps<"/w/[slug]/roles">) {
  const { slug } = await params;
  const at = `/workspaces/${encodeURIComponent(slug)}`;
  const [workspace, { roles }] = await Promise.all([api<Workspace>(at), api<MemberDirectory>(`${at}/members`)]);
  const { permissions, role: ownRole } = workspace.viewer;
  const canManage = permissions.includes("roles.manage");
  return (
    <>
      <PageHeader title="Roles" note="What each role can do. Owners always have full access." />
      <Table label="Access by role"
        head={
          <>
            <th scope="col">Access</th>
            {roles.map((role) => (
              <th key={role.id} scope="col" className="text-center">
                <span className="block text-ink">{role.name}</span>
                {role.members} {role.members === 1 ? "person" : "people"}
              </th>
            ))}
          </>
        }
      >
        {PERMISSION_KEYS.map((key) => (
          <tr key={key}>
            <th scope="row" className="font-medium">{PERMISSIONS[key]}</th>
            {roles.map((role) => (
              <td key={role.id} className="text-center">
                {role.permissions.includes(key) ? <Check aria-label="Yes" className="inline size-4" /> : <span className="sr-only">No</span>}
              </td>
            ))}
          </tr>
        ))}
        {canManage && (
          <tr>
            <td />
            {roles.map((role) => (
              <td key={role.id} className="text-center">
                {role.key !== "owner" && role.name !== ownRole && <EditRole at={at} role={role} own={permissions} />}
              </td>
            ))}
          </tr>
        )}
      </Table>
    </>
  );
}
