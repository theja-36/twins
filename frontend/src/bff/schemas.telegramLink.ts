/**
 * Phase 10 step 43 (migration 0101): STRICT relay schemas for the trader's own Telegram link, built from the real routes (proved by tests/integration/auth/telegramLinkApi.test.ts).
 * The chat id is never part of any response; undeclared fields are stripped. Both writes take an EMPTY body: who is asking is the session, never a field.
 */
import { z } from "zod";

const txt = (n = 400) => z.string().max(n), ts = z.string().max(40);
const Bot = z.object({ enabled: z.boolean(), username: z.string().regex(/^[A-Za-z0-9_]{1,64}$/).nullable() });
export const TelegramLinkRelay = z.object({ version: z.literal("trader-telegram-v1"), bot: Bot, link: z.object({ username: z.string().regex(/^[A-Za-z0-9_]{1,64}$/).nullable(), linkedAt: ts }).nullable(), notes: z.array(txt(400)).max(10) });
export const TelegramLinkCodeBody = z.strictObject({});
export const TelegramLinkCodeRelay = z.object({ code: z.string().regex(/^TW-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/), expiresAt: ts, bot: Bot });
export const TelegramUnlinkBody = z.strictObject({});
export const TelegramUnlinkRelay = z.object({ unlinked: z.boolean() });
export type TelegramLinkT = z.infer<typeof TelegramLinkRelay>; export type TelegramLinkCodeT = z.infer<typeof TelegramLinkCodeRelay>; export type TelegramUnlinkT = z.infer<typeof TelegramUnlinkRelay>;
export const TELEGRAM_LINK_RELAY_SCHEMAS = { "trader.telegram.get": TelegramLinkRelay } as const;
export const TELEGRAM_LINK_WRITE_BODIES = { "trader.telegram.linkCode": TelegramLinkCodeBody, "trader.telegram.unlink": TelegramUnlinkBody } as const;
export const TELEGRAM_LINK_WRITE_RESPONSES = { "trader.telegram.linkCode": TelegramLinkCodeRelay, "trader.telegram.unlink": TelegramUnlinkRelay } as const;
