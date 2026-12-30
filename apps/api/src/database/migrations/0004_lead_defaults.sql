GRANT SELECT, INSERT, UPDATE ON lead_sources, lead_stages, call_outcomes, assignment_settings, contacts, contact_phones,
  lead_imports, leads, import_rows, follow_ups, lead_transfers TO app_tenant;
--> statement-breakpoint
GRANT SELECT, INSERT ON lead_events TO app_tenant;
--> statement-breakpoint
GRANT SELECT, INSERT, DELETE ON suppressions TO app_tenant;
--> statement-breakpoint
GRANT UPDATE (last_assigned_at) ON memberships TO app_tenant;
--> statement-breakpoint
-- The platform prepares a new workspace and finds waiting imports. It cannot read leads.
GRANT INSERT ON lead_stages, call_outcomes, assignment_settings TO app_platform;
--> statement-breakpoint
GRANT SELECT (id, tenant_id, status, lease_until, attempts), UPDATE (status, lease_until, attempts) ON lead_imports TO app_platform;
--> statement-breakpoint
CREATE TRIGGER lead_events_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON lead_events
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
INSERT INTO permissions (key, description) VALUES
  ('leads.work', 'Work on their own leads'),
  ('leads.read_team', 'View the leads of their team'),
  ('leads.read_all', 'View every lead'),
  ('leads.manage', 'Assign and edit the leads they can view'),
  ('leads.import', 'Import leads and undo imports'),
  ('leads.setup', 'Change stages, outcomes, assignment and do-not-contact numbers');
--> statement-breakpoint
-- Call centers that already exist get the same starting access as new ones.
INSERT INTO role_permissions (tenant_id, role_id, permission)
SELECT r.tenant_id, r.id, d.permission FROM roles r JOIN (VALUES
  ('owner', 'leads.work'),
  ('owner', 'leads.read_team'),
  ('owner', 'leads.read_all'),
  ('owner', 'leads.manage'),
  ('owner', 'leads.import'),
  ('owner', 'leads.setup'),
  ('manager', 'leads.work'),
  ('manager', 'leads.read_team'),
  ('manager', 'leads.read_all'),
  ('manager', 'leads.manage'),
  ('manager', 'leads.import'),
  ('manager', 'leads.setup'),
  ('team_lead', 'leads.work'),
  ('team_lead', 'leads.read_team'),
  ('team_lead', 'leads.manage'),
  ('quality', 'leads.read_all'),
  ('agent', 'leads.work')
) AS d (role, permission) ON d.role = r.key;
--> statement-breakpoint
-- The one place that defines a new workspace's stages, outcomes and assignment.
CREATE FUNCTION prepare_lead_workspace(tenant uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO lead_stages (tenant_id, name, kind, position) VALUES
    (tenant, 'New', 'open', 0),
    (tenant, 'Contacted', 'open', 1),
    (tenant, 'Interested', 'open', 2),
    (tenant, 'Proposal', 'open', 3),
    (tenant, 'Won', 'won', 4),
    (tenant, 'Lost', 'lost', 5);
  INSERT INTO call_outcomes (tenant_id, name, effect, position) VALUES
    (tenant, 'No answer', 'none', 0),
    (tenant, 'Voicemail', 'none', 1),
    (tenant, 'Call back', 'follow_up', 2),
    (tenant, 'Interested', 'follow_up', 3),
    (tenant, 'Sale made', 'close_won', 4),
    (tenant, 'Not interested', 'close_lost', 5),
    (tenant, 'Wrong number', 'close_lost', 6),
    (tenant, 'Do not call', 'suppress', 7);
  INSERT INTO assignment_settings (tenant_id) VALUES (tenant);
$$;
--> statement-breakpoint
SELECT prepare_lead_workspace(id) FROM tenants;
