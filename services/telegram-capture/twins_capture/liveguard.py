"""The shared LIVE_TRADING guard, Python side. Same rules as packages/config/src/liveGuard.ts (conformance table:
tests/fixtures/liveGuard/contract.json, exercised by both test suites).

Owner decision, 5 Dec 2026: LIVE_TRADING is the live master switch. Unset or exactly "false" = live off; exactly "true" = live allowed for traders
who opt in (the capture client never trades either way); anything else ("", "TRUE", "1", " true") is refused. TRADING_MODE must be unset, "paper"
or "shadow". There is no override parameter. Output carries reason codes only, never a value."""
import json
import sys

LIVE_GUARD_EXIT_CODE = 81


def evaluate_live_guard(env):
    reasons = []
    live = env.get("LIVE_TRADING")
    if live is not None and live not in ("false", "true"):
        reasons.append("live_trading_malformed")
    mode = env.get("TRADING_MODE")
    if mode is not None and mode not in ("paper", "shadow"):
        reasons.append("trading_mode_not_permitted")
    return (len(reasons) == 0, reasons)


def live_trading_allowed(env):
    """The master switch: True only for a well-formed environment with LIVE_TRADING exactly "true"."""
    ok, _ = evaluate_live_guard(env)
    return ok and env.get("LIVE_TRADING") == "true"


def enforce_live_trading_guard(process_name, env, exit_fn=sys.exit, stream=None):
    ok, reasons = evaluate_live_guard(env)
    if ok:
        return
    out = stream if stream is not None else sys.stderr
    out.write(json.dumps({"level": "fatal", "event": "live_guard.refused", "process": process_name, "reasons": reasons}, separators=(",", ":")) + "\n")
    exit_fn(LIVE_GUARD_EXIT_CODE)
