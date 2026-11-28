/**
 * PHASE 10 STEP 43 on REAL PostgreSQL (migration 0101), the real paper pipeline, with a FAKE Telegram (no network): the trader bot as the API runs it.
 *  - linking: a one-time code from the trader's session (only its hash stored, at most 5 open, used once) binds a PRIVATE chat and its Telegram user; a group chat, a wrong, used or expired code
 *    binds nothing; after 5 wrong codes the chat is ignored; relinking revokes the old link; the link rows are guarded and invisible to another trader;
 *  - signals: an open approval request created after the link is sent ONCE with Approve / Reject buttons carrying one single-use link token, recorded as a TELEGRAM_BOT delivery;
 *  - a button press from the linked chat and user approves through the SAME inbox redemption and approval service, then the SAME paper execution request opens the position; from any other chat
 *    or user nothing happens; a replay is ALREADY_USED; a rejection is recorded with its reason;
 *  - results: the position's opening and closing are reported once each;
 *  - /stop unlinks: nothing more is sent.
 * Synthetic fixtures; no message leaves this machine.
 */
import { afterAll, describe, expect, it } from "vitest";
import { getApproval, getCandidate, hashTelegramLinkCode, issueTelegramLinkCode, newTelegramLinkCode, redeemTelegramLinkCode, revokeTelegramLink, telegramLinkOf } from "../../../packages/database/src/index";
import { approvalNotification, approveDecision, buildApprovalCard, dispatchApprovalNotifications, rejectDecision } from "../../../packages/decision/src/index";
import { monitorPositions, requestPaperExecution } from "../../../packages/execution/src/index";
import { createInboxOps } from "../../../apps/api/src/inboxOps";
import { createTraderBot, REJECT_REASON, type BotUpdate, type InlineButton, type TraderBotApi } from "../../../apps/api/src/traderBot";
import { closeClients, db, evalDeps, execDeps, finish, getDecision, getPositionForDecision, NOW, ownerShared, pipeline, px, session, type Pipe } from "../support/tradingPipeline";

afterAll(async () => { await closeClients(); });
const approve = (u: string, o: { decisionId: string; idempotencyKey: string; reason?: string }) => approveDecision(evalDeps(), { userId: u, ...o });
const reject = (u: string, o: { decisionId: string; idempotencyKey: string; reason?: string }) => rejectDecision(evalDeps(), { userId: u, ...o });
const inbox = createInboxOps(db, approve, reject, () => NOW);
const ops = { redeemLink: inbox.redeemLink, execute: (u: string, o: { decisionId: string; idempotencyKey: string }) => { px.current = { price: 100, asOf: NOW.toISOString() }; return requestPaperExecution(execDeps(), { userId: u, decisionId: o.decisionId, mode: "PAPER", idempotencyKey: o.idempotencyKey }); } };
const q = async <T = Record<string, unknown>>(s: string, p: unknown[] = []): Promise<T[]> => (await (await ownerShared()).query(s, p)).rows as T[];

/** A fake Telegram: queued updates in, every call recorded. */
function fakeTelegram() {
  const queue: BotUpdate[] = [], sent: Array<{ chatId: number; text: string; buttons?: InlineButton[] }> = [], answers: string[] = [], edits: Array<{ chatId: number; messageId: number; text: string }> = [];
  let next = 1000, mid = 500;
  const api: TraderBotApi = {
    getMe: async () => ({ id: 1, username: "twins_test_bot" }),
    getUpdates: async (offset) => queue.filter((u) => u.update_id >= offset),
    sendMessage: async (chatId, text, buttons) => { sent.push({ chatId, text, ...(buttons ? { buttons } : {}) }); return ++mid; },
    editMessageText: async (chatId, messageId, text) => { edits.push({ chatId, messageId, text }); },
    answerCallbackQuery: async (_id, text) => { answers.push(text); },
  };
  const msg = (chat: number, from: number, text: string, type = "private") => queue.push({ update_id: next++, message: { message_id: 1, from: { id: from, is_bot: false, username: `u${from}` }, chat: { id: chat, type }, text } });
  const press = (chat: number, from: number, data: string, text = "card") => queue.push({ update_id: next++, callback_query: { id: `cb${next}`, from: { id: from, is_bot: false }, message: { message_id: 77, chat: { id: chat, type: "private" }, text }, data } });
  return { api, sent, answers, edits, msg, press };
}
const chatOf = () => 700_000_000 + Math.floor(Math.random() * 100_000_000);
async function linked(p: Pipe) {
  const tg = fakeTelegram(), bot = createTraderBot({ db: db as never, api: tg.api, ops }), chat = chatOf();
  const c = await issueTelegramLinkCode(db, p.userId); if (c === "TOO_MANY") throw new Error("codes");
  tg.msg(chat, chat, `/start ${c.code}`); expect(await bot.pollOnce()).toMatchObject({ linked: 1 });
  return { tg, bot, chat };
}
async function requestFor(p: Pipe) {
  const d = (await getDecision(db, p.userId, p.decisionId))!, c = (await getCandidate(db, d.candidateId))!;
  const n = approvalNotification(d, buildApprovalCard(d, { underlying: c.underlying, side: c.side, entryLow: c.entryLow, entryHigh: c.entryHigh, stopLoss: c.stopLoss, targets: c.targets }));
  expect(await dispatchApprovalNotifications({ db, now: () => new Date() }, [n])).toMatchObject({ created: 1 });
}

