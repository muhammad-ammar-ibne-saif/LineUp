import { Body, Controller, Get, HttpCode, Param, Post, Req } from "@nestjs/common";
import type { Request } from "express";
import {
  acceptInvitationSchema,
  invitationTokenSchema,
  type AcceptInvitation,
  type InvitationPreview,
  type Me,
} from "@callcenter/contracts";
import type { Viewer } from "../common/request-context.js";
import { Validate } from "../common/validate.js";
import { Database } from "../database/database.js";
import { CurrentViewer, Public, SignedIn } from "./access.guard.js";
import { AccessService } from "./access.service.js";
import { Invitations } from "./invitations.js";

const ValidToken = new Validate(invitationTokenSchema);
const originOf = (request: Request) => ({ ipAddress: request.ip ?? null, requestId: request.requestId! });

@Controller()
export class IdentityController {
  constructor(
    private readonly access: AccessService,
    private readonly invitations: Invitations,
    private readonly database: Database,
  ) {}

  @Public()
  @Get("health")
  async health(): Promise<{ status: "ok" }> {
    await this.database.ping();
    return { status: "ok" };
  }

  @SignedIn()
  @Get("me")
  me(@CurrentViewer() viewer: Viewer): Promise<Me> {
    return this.access.me(viewer);
  }

  @Public()
  @Get("invitations/:token")
  preview(@Param("token", ValidToken) token: string): Promise<InvitationPreview> {
    return this.invitations.preview(token);
  }

  @Public()
  @Post("invitations/:token/register")
  register(
    @Param("token", ValidToken) token: string,
    @Body(new Validate(acceptInvitationSchema)) input: AcceptInvitation,
    @Req() request: Request,
  ): Promise<{ email: string }> {
    return this.invitations.register(token, input, originOf(request));
  }

  @SignedIn()
  @HttpCode(200)
  @Post("invitations/:token/join")
  join(
    @Param("token", ValidToken) token: string,
    @CurrentViewer() viewer: Viewer,
    @Req() request: Request,
  ): Promise<{ slug: string }> {
    return this.invitations.joinAs(token, viewer, originOf(request));
  }
}
