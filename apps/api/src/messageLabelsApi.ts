/**
 * TG-10 (Phase 9 step 32): the human-labelled accuracy check of the message-typing rules (`telegram-message-type-v1`). ADMIN session only: a TRADER, or anyone else, is refused (403).
 *   GET  /admin/message-labels                         the label set, the minimum before a figure is read, and the newest samples with their progress
 *   POST /admin/message-labels/samples                 draw a sample { size 10-2000, seed, days 1-90, kind?, asOf?, expect?, agreementSet? } (label-sample-v1: stratified by what the rules said,
 *                                                      reproducible from the seed). Step 35 (the TG-10 pilot): kind PILOT marks it preliminary; asOf pins the window's end AND the messages
 *                                                      stored by then; expect refuses the draw (409 POPULATION_CHANGED) unless exactly that many are found; agreementSet is how many of the
 *                                                      first messages a second labeller labels independently.
 *   GET  /admin/message-labels/samples/:id/next        BLIND: the next message of the sample this administrator has not labelled (text, channel, time; never what the rules said);
 *                                                      ?set=agreement: only the agreement set (for the second labeller)
 *   POST /admin/message-labels/samples/:id/labels      one label { messageId, label, note? }: one of the seven real types or UNSURE; once per person and message, never changed
 *   GET  /admin/message-labels/samples/:id/evaluation  the rules against the labels (label-evaluation-v1): agreement, typed accuracy, abstention, per type, confusion, inter-labeller kappa
 * Reads and writes only these two tables and reads the stored messages; nothing is sent anywhere and no rule changes. Labellers are shown as pseudonyms (L1, L2, ...) in the evaluation.
 */
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { PlatformError, toErrorBody } from "@twins/types";
import type { AuthService } from "@twins/auth";
import { createLabelSample, getLabelSample, labelPopulation, labelledSample, listLabelSamples, nextToLabel, recordMessageLabel, type Db } from "@twins/database";
import { LABELS, LABEL_EVALUATION_VERSION, LABEL_POLICY, LABEL_SAMPLE_VERSION, MESSAGE_TYPE_VERSION, drawLabelSample, evaluateLabels, liveMessageType, type Label } from "@twins/quant";
import { requireAdmin, requireSession } from "./authApi.js";
import { body, query } from "./userApi.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, SEED = /^[A-Za-z0-9_-]{1,40}$/, ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/;
export const LABEL_POPULATION_LIMIT = 20_000;
const intIn = (v: unknown, name: string, lo: number, hi: number): number => { if (typeof v !== "number" || !Number.isInteger(v) || v < lo || v > hi) throw new PlatformError("VALIDATION", "invalid field", [`${name}: an integer ${lo}-${hi}`]); return v; };
const idOf = (v: unknown, name: string): string => { if (typeof v !== "string" || !UUID.test(v)) throw new PlatformError("VALIDATION", "invalid id", [`invalid: ${name}`]); return v; };