describe("the trader Telegram bot (0101)", () => {
  it("linking: a one-time code binds a private chat and its user, once; group chats, wrong, used and expired codes bind nothing; 5 wrong codes silence a chat; relinking revokes", async () => {
    const p = await pipeline(), tg = fakeTelegram(), bot = createTraderBot({ db: db as never, api: tg.api, ops }), chat = chatOf();
    const c = await issueTelegramLinkCode(db, p.userId); if (c === "TOO_MANY") throw new Error("codes");
    expect(c.code).toMatch(/^TW-[23456789A-HJKMNP-Z]{8}$/);
    expect(await q("select count(*)::int as n from trader_telegram_link_codes where code_hash = $1 and user_id = $2", [hashTelegramLinkCode(c.code), p.userId])).toEqual([{ n: 1 }]); // only the hash is stored
    expect(JSON.stringify(await q("select * from trader_telegram_link_codes where user_id = $1", [p.userId]))).not.toContain(c.code.slice(3));
    tg.msg(-100123, chat, `/start ${c.code}`, "group"); tg.msg(chat + 1, chat, `/start ${c.code}`); // a group, and a private chat whose id is not its sender's
    expect(await bot.pollOnce()).toMatchObject({ updates: 2, linked: 0, ignored: 2 });
    tg.msg(chat, chat, "/start TW-ZZZZZZZZ"); expect(await bot.pollOnce()).toMatchObject({ invalidCodes: 1 }); expect(tg.sent.at(-1)!.text).toMatch(/not valid or has expired/);
    tg.msg(chat, chat, `/start ${c.code.toLowerCase().replace("-", "")}`); // case and the dash forgiven
    expect(await bot.pollOnce()).toMatchObject({ linked: 1 }); expect(tg.sent.at(-1)!.text).toMatch(/^Linked to your TWINS account/);
    expect(await telegramLinkOf(db, p.userId)).toMatchObject({ username: `u${chat}` });
    expect(await redeemTelegramLinkCode(db, { code: c.code, chatId: chat, telegramUserId: chat, username: null })).toEqual({ status: "INVALID" }); // used once
    // relinking from another chat revokes the first link
    const c2 = await issueTelegramLinkCode(db, p.userId); if (c2 === "TOO_MANY") throw new Error("codes"); const chat2 = chatOf();
    tg.msg(chat2, chat2, c2.code); expect(await bot.pollOnce()).toMatchObject({ linked: 1 });
    expect(await q("select revoked_reason from trader_telegram_links where user_id = $1 order by linked_at", [p.userId])).toEqual([{ revoked_reason: "RELINKED" }, { revoked_reason: null }]);
    // an expired code (written directly, 1 second of life) binds nothing
    const a = await ownerShared(), dead = newTelegramLinkCode(); await a.query("insert into trader_telegram_link_codes (user_id, code_hash, expires_at, created_at) values ($1, $2, now() - interval '1 second', now() - interval '2 seconds')", [p.userId, hashTelegramLinkCode(dead)]);
    expect(await redeemTelegramLinkCode(db, { code: dead, chatId: chat, telegramUserId: chat, username: null })).toEqual({ status: "INVALID" });
    // five wrong codes silence the chat for an hour, even for a good code
    const noisy = chatOf(); for (let i = 0; i < 5; i++) tg.msg(noisy, noisy, `TW-ZZZZZ${"23456789"[i]}AB`); expect(await bot.pollOnce()).toMatchObject({ invalidCodes: 5 });
    expect(tg.sent.at(-1)!.text).toMatch(/Too many wrong codes/);
    const c3 = await issueTelegramLinkCode(db, p.userId); if (c3 === "TOO_MANY") throw new Error("codes"); tg.msg(noisy, noisy, c3.code); expect(await bot.pollOnce()).toMatchObject({ linked: 0, ignored: 1 });
  }, 180_000);

  it("the records: at most 5 open codes, guarded rows, invisible to another trader, the audit rows", async () => {
    const p = await pipeline(), other = await pipeline();
    for (let i = 0; i < 5; i++) expect(await issueTelegramLinkCode(db, p.userId)).toMatchObject({ code: expect.any(String) });
    expect(await issueTelegramLinkCode(db, p.userId)).toBe("TOO_MANY");
    const { chat } = await linked(other), a = await ownerShared();
    const link = (await q<{ id: string }>("select id from trader_telegram_links where user_id = $1 and revoked_at is null", [other.userId]))[0]!;
    await expect(a.query("update trader_telegram_links set chat_id = 5 where id = $1", [link.id])).rejects.toThrow(/never change/);
    await expect(a.query("delete from trader_telegram_links where id = $1", [link.id])).rejects.toThrow(/never deleted/);
    await expect(a.query("update trader_telegram_link_codes set used_at = null where user_id = $1 and used_at is not null", [other.userId])).rejects.toThrow(/used once/);
    const asP = await session(p.userId);
    expect((await asP.query("select count(*)::int as n from trader_telegram_links where user_id = $1", [other.userId])).rows).toEqual([{ n: 0 }]); // row-level security
    expect((await asP.query("select count(*)::int as n from trader_telegram_link_codes where user_id = $1", [other.userId])).rows).toEqual([{ n: 0 }]);
    expect((await q<{ event_type: string }>("select event_type from audit_events where actor_id = $1 and event_type like 'telegram_link.%' order by created_at", [other.userId])).map((r) => r.event_type)).toEqual(["telegram_link.code_issued", "telegram_link.linked"]);
    expect(await revokeTelegramLink(db, other.userId, "TRADER_UNLINKED")).toBe(true); expect(await telegramLinkOf(db, other.userId)).toBeNull(); expect(chat).toBeGreaterThan(0);
  }, 180_000);

  it("a signal is sent once with two buttons; Approve from the linked chat approves and paper-trades through the same services; other chats and replays change nothing; results are reported once", async () => {
    const p = await pipeline(); expect(p.decisionId).not.toBe("");
    const { tg, bot, chat } = await linked(p); await requestFor(p);
    expect(await bot.deliverOnce({ users: [p.userId] })).toMatchObject({ signalsSent: 1, signalsFailed: 0 });
    const card = tg.sent.at(-1)!; expect(card.chatId).toBe(chat); expect(card.text).toMatch(/^TWINS signal: /); expect(card.text).toMatch(/Signal strength \d+(\.\d+)? of 100 \(a strength, not a probability of profit\)/); expect(card.text).toMatch(/PAPER order/);
    const [ap, rj] = card.buttons!; expect(ap!.text).toBe("Approve and paper-trade"); expect(rj!.text).toBe("Reject");
    const token = ap!.callback_data.slice(3); expect(rj!.callback_data).toBe(`rj:${token}`); expect(Buffer.byteLength(ap!.callback_data)).toBeLessThanOrEqual(64); // Telegram's limit
    expect(await q("select d.channel, d.outcome from trader_notification_deliveries d join trader_notifications n on n.id = d.notification_id where n.decision_id = $1 order by d.channel", [p.decisionId])).toEqual([{ channel: "IN_APP", outcome: "DELIVERED" }, { channel: "TELEGRAM_BOT", outcome: "SENT" }]);
    expect(await bot.deliverOnce({ users: [p.userId] })).toMatchObject({ signalsSent: 0 }); // once
    // another chat, and the right chat with another Telegram user: nothing happens
    tg.press(chat + 7, chat + 7, ap!.callback_data); tg.press(chat, chat + 1, ap!.callback_data);
    expect(await bot.pollOnce()).toMatchObject({ refused: 2, approved: 0 }); expect(tg.answers.slice(-2)).toEqual(["This chat is not linked to a TWINS account.", "This chat is not linked to a TWINS account."]);
    expect((await getDecision(db, p.userId, p.decisionId))?.workflowState).toBe("PENDING");
    tg.press(chat, chat, ap!.callback_data, card.text);
    expect(await bot.pollOnce()).toMatchObject({ approved: 1 });
    expect(tg.answers.at(-1)).toMatch(/^Approved and paper order placed/); expect(tg.edits.at(-1)).toMatchObject({ chatId: chat, messageId: 77, text: expect.stringMatching(/Approved and paper order placed/) });
    expect((await getDecision(db, p.userId, p.decisionId))?.workflowState).toBe("APPROVED");
    expect(await getApproval(db, p.userId, p.decisionId)).toMatchObject({ action: "APPROVE", approverUserId: p.userId });
    expect(await getPositionForDecision(db, p.userId, p.decisionId)).toMatchObject({ status: "OPEN" });
    tg.press(chat, chat, rj!.callback_data); expect(await bot.pollOnce()).toMatchObject({ refused: 1 }); expect(tg.answers.at(-1)).toMatch(/already answered/); // the token is single-use
    // results: opened once; then the position closes and that is reported once
    expect(await bot.deliverOnce({ users: [p.userId] })).toMatchObject({ resultsSent: 1 }); expect(tg.sent.at(-1)!.text).toMatch(/^Paper position opened: bought \d+ \S+ at 100\.\d{2}, stop 98\.00, targets 104\.00, 108\.00, 112\.00\. Simulated\.$/); // the fill carries the simulated slippage
    expect(await bot.deliverOnce({ users: [p.userId] })).toMatchObject({ resultsSent: 0 });
    px.current = { price: 104.2, asOf: NOW.toISOString() }; await monitorPositions(execDeps(), { users: [p.userId] }); await finish(p);
    expect(await getPositionForDecision(db, p.userId, p.decisionId)).toMatchObject({ status: "CLOSED" });
    expect(await bot.deliverOnce({ users: [p.userId] })).toMatchObject({ resultsSent: 1 }); expect(tg.sent.at(-1)!.text).toMatch(/^Paper position closed: .+ Realised result [+-]?₹\d+\.\d{2} after costs of ₹\d+\.\d{2}\. Simulated\.$/);
    expect(await bot.deliverOnce({ users: [p.userId] })).toMatchObject({ resultsSent: 0 });
  }, 300_000);

  it("Reject from the linked chat records the rejection with its reason; /stop unlinks and nothing more is sent", async () => {
    const p = await pipeline(); const { tg, bot, chat } = await linked(p); await requestFor(p);
    await bot.deliverOnce({ users: [p.userId] }); const rj = tg.sent.at(-1)!.buttons![1]!;
    tg.press(chat, chat, rj.callback_data); expect(await bot.pollOnce()).toMatchObject({ rejected: 1 }); expect(tg.answers.at(-1)).toMatch(/^Rejected/);
    expect((await getDecision(db, p.userId, p.decisionId))?.workflowState).toBe("REJECTED");
    expect(await q("select action, reason from decision_approvals where decision_id = $1", [p.decisionId])).toEqual([{ action: "REJECT", reason: REJECT_REASON }]);
    tg.msg(chat, chat, "/stop"); await bot.pollOnce(); expect(tg.sent.at(-1)!.text).toMatch(/^Unlinked/); expect(await telegramLinkOf(db, p.userId)).toBeNull();
    const before = tg.sent.length; const p2 = await pipeline({ userId: p.userId, accountId: p.accountId }); await requestFor(p2);
    expect(await bot.deliverOnce({ users: [p.userId] })).toMatchObject({ signalsSent: 0 }); expect(tg.sent.length).toBe(before);
  }, 300_000);
});
