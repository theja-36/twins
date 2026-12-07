-- Step 45 (GR-09 / PX-02 in REQUIREMENTS_GAP_REGISTER.md: "stop-entry orders: none; simulation"). PAPER ONLY: paper_orders can only hold mode 'PAPER' (paper_orders_mode_check), and nothing here
-- touches a live table, a broker or the live-execution lock.
-- A STOP ENTRY is an entry order that may fill only once the observed price has traded THROUGH its trigger: at or above the trigger for a BUY, at or below it for a SELL. Two order types:
--   STOP        after the trigger it fills as a market order: at the OBSERVED price with the entry slippage, never at the trigger (a gap through the trigger fills at the gap price)
--   STOP_LIMIT  after the trigger it fills only at its limit or better (the same rule a LIMIT order has); a gap beyond the limit does not fill, the order rests
-- The trigger is stop_price. It is checked by the application on a fresh observed price (fillOrder) and RE-ENFORCED here on the fill itself: for a BUY the fill price (observed price plus
-- slippage) can never be below the trigger, for a SELL (observed price minus slippage) never above it, so a fill row for a stop entry whose price is on the wrong side of the trigger is
-- refused. EVERY fill of a stop entry needs it (a partial fill does not "arm" the rest: the remainder also waits for a price at or through the trigger).
-- A stop price is allowed on an ENTRY only (stop EXITS are raised by the monitor as MARKET orders and are unchanged). It is set once: a trigger refuses any later change, like the rest of an
-- order's definition (twins_paper_order_guard already fixes order_type and limit_price).
-- ADDITIVE: one nullable column without a default (a catalogue change; no row is rewritten); the order-type CHECK is replaced by a WIDER one (every existing row, MARKET or LIMIT with a NULL
-- stop_price, satisfies it; it is verified by one scan of paper_orders); two functions and two triggers. The existing functions twins_paper_order_guard and twins_paper_fill_guard are NOT
-- replaced. The new fill trigger fires after paper_fills_guard (BEFORE ROW triggers fire in name order), which has already locked the order row.
-- PRECONDITIONS. 0102 applied. LOCKING. ADD COLUMN, DROP/ADD CONSTRAINT and CREATE TRIGGER take a brief ACCESS EXCLUSIVE lock on paper_orders (no rewrite; one validation scan) and on paper_fills
-- (CREATE TRIGGER). ROLLBACK (forward-only chain): a later migration drops the two triggers and functions, restores the two-type CHECK (possible only while no STOP / STOP_LIMIT row exists)
-- and drops the column.
--> statement-breakpoint
ALTER TABLE public.paper_orders ADD COLUMN stop_price numeric;
--> statement-breakpoint
ALTER TABLE public.paper_orders DROP CONSTRAINT paper_orders_type_check;
--> statement-breakpoint
-- NULL-SAFE: a CHECK passes when it evaluates to NULL, so every price a branch requires is tested IS NOT NULL first (without it a STOP with no trigger, a STOP_LIMIT with no limit or trigger,
-- and a LIMIT with no limit would all be ACCEPTED; the LIMIT hole existed in 0038's CHECK. The engine never writes a LIMIT without a limit, so no existing row fails the validation scan).
ALTER TABLE public.paper_orders ADD CONSTRAINT paper_orders_type_check CHECK (
	(order_type = 'MARKET' AND limit_price IS NULL AND stop_price IS NULL)
	OR (order_type = 'LIMIT' AND limit_price IS NOT NULL AND limit_price > 0 AND stop_price IS NULL)
	OR (order_type = 'STOP' AND purpose = 'ENTRY' AND stop_price IS NOT NULL AND stop_price > 0 AND limit_price IS NULL)
	OR (order_type = 'STOP_LIMIT' AND purpose = 'ENTRY' AND stop_price IS NOT NULL AND stop_price > 0 AND limit_price IS NOT NULL AND limit_price > 0 AND ((side = 'BUY' AND limit_price >= stop_price) OR (side = 'SELL' AND limit_price <= stop_price)))
);
--> statement-breakpoint
CREATE FUNCTION public.twins_paper_order_stop_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
	RAISE EXCEPTION 'the stop price of a paper order cannot change' USING ERRCODE = 'check_violation';
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paper_orders_stop_price_fixed BEFORE UPDATE ON public.paper_orders FOR EACH ROW WHEN (NEW.stop_price IS DISTINCT FROM OLD.stop_price) EXECUTE FUNCTION public.twins_paper_order_stop_fixed();
--> statement-breakpoint
CREATE FUNCTION public.twins_paper_fill_stop_entry_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
	o record;
BEGIN
	SELECT order_type, side, stop_price, limit_price INTO o FROM public.paper_orders WHERE id = NEW.order_id AND user_id = NEW.user_id;
	IF NOT FOUND OR o.order_type NOT IN ('STOP', 'STOP_LIMIT') THEN RETURN NEW; END IF;
	IF (o.side = 'BUY' AND NEW.price < o.stop_price) OR (o.side = 'SELL' AND NEW.price > o.stop_price) THEN RAISE EXCEPTION 'a stop entry cannot fill before its trigger price is reached' USING ERRCODE = 'check_violation'; END IF;
	IF o.order_type = 'STOP_LIMIT' AND ((o.side = 'BUY' AND NEW.price > o.limit_price) OR (o.side = 'SELL' AND NEW.price < o.limit_price)) THEN RAISE EXCEPTION 'a fill cannot be worse than the limit price' USING ERRCODE = 'check_violation'; END IF;
	RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER paper_fills_stop_entry_guard BEFORE INSERT ON public.paper_fills FOR EACH ROW EXECUTE FUNCTION public.twins_paper_fill_stop_entry_guard();
