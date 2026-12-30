import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  callListSchema,
  finishScreeningSchema,
  IMPORT_LIMITS,
  recordPermissionSchema,
  saveCallSettingsSchema,
  setPlaceSchema,
  startCallSchema,
  startScreeningSchema,
  stopCallingSchema,
  withdrawPermissionSchema,
  type CallList,
  type FinishScreening,
  type RecordPermission,
  type SaveCallSettings,
  type SetPlace,
  type StartCall,
  type StartScreening,
  type StopCalling,
  type WithdrawPermission,
  type Workspace,
} from "@callcenter/contracts";
import { readBody } from "../common/read-body.js";
import type { Actor } from "../common/request-context.js";
import { ValidId, Validate } from "../common/validate.js";
import { CurrentActor, CurrentWorkspace, NeedsFeature, WorkspaceCan } from "../identity/access.guard.js";
import { CallSetupService } from "./call-setup.service.js";
import { CallsService } from "./calls.service.js";

@NeedsFeature("lead_management")
@Controller("workspaces/:slug")
export class CallsController {
  constructor(
    private readonly calls: CallsService,
    private readonly setup: CallSetupService,
  ) {}

  @WorkspaceCan("leads.work")
  @HttpCode(200)
  @Post("leads/:id/calls")
  start(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(startCallSchema)) input: StartCall,
  ) {
    return this.calls.start(workspace, actor, id, input);
  }

  @WorkspaceCan("leads.manage")
  @HttpCode(204)
  @Post("leads/:id/permissions")
  recordPermission(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(recordPermissionSchema)) input: RecordPermission,
  ) {
    return this.calls.recordPermission(workspace, actor, id, input);
  }

  @WorkspaceCan("leads.work")
  @HttpCode(204)
  @Post("leads/:id/permissions/withdraw")
  withdrawPermission(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(withdrawPermissionSchema)) input: WithdrawPermission,
  ) {
    return this.calls.withdrawPermission(workspace, actor, id, input);
  }

  @WorkspaceCan("leads.work")
  @HttpCode(204)
  @Put("leads/:id/place")
  setPlace(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(setPlaceSchema)) input: SetPlace,
  ) {
    return this.calls.setPlace(workspace, actor, id, input);
  }

  /** Limited to leads the person can see, like every lead list. */
  @WorkspaceCan("workspace.read")
  @Get("calls")
  list(@CurrentWorkspace() workspace: Workspace, @Query(new Validate(callListSchema)) query: CallList) {
    return this.calls.list(workspace, query);
  }

  @WorkspaceCan("leads.setup")
  @Get("call-setup")
  read(@CurrentWorkspace() workspace: Workspace) {
    return this.setup.read(workspace);
  }

  @WorkspaceCan("leads.setup")
  @HttpCode(204)
  @Put("call-setup")
  saveSettings(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Body(new Validate(saveCallSettingsSchema)) input: SaveCallSettings,
  ) {
    return this.setup.saveSettings(workspace, actor, input);
  }

  @WorkspaceCan("leads.setup")
  @HttpCode(204)
  @Post("call-setup/pause")
  pause(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Body(new Validate(stopCallingSchema)) input: StopCalling,
  ) {
    return this.setup.pause(workspace, actor, input);
  }

  @WorkspaceCan("leads.setup")
  @HttpCode(204)
  @Delete("call-setup/pause")
  resume(@CurrentWorkspace() workspace: Workspace, @CurrentActor() actor: Actor) {
    return this.setup.resume(workspace, actor);
  }

  @WorkspaceCan("leads.setup")
  @Post("screenings")
  startScreening(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Body(new Validate(startScreeningSchema)) input: StartScreening,
  ) {
    return this.setup.startScreening(workspace, actor, input.market);
  }

  @WorkspaceCan("leads.setup")
  @Header("content-type", "text/csv; charset=utf-8")
  @Header("content-disposition", 'attachment; filename="numbers-to-check.csv"')
  @Header("cache-control", "no-store")
  @Get("screenings/:id/file")
  screeningFile(@CurrentWorkspace() workspace: Workspace, @Param("id", ValidId) id: string) {
    return this.setup.screeningFile(workspace, id);
  }

  /** The body is the registry's answer as a file, or empty when it found nothing. */
  @WorkspaceCan("leads.setup")
  @HttpCode(200)
  @Post("screenings/:id/result")
  async finishScreening(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Query(new Validate(finishScreeningSchema)) input: FinishScreening,
    @Req() request: Request,
  ) {
    const file = input.meaning === "none" ? Buffer.alloc(0) : await readBody(request, IMPORT_LIMITS.bytes);
    return this.setup.finishScreening(workspace, actor, id, input, file);
  }

  @WorkspaceCan("leads.setup")
  @HttpCode(204)
  @Delete("screenings/:id")
  cancelScreening(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
  ) {
    return this.setup.cancelScreening(workspace, actor, id);
  }
}
