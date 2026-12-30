CREATE TABLE "call_checks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"number" text NOT NULL,
	"kind" text NOT NULL,
	"agent_id" uuid NOT NULL,
	"agent_name" text NOT NULL,
	"allowed" boolean NOT NULL,
	"reasons" jsonb NOT NULL,
	"zones" jsonb NOT NULL,
	"rule_id" uuid,
	"permission_id" uuid,
	"screening_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "call_checks_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "call_checks_reasons" CHECK (allowed = (jsonb_array_length(reasons) = 0))
);
--> statement-breakpoint
ALTER TABLE "call_checks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "call_hours" (
	"tenant_id" uuid NOT NULL,
	"day" text NOT NULL,
	"opens" integer NOT NULL,
	"closes" integer NOT NULL,
	CONSTRAINT "call_hours_tenant_id_day_pk" PRIMARY KEY("tenant_id","day"),
	CONSTRAINT "call_hours_window" CHECK (opens >= 0 and closes <= 1440 and opens < closes),
	CONSTRAINT "call_hours_day" CHECK (day in ('weekday', 'saturday', 'sunday'))
);
--> statement-breakpoint
ALTER TABLE "call_hours" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "call_permissions" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"number" text NOT NULL,
	"kind" text NOT NULL,
	"granted" boolean NOT NULL,
	"basis" text,
	"given_on" date NOT NULL,
	"evidence" text NOT NULL,
	"recorded_by" uuid NOT NULL,
	"recorded_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "call_permissions_kind" CHECK (kind in ('live', 'automated')),
	CONSTRAINT "call_permissions_basis" CHECK (granted = (basis is not null))
);
--> statement-breakpoint
ALTER TABLE "call_permissions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "call_rule_hours" (
	"rule_id" uuid NOT NULL,
	"day" text NOT NULL,
	"opens" integer NOT NULL,
	"closes" integer NOT NULL,
	CONSTRAINT "call_rule_hours_rule_id_day_pk" PRIMARY KEY("rule_id","day"),
	CONSTRAINT "call_rule_hours_window" CHECK (opens >= 0 and closes <= 1440 and opens < closes),
	CONSTRAINT "call_rule_hours_day" CHECK (day in ('weekday', 'saturday', 'sunday'))
);
--> statement-breakpoint
CREATE TABLE "call_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"market" text NOT NULL,
	"effective_from" timestamp with time zone NOT NULL,
	"registry_valid_days" integer NOT NULL,
	"note" text NOT NULL,
	"created_by" uuid,
	"created_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "call_rules_market" CHECK (market in ('GB', 'US', 'CA')),
	CONSTRAINT "call_rules_days" CHECK (registry_valid_days > 0)
);
--> statement-breakpoint
CREATE TABLE "call_settings" (
	"tenant_id" uuid PRIMARY KEY NOT NULL,
	"max_calls_per_day" integer DEFAULT 3 NOT NULL,
	CONSTRAINT "call_settings_max" CHECK (max_calls_per_day between 1 and 10)
);
--> statement-breakpoint
ALTER TABLE "call_settings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "calling_stops" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid,
	"by_platform" boolean NOT NULL,
	"reason" text NOT NULL,
	"started_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	CONSTRAINT "calling_stops_scope" CHECK (by_platform or tenant_id is not null)
);
--> statement-breakpoint
ALTER TABLE "calling_stops" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "calls" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"check_id" uuid NOT NULL,
	"lead_id" uuid NOT NULL,
	"agent_id" uuid NOT NULL,
	"number" text NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone,
	"outcome_id" uuid,
	CONSTRAINT "calls_check" UNIQUE("check_id")
);
--> statement-breakpoint
ALTER TABLE "calls" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "screening_numbers" (
	"tenant_id" uuid NOT NULL,
	"screening_id" uuid NOT NULL,
	"number" text NOT NULL,
	"listed" boolean,
	CONSTRAINT "screening_numbers_screening_id_number_pk" PRIMARY KEY("screening_id","number")
);
--> statement-breakpoint
ALTER TABLE "screening_numbers" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "screenings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"market" text NOT NULL,
	"status" text DEFAULT 'open' NOT NULL,
	"reference" text,
	"checked_on" date,
	"created_by" uuid NOT NULL,
	"created_by_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"finished_at" timestamp with time zone,
	CONSTRAINT "screenings_tenant_id" UNIQUE("tenant_id","id"),
	CONSTRAINT "screenings_status" CHECK (status in ('open', 'done', 'cancelled')),
	CONSTRAINT "screenings_proof" CHECK (status <> 'done' or (reference is not null and checked_on is not null))
);
--> statement-breakpoint
ALTER TABLE "screenings" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "contacts" ADD COLUMN "time_zone" text;--> statement-breakpoint
ALTER TABLE "call_checks" ADD CONSTRAINT "call_checks_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_checks" ADD CONSTRAINT "call_checks_rule_id_call_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."call_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_checks" ADD CONSTRAINT "call_checks_permission_id_call_permissions_id_fk" FOREIGN KEY ("permission_id") REFERENCES "public"."call_permissions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_checks" ADD CONSTRAINT "call_checks_tenant_id_lead_id_leads_tenant_id_id_fk" FOREIGN KEY ("tenant_id","lead_id") REFERENCES "public"."leads"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_checks" ADD CONSTRAINT "call_checks_tenant_id_agent_id_memberships_tenant_id_id_fk" FOREIGN KEY ("tenant_id","agent_id") REFERENCES "public"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_checks" ADD CONSTRAINT "call_checks_tenant_id_screening_id_screenings_tenant_id_id_fk" FOREIGN KEY ("tenant_id","screening_id") REFERENCES "public"."screenings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_hours" ADD CONSTRAINT "call_hours_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_permissions" ADD CONSTRAINT "call_permissions_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_permissions" ADD CONSTRAINT "call_permissions_tenant_id_recorded_by_memberships_tenant_id_id_fk" FOREIGN KEY ("tenant_id","recorded_by") REFERENCES "public"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_rule_hours" ADD CONSTRAINT "call_rule_hours_rule_id_call_rules_id_fk" FOREIGN KEY ("rule_id") REFERENCES "public"."call_rules"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_rules" ADD CONSTRAINT "call_rules_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "call_settings" ADD CONSTRAINT "call_settings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calling_stops" ADD CONSTRAINT "calling_stops_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_tenant_id_check_id_call_checks_tenant_id_id_fk" FOREIGN KEY ("tenant_id","check_id") REFERENCES "public"."call_checks"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_tenant_id_lead_id_leads_tenant_id_id_fk" FOREIGN KEY ("tenant_id","lead_id") REFERENCES "public"."leads"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_tenant_id_agent_id_memberships_tenant_id_id_fk" FOREIGN KEY ("tenant_id","agent_id") REFERENCES "public"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "calls" ADD CONSTRAINT "calls_tenant_id_outcome_id_call_outcomes_tenant_id_id_fk" FOREIGN KEY ("tenant_id","outcome_id") REFERENCES "public"."call_outcomes"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screening_numbers" ADD CONSTRAINT "screening_numbers_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screening_numbers" ADD CONSTRAINT "screening_numbers_tenant_id_screening_id_screenings_tenant_id_id_fk" FOREIGN KEY ("tenant_id","screening_id") REFERENCES "public"."screenings"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screenings" ADD CONSTRAINT "screenings_tenant_id_tenants_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."tenants"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "screenings" ADD CONSTRAINT "screenings_tenant_id_created_by_memberships_tenant_id_id_fk" FOREIGN KEY ("tenant_id","created_by") REFERENCES "public"."memberships"("tenant_id","id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "call_checks_tenant_id_id_index" ON "call_checks" USING btree ("tenant_id","id" DESC NULLS LAST);--> statement-breakpoint
CREATE INDEX "call_checks_lead_id_index" ON "call_checks" USING btree ("lead_id");--> statement-breakpoint
CREATE INDEX "call_permissions_tenant_id_number_id_index" ON "call_permissions" USING btree ("tenant_id","number","id");--> statement-breakpoint
CREATE INDEX "call_rules_market_effective_from_index" ON "call_rules" USING btree ("market","effective_from" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "calling_stops_one_open" ON "calling_stops" USING btree (coalesce("tenant_id", '00000000-0000-0000-0000-000000000000'),"by_platform") WHERE ended_at is null;--> statement-breakpoint
CREATE INDEX "calls_tenant_id_number_started_at_index" ON "calls" USING btree ("tenant_id","number","started_at");--> statement-breakpoint
CREATE INDEX "calls_lead_id_index" ON "calls" USING btree ("lead_id");--> statement-breakpoint
CREATE UNIQUE INDEX "calls_one_open_per_agent" ON "calls" USING btree ("agent_id") WHERE ended_at is null;--> statement-breakpoint
CREATE INDEX "screening_numbers_tenant_id_number_index" ON "screening_numbers" USING btree ("tenant_id","number");--> statement-breakpoint
CREATE UNIQUE INDEX "screenings_one_open" ON "screenings" USING btree ("tenant_id","market") WHERE status = 'open';--> statement-breakpoint
CREATE POLICY "call_checks_tenant" ON "call_checks" AS PERMISSIVE FOR ALL TO "app_tenant" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "call_checks_platform" ON "call_checks" AS PERMISSIVE FOR ALL TO "app_platform" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "call_hours_tenant" ON "call_hours" AS PERMISSIVE FOR ALL TO "app_tenant" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "call_hours_platform" ON "call_hours" AS PERMISSIVE FOR ALL TO "app_platform" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "call_permissions_tenant" ON "call_permissions" AS PERMISSIVE FOR ALL TO "app_tenant" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "call_permissions_platform" ON "call_permissions" AS PERMISSIVE FOR ALL TO "app_platform" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "call_settings_tenant" ON "call_settings" AS PERMISSIVE FOR ALL TO "app_tenant" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "call_settings_platform" ON "call_settings" AS PERMISSIVE FOR ALL TO "app_platform" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "calling_stops_tenant_read" ON "calling_stops" AS PERMISSIVE FOR SELECT TO "app_tenant" USING (tenant_id is null or tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "calling_stops_tenant_insert" ON "calling_stops" AS PERMISSIVE FOR INSERT TO "app_tenant" WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and not by_platform);--> statement-breakpoint
CREATE POLICY "calling_stops_tenant_update" ON "calling_stops" AS PERMISSIVE FOR UPDATE TO "app_tenant" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and not by_platform) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid and not by_platform);--> statement-breakpoint
CREATE POLICY "calling_stops_platform" ON "calling_stops" AS PERMISSIVE FOR ALL TO "app_platform" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "calls_tenant" ON "calls" AS PERMISSIVE FOR ALL TO "app_tenant" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "calls_platform" ON "calls" AS PERMISSIVE FOR ALL TO "app_platform" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "screening_numbers_tenant" ON "screening_numbers" AS PERMISSIVE FOR ALL TO "app_tenant" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "screening_numbers_platform" ON "screening_numbers" AS PERMISSIVE FOR ALL TO "app_platform" USING (true) WITH CHECK (true);--> statement-breakpoint
CREATE POLICY "screenings_tenant" ON "screenings" AS PERMISSIVE FOR ALL TO "app_tenant" USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid) WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY "screenings_platform" ON "screenings" AS PERMISSIVE FOR ALL TO "app_platform" USING (true) WITH CHECK (true);