import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { CallSetupService } from "./calls/call-setup.service.js";
import { CallsController } from "./calls/calls.controller.js";
import { CallsService } from "./calls/calls.service.js";
import { PlatformCallsController } from "./calls/platform-calls.controller.js";
import { CONFIG, loadConfig, type Config } from "./common/config.js";
import { ApiExceptionFilter } from "./common/exception.filter.js";
import { Database } from "./database/database.js";
import { AccessGuard } from "./identity/access.guard.js";
import { AccessService } from "./identity/access.service.js";
import { AUTH, createAuth } from "./identity/auth.js";
import { IdentityController } from "./identity/identity.controller.js";
import { Invitations } from "./identity/invitations.js";
import { ImportRunner } from "./imports/import.runner.js";
import { ImportsController } from "./imports/imports.controller.js";
import { ImportsService } from "./imports/imports.service.js";
import { LeadSetupController } from "./leads/lead-setup.controller.js";
import { LeadSetupService } from "./leads/lead-setup.service.js";
import { LeadsController } from "./leads/leads.controller.js";
import { LeadsService } from "./leads/leads.service.js";
import { TransfersService } from "./leads/transfers.service.js";
import { Mailer } from "./mail/mailer.js";
import { InvoicesService } from "./platform/invoices.service.js";
import { PlansService } from "./platform/plans.service.js";
import { PlatformController } from "./platform/platform.controller.js";
import { TenantsService } from "./platform/tenants.service.js";
import { WorkspaceController } from "./workspace/workspace.controller.js";
import { WorkspaceService } from "./workspace/workspace.service.js";

@Module({
  controllers: [IdentityController, PlatformController, WorkspaceController, LeadsController, LeadSetupController, ImportsController, CallsController, PlatformCallsController],
  providers: [
    { provide: CONFIG, useFactory: () => loadConfig() },
    Database,
    Mailer,
    {
      provide: AUTH,
      inject: [CONFIG, Database, Mailer],
      useFactory: (config: Config, database: Database, mailer: Mailer) => createAuth(config, database, mailer),
    },
    AccessService,
    Invitations,
    TenantsService,
    PlansService,
    InvoicesService,
    WorkspaceService,
    LeadsService,
    TransfersService,
    LeadSetupService,
    ImportsService,
    ImportRunner,
    CallsService,
    CallSetupService,
    { provide: APP_GUARD, useClass: AccessGuard },
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
  ],
})
export class AppModule {}
