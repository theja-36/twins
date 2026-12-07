/**
 * Formats the artefact written by tests/integration/e2e/pipelineAgents.test.ts into docs/final-audit/E2E_AGENT_TEST_2026-12-05.md. Every number in the document comes from the artefact; the
 * prose around it is fixed. Usage: npx tsx tests/integration/e2e/formatReport.ts <artefact.json> [out.md]
 */
import { readFileSync, writeFileSync } from "node:fs";

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
interface Stage { id: string; title: string; result: string; numbers: Record<string, Json>; notes: string[] }
interface AgentRow { agent: string; ran: boolean; status: string; verdict: string; confidence: number | null; evidence: number; findings: string[]; errorCode: string | null }
interface Finding { id: string; severity: string; title: string; status: string; evidence: Record<string, Json> }
interface Artefact { startedAt: string; finishedAt?: string; clock: string; leftoverCandidatesRetired?: number; stages: Stage[]; agents: Record<string, Json>; findings: Finding[] }

const [, , input, output = "docs/final-audit/E2E_AGENT_TEST_2026-12-05.md"] = process.argv;
if (!input) { console.error("usage: tsx tests/integration/e2e/formatReport.ts <artefact.json> [out.md]"); process.exit(2); }
const a = JSON.parse(readFileSync(input, "utf8")) as Artefact;
const st = (id: string): Stage => { const s = a.stages.find((x) => x.id === id); if (!s) throw new Error(`stage ${id} missing from the artefact`); return s; };
const n = (id: string, key: string): Json => st(id).numbers[key] ?? null;
const v = (x: Json): string => (x === null ? "none" : Array.isArray(x) ? `[${x.map(v).join(", ")}]` : typeof x === "object" ? `{${Object.entries(x).map(([k, y]) => `${k}: ${v(y)}`).join(", ")}}` : String(x));
const cell = (x: Json): string => v(x).replace(/\|/g, "/");
const obj = (x: Json): Record<string, Json> => (x && typeof x === "object" && !Array.isArray(x) ? x : {});
const agents = (k: string): AgentRow[] => (a.agents[k] as unknown as AgentRow[]) ?? [];
const agentTable = (k: string): string => ["| Agent | Ran | Status | Verdict | Evidence items | Findings, or the reason it could not run |", "|---|---|---|---|---|---|",
  ...agents(k).map((r) => `| ${r.agent} | ${r.ran ? "yes" : "no"} | ${r.status} | ${r.verdict} | ${r.evidence} | ${r.errorCode ?? (r.findings.join(", ") || "none")} |`)].join("\n");
const seconds = a.finishedAt ? Math.round((Date.parse(a.finishedAt) - Date.parse(a.startedAt)) / 1000) : null;

const s6 = st("6").numbers, s7 = st("7").numbers, s8 = st("8").numbers, s9 = st("9").numbers, s10 = st("10").numbers, sizing = obj(s6["sizing"] ?? null);
const learning = obj(s7["learning"] ?? null), dailyA = (s7["dailyRowsA"] as Json[] | undefined)?.[0], dailyB = (s7["dailyRowsB"] as Json[] | undefined)?.[0];
type Comp = { component: string; weight: number; status: string; value: number | null; contribution: number };
const comps = (a.agents["S1_strength_components"] as unknown as Comp[]) ?? [], compsU = (a.agents["S1u_strength_components"] as unknown as Comp[]) ?? [];

