import type { Metadata } from "next";
import type { MemberDirectory, Role, Workspace } from "@callcenter/contracts";
import { ActionButton } from "@/components/action";
import { Empty, PageHeader, Section, Status, Table } from "@/components/ui";
import { EditMember, InviteMember, SaveTeam } from "@/features/member-actions";
import { formatDate } from "@/lib/format";
import { api } from "@/lib/server-api";

export const metadata: Metadata = { title: "People" };

export default async function Members({ params }: PageProps<"/w/[slug]/members">) {
  const { slug } = await params;
  const at = `/workspaces/${encodeURIComponent(slug)}`;
  const [workspace, data] = await Promise.all([api<Workspace>(at), api<MemberDirectory>(`${at}/members`)]);
  const { permissions, membershipId } = workspace.viewer;
  const canManage = permissions.includes("members.manage");
  // The API enforces the same rule: nobody hands out more access than they have.
  const canAssign = (role: Role | undefined) => role?.permissions.every((item) => permissions.includes(item)) ?? false;
  const assignable = data.roles.filter(canAssign);
  const active = data.members.filter((member) => member.status === "active").length;
  return (
    <>
      <PageHeader title="People" note={`${active} active, ${data.seats} seats`}>
        {canManage && <InviteMember at={at} roles={assignable} teams={data.teams} />}
      </PageHeader>
      <Section title="Members">
        <Table label="Members" head={<><th>Name</th><th>Role</th><th className="max-md:hidden">Team</th><th>Status</th><th className="max-sm:hidden">Two-factor</th>{canManage && <th><span className="sr-only">Edit</span></th>}</>}>
          {data.members.map((member) => (
            <tr key={member.id}>
              <td><span className="font-semibold">{member.name}</span><span className="block text-muted wrap-anywhere">{member.email}</span></td>
              <td>{member.roleName}</td>
              <td className="max-md:hidden">{member.teamName ?? <span className="text-muted">None</span>}</td>
              <td><Status value={member.status} /></td>
              <td className="max-sm:hidden"><Status value={member.twoFactorEnabled ? "on" : "off"} /></td>
              {canManage && (
                <td className="text-right">
                  <EditMember
                    at={at}
                    member={member}
                    roles={assignable}
                    teams={data.teams}
                    teamOnly={member.id === membershipId || !canAssign(data.roles.find((role) => role.id === member.roleId))}
                  />
                </td>
              )}
            </tr>
          ))}
        </Table>
      </Section>
      {data.invitations.length > 0 && (
        <Section title="Invitations">
          <Table label="Invitations" head={<><th>Name</th><th>Role</th><th>Status</th><th className="max-sm:hidden">Ends</th>{canManage && <th><span className="sr-only">Actions</span></th>}</>}>
            {data.invitations.map((invitation) => (
              <tr key={invitation.id}>
                <td><span className="font-semibold">{invitation.name}</span><span className="block text-muted wrap-anywhere">{invitation.email}</span></td>
                <td>{invitation.roleName}</td>
                <td><Status value={invitation.expired ? "expired" : "invited"} /></td>
                <td className="whitespace-nowrap text-muted max-sm:hidden">{formatDate(invitation.expiresAt, workspace.timezone)}</td>
                {canManage && (
                  <td>
                    <div className="flex justify-end gap-1 max-sm:flex-col">
                      <ActionButton look="quiet" path={`${at}/invitations/${invitation.id}/resend`} done="A new invitation was issued">Resend</ActionButton>
                      <ActionButton look="quiet" method="DELETE" path={`${at}/invitations/${invitation.id}`} done="Invitation cancelled">Cancel</ActionButton>
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </Table>
        </Section>
      )}
      <Section title="Teams" action={canManage && <SaveTeam at={at} />}>
        {data.teams.length === 0 ? (
          <Empty title="No teams yet">Teams group agents for assignment, reports and coaching.</Empty>
        ) : (
          <Table label="Teams" head={<><th>Team</th><th className="text-right">Active members</th>{canManage && <th><span className="sr-only">Actions</span></th>}</>}>
            {data.teams.map((team) => (
              <tr key={team.id}>
                <td className="font-semibold">{team.name}</td>
                <td className="text-right">{team.members}</td>
                {canManage && (
                  <td>
                    <div className="flex justify-end gap-1 max-sm:flex-col">
                      <SaveTeam at={at} team={team} />
                      {team.members === 0 && <ActionButton look="quiet" method="DELETE" path={`${at}/teams/${team.id}`} done="Team deleted">Delete</ActionButton>}
                    </div>
                  </td>
                )}
              </tr>
            ))}
          </Table>
        )}
      </Section>
    </>
  );
}
