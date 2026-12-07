-- Phase 9 step 29 (owner, 28 Nov 2026: "Implement OL-07 with a separate exit-effect term, including migration 0095 on isolated test databases only"; OL-07 in REQUIREMENTS_REVERIFICATION_GR16.md):
-- the price an EXIT order was MEANT to achieve. The outcome split (step 21) put the whole exit into "what the plan earned": a stop that filled below the stop, or a target booked below the target,
-- counted as the plan's result. With the level the exit was meant for recorded on the order, the split can separate the plan's exit from how the exit was carried out:
--   STOP_HIT     the stop in force when the exit was raised (after any breakeven or trailing move the plan made)
--   TARGET_HIT   the target that was reached
--   TIME_EXIT, EXPIRY_EXIT and a MANUAL exit: the observed price the exit was raised on (the plan names no level, so only the fill's own slippage is separated)
-- NULL: an ENTRY order, or an exit raised before this migration (its outcome keeps the exit inside the plan's figure and says the exit effect is not measurable).
-- Set once, when the order is created: a trigger refuses any later change, like the rest of an order's definition (twins_paper_order_guard).
-- ADDITIVE: one nullable column without a default (a catalogue change; no row is rewritten; the CHECK is verified by one scan of the existing rows, all NULL), one function and one trigger.
-- PRECONDITIONS. 0094 applied. LOCKING. ADD COLUMN and CREATE TRIGGER take a brief ACCESS EXCLUSIVE lock on paper_orders (no rewrite). ROLLBACK (forward-only): a later migration drops the
-- trigger, the function and the column.
--> statement-breakpoint
ALTER TABLE public.paper_orders ADD COLUMN intended_price numeric CONSTRAINT paper_orders_intended_price_check CHECK (intended_price IS NULL OR (purpose = 'EXIT' AND intended_price > 0));
--> statement-breakpoint
CREATE FUNCTION public.twins_paper_order_intended_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'the intended price of a paper order cannot change' USING ERRCODE = 'check_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paper_orders_intended_price_fixed BEFORE UPDATE ON public.paper_orders FOR EACH ROW WHEN (NEW.intended_price IS DISTINCT FROM OLD.intended_price) EXECUTE FUNCTION public.twins_paper_order_intended_fixed();