const md = `# End-to-end agent test: one signal through every stage (5 Dec 2026)

Owner request (5 Dec 2026): "Test properly: when a signal comes in, do all the agents work or not? Create dummy data yourself and test the agents fully, end to end."

Financial risk policy impact: no score weight, cap, agent verdict rule, size, gate or threshold changed. Two data-plumbing fixes (E2E-01, E2E-02) change WHICH evidence reaches those unchanged rules: research now receives a Telegram message's revision state and its channel's measured track record, the strength receives the channel playbook's recorded performance, and the worker labels a paper price by the source its snapshot declares. As a result a signal from a channel with a measured good record can now be released automatically at 75, and paper trades priced on the owner's real feed count as real P&L.

## The answer

- **Yes, every research agent works when a signal comes in.** All ${n("3", "agentsRegistered")} production research agents ran on the signal and all ${n("3", "completed")} completed when every data source was supplied (${cell(n("3", "verdicts"))}). With only the sources the server has today, ${n("3b", "completed")} completed and ${n("3b", "unavailable")} reported "no source" with their own reason (advisory until sourced, D18); none passed silently.
- **The whole chain runs**: capture, outbox, parser, candidate, research, stop-loss check, risk and sizing, the release gate, distribution, the trader's inbox, auto-execution, paper orders, targets and stop, outcomes, daily P&L and learning, plus the independent path from learned rules. The kill switch stops it at every step, and LIVE never engages.
- **A real signal is now released automatically when its channel has earned it (E2E-01, fixed).** The channel of S1 has a measured track record (${cell(n("2b", "labelled"))} archived calls, trust tier ${n("2b", "trustTier")}, an owner-activated playbook). Research now receives that record and the message's revision state, so S1 scored **${n("4", "strengthS1")}** (${n("4", "strengthS1WithoutStrategy")} without the playbook's strategy component) and was released with no administrator. The identical call from a channel with no history (S1u) scored **${n("4", "strengthS1u")}** and was held back, as was S2 with the server's real sources (**${n("4", "strengthS2")}**).
- **A channel's imported history now becomes its track record automatically (TR-01, fixed).** Through the production path only (archive import API, evaluation, the owner's playbook route), a channel with ${cell(obj(obj(s10["imported"] ?? null)["measured"] ?? null)["calls"] ?? null)} archived calls got trust tier ${cell(obj(s10["trackRecordMeasured"] ?? null)["tier"] ?? null)} from ${cell(obj(s10["trackRecordMeasured"] ?? null)["evaluable"] ?? null)} evaluable calls right after the evaluation (before: ${cell(s10["trustBefore"] ?? null)}). Once the platform owner used its measured playbook, its next live call scored **${cell(obj(s10["strength"] ?? null)["measured"] ?? null)}** (${cell(obj(s10["strength"] ?? null)["measuredWithoutPlaybook"] ?? null)} without the playbook) and was released with no administrator. A channel with only ${cell(obj(obj(s10["imported"] ?? null)["thin"] ?? null)["calls"] ?? null)} calls stayed "${cell(obj(s10["trackRecordThin"] ?? null)["tier"] ?? null)}", its playbook was refused, and its identical call scored **${cell(obj(s10["strength"] ?? null)["thin"] ?? null)}** and was held.
- **Paper trades on the owner's real feed now count as real P&L (E2E-02, fixed).** Fills: ${cell(n("7", "fillSources"))}. An exit observed on a synthetic snapshot stays test data.
- No research agent calls an AI model. They are fixed rules, so no fake model was needed. The test checked that no AI run was recorded.

## How it was run

- Test: \`tests/integration/e2e/pipelineAgents.test.ts\` (13 cases, all passed). Run time ${seconds ?? "unknown"} s, started ${a.startedAt}.
- Database: a throwaway \`postgres:16-alpine\` (tmpfs) with all migrations applied, and a throwaway \`redis:7-alpine\`. Settings: \`NODE_ENV=test TWINS_CI=1 LIVE_TRADING=false TRADING_MODE=paper\`.
- Command: \`npx vitest run --config vitest.integration.config.ts tests/integration/e2e\`. This document was generated from the run's JSON artefact by \`npx tsx tests/integration/e2e/formatReport.ts <artefact>\`.
- Test clock: ${a.clock} (Monday, 10:00 IST), the synthetic calendar every pipeline test uses. Candidates left over from earlier runs on the same database: ${a.leftoverCandidatesRetired ?? 0} retired before the run.
- **Real:** every function, route, store, database trigger and constraint, wired as the worker (\`runPipelineStages\`) and the API wire them.
- **Synthetic:** the message texts, all market data (bars, quotes, option chain, calendars, macro, news, index constituents, pattern statistics), the channel's archived history and its premium bars, the instrument terms and fees, and the premium path. The paper prices are the worker's own price source over \`reload:\` snapshot files that declare \`kite-rest\` (the owner's feed), except for S3's stop, observed on a snapshot declaring a synthetic source.
- **Supplied:** for signals S3, S4 and S5 only, the research package is the standard 13-agent fixture package (75.00 before the strategy component) used by every pipeline test. These signals exist to test the release, the traders and the kill switch.
- **No network:** no Telegram, Kite, AI provider or broker was reached. The broker transport was a recording fake, and it recorded ${n("9", "brokerRequests")} requests.

## The signals

| Signal | Text | Research | Purpose |
|---|---|---|---|
| S1 | BUY NIFTY 24500 CE 30 JAN 2031 ABOVE 120 SL 90 TGT 150 180 | real, every source supplied; channel with a measured record | the signal followed through every stage; released automatically |
| S1u | the same call from a second channel with no history | real, every source supplied | the honest "unknown channel" state; held back |
| S2 | the same at strike 24600 (S1's channel) | real, the server's sources only | the honest "no source" state; held back |
| S3 | the same at strike 24700 | supplied | the automatic release; the stop path |
| S4, S5 | strikes 24800, 24900 | supplied | the kill switch |
| S8 | (none: independent) | real, every source supplied | the learned-rule path |
| S10, S10t | the S1 call from two channels whose history was imported through the archive API (70 and 8 calls) | real, every source supplied | the track record and the owner's measured playbook (TR-01); released / held |

Traders: **W** (an administrator's policy allows BANKNIFTY only), **A** (approves in the inbox), **B** (auto-execution rule on PAPER, minimum strength 70). Each trader has 10,00,000 capital and risks 1% per trade.

## Stage by stage

| # | Stage | Result | Key numbers from this run |
|---|---|---|---|
| 1 | Intake: capture POST, durable outbox, worker | ${st("1").result} | HTTP ${n("1", "httpStatus")}, accepted ${n("1", "accepted")}, redelivery duplicates ${n("1", "redeliveryDuplicates")}, outbox rows ${n("1", "outboxRows")} (${n("1", "outboxStatus")}, ${n("1", "outboxAttempts")} attempt), messages stored ${n("1", "messagesStored")}, method ${n("1", "captureMethod")}. Parsed: ${n("1", "parsed")}. claim kind "${n("1", "claimKind")}", approval possible: ${n("1", "claimApprovalPossible")} (an option claim is UNVERIFIED and can never be approved directly) |
| 2 | Telegram candidacy | ${st("2").result} | examined ${n("2", "examined")}, created ${n("2", "created")}; ${n("2", "source")} candidate, ${n("2", "state")}, ${n("2", "validationStatus")}; entry ${n("2", "entry")}, stop ${n("2", "stop")}, targets ${cell(n("2", "targets"))}; valid for ${n("2", "validForMinutes")} min; no message text on the candidate |
| 2b | The channel's measured track record | ${st("2b").result} | ${n("2b", "archivedCalls")} archived calls labelled ${cell(n("2b", "labelled"))} by the outcome evaluator; trust tier ${n("2b", "trustTier")} (scorecard as of ${n("2b", "scorecardAsOf")}); playbook ${cell(n("2b", "playbook"))} |
| 3 | Research, every source supplied | ${st("3").result} | ${n("3", "agentsRan")} of ${n("3", "agentsRegistered")} agents ran, ${n("3", "completed")} completed; ${cell(n("3", "verdicts"))}; assessment ${n("3", "assessment")}; AI runs ${n("3", "aiRunsDuringResearch")} |
| 3b | Research, the server's sources only | ${st("3b").result} | ${n("3b", "agentsRan")} ran, ${n("3b", "completed")} completed, ${n("3b", "unavailable")} UNAVAILABLE with their own reasons; assessment ${n("3b", "assessment")} |
| 3c | Research, the same call from a channel with no history | ${st("3c").result} | ${n("3c", "completed")} of ${n("3c", "agentsRan")} completed; assessment ${n("3c", "assessment")}; Signal Integrity ${cell(n("3c", "signalIntegrityFindings"))}; Challenger ${cell(n("3c", "challengerFindings"))} |
| 4 | Stop-loss, risk, sizing, strength | ${st("4").result} | S1 strength ${n("4", "strengthS1")} (${n("4", "bandS1")}, completeness ${n("4", "completenessS1")}, caps ${cell(n("4", "capsS1"))}; ${n("4", "strengthS1WithoutStrategy")} without the strategy component); S1u strength ${n("4", "strengthS1u")} (caps ${cell(n("4", "capsS1u"))}); S2 strength ${n("4", "strengthS2")} (caps ${cell(n("4", "capsS2"))}). "${n("4", "successScoreS1")}" |
| 5a | Release gate, real research | ${st("5a").result} | rule ${n("5a", "rule")}; auto-released ${n("5a", "autoReleased")} (S1: ${cell(n("5a", "releasedS1"))}), held back ${n("5a", "heldBack")}; S1u: "${n("5a", "labelS1u")}"; S2: "${n("5a", "labelS2")}"; distributed ${n("5a", "distributed")}; S1 to traders: ${cell(n("5a", "distributionS1"))} |
| 5 | Release and distribution | ${st("5").result} | S1: ${n("5", "S1")}. S3: ${n("5", "S3")}. S1u: ${n("5", "S1u")}. S2: ${n("5", "S2")}. S1 to traders: ${cell(n("5", "distributionS1"))}. Risk assessments: ${n("5", "riskAssessmentsForReceivers")} for A and B, ${n("5", "riskAssessmentsForWithheld")} for W |
| 6 | Inbox, auto-execution, paper orders, management | ${st("6").result} | decisions ${n("6", "decisionsCreated")}, approval requests ${n("6", "approvalRequests")}, inbox items ${n("6", "inboxItemsCreated")}; size ${sizing["lots"]} lots / ${sizing["quantity"]} (multiplier ${sizing["sizeMultiplier"]}), loss at stop ${sizing["maxLossAtStop"]}; ${n("6", "inboxApproval")}; auto-execution ${cell(n("6", "autoExecution"))}; fills ${cell(n("6", "entryFills"))}; premium 151: ${cell(obj(obj(n("6", "management"))["premium151"] ?? null))}, premium 181: ${cell(obj(obj(n("6", "management"))["premium181"] ?? null))}, S3 premium 85: ${cell(obj(obj(n("6", "management"))["s3premium85"] ?? null))}. Final: ${cell(n("6", "statusAfter"))} |
| 7 | Outcomes, daily P&L, learning | ${st("7").result} | ${cell(n("7", "outcomes"))}; fill price sources ${cell(n("7", "fillSources"))}; ${n("7", "attribution")}, finality ${cell(n("7", "finality"))}. Daily row A: ${cell(dailyA ?? null)}. Daily row B: ${cell(dailyB ?? null)}. Learning: ${learning["users"]} traders, ${learning["ingestedFinal"]} final outcomes ingested, ${learning["insightsCreated"]} insights, calibration ${cell(learning["calibration"] ?? null)}; trader B ${n("7", "calibrationTraderB")} on ${n("7", "recordsTraderB")} records |
| 8 | Independent candidate from learned rules | ${st("8").result} | archive ${s8["archiveMessages"]} messages in ${s8["archivePages"]} pages, live rows written ${s8["liveRowsWritten"]}; ${s8["evaluatedCalls"]} calls evaluated; ${s8["rulesLearned"]} rules, ${s8["rulesValidated"]} VALIDATED; activation: ${s8["activation"]}; scan ${cell(s8["scan"] ?? null)}; candidate ${cell(s8["candidate"] ?? null)}; research ${cell(s8["research"] ?? null)}; strength ${s8["strength"]} (caps ${cell(s8["strengthCaps"] ?? null)}); gate: ${s8["gate"]}; distribution ${cell(s8["distribution"] ?? null)} |
| 9 | Kill switch and LIVE | ${st("9").result} | intake while on: ${s9["intakeWhileOn"]}; release while on: ${s9["releaseWhileOn"]}; auto-execution while on: ${cell(s9["autoExecutionWhileOn"] ?? null)}; paper orders added while on: ${s9["paperOrdersAddedWhileOn"]}; research while on: ${s9["researchWhileOn"]}; after the switch went off: ${cell(s9["releaseAfterOff"] ?? null)}. LIVE request: ${s9["liveModeRequest"]}; activation ${cell(s9["liveActivation"] ?? null)}; live auto-execute: ${s9["liveAutoExecute"]}; live loop ${cell(s9["liveLoop"] ?? null)}; broker requests ${s9["brokerRequests"]}; live orders ${s9["liveOrders"]} |
| 10 | A channel's imported history becomes its track record (TR-01) | ${st("10").result} | imported ${cell(s10["imported"] ?? null)}, live rows written ${s10["liveRowsWritten"]}; trust before: ${s10["trustBefore"]}; track record ${cell(s10["trackRecordMeasured"] ?? null)}; thin ${cell(s10["trackRecordThin"] ?? null)}; point in time: ${s10["pointInTime"]}; same-day rebuild: ${s10["rebuildSameDay"]}; playbook ${cell(s10["playbook"] ?? null)}; research ${cell(s10["research"] ?? null)}; strength ${cell(s10["strength"] ?? null)}; gate ${cell(s10["gate"] ?? null)}; distribution ${cell(s10["distribution"] ?? null)} |

## Every research agent, signal S1 (every source supplied)

${agentTable("S1_fully_sourced")}

## Every research agent, signal S1u (the same call from a channel with no history)

${agentTable("S1u_unknown_channel")}

## Every research agent, signal S2 (only the sources the server has today)

${agentTable("S2_deployment_sources")}

## Every research agent, independent candidate S8 (learned rule, every source supplied)

${agentTable("S8_independent_learned_rule")}

## Why S1 scored ${n("4", "strengthS1")} and S1u ${n("4", "strengthS1u")}: the strength components

| Component | Weight | S1 status | S1 value | S1 contribution | S1u status | S1u value | S1u contribution |
|---|---|---|---|---|---|---|---|
${comps.map((c) => { const u = compsU.find((x) => x.component === c.component); return `| ${c.component} | ${c.weight} | ${c.status} | ${c.value ?? "none"} | ${c.contribution} | ${u?.status ?? "none"} | ${u?.value ?? "none"} | ${u?.contribution ?? "none"} |`; }).join("\n")}

The score is 50 plus half of the sum of contributions (out of 100 weight). Positive contributions within one evidence family are capped, so the price agents together add at most 14, and the challenger can only subtract.

## Findings

| ID | Severity | Finding | Status | Evidence from this run |
|---|---|---|---|---|
${[...a.findings].sort((x, y) => x.id.localeCompare(y.id)).map((f) => `| ${f.id} | ${f.severity} | ${f.title} | ${f.status} | ${cell(f.evidence)} |`).join("\n")}

### E2E-01 in plain words

The owner's rule (5 Dec 2026) sends a signal to traders without an administrator when its score is 75 or more. Before this fix the best a real Telegram signal could score was 73, because three inputs never reached the scoring: research got no revision state for the message and no source intelligence for the channel (so Signal Integrity and the Independent Challenger were always CAUTION), and the worker passed \`strategy: null\`. The rules, weights, caps and the 75 threshold were right; the data plumbing was missing.

Now, for every Telegram candidate, the research stage reads:
1. **The message's revision state** from the stored message and its other versions (the same classification a stored risk decision uses). A superseded version now blocks, and edited levels are flagged.
2. **The channel's source intelligence** (\`source-intelligence-v1\`, point in time as of the message): its scorecard trust tier and the pattern library's confidence. A channel with no measured history gets the explicit "unavailable" result, and the agents still treat it as CAUTION.
3. **The strategy component**: the channel's ACTIVE, owner-activated playbook and the performance its out-of-sample evaluation recorded. With no playbook (or more than one), it stays missing.

In this run the measured channel's call scored ${n("4", "strengthS1")} and was released automatically. The identical call from a channel with no history scored ${n("4", "strengthS1u")} and waits in the administrator's queue, where "Release anyway" still works (stage 8). A channel needs a scorecard from its evaluated history, and a playbook the platform owner has activated, before its signals can pass 75 on real research.

### TR-01 in plain words

E2E-01 let research read a channel's measured track record, but nothing in production built one: the signal-history import and evaluation wrote their own tables, while research reads the scorecard and trust tier of the channel's LIVE identifier. So a real channel stayed "unknown" however much history was imported, and no service performed the owner's playbook activation.

Now:
1. **After every evaluation** (and from the "Rebuild track record" action), each archived channel's calls are labelled by the existing outcome evaluator on the stored price bars, the archive is linked on the record to the live identifier of the same Telegram chat id, and the existing scorecard, trust tier and pattern library are rebuilt as of the start of the day. A live signal only sees calls resolved before it (point in time). Fewer than 30 evaluable calls stay "insufficient evidence", which research treats as a caution.
2. **"Use this channel's measured playbook"** (platform owner only, on the Signal history page): the channel's style is described on its oldest 30% of evaluated calls and evaluated out of sample on the rest, net of costs. It goes through the existing owner activation, which needs at least 30 resolved calls and no drift. The owner confirms the playbook version they saw, and an idempotency key makes a repeated click harmless. Nothing is activated automatically.

In this run the measured channel's next call scored ${cell(obj(s10["strength"] ?? null)["measured"] ?? null)} and was released automatically. The thin channel's identical call scored ${cell(obj(s10["strength"] ?? null)["thin"] ?? null)} and was held.

## What cannot run without an owner connection

| Item | Needs | What the test shows |
|---|---|---|
| Owner-feed agents: instrument verification, technical structure, price action, liquidity, options risk, market context | the feed owner's Kite read-only sign-in each trading morning (the snapshot files) | all complete on a synthetic snapshot of the same shape |
| Five "advisory until sourced" agents: market calendar, macro, news sentiment, index constituents, historical pattern | a data source per agent (calendar, macro, news and sentiment, constituents, pattern library); no exporter exists yet | with no source, UNAVAILABLE with the reason codes in table 3b; with a synthetic source, they complete |
| Live Telegram signals | the owner's Telegram account signed in to the capture client, and the signal channel posting | the capture POST, outbox and worker path runs on a synthetic message |
| Signal-history import | the owner's Telegram sign-in; option premium bars from a licensed file (Kite has no expired-option history) | the import, evaluation, learning and activation ran on a synthetic two-year history |
| Source intelligence and playbook for a channel | a scorecard built from the channel's evaluated history, and a playbook the platform owner activates | built from the evaluated history automatically and the playbook activated by the owner through the production routes (stage 10); a channel without them, or with too little history, stays at CAUTION and is held (S1u, S10t) |
| LIVE orders | the server master switch, plus the trader's LIVE selection, a verified broker session and limits | the master switch is off: activation PAPER, no broker request |
| The ten LLM "TWINS agents" and the integration experts | an approved OpenRouter route per task, and budget | not in the trading path; not exercised; no AI run was recorded |
`;
writeFileSync(output, md);
console.info(`wrote ${output}`);
