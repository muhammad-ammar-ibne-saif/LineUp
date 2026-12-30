-- Each role receives only what the code uses. Row-level security then limits which rows.
GRANT USAGE ON SCHEMA public TO app_auth, app_tenant, app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON users, sessions, accounts, verifications, two_factors, rate_limits TO app_auth;
--> statement-breakpoint
GRANT SELECT (id, name, email, two_factor_enabled) ON users TO app_tenant, app_platform;
--> statement-breakpoint
GRANT SELECT ON permissions, features, plans, plan_features TO app_tenant, app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT ON audit_events TO app_tenant, app_platform;
--> statement-breakpoint
-- One call center.
GRANT SELECT ON tenants, roles, role_permissions, teams, memberships, invitations, support_sessions,
  subscriptions, tenant_features, invoices, invoice_lines, payments, credit_entries TO app_tenant;
--> statement-breakpoint
GRANT UPDATE (name, timezone, require_two_factor, updated_at) ON tenants TO app_tenant;
--> statement-breakpoint
GRANT UPDATE (name) ON roles TO app_tenant;
--> statement-breakpoint
GRANT INSERT, DELETE ON role_permissions TO app_tenant;
--> statement-breakpoint
GRANT INSERT, UPDATE, DELETE ON teams TO app_tenant;
--> statement-breakpoint
GRANT UPDATE (role_id, team_id, status, updated_at) ON memberships TO app_tenant;
--> statement-breakpoint
GRANT INSERT, UPDATE ON invitations TO app_tenant;
--> statement-breakpoint
-- The control center.
GRANT SELECT ON platform_admins TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT ON roles, role_permissions, invoice_lines, payments, credit_entries TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON tenants, memberships, invitations, support_sessions, subscriptions, invoices, plans TO app_platform;
--> statement-breakpoint
GRANT INSERT, DELETE ON plan_features TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_features TO app_platform;
--> statement-breakpoint
GRANT USAGE ON SEQUENCE invoice_numbers TO app_platform;
--> statement-breakpoint
-- History cannot be rewritten, even by a role that is granted more later.
CREATE FUNCTION refuse_change() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION '% is append-only', TG_TABLE_NAME;
END $$;
--> statement-breakpoint
CREATE TRIGGER audit_events_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON audit_events
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER payments_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON payments
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER credit_entries_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON credit_entries
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
INSERT INTO permissions (key, description) VALUES
  ('workspace.read', 'View the workspace overview'),
  ('settings.manage', 'Change workspace settings'),
  ('members.read', 'View members, teams and roles'),
  ('members.manage', 'Invite, suspend and reassign members'),
  ('roles.manage', 'Change what each role can do'),
  ('billing.read', 'View plan, invoices and call credit'),
  ('audit.read', 'View the audit history');
--> statement-breakpoint
INSERT INTO features (key, name) VALUES
  ('lead_management', 'Lead management'),
  ('calling', 'Calling and recording'),
  ('automation', 'Automation rules'),
  ('quality', 'Quality reviews'),
  ('academy', 'Training academy'),
  ('ai_assist', 'AI assistance'),
  ('ai_voice', 'AI voice agents');
