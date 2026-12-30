import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from "@nestjs/common";
import {
  inviteMemberSchema,
  pageSchema,
  saveTeamSchema,
  setRolePermissionsSchema,
  updateMemberSchema,
  updateSettingsSchema,
  type InviteMember,
  type PageQuery,
  type SaveTeam,
  type SetRolePermissions,
  type UpdateMember,
  type UpdateSettings,
  type Workspace,
} from "@callcenter/contracts";
import { readAudit } from "../audit/audit.query.js";
import type { Actor } from "../common/request-context.js";
import { ValidId, Validate } from "../common/validate.js";
import { Database } from "../database/database.js";
import { CurrentActor, CurrentWorkspace, WorkspaceCan } from "../identity/access.guard.js";
import { WorkspaceService } from "./workspace.service.js";

@Controller("workspaces/:slug")
export class WorkspaceController {
  constructor(
    private readonly service: WorkspaceService,
    private readonly database: Database,
  ) {}

  @WorkspaceCan("workspace.read")
  @Get()
  current(@CurrentWorkspace() workspace: Workspace) {
    return workspace;
  }

  @WorkspaceCan("workspace.read")
  @Get("overview")
  overview(@CurrentWorkspace() workspace: Workspace) {
    return this.service.overview(workspace);
  }

  @WorkspaceCan("members.read")
  @Get("members")
  members(@CurrentWorkspace() workspace: Workspace) {
    return this.service.members(workspace);
  }

  @WorkspaceCan("members.manage")
  @Post("invitations")
  invite(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Body(new Validate(inviteMemberSchema)) input: InviteMember,
  ) {
    return this.service.invite(workspace, actor, input);
  }

  @WorkspaceCan("members.manage")
  @HttpCode(200)
  @Post("invitations/:id/resend")
  resend(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
  ) {
    return this.service.resendInvitation(workspace, actor, id);
  }

  @WorkspaceCan("members.manage")
  @HttpCode(204)
  @Delete("invitations/:id")
  revoke(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
  ) {
    return this.service.revokeInvitation(workspace, actor, id);
  }

  @WorkspaceCan("members.manage")
  @HttpCode(204)
  @Patch("members/:id")
  updateMember(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(updateMemberSchema)) input: UpdateMember,
  ) {
    return this.service.updateMember(workspace, actor, id, input);
  }

  @WorkspaceCan("roles.manage")
  @HttpCode(204)
  @Put("roles/:id/permissions")
  setRolePermissions(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(setRolePermissionsSchema)) input: SetRolePermissions,
  ) {
    return this.service.setRolePermissions(workspace, actor, id, input);
  }

  @WorkspaceCan("members.manage")
  @HttpCode(204)
  @Post("teams")
  createTeam(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Body(new Validate(saveTeamSchema)) input: SaveTeam,
  ) {
    return this.service.saveTeam(workspace, actor, null, input);
  }

  @WorkspaceCan("members.manage")
  @HttpCode(204)
  @Put("teams/:id")
  renameTeam(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(saveTeamSchema)) input: SaveTeam,
  ) {
    return this.service.saveTeam(workspace, actor, id, input);
  }

  @WorkspaceCan("members.manage")
  @HttpCode(204)
  @Delete("teams/:id")
  deleteTeam(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
  ) {
    return this.service.deleteTeam(workspace, actor, id);
  }

  @WorkspaceCan("settings.manage")
  @HttpCode(204)
  @Put("settings")
  updateSettings(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Body(new Validate(updateSettingsSchema)) input: UpdateSettings,
  ) {
    return this.service.updateSettings(workspace, actor, input);
  }

  @WorkspaceCan("billing.read")
  @Get("billing")
  billing(@CurrentWorkspace() workspace: Workspace) {
    return this.service.billing(workspace);
  }

  @WorkspaceCan("audit.read")
  @Get("audit")
  audit(@CurrentWorkspace() workspace: Workspace, @Query(new Validate(pageSchema)) query: PageQuery) {
    return this.database.tenant(workspace.id, (tx) => readAudit(tx, query));
  }
}
