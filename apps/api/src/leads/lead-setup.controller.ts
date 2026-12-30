import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put } from "@nestjs/common";
import { z } from "zod";
import {
  addSuppressionSchema,
  saveAssignmentSchema,
  saveOutcomesSchema,
  saveStagesSchema,
  type AddSuppression,
  type SaveAssignment,
  type SaveOutcomes,
  type SaveStages,
  type Workspace,
} from "@callcenter/contracts";
import type { Actor } from "../common/request-context.js";
import { Validate } from "../common/validate.js";
import { CurrentActor, CurrentWorkspace, NeedsFeature, WorkspaceCan } from "../identity/access.guard.js";
import { LeadSetupService } from "./lead-setup.service.js";

@NeedsFeature("lead_management")
@WorkspaceCan("leads.setup")
@Controller("workspaces/:slug/lead-setup")
export class LeadSetupController {
  constructor(private readonly setup: LeadSetupService) {}

  @Get()
  read(@CurrentWorkspace() workspace: Workspace) {
    return this.setup.read(workspace);
  }

  @HttpCode(204)
  @Put("stages")
  saveStages(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Body(new Validate(saveStagesSchema)) input: SaveStages,
  ) {
    return this.setup.saveStages(workspace, actor, input);
  }

  @HttpCode(204)
  @Put("outcomes")
  saveOutcomes(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Body(new Validate(saveOutcomesSchema)) input: SaveOutcomes,
  ) {
    return this.setup.saveOutcomes(workspace, actor, input);
  }

  @HttpCode(204)
  @Put("assignment")
  saveAssignment(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Body(new Validate(saveAssignmentSchema)) input: SaveAssignment,
  ) {
    return this.setup.saveAssignment(workspace, actor, input);
  }

  @HttpCode(204)
  @Post("suppressions")
  block(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Body(new Validate(addSuppressionSchema)) input: AddSuppression,
  ) {
    return this.setup.block(workspace, actor, input);
  }

  @HttpCode(204)
  @Delete("suppressions/:number")
  unblock(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("number", new Validate(z.string().regex(/^\+\d{7,15}$/))) number: string,
  ) {
    return this.setup.unblock(workspace, actor, number);
  }
}
