# Owner actions, decisions and launch constraints
Bhanu — coding agent ki all passwords ivvalsina avasaram ledu. Stage ki required access matrame ivvali; credentials chat lo paste cheyyakunda approved secret storage use cheyyali.

## Before first development sprint
- [ ] Identify exact repository/branch and preserve current changes.
- [ ] Accept personal-use/shadow-first scope and TypeScript-first architecture, or record an explicit alternative ADR.
- [ ] Make full original SPECIFICATION.md available to implementation agent.
- [ ] Supply missing DOCX later if it includes requirements beyond the audit/idea; perform a documented reconciliation, not silent overwrite.
- [ ] Choose source access: own/admin bot-enabled channel, permitted forwarding or another authorized method.

## Before read-only broker integration
- [ ] Choose first broker; proposed Zerodha, Dhan alternate pending capability checks.
- [ ] Confirm account eligibility/KYC/residency/tax status with broker; do not infer it from current UK location.
- [ ] Confirm options segment, API auth, data plan, expired contract coverage and retention rights.
- [ ] Confirm VPS region, stable outbound IP, latency, available RAM/disk and backup plan.
- [ ] Set owner Telegram user and chat allowlists through secure configuration.

## Before paid services
- [ ] Review sample data, timestamps, missing periods, expired contracts and usage rights.
- [ ] Approve exact vendor/plan/price/taxes/renewal and cancellation conditions.
- [ ] Set optional inference budget, default disabled.
- [ ] Do not buy three broker/data stacks at once.

## Before any live pilot
- [ ] Obtain broker confirmation of applicable API/algo tagging, strategy registration category, source-IP and order-type restrictions for this exact setup.
- [ ] Current SEBI/exchange/broker requirements rechecked; personal use is not an automatic exemption.
- [ ] Written risk budget, entry limits, SL/protection failure policy and kill/flatten distinction approved.
- [ ] Approval/execution/reconciliation and restart/outage tests genuinely pass.
- [ ] Human supervision, broker-app emergency access and incident contact path available.
- [ ] No unresolved critical/high safety issue; owner gives separate live authorization.

## Compliance boundary
SEBI September 30, 2025 circular specifies all-broker applicability from April 1, 2026 (S07). NSE FAQ distinguishes self-hosted tech-savvy clients from broker-hosted vendor platforms; client static IP, hosting and standardized API order tagging require exact category review (S08). It also discusses market-order restrictions. Human approval alone does not establish exemption. Confirm current rules for both NSE and BSE before adding SENSEX; NSE material is not a complete BSE implementation guide.

Commercial signal distribution, client execution, vendor hosting, research/advisory status and market-data redistribution are separate launch questions. Do not assume a personal Hostinger deployment can be turned into compliant multi-user SaaS unchanged. Use qualified compliance/legal advice before commercial launch. This pack is engineering planning, not legal, tax or personalized investment advice.
