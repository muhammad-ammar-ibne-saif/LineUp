GRANT SELECT ON call_rules, call_rule_hours TO app_tenant;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON calling_stops, screenings, screening_numbers TO app_tenant;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON call_hours TO app_tenant;
--> statement-breakpoint
GRANT SELECT, UPDATE ON call_settings TO app_tenant;
--> statement-breakpoint
GRANT SELECT, INSERT ON call_permissions, call_checks, calls TO app_tenant;
--> statement-breakpoint
GRANT UPDATE (ended_at, outcome_id) ON calls TO app_tenant;
--> statement-breakpoint
GRANT SELECT, INSERT ON call_rules, call_rule_hours TO app_platform;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON calling_stops TO app_platform;
--> statement-breakpoint
GRANT INSERT ON call_hours, call_settings TO app_platform;
--> statement-breakpoint
CREATE TRIGGER call_rules_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON call_rules
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER call_rule_hours_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON call_rule_hours
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER call_permissions_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON call_permissions
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
CREATE TRIGGER call_checks_append_only BEFORE UPDATE OR DELETE OR TRUNCATE ON call_checks
  FOR EACH STATEMENT EXECUTE FUNCTION refuse_change();
--> statement-breakpoint
UPDATE permissions SET description = 'Change lead setup, calling hours, registry checks and do-not-contact numbers'
WHERE key = 'leads.setup';
--> statement-breakpoint
-- Starting rules. A lawyer should confirm them; the control center publishes changes as new versions.
WITH added AS (
  INSERT INTO call_rules (market, effective_from, registry_valid_days, note, created_by_name) VALUES
    ('US', '2026-01-01T00:00:00Z', 31, 'Federal hours, 8:00 to 21:00 where the person is, and a registry check within 31 days. Some states are stricter and are not included. Not yet reviewed by a lawyer.', 'Starting rules'),
    ('CA', '2026-01-01T00:00:00Z', 31, 'CRTC hours: weekdays 9:00 to 21:30, weekends 10:00 to 18:00, and a list check within 31 days. Not yet reviewed by a lawyer.', 'Starting rules'),
    ('GB', '2026-01-01T00:00:00Z', 28, 'TPS and CTPS check within 28 days. We found no official calling hours, so these are a cautious choice. Not yet reviewed by a lawyer.', 'Starting rules')
  RETURNING id, market
)
INSERT INTO call_rule_hours (rule_id, day, opens, closes)
SELECT added.id, h.day, h.opens, h.closes FROM added JOIN (VALUES
  ('US', 'weekday', 480, 1260), ('US', 'saturday', 480, 1260), ('US', 'sunday', 480, 1260),
  ('CA', 'weekday', 540, 1290), ('CA', 'saturday', 600, 1080), ('CA', 'sunday', 600, 1080),
  ('GB', 'weekday', 480, 1260), ('GB', 'saturday', 540, 1200), ('GB', 'sunday', 600, 1200)
) AS h (market, day, opens, closes) ON h.market = added.market;
--> statement-breakpoint
-- A call center starts with cautious hours inside every known US state limit we found.
CREATE FUNCTION prepare_calling(tenant uuid) RETURNS void LANGUAGE sql AS $$
  INSERT INTO call_settings (tenant_id) VALUES (tenant);
  INSERT INTO call_hours (tenant_id, day, opens, closes) VALUES
    (tenant, 'weekday', 540, 1200),
    (tenant, 'saturday', 540, 1200);
$$;
--> statement-breakpoint
SELECT prepare_calling(id) FROM tenants;
