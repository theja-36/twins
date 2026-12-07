/**
 * PHASE 9 STEP 32 (TG-10, migration 0096) on REAL PostgreSQL, through the session-protected routes: the human-labelled accuracy check of the message-typing rules.
 *  - ADMIN only: a trader is refused every route; no session is 401;
 *  - a sample is drawn from the stored messages of the window, stratified by what the rules said, and the same seed draws the same messages in the same order;
 *  - labelling is BLIND (the next message carries no rule result); one label per person and message (a second is DUPLICATE, never a change); a label outside the sample is refused;
 *    a person cannot label UNCLASSIFIED (the rules' own abstention); the tables are append-only;
 *  - the evaluation compares the rules with the labels (agreement, typed accuracy, abstention, per type, inter-labeller kappa), labellers shown as pseudonyms.
 * Synthetic messages in a far-future year of their own (so the window holds nothing else): twelve commentaries, four replies that cancel, four edits.
 */
import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import Fastify from "fastify";
import { afterAll, describe, expect, it } from "vitest";
import { AuthService, hashSessionToken, newSessionToken, sqlAuditSink, sqlAuthStore } from "../../../packages/auth/src/index";
import { registerAuthRoutes } from "../../../apps/api/src/authApi";
import { registerMessageLabelRoutes } from "../../../apps/api/src/messageLabelsApi";
import { closeClients, db, newUser, owner } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const NOW = new Date(Date.UTC(2100 + Math.floor(Math.random() * 800), Math.floor(Math.random() * 12), 1 + Math.floor(Math.random() * 27), 6)); // a one-day window of its own: a year of 2100-2899 that no other test (or an earlier run of this one) is likely to share
const store = sqlAuthStore(db), auth = new AuthService({ store, audit: sqlAuditSink(db), config: { scrypt: { N: 2 ** 10, r: 8, p: 1 } } });
const app = Fastify(); registerAuthRoutes(app, { auth }); registerMessageLabelRoutes(app, { auth, db, now: () => NOW });
const call = (method: "GET" | "POST", url: string, token?: string, payload?: unknown) => app.inject({ method, url, headers: token ? { authorization: `Bearer ${token}` } : {}, ...(payload !== undefined ? { payload: payload as object } : {}) });
async function sessionFor(userId: string): Promise<string> { const token = newSessionToken(), c = new Date(); await store.createSession({ userId: userId as never, tokenHash: hashSessionToken(token), createdAt: c, expiresAt: new Date(c.getTime() + 3600_000) }); return token; }
async function makeAdmin(): Promise<string> {
  const c = await owner(), id = randomUUID();
  await c.query("begin"); await c.query("select set_config('twins.privilege_door', 'open', true)");
  await c.query("insert into users (id, email, password_hash, role, is_active) values ($1, $2, 'x', 'ADMIN', true)", [id, `${id}@example.invalid`]); await c.query("commit");
  return id;
}
const kind = new Map<string, "COMMENTARY" | "CANCEL" | "REVISION">();
async function seed(): Promise<void> {
  const c = await owner(), src = randomUUID(); await c.query("insert into telegram_sources (id, channel_identifier, chat_id) values ($1, $2, $3)", [src, `tg_s32_${src.slice(0, 8)}`, `-100${String(Date.now()).slice(-10)}7`]);
  const put = async (ext: string, text: string, k: "COMMENTARY" | "CANCEL" | "REVISION", reply: number | null, minAgo: number) => {
    const id = randomUUID(), ts = new Date(NOW.getTime() - minAgo * 60_000); kind.set(id, k);
    await c.query("insert into telegram_messages (id, telegram_source_id, external_message_id, message_timestamp, received_at, raw_text, origin_message_id, raw_payload, capture_method, observed_at) values ($1, $2, $3, $4, $4, $5, $6, $7, 'api_live', $4)",
      [id, src, ext, ts, text, ext.split("_")[0], JSON.stringify({ source: "fixture", message: reply ? { replyTo: { messageId: String(reply) } } : {} })]);
  };
  for (let i = 0; i < 12; i++) await put(String(100 + i), `FIXTURE market view ${i}: nothing to do today`, "COMMENTARY", null, 10 + i); // no claim, no follow-up wording
  for (let i = 0; i < 4; i++) await put(String(200 + i), `FIXTURE cancel call ${i}, do not take it`, "CANCEL", 100 + i, 30 + i); // a reply that cancels
  for (let i = 0; i < 4; i++) await put(`${100 + i}_e1`, `FIXTURE market view ${i} (edited)`, "REVISION", null, 40 + i); // revision rows
}