export function registerMessageLabelRoutes(app: FastifyInstance, d: { auth: AuthService; db: Pick<Db, "execute">; now?: () => Date }): void {
  const now = (): Date => (d.now ?? (() => new Date()))();
  const send = (reply: FastifyReply, e: unknown): FastifyReply => { const { status, body: b } = toErrorBody(e); return reply.code(status).send(b); };
  const admin = async (req: FastifyRequest): Promise<string> => { const p = requireAdmin(await requireSession(d.auth, req)); if (p.kind !== "user") throw new PlatformError("FORBIDDEN", "not permitted"); return p.userId; };
  const route = (method: "GET" | "POST", path: string, h: (req: FastifyRequest<{ Params: Record<string, string> }>, me: string, reply: FastifyReply) => Promise<unknown>): void => {
    app.route({ method, url: path, handler: async (req, reply) => { try { const me = await admin(req); const out = await h(req as never, me, reply); if (reply.sent) return reply; reply.header("cache-control", "no-store"); return out; } catch (e) { return send(reply, e); } } });
  };
  const sampleOr404 = async (id: string) => { const s = await getLabelSample(d.db, idOf(id, "id")); if (!s) throw new PlatformError("NOT_FOUND", "not found"); return s; };

  route("GET", "/admin/message-labels", async (req, me) => {
    query(req as never, []);
    return { version: LABEL_SAMPLE_VERSION, rulesVersion: MESSAGE_TYPE_VERSION, labels: LABELS, minLabelled: LABEL_POLICY.minLabelled, samples: await listLabelSamples(d.db, me, 20),
      notes: ["Labelling is blind: the message, its channel and its time are shown, never what the rules said.", "A sample is drawn by a seed, stratified by what the rules said: the same seed over the same messages draws the same sample.", `A figure is read as evidence only from ${LABEL_POLICY.minLabelled} labelled messages.`] };
  });
  route("POST", "/admin/message-labels/samples", async (req, me, reply) => {
    const b = body(req as never, ["size", "seed", "days", "kind", "asOf", "expect", "agreementSet"], ["size", "seed", "days"]), size = intIn(b["size"], "size", 10, 2000), days = intIn(b["days"], "days", 1, 90);
    if (typeof b["seed"] !== "string" || !SEED.test(b["seed"])) throw new PlatformError("VALIDATION", "invalid field", ["seed: 1-40 letters, digits, - or _"]);
    const kind = b["kind"] === undefined ? "EVALUATION" : b["kind"]; if (kind !== "PILOT" && kind !== "EVALUATION") throw new PlatformError("VALIDATION", "invalid field", ["kind: PILOT or EVALUATION"]);
    const t = now(); let to = t, pinned: Date | null = null;
    if (b["asOf"] !== undefined) { const a = typeof b["asOf"] === "string" && ISO.test(b["asOf"]) ? new Date(b["asOf"]) : null; if (!a || !Number.isFinite(a.getTime()) || a.getTime() > t.getTime() || a.getTime() < t.getTime() - 365 * 86_400_000) throw new PlatformError("VALIDATION", "invalid field", ["asOf: an ISO time in the last 365 days, not in the future"]); to = a; pinned = a; }
    const expect = b["expect"] === undefined ? null : intIn(b["expect"], "expect", 1, 2000), from = new Date(to.getTime() - days * 86_400_000);
    const pop = await labelPopulation(d.db, { from, to, limit: LABEL_POPULATION_LIMIT, ...(pinned ? { storedBy: pinned } : {}) });
    if (pop.length === 0) throw new PlatformError("CONFLICT", "no stored message with text in that window", ["no_messages"]);
    if (expect !== null && (pop.length !== expect || size < expect)) throw new PlatformError("CONFLICT", "the window does not hold exactly the expected messages: nothing was drawn", ["population_changed", `expected: ${expect}`, `found: ${pop.length}`]);
    const drawn = drawLabelSample(pop.map((m) => ({ id: m.id, predicted: liveMessageType(m).type })), size, b["seed"]);
    const agreementSet = b["agreementSet"] === undefined ? 0 : intIn(b["agreementSet"], "agreementSet", 0, drawn.ids.length);
    const sample = await createLabelSample(d.db, { createdBy: me, seed: b["seed"], from, to, requested: size, messageIds: drawn.ids, strata: drawn.strata, kind, asOf: pinned, expected: expect, agreementSet });
    return reply.code(201).send({ sample: { ...sample, population: pop.length, populationCapped: pop.length >= LABEL_POPULATION_LIMIT } });
  });
  route("GET", "/admin/message-labels/samples/:id/next", async (req, me) => {
    const q = query(req as never, ["set"]); if (q["set"] !== undefined && q["set"] !== "agreement") throw new PlatformError("VALIDATION", "invalid parameter", ["set: agreement"]);
    const s = await sampleOr404(req.params["id"] as string), mine = (await listLabelSamples(d.db, me, 200)).find((x) => x.id === s.id)?.labelledByMe ?? 0;
    return { sample: { id: s.id, size: s.size, labelledByMe: mine, kind: s.kind, agreementSet: s.agreementSet }, labels: LABELS, next: await nextToLabel(d.db, s.id, me, q["set"] === "agreement") };
  });
  route("POST", "/admin/message-labels/samples/:id/labels", async (req, me, reply) => {
    const s = await sampleOr404(req.params["id"] as string), b = body(req as never, ["messageId", "label", "note"], ["messageId", "label"]), messageId = idOf(b["messageId"], "messageId");
    if (!(LABELS as readonly string[]).includes(String(b["label"]))) throw new PlatformError("VALIDATION", "invalid field", [`label: one of ${LABELS.join(", ")}`]);
    const note = b["note"] === undefined || b["note"] === null ? null : String(b["note"]).trim().slice(0, 300) || null;
    try {
      const r = await recordMessageLabel(d.db, { sampleId: s.id, messageId, labeller: me, label: b["label"] as Label, note });
      return reply.code(r === "RECORDED" ? 201 : 200).send({ status: r, sampleId: s.id, messageId });
    } catch (e) { if (/own sample|foreign key/i.test(`${(e as Error).message} ${((e as { cause?: Error }).cause)?.message ?? ""}`)) throw new PlatformError("VALIDATION", "that message is not in this sample", ["not_in_sample"]); throw e; }
  });
  route("GET", "/admin/message-labels/samples/:id/evaluation", async (req) => {
    query(req as never, []); const s = await sampleOr404(req.params["id"] as string), items = await labelledSample(d.db, s.id);
    return { sample: { id: s.id, seed: s.seed, size: s.size, windowFrom: s.windowFrom, windowTo: s.windowTo, strata: s.strata, createdAt: s.createdAt, kind: s.kind, asOf: s.asOf, agreementSet: s.agreementSet }, rulesVersion: MESSAGE_TYPE_VERSION, version: LABEL_EVALUATION_VERSION,
      evaluation: evaluateLabels(items.map((m) => ({ messageId: m.id, predicted: liveMessageType(m).type, labels: m.labels as Array<{ labeller: string; label: Label }> })), s.size, LABEL_POLICY.minLabelled, { preliminary: s.kind === "PILOT" }) };
  });
}
