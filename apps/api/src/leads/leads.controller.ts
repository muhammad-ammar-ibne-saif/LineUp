import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Put, Query } from "@nestjs/common";
import {
  addNoteSchema,
  assignLeadsSchema,
  createLeadSchema,
  leadListSchema,
  logOutcomeSchema,
  moveLeadSchema,
  requestTransferSchema,
  scheduleFollowUpSchema,
  updateLeadSchema,
  type AddNote,
  type AssignLeads,
  type CreateLead,
  type LeadList,
  type LogOutcome,
  type MoveLead,
  type RequestTransfer,
  type ScheduleFollowUp,
  type UpdateLead,
  type Workspace,
} from "@callcenter/contracts";
import type { Actor } from "../common/request-context.js";
import { ValidId, Validate } from "../common/validate.js";
import { CurrentActor, CurrentWorkspace, NeedsFeature, WorkspaceCan } from "../identity/access.guard.js";
import { LeadsService } from "./leads.service.js";
import { TransfersService } from "./transfers.service.js";

/** `leads.work` opens these routes. The service then limits which leads each person sees and changes. */
@NeedsFeature("lead_management")
@WorkspaceCan("leads.work")
@Controller("workspaces/:slug")
export class LeadsController {
  constructor(
    private readonly leads: LeadsService,
    private readonly transfers: TransfersService,
  ) {}

  @WorkspaceCan("workspace.read")
  @Get("lead-options")
  options(@CurrentWorkspace() workspace: Workspace) {
    return this.leads.options(workspace);
  }

  @Get("work")
  queue(@CurrentWorkspace() workspace: Workspace) {
    return this.leads.queue(workspace);
  }

  @Get("work/alerts")
  alerts(@CurrentWorkspace() workspace: Workspace) {
    return this.leads.alerts(workspace);
  }

  @WorkspaceCan("workspace.read")
  @Get("leads")
  list(@CurrentWorkspace() workspace: Workspace, @Query(new Validate(leadListSchema)) query: LeadList) {
    return this.leads.list(workspace, query);
  }

  @WorkspaceCan("workspace.read")
  @Get("leads/board")
  board(@CurrentWorkspace() workspace: Workspace) {
    return this.leads.board(workspace);
  }

  @WorkspaceCan("workspace.read")
  @Get("leads/report")
  report(@CurrentWorkspace() workspace: Workspace) {
    return this.leads.report(workspace);
  }

  @WorkspaceCan("leads.manage")
  @HttpCode(200)
  @Post("leads/assign")
  assign(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Body(new Validate(assignLeadsSchema)) input: AssignLeads,
  ) {
    return this.transfers.assign(workspace, actor, input);
  }

  @Post("leads")
  create(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Body(new Validate(createLeadSchema)) input: CreateLead,
  ) {
    return this.leads.create(workspace, actor, input);
  }

  @WorkspaceCan("workspace.read")
  @Get("leads/:id")
  detail(@CurrentWorkspace() workspace: Workspace, @Param("id", ValidId) id: string) {
    return this.leads.detail(workspace, id);
  }

  @HttpCode(204)
  @Patch("leads/:id")
  update(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(updateLeadSchema)) input: UpdateLead,
  ) {
    return this.leads.update(workspace, actor, id, input);
  }

  @HttpCode(204)
  @Put("leads/:id/stage")
  move(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(moveLeadSchema)) input: MoveLead,
  ) {
    return this.leads.move(workspace, actor, id, input);
  }

  @HttpCode(204)
  @Post("leads/:id/notes")
  addNote(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(addNoteSchema)) input: AddNote,
  ) {
    return this.leads.addNote(workspace, actor, id, input);
  }

  @HttpCode(204)
  @Post("leads/:id/outcomes")
  logOutcome(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(logOutcomeSchema)) input: LogOutcome,
  ) {
    return this.leads.logOutcome(workspace, actor, id, input);
  }

  @HttpCode(204)
  @Put("leads/:id/follow-up")
  scheduleFollowUp(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(scheduleFollowUpSchema)) input: ScheduleFollowUp,
  ) {
    return this.leads.scheduleFollowUp(workspace, actor, id, input);
  }

  @HttpCode(204)
  @Delete("leads/:id/follow-up")
  cancelFollowUp(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
  ) {
    return this.leads.cancelFollowUp(workspace, actor, id);
  }

  @HttpCode(204)
  @Post("leads/:id/transfers")
  requestTransfer(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(requestTransferSchema)) input: RequestTransfer,
  ) {
    return this.transfers.request(workspace, actor, id, input);
  }

  @HttpCode(204)
  @Post("transfers/:id/accept")
  accept(@CurrentWorkspace() workspace: Workspace, @CurrentActor() actor: Actor, @Param("id", ValidId) id: string) {
    return this.transfers.resolve(workspace, actor, id, "accepted");
  }

  @HttpCode(204)
  @Post("transfers/:id/decline")
  decline(@CurrentWorkspace() workspace: Workspace, @CurrentActor() actor: Actor, @Param("id", ValidId) id: string) {
    return this.transfers.resolve(workspace, actor, id, "declined");
  }

  @HttpCode(204)
  @Post("transfers/:id/cancel")
  cancel(@CurrentWorkspace() workspace: Workspace, @CurrentActor() actor: Actor, @Param("id", ValidId) id: string) {
    return this.transfers.resolve(workspace, actor, id, "cancelled");
  }
}
