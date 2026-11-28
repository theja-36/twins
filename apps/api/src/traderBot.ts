/**
 * Phase 10 step 43 (migration 0101): the platform's TRADER TELEGRAM BOT. It runs inside the API (the only process holding the secrets) and only when the owner switched it on (launcher
 * `trader-bot on`; TWINS_TRADER_BOT_ENABLED=true with the token from the Keychain). It polls Telegram (getUpdates): no public webhook is needed.
 *
 * LINKING. A trader asks for a one-time code in their signed-in session (Capital & Risk) and sends it to the bot from a PRIVATE chat (`/start TW-XXXXXXXX`, or the code alone). The definer door
 * binds that chat AND that Telegram user to the trader. A code is valid 10 minutes, once. After 5 wrong codes a chat is ignored for an hour.
 *
 * SIGNALS. For each linked trader, each open approval request in their inbox (0086) created after the link is sent ONCE (a TELEGRAM_BOT delivery attempt of the inbox item, at most 3 attempts),
 * with two buttons carrying ONE single-use approval-link token (0086): "Approve and paper-trade" and "Reject".
 * A BUTTON PRESS is accepted only from the linked chat and the Telegram user who linked it. It is redeemed through the SAME inbox path as the app (redeemLink: the card fingerprint, the single use,
 * then the SAME approval service with every revalidation). After an approval the SAME paper execution request runs (every check again). Paper only: nothing here can reach a broker.
 *
 * RESULTS. Each paper position of a linked trader opened after the link is reported once when it opens and once when it closes (realised P&L after costs), recorded in trader_telegram_messages.
 *
 * The token is part of every Bot API URL, so no URL, request or response body is ever logged or put into an error: errors carry the method and a numeric code only. Messages are plain text.
 */
import { activeTelegramLinks, addApprovalLink, getConfidenceAssessment, listInbox, listPaperPositions, recordInboxDelivery, recordTelegramMessage, redeemTelegramLinkCode, revokeTelegramLink, telegramLinkForChat, telegramMessageKeys, type Db, type InboxItem } from "@twins/database";
import { CONFIDENCE_MODEL_VERSION } from "@twins/confidence";
import { issueLinkToken } from "@twins/decision";
import { readBoundedText } from "@twins/shared";
import { ACTION_APPROVE, ACTION_REJECT } from "@twins/types";
import type { InboxActResult } from "./inboxOps.js";

export const TRADER_BOT_VERSION = "trader-bot-v1";
/** What the session routes report about the bot: set once by the API at start (off unless switched on and its token answered getMe). */
let STATUS: { enabled: boolean; username: string | null } = { enabled: false, username: null };
export const setTraderBotStatus = (s: { enabled: boolean; username: string | null }): void => { STATUS = { ...s }; };
export const traderBotStatus = (): { enabled: boolean; username: string | null } => ({ ...STATUS });
const HOST = "https://api.telegram.org";
const TOKEN = /^[0-9]{5,15}:[A-Za-z0-9_-]{30,60}$/;
export class BotCallError extends Error { constructor(readonly method: string, readonly code: number) { super(`telegram ${method} failed (${code})`); this.name = "BotCallError"; } }

