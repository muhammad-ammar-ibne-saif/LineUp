DROP INDEX "audit_events_action_id_index";--> statement-breakpoint
CREATE INDEX "audit_events_action_target_created_at_index" ON "audit_events" USING btree ("action","target","created_at");