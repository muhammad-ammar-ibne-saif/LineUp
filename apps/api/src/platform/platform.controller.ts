import { Body, Controller, Get, HttpCode, Param, Post, Put, Query } from "@nestjs/common";
import {
  adjustCreditSchema,
  changeSubscriptionSchema,
  changeTenantStatusSchema,
  createInvoiceSchema,
  createTenantSchema,
  pageSchema,
  recordPaymentSchema,
  savePlanSchema,
  setFeatureSchema,
  startSupportSchema,
  type AdjustCredit,
  type ChangeSubscription,
  type ChangeTenantStatus,
  type CreateInvoice,
  type CreateTenant,
  type PageQuery,
  type RecordPayment,
  type SavePlan,
  type SetFeature,
  type StartSupport,
} from "@callcenter/contracts";
import { readAudit } from "../audit/audit.query.js";
import type { Actor } from "../common/request-context.js";
import { ValidId, Validate } from "../common/validate.js";
import { Database } from "../database/database.js";
import { CurrentActor, PlatformCan } from "../identity/access.guard.js";
import { InvoicesService } from "./invoices.service.js";
import { PlansService } from "./plans.service.js";
import { TenantsService } from "./tenants.service.js";

const ValidPage = new Validate(pageSchema);

@Controller("platform")
export class PlatformController {
  constructor(
    private readonly tenants: TenantsService,
    private readonly plans: PlansService,
    private readonly invoices: InvoicesService,
    private readonly database: Database,
  ) {}

  @PlatformCan("platform.read")
  @Get("overview")
  overview() {
    return this.tenants.overview();
  }

  @PlatformCan("platform.read")
  @Get("audit")
  audit(@Query(ValidPage) query: PageQuery) {
    return this.database.platform((tx) => readAudit(tx, query));
  }

  @PlatformCan("platform.read")
  @Get("tenants")
  listTenants(@Query(ValidPage) query: PageQuery) {
    return this.tenants.list(query);
  }

  @PlatformCan("tenants.manage")
  @Post("tenants")
  createTenant(@CurrentActor() actor: Actor, @Body(new Validate(createTenantSchema)) input: CreateTenant) {
    return this.tenants.create(actor, input);
  }

  @PlatformCan("platform.read")
  @Get("tenants/:id")
  tenant(@Param("id", ValidId) id: string) {
    return this.tenants.detail(id);
  }

  @PlatformCan("tenants.manage")
  @HttpCode(200)
  @Post("tenants/:id/owner-invitation")
  resendOwnerInvitation(@CurrentActor() actor: Actor, @Param("id", ValidId) id: string) {
    return this.tenants.resendOwnerInvitation(actor, id);
  }

  @PlatformCan("tenants.manage")
  @HttpCode(204)
  @Put("tenants/:id/status")
  changeStatus(
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(changeTenantStatusSchema)) input: ChangeTenantStatus,
  ) {
    return this.tenants.changeStatus(actor, id, input);
  }

  @PlatformCan("billing.manage")
  @HttpCode(204)
  @Put("tenants/:id/subscription")
  changeSubscription(
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(changeSubscriptionSchema)) input: ChangeSubscription,
  ) {
    return this.tenants.changeSubscription(actor, id, input);
  }

  @PlatformCan("tenants.manage")
  @HttpCode(204)
  @Put("tenants/:id/features")
  setFeature(
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(setFeatureSchema)) input: SetFeature,
  ) {
    return this.tenants.setFeature(actor, id, input);
  }

  @PlatformCan("billing.manage")
  @HttpCode(204)
  @Post("tenants/:id/credit")
  adjustCredit(
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(adjustCreditSchema)) input: AdjustCredit,
  ) {
    return this.tenants.adjustCredit(actor, id, input);
  }

  @PlatformCan("support.access")
  @Post("tenants/:id/support")
  startSupport(
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(startSupportSchema)) input: StartSupport,
  ) {
    return this.tenants.startSupport(actor, id, input);
  }

  @PlatformCan("support.access")
  @HttpCode(204)
  @Post("tenants/:id/support/end")
  endSupport(@CurrentActor() actor: Actor, @Param("id", ValidId) id: string) {
    return this.tenants.endSupport(actor, id);
  }

  @PlatformCan("platform.read")
  @Get("plans")
  listPlans() {
    return this.plans.list();
  }

  @PlatformCan("billing.manage")
  @Post("plans")
  createPlan(@CurrentActor() actor: Actor, @Body(new Validate(savePlanSchema)) input: SavePlan) {
    return this.plans.save(actor, null, input);
  }

  @PlatformCan("billing.manage")
  @Put("plans/:id")
  updatePlan(
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(savePlanSchema)) input: SavePlan,
  ) {
    return this.plans.save(actor, id, input);
  }

  @PlatformCan("platform.read")
  @Get("invoices")
  listInvoices(@Query(ValidPage) query: PageQuery) {
    return this.invoices.list(query);
  }

  @PlatformCan("billing.manage")
  @Post("invoices")
  createInvoice(@CurrentActor() actor: Actor, @Body(new Validate(createInvoiceSchema)) input: CreateInvoice) {
    return this.invoices.create(actor, input);
  }

  @PlatformCan("platform.read")
  @Get("invoices/:id")
  invoice(@Param("id", ValidId) id: string) {
    return this.invoices.detail(id);
  }

  @PlatformCan("billing.manage")
  @HttpCode(204)
  @Post("invoices/:id/issue")
  issueInvoice(@CurrentActor() actor: Actor, @Param("id", ValidId) id: string) {
    return this.invoices.issue(actor, id);
  }

  @PlatformCan("billing.manage")
  @HttpCode(204)
  @Post("invoices/:id/void")
  voidInvoice(@CurrentActor() actor: Actor, @Param("id", ValidId) id: string) {
    return this.invoices.void(actor, id);
  }

  @PlatformCan("billing.manage")
  @HttpCode(204)
  @Post("invoices/:id/payments")
  recordPayment(
    @CurrentActor() actor: Actor,
    @Param("id", ValidId) id: string,
    @Body(new Validate(recordPaymentSchema)) input: RecordPayment,
  ) {
    return this.invoices.recordPayment(actor, id, input);
  }
}
