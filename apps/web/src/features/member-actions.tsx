"use client";

import { inviteMemberSchema, saveTeamSchema, updateMemberSchema, type Member, type Role, type Team } from "@callcenter/contracts";
import { ActionDialog } from "@/components/action";
import { Field, Select, text } from "@/components/form";

const teamOptions = (teams: Team[]) => [["", "No team"] as const, ...teams.map((team) => [team.id, team.name] as const)];
const roleOptions = (roles: Role[]) => roles.map((role) => [role.id, role.name] as const);

/** `roles` holds only the roles this person may hand out. */
export function InviteMember({ at, roles, teams }: { at: string; roles: Role[]; teams: Team[] }) {
  return (
    <ActionDialog
      trigger="Invite person"
      look="solid"
      title="Invite a person"
      description="They get an email link that works for 7 days. An open invitation holds a seat."
      path={`${at}/invitations`}
      schema={inviteMemberSchema}
      read={(form) => ({
        name: text(form, "name"),
        email: text(form, "email"),
        roleId: text(form, "roleId"),
        teamId: text(form, "teamId") || null,
      })}
      submitLabel="Send invitation"
      done={(result: { emailSent: boolean }) => (result.emailSent ? "Invitation sent" : "Invited, but the email could not be sent. Try Resend")}
    >
      <Field name="name" label="Full name" />
      <Field name="email" label="Work email" type="email" />
      <div className="grid gap-5 sm:grid-cols-2">
        <Select name="roleId" label="Role" options={roleOptions(roles)} defaultValue={roles.find((role) => role.key === "agent")?.id} />
        <Select name="teamId" label="Team" options={teamOptions(teams)} />
      </div>
    </ActionDialog>
  );
}

export function EditMember({ at, member, roles, teams, teamOnly }: { at: string; member: Member; roles: Role[]; teams: Team[]; teamOnly: boolean }) {
  return (
    <ActionDialog
      trigger="Edit"
      look="quiet"
      title={member.name}
      description={teamOnly ? "You can change the team only." : "Suspending ends access at once and frees the seat."}
      method="PATCH"
      path={`${at}/members/${member.id}`}
      schema={updateMemberSchema}
      read={(form) => ({
        teamId: text(form, "teamId") || null,
        ...(!teamOnly && { roleId: text(form, "roleId"), status: text(form, "status") }),
      })}
      submitLabel="Save"
      done="Saved"
    >
      <Select name="teamId" label="Team" options={teamOptions(teams)} defaultValue={member.teamId ?? ""} />
      {!teamOnly && (
        <div className="grid gap-5 sm:grid-cols-2">
          <Select name="roleId" label="Role" options={roleOptions(roles)} defaultValue={member.roleId} />
          <Select name="status" label="Status" options={[["active", "Active"], ["suspended", "Suspended"]]} defaultValue={member.status} />
        </div>
      )}
    </ActionDialog>
  );
}

export function SaveTeam({ at, team }: { at: string; team?: Team }) {
  return (
    <ActionDialog
      trigger={team ? "Rename" : "New team"}
      look={team ? "quiet" : "outline"}
      title={team ? "Rename team" : "New team"}
      method={team ? "PUT" : "POST"}
      path={team ? `${at}/teams/${team.id}` : `${at}/teams`}
      schema={saveTeamSchema}
      read={(form) => ({ name: text(form, "name") })}
      submitLabel="Save"
      done="Team saved"
    >
      <Field name="name" label="Team name" defaultValue={team?.name} />
    </ActionDialog>
  );
}
