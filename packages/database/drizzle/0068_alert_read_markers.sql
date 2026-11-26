-- Master roadmap WS-5 (2026-11-18). A user's "alerts read up to" marker, kept on the server instead of in one browser.
-- It stores a time and nothing else: no alert text, no decision, no order. Alerts themselves are still built from the user's own records.
-- Append-only: marking as read adds a row and the latest time wins, so the history of what was acknowledged, and when, is never rewritten.
-- Rollback (forward-only chain): a later migration would drop the table; nothing else references it.
CREATE TABLE "user_alert_read_markers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"scope" text NOT NULL,
	"seen_through" timestamp with time zone NOT NULL,
	"at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_alert_read_markers_scope_check" CHECK ("user_alert_read_markers"."scope" in ('TRADER_ALERTS')),
	CONSTRAINT "user_alert_read_markers_not_future_check" CHECK ("user_alert_read_markers"."seen_through" <= "user_alert_read_markers"."at" + interval '5 minutes')
);
--> statement-breakpoint
ALTER TABLE "user_alert_read_markers" ADD CONSTRAINT "user_alert_read_markers_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "user_alert_read_markers_user_idx" ON "user_alert_read_markers" USING btree ("user_id","scope","seen_through" DESC);
--> statement-breakpoint
CREATE TRIGGER "user_alert_read_markers_no_update_delete" BEFORE UPDATE OR DELETE ON "user_alert_read_markers" FOR EACH ROW EXECUTE FUNCTION "twins_audit_forbid_change"();
--> statement-breakpoint
CREATE TRIGGER "user_alert_read_markers_no_truncate" BEFORE TRUNCATE ON "user_alert_read_markers" FOR EACH STATEMENT EXECUTE FUNCTION "twins_audit_forbid_change"();
--> statement-breakpoint
-- Owner-only row-level security, forced on the table owner too. The owner is the user BOUND TO THE TRANSACTION (twins_bound_user_id, migration 0049), never a settable parameter;
-- with no user bound the policy matches nothing (fail closed). The sub-select form lets the planner evaluate it once per statement.
ALTER TABLE "user_alert_read_markers" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "user_alert_read_markers" FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY "user_alert_read_markers_owner_only" ON "user_alert_read_markers" USING (user_id = (SELECT public.twins_bound_user_id())) WITH CHECK (user_id = (SELECT public.twins_bound_user_id()));
