# Phase 9, step 12: the code version of every backtest run (GR-10 / B-16)

27 November 2026. Owner's Autonomous Completion Directive. Branch `feat/p5-step12-run-lineage` (worktree `.claude/worktrees/p5-step12`), built on the step 11 state.

**Status:**
- Repository only. Migration 0092 has run on a throwaway test database only.
- Nothing is deployed and nothing is committed.

## 1. What changed

Requirement GR-10: store the code version with every run, so that a rerun can be shown to match.

A backtest run already recorded its engine version (`quant-backtest-v1`) and its result checksum. It did not record **which code** produced it.

**Migration 0092** (additive, catalog-only):
- `quant_backtest_runs.code_commit`: 7 to 40 lower-case hex characters, or NULL.
- It is set on every claim, so a run re-claimed after a crash names the build that actually produced its result.
- The 0066 guard already makes a finished run immutable, so its recorded commit can never change afterwards (tested).

**Where the commit comes from:**
- The launcher's `code_commit` gives the ONE commit the services run: the pinned build's (`BUILD_INFO`), or HEAD of a working tree whose runtime code is unchanged.
- It gives **nothing** when the code is not one commit (uncommitted changes). The run then says "not recorded", never a guess.
- The worker reads it as `TWINS_CODE_COMMIT` (`loadCodeCommit`: 7 to 40 hex characters, else null) and passes it to the backtest cycle.
- The canary now uses the same helper. Before, it took HEAD even with uncommitted changes.

**Reruns:**
- The run detail lists the other completed runs of the SAME configuration: the same strategy version, dataset and canonical spec hash. Each run is queued with its own configuration row, so `config_id` alone would never match.
- Each listed run shows its code version and whether its result checksum equals this run's.
- The Backtest studio shows, under Reproducibility:
  - the **code version**;
  - **reruns**: "none yet", "N other run(s), all with the same result checksum", or which runs gave a DIFFERENT result and on which code.
- The run comparison table gains a "Code version" row.

## 2. Tests

All on synthetic data.

| Suite | Result |
|---|---|
| Integration (`tests/integration/quant/runLineage.test.ts`, real PostgreSQL, real runtime roles) | 3/3: <ul><li>the commit loader accepts only 7–40 hex characters;</li><li>three runs claimed by one cycle all record the commit;</li><li>two runs of the same configuration have the same checksum and list each other as matching;</li><li>a different spec is not a rerun;</li><li>a finished run's commit cannot be changed;</li><li>a worker with no known commit records NULL.</li></ul> |
| Migration-count pins | moved to 93 |
| The launcher helper | dirty tree → nothing; clean f3e3b69 checkout → `f3e3b69`; pinned build → its recorded commit |
| Browser (`r5QuantLab`) | asserts the code version and "none yet"; runs with the step 12 browser suite |
