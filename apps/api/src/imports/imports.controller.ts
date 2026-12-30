import { Body, Controller, Get, HttpCode, Param, Post, Query, Req } from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { IMPORT_LIMITS, startImportSchema, type StartImport, type Workspace } from "@callcenter/contracts";
import { readBody } from "../common/read-body.js";
import type { Actor } from "../common/request-context.js";
import { ValidId, Validate } from "../common/validate.js";
import { CurrentActor, CurrentWorkspace, NeedsFeature, WorkspaceCan } from "../identity/access.guard.js";
import { ImportsService } from "./imports.service.js";

const fileNameSchema = z
  .string()
  .trim()
  .min(1)
  .transform((name) => name.replace(/[\u0000-\u001f/\\]/g, "").slice(0, 150) || "File");

@NeedsFeature("lead_management")
@WorkspaceCan("leads.import")
@Controller("workspaces/:slug/imports")
export class ImportsController {
  constructor(private readonly imports: ImportsService) {}

  @Get()
  list(@CurrentWorkspace() workspace: Workspace) {
    return this.imports.list(workspace);
  }

  /** The body is the file itself. It is read here, after access is checked, and never written to disk. */
  @Post()
  async upload(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Query("name", new Validate(fileNameSchema)) fileName: string,
    @Req() request: Request,
  ) {
    return this.imports.upload(workspace, actor, fileName, await readBody(request, IMPORT_LIMITS.bytes));
  }

  @Get(":id")
  detail(@CurrentWorkspace() workspace: Workspace, @Param("id", ValidId) id: string) {
    return this.imports.detail(workspace, id);
  }

  @HttpCode(204)
  @Post(":id/start")
  start(
    @CurrentWorkspace() workspace: Workspace,
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(startImportSchema)) input: StartImport,
  ) {
    return this.imports.start(workspace, actor, id, input);
  }

  @HttpCode(200)
  @Post(":id/undo")
  undo(@CurrentWorkspace() workspace: Workspace, @CurrentActor() actor: Actor, @Param("id", ValidId) id: string) {
    return this.imports.undo(workspace, actor, id);
  }
}
