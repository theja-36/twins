/**
 * Phase 9 step 19 (TG-06): the capture client's `replyTo` through the API's strict ingest validation. Synthetic bodies only.
 */
import { describe, expect, it } from "vitest";
import { validateIngestBody } from "../../../apps/api/src/internalIngestValidation";

const body = (replyTo: unknown, id = 50) => ({ schemaVersion: 1, captureMethod: "api_live", event: "message", chat: { id: -1001234567890, type: "channel" }, clientObservedAt: new Date().toISOString(), messages: [{ id, date: Math.floor(Date.now() / 1000) - 60, text: "Cancel this call", ...(replyTo === undefined ? {} : { replyTo }) }] });

describe("replyTo (TG-06)", () => {
  it("keeps the server id of an earlier message of the same chat", () => {
    const ok = validateIngestBody(body({ messageId: 49 }), Date.now()); expect(ok.ok).toBe(true);
    if (ok.ok) expect(ok.value.messages[0]?.replyTo).toEqual({ messageId: 49 });
    const none = validateIngestBody(body(undefined), Date.now()); expect(none.ok && none.value.messages[0]?.replyTo).toBeUndefined();
  });
  it.each([[{ messageId: 0 }], [{ messageId: -3 }], [{ messageId: 1.5 }], [{ messageId: "49" }], [{ messageId: 50 }], [{ messageId: 60 }], [{ messageId: 49, chatId: -100 }], [49], [null]])("refuses %j", (bad) => {
    expect(validateIngestBody(body(bad), Date.now()).ok).toBe(false);
  });
});