export interface InlineButton { text: string; callback_data: string }
export interface BotUpdate {
  update_id: number;
  message?: { message_id?: number; from?: { id?: number; is_bot?: boolean; username?: string }; chat?: { id?: number; type?: string }; text?: string };
  callback_query?: { id: string; from?: { id?: number; is_bot?: boolean }; message?: { message_id?: number; chat?: { id?: number; type?: string }; text?: string }; data?: string };
}
/** What the bot needs from Telegram (a port, so the tests drive it with a fake). */
export interface TraderBotApi {
  getMe(): Promise<{ id: number; username: string | null }>;
  getUpdates(offset: number, timeoutSeconds: number): Promise<BotUpdate[]>;
  sendMessage(chatId: number, text: string, buttons?: InlineButton[]): Promise<number>;
  editMessageText(chatId: number, messageId: number, text: string): Promise<void>;
  answerCallbackQuery(id: string, text: string): Promise<void>;
}
/** The Bot API over HTTPS, five methods only. Redirects refused; bodies read bounded; every call has a timeout. */
export function createTraderBotApi(o: { token: string; fetch?: typeof fetch }): TraderBotApi {
  if (!TOKEN.test(o.token)) throw new Error("the trader bot token has an unexpected shape");
  const doFetch = o.fetch ?? fetch;
  async function call<T>(method: "getMe" | "getUpdates" | "sendMessage" | "editMessageText" | "answerCallbackQuery", params: Record<string, unknown>, timeoutMs: number): Promise<T> {
    let res: Response;
    try { res = await doFetch(`${HOST}/bot${o.token}/${method}`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json" }, body: JSON.stringify(params), redirect: "error", signal: AbortSignal.timeout(timeoutMs) }); }
    catch { throw new BotCallError(method, 0); } // network, timeout or refused redirect: no cause kept (it could carry the URL)
    const b = await readBoundedText(res, 2_000_000); if (!b.ok) throw new BotCallError(method, res.status);
    let j: { ok?: unknown; result?: unknown; error_code?: unknown };
    try { j = JSON.parse(b.text) as typeof j; } catch { throw new BotCallError(method, res.status); }
    if (j.ok !== true) throw new BotCallError(method, typeof j.error_code === "number" ? j.error_code : res.status);
    return j.result as T;
  }
  const markup = (buttons?: InlineButton[]) => (buttons && buttons.length > 0 ? { reply_markup: { inline_keyboard: [buttons] } } : {});
  return {
    getMe: async () => { const r = await call<{ id?: unknown; is_bot?: unknown; username?: unknown }>("getMe", {}, 15_000); if (typeof r?.id !== "number" || r.is_bot !== true) throw new BotCallError("getMe", 0); return { id: r.id, username: typeof r.username === "string" && /^[A-Za-z0-9_]{1,64}$/.test(r.username) ? r.username : null }; },
    getUpdates: async (offset, timeoutSeconds) => { const r = await call<unknown>("getUpdates", { offset, timeout: timeoutSeconds, allowed_updates: ["message", "callback_query"] }, (timeoutSeconds + 15) * 1000); return Array.isArray(r) ? (r as BotUpdate[]) : []; },
    sendMessage: async (chatId, text, buttons) => { const r = await call<{ message_id?: unknown }>("sendMessage", { chat_id: chatId, text, disable_web_page_preview: true, ...markup(buttons) }, 15_000); if (typeof r?.message_id !== "number") throw new BotCallError("sendMessage", 0); return r.message_id; },
    editMessageText: async (chatId, messageId, text) => { await call("editMessageText", { chat_id: chatId, message_id: messageId, text, disable_web_page_preview: true }, 15_000); },
    answerCallbackQuery: async (id, text) => { await call("answerCallbackQuery", { callback_query_id: id, text: text.slice(0, 190) }, 15_000); },
  };
}

export interface TraderBotDeps {
  db: Db;
  api: TraderBotApi;
  /** the SAME inbox link redemption as the app (redeemLink) and the SAME paper execution request (execute) */
  ops: { redeemLink(userId: string, o: { token: string; action: typeof ACTION_APPROVE | typeof ACTION_REJECT; reason?: string }): Promise<InboxActResult>; execute(userId: string, o: { decisionId: string; idempotencyKey: string }): Promise<{ status: string; reasons?: string[] }> };
  now?: () => Date;
  log?: (event: string, fields: Record<string, unknown>) => void;
}
export interface PollReport { updates: number; linked: number; invalidCodes: number; approved: number; rejected: number; refused: number; ignored: number }
export interface DeliverReport { links: number; signalsSent: number; signalsFailed: number; resultsSent: number; resultsFailed: number }

const CODE_IN_TEXT = /\bTW-?[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}\b/i;
const CALLBACK = /^(ap|rj):(tl1_[A-Za-z0-9_-]{43})$/;
export const REJECT_REASON = "Rejected from the trader's linked Telegram chat";
const MAX_SIGNAL_ATTEMPTS = 3;
const REFUSAL_TEXT: Record<string, string> = {
  MALFORMED: "This button is not valid.", NOT_FOUND: "This signal is not yours or no longer exists.", ALREADY_USED: "This signal was already answered.", EXPIRED: "This signal has expired.",
  VERSION_CHANGED: "This signal changed since it was sent (size, stop, targets or expiry). Open TWINS to see the current one.", ALREADY_ACTIONED: "This signal was already answered.", STALE_VIEW: "This signal changed. Open TWINS.",
  APPROVAL_REFUSED: "TWINS refused it on re-checking",
};
const HELP_UNLINKED = "This is the TWINS signals bot. To receive your signals here: open TWINS, go to Capital & Risk, choose \"Link Telegram\" and send the code shown there to this chat. Nothing here can place a real order.";
const HELP_LINKED = "You are linked to your TWINS account. Your signals arrive here with Approve and Reject buttons, and your paper results follow. Send /stop to unlink. Paper only.";

function money(v: string): string { const n = Number(v); return Number.isFinite(n) ? `${n < 0 ? "-" : n > 0 ? "+" : ""}₹${Math.abs(n).toFixed(2)}` : v; }
const ist = (iso: string | Date): string => new Date(new Date(iso).getTime() + 330 * 60_000).toISOString().replace("T", " ").slice(0, 16) + " IST";

export function createTraderBot(d: TraderBotDeps) {
  const now = d.now ?? (() => new Date()), log = d.log ?? (() => undefined);
  let offset = 0;
  const failures = new Map<number, { n: number; until: number }>();
  const safeSend = async (chatId: number, text: string): Promise<void> => { try { await d.api.sendMessage(chatId, text); } catch (e) { log("trader_bot.send_failed", { code: e instanceof BotCallError ? e.code : 0 }); } };

  async function onMessage(u: NonNullable<BotUpdate["message"]>, r: PollReport): Promise<void> {
    const chat = u.chat?.id, from = u.from?.id, text = (u.text ?? "").trim();
    if (typeof chat !== "number" || typeof from !== "number" || u.from?.is_bot || u.chat?.type !== "private" || chat !== from) { r.ignored++; return; } // private chats with a person only
    const code = CODE_IN_TEXT.exec(text)?.[0];
    if (code) {
      const f = failures.get(chat), t = now().getTime();
      if (f && f.until > t) { r.ignored++; return; }
      const out = await redeemTelegramLinkCode(d.db, { code, chatId: chat, telegramUserId: from, username: u.from?.username ?? null });
      if (out.status === "LINKED") { failures.delete(chat); r.linked++; log("trader_bot.linked", { linkId: out.linkId }); await safeSend(chat, `Linked to your TWINS account. ${HELP_LINKED}`); return; }
      r.invalidCodes++; const n = (f && f.until <= t && f.n >= 5 ? 0 : f?.n ?? 0) + 1; failures.set(chat, { n, until: n >= 5 ? t + 3_600_000 : 0 });
      await safeSend(chat, n >= 5 ? "Too many wrong codes. Try again in an hour with a new code from TWINS." : "That code is not valid or has expired. Get a new one in TWINS (Capital & Risk, \"Link Telegram\"); a code works once, for 10 minutes.");
      return;
    }
    const link = await telegramLinkForChat(d.db, chat, from);
    if (/^\/stop\b/i.test(text)) {
      if (link && await revokeTelegramLink(d.db, link.userId, "CHAT_STOPPED")) { log("trader_bot.unlinked", { linkId: link.linkId }); await safeSend(chat, "Unlinked. You will receive nothing more here. You can link again from TWINS at any time."); }
      else await safeSend(chat, HELP_UNLINKED);
      return;
    }
    await safeSend(chat, link ? HELP_LINKED : HELP_UNLINKED);
  }

  async function onCallback(q: NonNullable<BotUpdate["callback_query"]>, r: PollReport): Promise<void> {
    const chat = q.message?.chat?.id, from = q.from?.id, mid = q.message?.message_id, m = CALLBACK.exec(q.data ?? "");
    const answer = async (t: string) => { try { await d.api.answerCallbackQuery(q.id, t); } catch (e) { log("trader_bot.answer_failed", { code: e instanceof BotCallError ? e.code : 0 }); } };
    if (typeof chat !== "number" || typeof from !== "number" || q.from?.is_bot || q.message?.chat?.type !== "private" || !m) { r.ignored++; await answer("This button is not valid."); return; }
    const link = await telegramLinkForChat(d.db, chat, from);
    if (!link) { r.refused++; await answer("This chat is not linked to a TWINS account."); return; }
    const action = m[1] === "ap" ? ACTION_APPROVE : ACTION_REJECT;
    const out = await d.ops.redeemLink(link.userId, { token: m[2]!, action, ...(action === ACTION_REJECT ? { reason: REJECT_REASON } : {}) });
    let verdict: string;
    if (!out.ok) {
      r.refused++; verdict = `Not recorded. ${REFUSAL_TEXT[out.refusal] ?? "TWINS refused it."}${out.refusal === "APPROVAL_REFUSED" && out.approvalCode ? ` (${out.approvalCode.toLowerCase().replaceAll("_", " ")}).` : ""}`;
    } else if (out.status === "REJECTED") { r.rejected++; verdict = "Rejected. Nothing will be traded for this signal."; }
    else {
      r.approved++;
      const ex = await d.ops.execute(link.userId, { decisionId: out.decisionId, idempotencyKey: `telegram-exec-${out.decisionId}` }).catch(() => ({ status: "REFUSED", reasons: ["error"] }));
      verdict = ex.status === "REFUSED" ? `Approved, but the paper order was refused on re-checking (${(ex.reasons?.[0] ?? "refused").slice(0, 80)}). Open TWINS for details.` : `Approved and paper order placed (${ex.status.toLowerCase().replaceAll("_", " ")}). Simulated: nothing reached a broker.`;
    }
    log("trader_bot.action", { linkId: link.linkId, action, ok: out.ok, ...(out.ok ? {} : { refusal: out.refusal }) });
    await answer(verdict);
    if (typeof mid === "number") { try { await d.api.editMessageText(chat, mid, `${(q.message?.text ?? "").slice(0, 3500)}\n\n${verdict}`); } catch (e) { log("trader_bot.edit_failed", { code: e instanceof BotCallError ? e.code : 0 }); } }
  }

  /** One getUpdates call and its updates. A failing update is logged by class and skipped; the offset always moves past it, so it is never retried in a loop. */
  async function pollOnce(timeoutSeconds = 0): Promise<PollReport> {
    const r: PollReport = { updates: 0, linked: 0, invalidCodes: 0, approved: 0, rejected: 0, refused: 0, ignored: 0 };
    const ups = await d.api.getUpdates(offset, timeoutSeconds);
    for (const u of ups) {
      if (typeof u.update_id !== "number") continue;
      offset = Math.max(offset, u.update_id + 1); r.updates++;
      try { if (u.callback_query) await onCallback(u.callback_query, r); else if (u.message) await onMessage(u.message, r); else r.ignored++; }
      catch (e) { log("trader_bot.update_failed", { error: e instanceof Error ? e.name : "error" }); }
    }
    return r;
  }

  const signalText = async (i: InboxItem): Promise<string> => {
    const card = i.card as { title?: string; lines?: string[]; candidateId?: string; validUntil?: string };
    let strength = "";
    if (typeof card.candidateId === "string") { const c = await getConfidenceAssessment(d.db, card.candidateId, CONFIDENCE_MODEL_VERSION).catch(() => null); if (c) strength = `Signal strength ${c.score} of 100 (a strength, not a probability of profit).`; }
    return [`TWINS signal: ${card.title ?? i.title}`, ...(card.lines ?? []).filter((l) => l.trim().length > 0), strength, `Valid until ${ist(i.expiresAt)}.`, "Approve re-checks your risk limits, then places a PAPER order (simulated; nothing reaches a broker)."].filter(Boolean).join("\n").slice(0, 3800);
  };

  /** One outbound pass: for each linked trader, their unsent signals, then their new paper results. */
  async function deliverOnce(scope?: { users?: readonly string[] }): Promise<DeliverReport> {
    const r: DeliverReport = { links: 0, signalsSent: 0, signalsFailed: 0, resultsSent: 0, resultsFailed: 0 };
    for (const l of (await activeTelegramLinks(d.db)).filter((x) => !scope?.users || scope.users.includes(x.userId))) {
      r.links++;
      try {
        for (const i of await listInbox(d.db, l.userId, { limit: 20, open: true })) {
          if (new Date(i.createdAt).getTime() < l.linkedAt.getTime() || new Date(i.expiresAt).getTime() <= now().getTime()) continue;
          const tg = i.deliveries.filter((x) => x.channel === "TELEGRAM_BOT");
          if (tg.some((x) => x.outcome === "SENT") || tg.length >= MAX_SIGNAL_ATTEMPTS) continue;
          const t = issueLinkToken(), expiresAt = new Date(Math.min(new Date(i.expiresAt).getTime(), now().getTime() + 7 * 86_400_000 - 60_000));
          if (!(await addApprovalLink(d.db, l.userId, i.id, { hash: t.hash, channel: "TELEGRAM_BOT", expiresAt }))) continue;
          const attempt = tg.length + 1;
          try {
            const mid = await d.api.sendMessage(l.chatId, await signalText(i), [{ text: "Approve and paper-trade", callback_data: `ap:${t.token}` }, { text: "Reject", callback_data: `rj:${t.token}` }]);
            await recordInboxDelivery(d.db, l.userId, i.id, { channel: "TELEGRAM_BOT", attempt, outcome: "SENT", providerRef: `telegram:${mid}` }); r.signalsSent++;
          } catch (e) {
            await recordInboxDelivery(d.db, l.userId, i.id, { channel: "TELEGRAM_BOT", attempt, outcome: "FAILED", errorCode: e instanceof BotCallError ? `TELEGRAM_${e.code === 0 ? "NETWORK" : e.code}` : "ADAPTER_ERROR" }); r.signalsFailed++;
          }
        }
        const sent = await telegramMessageKeys(d.db, l.userId, l.linkId);
        for (const p of await listPaperPositions(d.db, l.userId, { limit: 50 })) {
          if (p.openedAt.getTime() < l.linkedAt.getTime()) continue;
          const name = p.instrument.slice(0, 60), msgs: Array<{ kind: "POSITION_OPENED" | "POSITION_CLOSED"; key: string; text: string }> = [];
          if (!sent.has(`position-opened:${p.id}`)) msgs.push({ kind: "POSITION_OPENED", key: `position-opened:${p.id}`, text: `Paper position opened: ${p.side === "BUY" ? "bought" : "sold"} ${Number(p.initialQuantity)} ${name} at ${Number(p.avgEntryPrice).toFixed(2)}, stop ${Number(p.initialStop).toFixed(2)}${p.targets.length ? `, targets ${p.targets.map((x) => Number(x).toFixed(2)).join(", ")}` : ""}. Simulated.` });
          if (p.status === "CLOSED" && !sent.has(`position-closed:${p.id}`)) msgs.push({ kind: "POSITION_CLOSED", key: `position-closed:${p.id}`, text: `Paper position closed: ${name}${p.exitReason ? ` (${p.exitReason.toLowerCase().replaceAll("_", " ")})` : ""}. Realised result ${money(String(Number(p.realizedPnl) - Number(p.realizedCosts)))} after costs of ₹${Number(p.realizedCosts).toFixed(2)}. Simulated.` });
          for (const m of msgs) {
            try { const mid = await d.api.sendMessage(l.chatId, m.text); await recordTelegramMessage(d.db, l.userId, { linkId: l.linkId, kind: m.kind, dedupeKey: m.key, positionId: p.id, outcome: "SENT", telegramMessageId: mid }); r.resultsSent++; }
            catch (e) { await recordTelegramMessage(d.db, l.userId, { linkId: l.linkId, kind: m.kind, dedupeKey: m.key, positionId: p.id, outcome: "FAILED", errorCode: e instanceof BotCallError ? `TELEGRAM_${e.code === 0 ? "NETWORK" : e.code}` : "ADAPTER_ERROR" }); r.resultsFailed++; }
          }
        }
      } catch (e) { log("trader_bot.deliver_failed", { linkId: l.linkId, error: e instanceof Error ? e.name : "error" }); }
    }
    return r;
  }
  return { pollOnce, deliverOnce, offset: () => offset };
}

/** The loop the API runs while the bot is on: a long poll (up to 20 s), and an outbound pass every 20 s. Stops at close; a failing call waits 15 s before the next one. */
export function startTraderBot(d: TraderBotDeps & { pollSeconds?: number; deliverEveryMs?: number }): { stop(): Promise<void> } {
  const log = d.log ?? (() => undefined), bot = createTraderBot(d);
  let stopping = false, lastDeliver = 0;
  const pause = (ms: number) => new Promise<void>((res) => { const t = setTimeout(res, ms); t.unref?.(); });
  const loop = (async () => {
    log("trader_bot.started", { version: TRADER_BOT_VERSION });
    while (!stopping) {
      try {
        const p = await bot.pollOnce(d.pollSeconds ?? 20);
        if (p.updates > 0) log("trader_bot.poll", { ...p });
        if (Date.now() - lastDeliver >= (d.deliverEveryMs ?? 20_000)) { lastDeliver = Date.now(); const o = await bot.deliverOnce(); if (o.signalsSent + o.signalsFailed + o.resultsSent + o.resultsFailed > 0) log("trader_bot.deliver", { ...o }); }
      } catch (e) { log("trader_bot.error", { method: e instanceof BotCallError ? e.method : "internal", code: e instanceof BotCallError ? e.code : 0 }); if (!stopping) await pause(15_000); }
    }
  })();
  return { stop: async () => { stopping = true; await Promise.race([loop, pause(25_000)]); } };
}