describe("TG-10: the human-labelled accuracy check", () => {
  it("administrators only; blind labelling of a reproducible stratified sample; one label each; the evaluation against the rules", async () => {
    await seed(); const a = await makeAdmin(), b = await makeAdmin(), ta = await sessionFor(a), tb = await sessionFor(b), { userId: trader } = await newUser(), tt = await sessionFor(trader);
    for (const [m, u, p] of [["GET", "/admin/message-labels", undefined], ["POST", "/admin/message-labels/samples", { size: 10, seed: "t32", days: 1 }]] as const) { expect((await call(m, u, tt, p)).statusCode, `${m} ${u}`).toBe(403); expect((await call(m, u, undefined, p)).statusCode).toBe(401); }
    for (const bad of [{ size: 10, seed: "t32" }, { size: 9, seed: "t32", days: 1 }, { size: 10, seed: "bad seed!", days: 1 }, { size: 10, seed: "t32", days: 91 }, { size: 10, seed: "t32", days: 1, extra: 1 }]) expect((await call("POST", "/admin/message-labels/samples", ta, bad)).statusCode, JSON.stringify(bad)).toBe(422);
    const r1 = await call("POST", "/admin/message-labels/samples", ta, { size: 10, seed: "t32", days: 1 }); expect(r1.statusCode, r1.body).toBe(201);
    const s1 = r1.json().sample; expect(s1).toMatchObject({ version: "label-sample-v1", seed: "t32", requested: 10, size: 10, population: 20, populationCapped: false });
    expect(s1.strata).toEqual({ COMMENTARY: { population: 12, drawn: 6 }, CANCEL: { population: 4, drawn: 2 }, REVISION: { population: 4, drawn: 2 } }); // 12x10/20, 4x10/20, 4x10/20: proportional
    const c = await owner(), ids = async (id: string) => (await c.query("select message_ids::text[] as m from telegram_label_samples where id = $1", [id])).rows[0].m as string[];
    const s2 = (await call("POST", "/admin/message-labels/samples", ta, { size: 10, seed: "t32", days: 1 })).json().sample; expect(await ids(s2.id)).toEqual(await ids(s1.id)); // the same seed: the same messages, the same order
    const sample = await ids(s1.id);
    // BLIND: what the labeller sees
    const n1 = (await call("GET", `/admin/message-labels/samples/${s1.id}/next`, ta)).json();
    expect(Object.keys(n1.next).sort()).toEqual(["at", "channel", "inAgreementSet", "isEdit", "isReply", "messageId", "position", "text"]); expect(JSON.stringify(n1.next)).not.toMatch(/predicted|"type"|UNCLASSIFIED|NEW_SIGNAL|COMMENTARY|REVISION|CANCEL"/); expect(Object.keys(n1).sort()).toEqual(["labels", "next", "sample"]); // the message carries no rule result; the label choices are the same for every message
    expect(n1.next.messageId).toBe(sample[0]); expect(n1.labels).toEqual(["NEW_SIGNAL", "REVISION", "CANCEL", "EXIT_UPDATE", "TARGET_UPDATE", "PERFORMANCE_CLAIM", "COMMENTARY", "UNSURE"]);
    // labeller A: the true kind of every message, except the first commentary, which A calls NEW_SIGNAL
    let wrong = "";
    for (let k = 0; k < 10; k++) {
      const nx = (await call("GET", `/admin/message-labels/samples/${s1.id}/next`, ta)).json().next; expect(nx.messageId).toBe(sample[k]); // in the sample's own order
      const truth = kind.get(nx.messageId)!, label = truth === "COMMENTARY" && !wrong ? "NEW_SIGNAL" : truth; if (label !== truth) wrong = nx.messageId;
      const r = await call("POST", `/admin/message-labels/samples/${s1.id}/labels`, ta, { messageId: nx.messageId, label, note: k === 0 ? "first one" : undefined }); expect(r.statusCode, r.body).toBe(201); expect(r.json()).toMatchObject({ status: "RECORDED" });
    }
    expect((await call("GET", `/admin/message-labels/samples/${s1.id}/next`, ta)).json()).toMatchObject({ next: null, sample: { size: 10, labelledByMe: 10 } });
    expect((await call("POST", `/admin/message-labels/samples/${s1.id}/labels`, ta, { messageId: sample[0], label: "CANCEL" })).json()).toMatchObject({ status: "DUPLICATE" }); // the first label stands
    const outside = [...kind.keys()].find((x) => !sample.includes(x))!;
    expect((await call("POST", `/admin/message-labels/samples/${s1.id}/labels`, ta, { messageId: outside, label: "COMMENTARY" })).statusCode).toBe(422);
    expect((await call("POST", `/admin/message-labels/samples/${s1.id}/labels`, tb, { messageId: sample[1], label: "UNCLASSIFIED" })).statusCode).toBe(422); // the rules' abstention is not a person's label
    // labeller B: the first two, B agreeing with the truth
    for (const m of sample.slice(0, 2)) expect((await call("POST", `/admin/message-labels/samples/${s1.id}/labels`, tb, { messageId: m, label: kind.get(m)! })).statusCode).toBe(201);
    const ev = (await call("GET", `/admin/message-labels/samples/${s1.id}/evaluation`, ta)).json();
    expect(ev).toMatchObject({ rulesVersion: "telegram-message-type-v1", version: "label-evaluation-v1", sample: { id: s1.id, seed: "t32", size: 10 } });
    // the rules typed every seeded message rightly (commentary, cancel replies, edits); the reference label differs only where A said NEW_SIGNAL alone (if B also labelled it, it is a tie)
    const tie = sample.slice(0, 2).includes(wrong), e = ev.evaluation;
    expect(e).toMatchObject({ sampleSize: 10, labelled: 10, unsure: 0, disagreed: tie ? 1 : 0, referenced: tie ? 9 : 10, agreement: { correct: 9, n: tie ? 9 : 10 }, abstention: { unclassified: 0 } }); // 9 of 10 agree; the one A got "wrong" is a tie if B also labelled it
    expect(e.interLabeller).toMatchObject({ labellers: 2, both: 2, agreed: tie ? 1 : 2 });
    expect(JSON.stringify(ev)).not.toContain(a); expect(JSON.stringify(ev)).not.toContain(b); // labellers are pseudonyms
    const list = (await call("GET", "/admin/message-labels", tb)).json(); expect(list.samples.find((x: { id: string }) => x.id === s1.id)).toMatchObject({ labelledByMe: 2, labellers: 2, labels: 12 });
    if (process.env["R5_CAPTURE"] === "1") writeFileSync("frontend/e2e/fixtures/messageLabels.sample.json", JSON.stringify({ _note: "Captured from the REAL routes /admin/message-labels* by tests/integration/telegram/messageLabels.test.ts (R5_CAPTURE=1). SYNTHETIC messages (FIXTURE text) and two test administrators.",
      created: r1.json(), list: { ...list, samples: list.samples.filter((x: { id: string }) => x.id === s1.id) }, next: n1, nextB: (await call("GET", `/admin/message-labels/samples/${s1.id}/next`, tb)).json(), evaluation: ev }, null, 1));
    // append-only
    await expect(c.query("update telegram_message_labels set label = 'CANCEL' where sample_id = $1", [s1.id])).rejects.toThrow(); await expect(c.query("delete from telegram_label_samples where id = $1", [s1.id])).rejects.toThrow();
    expect((await call("GET", `/admin/message-labels/samples/${randomUUID()}/next`, ta)).statusCode).toBe(404);
  }, 120_000);
  it("step 35, the TG-10 pilot: pinned to the messages stored by a time, refused unless exactly the expected count, marked PILOT (never evidence), with an agreement set for a second labeller", async () => {
    const T = new Date(Date.UTC(3000 + Math.floor(Math.random() * 900), 5, 1 + Math.floor(Math.random() * 27), 6)), PIN = new Date(T.getTime() - 3 * 3_600_000); // its own window; the pin 3 h before "now"
    const app3 = Fastify(); registerAuthRoutes(app3, { auth }); registerMessageLabelRoutes(app3, { auth, db, now: () => T });
    const go = (method: "GET" | "POST", url: string, token: string, payload?: unknown) => app3.inject({ method, url, headers: { authorization: `Bearer ${token}` }, ...(payload !== undefined ? { payload: payload as object } : {}) });
    const c = await owner(), src = randomUUID(); await c.query("insert into telegram_sources (id, channel_identifier, chat_id) values ($1, $2, $3)", [src, `tg_s35_${src.slice(0, 8)}`, `-100${String(Date.now()).slice(-10)}5`]);
    const put = async (ext: string, minBeforePin: number, receivedAfterPin = false) => { const ts = new Date(PIN.getTime() - minBeforePin * 60_000), rec = receivedAfterPin ? new Date(PIN.getTime() + 60_000) : ts;
      await c.query("insert into telegram_messages (id, telegram_source_id, external_message_id, message_timestamp, received_at, raw_text, origin_message_id, raw_payload, capture_method, observed_at) values ($1, $2, $3, $4, $5, $6, $3, $7, 'api_live', $5)", [randomUUID(), src, ext, ts, rec, `FIXTURE pilot view ${ext}`, JSON.stringify({ source: "fixture", message: {} })]); };
    for (let i = 0; i < 12; i++) await put(String(500 + i), 10 + i); // stored before the pin
    await put("600", 5, true); // sent before the pin, but stored after it: not in the pinned pilot
    await c.query("insert into telegram_messages (id, telegram_source_id, external_message_id, message_timestamp, received_at, raw_text, origin_message_id, raw_payload, capture_method, observed_at) values ($1, $2, '601', $3, $3, 'FIXTURE after the pin', '601', '{}', 'api_live', $3)", [randomUUID(), src, new Date(PIN.getTime() + 30 * 60_000)]); // after the pin
    const a = await makeAdmin(), b = await makeAdmin(), ta = await sessionFor(a), tb = await sessionFor(b), pilot = { size: 12, seed: "tg10-pilot-t35", days: 30, kind: "PILOT", asOf: PIN.toISOString(), expect: 12, agreementSet: 5 };
    const wrong = await go("POST", "/admin/message-labels/samples", ta, { ...pilot, expect: 13 }); expect(wrong.statusCode).toBe(409); expect(wrong.json()).toMatchObject({ error: "CONFLICT", reasons: ["population_changed", "expected: 13", "found: 12"] }); // nothing drawn
    for (const bad of [{ ...pilot, kind: "FINAL" }, { ...pilot, asOf: new Date(T.getTime() + 60_000).toISOString() }, { ...pilot, asOf: "yesterday" }, { ...pilot, agreementSet: 13 }]) expect((await go("POST", "/admin/message-labels/samples", ta, bad)).statusCode, JSON.stringify(bad)).toBe(422);
    const r = await go("POST", "/admin/message-labels/samples", ta, pilot); expect(r.statusCode, r.body).toBe(201);
    const s = r.json().sample; expect(s).toMatchObject({ kind: "PILOT", asOf: PIN.toISOString(), windowTo: PIN.toISOString(), expected: 12, agreementSet: 5, size: 12, population: 12 }); // the late-stored and the later messages are left out
    const second = (await go("POST", "/admin/message-labels/samples", ta, pilot)).json().sample, ids = async (id: string) => (await c.query("select message_ids::text[] as m from telegram_label_samples where id = $1", [id])).rows[0].m as string[];
    expect(await ids(second.id)).toEqual(await ids(s.id)); // drawn again later, the pinned pilot is the same messages in the same order
    // the second labeller labels only the agreement set (the first 5)
    const seen: number[] = [];
    for (;;) { const n = (await go("GET", `/admin/message-labels/samples/${s.id}/next?set=agreement`, tb)).json(); if (!n.next) break; expect(n.next.inAgreementSet).toBe(true); seen.push(n.next.position); expect((await go("POST", `/admin/message-labels/samples/${s.id}/labels`, tb, { messageId: n.next.messageId, label: "COMMENTARY" })).statusCode).toBe(201); }
    expect(seen).toEqual([1, 2, 3, 4, 5]);
    expect((await go("GET", `/admin/message-labels/samples/${s.id}/next`, tb)).json().next).toMatchObject({ position: 6, inAgreementSet: false }); // the full sample goes on past it
    expect((await go("GET", `/admin/message-labels/samples/${s.id}/next?set=all`, tb)).statusCode).toBe(422);
    // the primary labels all twelve
    for (;;) { const n = (await go("GET", `/admin/message-labels/samples/${s.id}/next`, ta)).json().next; if (!n) break; await go("POST", `/admin/message-labels/samples/${s.id}/labels`, ta, { messageId: n.messageId, label: "COMMENTARY" }); }
    const ev = (await go("GET", `/admin/message-labels/samples/${s.id}/evaluation`, ta)).json();
    expect(ev.sample).toMatchObject({ kind: "PILOT", agreementSet: 5 }); expect(ev.evaluation).toMatchObject({ preliminary: true, enoughToRead: false, labelled: 12, agreement: { correct: 12, n: 12 }, interLabeller: { labellers: 2, both: 5, agreed: 5 } }); // never read as evidence
    if (process.env["R5_CAPTURE"] === "1") { const list = (await go("GET", "/admin/message-labels", tb)).json();
      writeFileSync("frontend/e2e/fixtures/messageLabels.pilot.sample.json", JSON.stringify({ _note: "Captured from the REAL routes by tests/integration/telegram/messageLabels.test.ts (R5_CAPTURE=1): a PILOT sample (step 35) of SYNTHETIC messages, pinned, with an agreement set of 5. TEST data only.",
        created: r.json(), list: { ...list, samples: list.samples.filter((x: { id: string }) => x.id === s.id) }, evaluation: ev }, null, 1)); }
  }, 120_000);
  it("an empty window cannot be sampled: 409, and nothing is stored", async () => {
    const EMPTY = new Date(Date.UTC(2900 + Math.floor(Math.random() * 99), 0, 15, 6)), app2 = Fastify(); registerAuthRoutes(app2, { auth }); registerMessageLabelRoutes(app2, { auth, db, now: () => EMPTY }); // 2900-2998: no test writes messages there
    const t = await sessionFor(await makeAdmin()), c = await owner(), before = (await c.query("select count(*)::int n from telegram_label_samples")).rows[0].n;
    const r = await app2.inject({ method: "POST", url: "/admin/message-labels/samples", headers: { authorization: `Bearer ${t}` }, payload: { size: 10, seed: "empty", days: 1 } });
    expect(r.statusCode).toBe(409); expect(r.json()).toMatchObject({ error: "CONFLICT", reasons: ["no_messages"] });
    expect((await c.query("select count(*)::int n from telegram_label_samples")).rows[0].n).toBe(before);
  });
});
