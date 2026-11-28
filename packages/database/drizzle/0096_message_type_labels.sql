-- Phase 9 step 32 (owner, 28 Nov 2026: "For TG-10, prepare a human-labelled accuracy evaluation workflow and tell me exactly what sample and labelling decision you need"; TG-10 in
-- REQUIREMENTS_REVERIFICATION_GR16.md, owner decision D-039): a PERSON's labels of live Telegram messages, to measure how often the fixed typing rules (telegram-message-type-v1) agree with a person.
--   telegram_label_samples   one reproducible sample: the messages drawn (by a seed, stratified by what the rules said, label-sample-v1), the window they were drawn from, who drew it. Immutable.
--   telegram_message_labels  one label of one message of one sample by one administrator: one of the seven real message types or UNSURE (UNCLASSIFIED is the rules' own abstention, never a
--                            person's label), with an optional note. Immutable: a correction is a new sample.
-- PLATFORM data, like telegram_messages: no user_id and no row-level security; the runtime roles get SELECT and INSERT (append-only, by the role script's rule). Rows are never updated, deleted
-- or truncated. A label must be for a message of its own sample (trigger), and one labeller labels one message of one sample once (unique key).
-- PRECONDITIONS. 0095 applied. LOCKING. New tables only: no lock on any existing table beyond the foreign-key share locks. ROLLBACK (forward-only): a later migration drops the tables.
--> statement-breakpoint
CREATE TABLE public.telegram_label_samples (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	version text NOT NULL CONSTRAINT telegram_label_samples_version_check CHECK (version = 'label-sample-v1'),
	created_by uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	seed text NOT NULL CONSTRAINT telegram_label_samples_seed_check CHECK (seed ~ '^[A-Za-z0-9_-]{1,40}$'),
	window_from timestamptz NOT NULL,
	window_to timestamptz NOT NULL,
	requested integer NOT NULL CONSTRAINT telegram_label_samples_requested_check CHECK (requested BETWEEN 10 AND 2000),
	message_ids uuid[] NOT NULL CONSTRAINT telegram_label_samples_ids_check CHECK (cardinality(message_ids) BETWEEN 1 AND 2000),
	strata jsonb NOT NULL CONSTRAINT telegram_label_samples_strata_check CHECK (jsonb_typeof(strata) = 'object' AND pg_column_size(strata) <= 20000),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT telegram_label_samples_window_check CHECK (window_from < window_to)
);
--> statement-breakpoint
CREATE TABLE public.telegram_message_labels (
	id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	sample_id uuid NOT NULL REFERENCES public.telegram_label_samples(id) ON DELETE RESTRICT,
	telegram_message_id uuid NOT NULL REFERENCES public.telegram_messages(id) ON DELETE RESTRICT,
	labeller uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
	label text NOT NULL CONSTRAINT telegram_message_labels_label_check CHECK (label IN ('NEW_SIGNAL', 'REVISION', 'CANCEL', 'EXIT_UPDATE', 'TARGET_UPDATE', 'PERFORMANCE_CLAIM', 'COMMENTARY', 'UNSURE')),
	note text CONSTRAINT telegram_message_labels_note_check CHECK (note IS NULL OR length(note) <= 300),
	created_at timestamptz NOT NULL DEFAULT now(),
	CONSTRAINT telegram_message_labels_once UNIQUE (sample_id, telegram_message_id, labeller)
);
--> statement-breakpoint
CREATE INDEX telegram_message_labels_sample_idx ON public.telegram_message_labels (sample_id, labeller);
--> statement-breakpoint
CREATE FUNCTION public.twins_message_label_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	IF NOT EXISTS (SELECT 1 FROM public.telegram_label_samples s WHERE s.id = NEW.sample_id AND NEW.telegram_message_id = ANY (s.message_ids)) THEN
		RAISE EXCEPTION 'a label must be for a message of its own sample' USING ERRCODE = 'check_violation';
	END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER telegram_message_labels_guard BEFORE INSERT ON public.telegram_message_labels FOR EACH ROW EXECUTE FUNCTION public.twins_message_label_guard();
--> statement-breakpoint
CREATE TRIGGER telegram_label_samples_no_update_delete BEFORE UPDATE OR DELETE ON public.telegram_label_samples FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER telegram_label_samples_no_truncate BEFORE TRUNCATE ON public.telegram_label_samples FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER telegram_message_labels_no_update_delete BEFORE UPDATE OR DELETE ON public.telegram_message_labels FOR EACH ROW EXECUTE FUNCTION twins_audit_forbid_change();
--> statement-breakpoint
CREATE TRIGGER telegram_message_labels_no_truncate BEFORE TRUNCATE ON public.telegram_message_labels FOR EACH STATEMENT EXECUTE FUNCTION twins_audit_forbid_change();
