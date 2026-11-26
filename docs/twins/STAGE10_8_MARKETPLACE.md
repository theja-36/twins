# Stage 10.8 — Open-Source Marketplace & Isolated Installation Runtime

Each verification level is reported separately; nothing is claimed above its evidence. Decision record: ADR-021.

## What exists

| Area | Where |
|---|---|
| Catalogue, permission model, runtime image | `apps/api/src/marketplace/catalogue.ts` |
| Artifact downloader, archive inspector, SBOM | `apps/api/src/marketplace/artifacts.ts`, `tar.ts` |
| First-party reference module (1.0.0 SMA, 1.1.0 SMA+EMA; deterministic, digest-pinned) | `apps/api/src/marketplace/referenceModule.ts` |
| Typed module interface (`twins-module/1`) | `apps/api/src/marketplace/moduleInterface.ts` |
| API logic (validates, queues jobs; no runtime access) | `apps/api/src/marketplace/service.ts`, routes `apps/api/src/marketplaceApi.ts` |
| Runner + Docker driver (separate process) | `apps/api/src/marketplace/runner/{runner,dockerDriver}.ts`, `scripts/ops/marketplace-runner.ts` |
| Persistence | migration `0056_marketplace_runtime.sql`, `stores/marketplaceStore.ts` |
| UI | Integration Hub → `Marketplace.tsx`; admin `/admin/marketplace` (`AdminMarketplaceScreen.tsx`, nav id 27) |

Routes: trader `GET /marketplace/modules`, `GET /marketplace/installations/:id`, `GET /marketplace/jobs/:id`, `POST /marketplace/installations`, `POST /marketplace/installations/:id/state`, `POST /marketplace/installations/:id/jobs` (UPDATE / ROLLBACK / UNINSTALL / HEALTH / EXECUTE); admin `GET /admin/marketplace`, `POST /admin/marketplace/decisions`.

Run the runner: `DATABASE_URL=… npx tsx scripts/ops/marketplace-runner.ts [--once|--preflight]` under the system role (`system-role.sql` grants its two doors). Without a runner the UI says NOT RUNNING and jobs stay queued.

## Catalogue status (evidence from registry metadata, 2026-11-14; no third-party artifact downloaded)

| Module | Status | Why |
|---|---|---|
| TWINS reference indicators | INSTALLABLE | First-party, deterministic tar, pinned sha256, runs on the local pinned alpine image |
| Lightweight Charts 5.3.0 (Apache-2.0) | NOT APPLICABLE | Browser library; adopting it is a frontend dependency review |
| TA-Lib 0.8.3 (BSD-2-Clause) | BLOCKED | No Python runtime image locally (pulling needs operator approval); native extension; numpy not pinned |
| Backtrader 1.9.78.123 (GPLv3+) | BLOCKED | Licence needs legal review; unmaintained since 2023; no Python runtime |
| vectorbt 1.2.1 | REJECTED | Commons Clause (not open source); numba/LLVM native stack |
| FinBERT (CC-BY-NC-SA-4.0) | REJECTED | Non-commercial licence; pickle weights; no ML runtime |

## Verification levels

| Level | Result |
|---|---|
| Unit (offline) | `tests/unit/marketplace/marketplace.test.ts` 25/25 (hostile archives, downloader, permissions, interface, policy builder/verifier, preflight never READY on configuration alone). Root suite 4462/4462. |
| Real PostgreSQL (brand-new DB, 57 migrations) + **real Docker** | `marketplaceLifecycle.test.ts` 9/9: approve → install → verified staging → enable → run → health → update → revoke blocks → rollback → tampered artifact refused → runtime BLOCKED path → uninstall with verified cleanup; RLS and admin-only DB guard. |
| **Hostile modules in real containers** | `hostileModules.test.ts` 10/10: rootfs and module writes denied; /tmp noexec; no host env/secrets; no route, egress, host gateway or DNS; no docker socket or host FS; uid 65534, CapEff 0, NoNewPrivs 1, mount/chroot denied; fork bomb capped; memory hog OOM-killed; infinite loop killed at the wall clock; output flood cut. |
| Browser (standalone build, stub backend) | `e2e/marketplace.spec.ts` 4/4 (+ regression 26/26 of the hub, sources, panels, AI and expert specs). The stub completes jobs instantly: UI evidence only, not isolation evidence. |

## Limitations (honest)

* **Not rootless.** Docker Desktop runs the engine as root inside its VM; the VM is the host boundary. Set `TWINS_MARKETPLACE_REQUIRE_ROOTLESS=1` to refuse (BLOCKED) on such hosts. No gVisor/Kata/Firecracker here.
* Only one runtime image (alpine busybox sh + awk). Python/Node modules are BLOCKED until a pinned image is approved and pulled by an operator.
* (Resolved in Stage 10.9) Runner crashes are recovered through job leases and reconciliation: see `STAGE10_9_RELIABILITY.md`.
* The marketplace runner and its system-role grants are not deployed; staging/production are unchanged.
