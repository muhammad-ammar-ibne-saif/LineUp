import { Body, Controller, Delete, Get, HttpCode, Param, Post } from "@nestjs/common";
import { saveCallRuleSchema, stopCallingSchema, type SaveCallRule, type StopCalling } from "@callcenter/contracts";
import type { Actor } from "../common/request-context.js";
import { ValidId, Validate } from "../common/validate.js";
import { CurrentActor, PlatformCan } from "../identity/access.guard.js";
import { CallSetupService } from "./call-setup.service.js";

@Controller("platform")
export class PlatformCallsController {
  constructor(private readonly setup: CallSetupService) {}

  @PlatformCan("platform.read")
  @Get("calling")
  read() {
    return this.setup.platformRead();
  }

  @PlatformCan("tenants.manage")
  @HttpCode(204)
  @Post("calling/rules")
  publishRule(@CurrentActor() actor: Actor, @Body(new Validate(saveCallRuleSchema)) input: SaveCallRule) {
    return this.setup.publishRule(actor, input);
  }

  @PlatformCan("tenants.manage")
  @HttpCode(204)
  @Post("calling/stop")
  stopAll(@CurrentActor() actor: Actor, @Body(new Validate(stopCallingSchema)) input: StopCalling) {
    return this.setup.platformStop(actor, null, input);
  }

  @PlatformCan("tenants.manage")
  @HttpCode(204)
  @Delete("calling/stop")
  resumeAll(@CurrentActor() actor: Actor) {
    return this.setup.platformResume(actor, null);
  }

  @PlatformCan("tenants.manage")
  @HttpCode(204)
  @Post("tenants/:id/calling-stop")
  stop(
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(stopCallingSchema)) input: StopCalling,
  ) {
    return this.setup.platformStop(actor, id, input);
  }

  @PlatformCan("tenants.manage")
  @HttpCode(204)
  @Delete("tenants/:id/calling-stop")
  resume(@CurrentActor() actor: Actor, @Param("id", ValidId) id: string) {
    return this.setup.platformResume(actor, id);
  }
}
