# WhatsApp as a signal or news source: investigation (19 November 2026)

Owner directive, part A: "investigate WhatsApp via officially supported APIs". No account, number or Meta app was created and no call was made to Meta. (Updated the same night: the two officially possible paths were then built, see Decisions.) Sources read are listed at the end.

## What the official platform offers

| Question | Answer from Meta's documentation |
|---|---|
| Read a WhatsApp **Channel** (one-to-many broadcast) | No Channels API is documented, for reading or publishing. |
| Read an **existing group** someone else runs (a typical tips group) | Not offered. The Groups API manages groups the business itself creates; participants join by an invite link the business sends. |
| Groups API limits | Official Business Account required; at most **8 participants** per group; up to 10,000 groups per number; one Cloud API business per group; text, media and templates only; priced per message; not available on WhatsApp Business app numbers. |
| Message **history** (years of past signals) | Not offered. Messages arrive only as they happen, through the `messages` webhook. |
| One-to-one messages to a business number | Supported: the Cloud API delivers each inbound message to a webhook. |

## Decisions

| Option | Decision | Why |
|---|---|---|
| Unofficial libraries that drive WhatsApp Web (e.g. Baileys, whatsapp-web.js) to read groups or channels | **REJECT** | They are not official, they breach WhatsApp's terms, and the numbers using them get banned. The directive allows only officially supported access. |
| Groups API to follow signal groups | **REJECT** | It cannot join or read a group TWINS did not create; 8 participants; no history. |
| Historical learning from WhatsApp | **IMPLEMENTED AND VERIFIED LOCALLY** (with a synthetic export) | The owner's own chat export ("Export chat", without media) is converted IN THE BROWSER into the structured signal-history format (`frontend/src/lib/whatsappExport.ts`): Android and iOS line formats, the date order and time zone chosen by the reader (never guessed), sender names and numbers removed before upload, media/deleted/system lines counted. It then goes through the same reconstruction, replay and learning as a Telegram history. Unit tests and a browser test prove no name or number is sent. No real export has been imported. |
| A provider who **agrees** to forward signals to a TWINS business number (Cloud API inbound webhook, one-to-one) | **IMPLEMENTED BUT REAL PROVIDER NOT CONNECTED** | Integration Hub provider `whatsapp-cloud` (`apps/api/src/integrations/adapters/whatsapp.ts`): credentials (system-user token, app secret, verify token) stored encrypted like every hub secret; connection test against Meta's Graph API for the phone number id; fixed error codes; webhook handshake, `X-Hub-Signature-256` verification of the raw body and normalisation of text messages with the sender kept only as a hash. Unit tests with Meta's documented payloads. **No webhook route is exposed**: receiving needs a public HTTPS endpoint registered with Meta (BLOCKED: owner's Meta business account, app, number and a public endpoint). |

## What would unblock it (owner actions, in order)

1. Decide whether WhatsApp is wanted at all, given that only forwarded messages (live) or the owner's own exports (history) are possible.
2. For exports: export a chat you own (Without media) and import it in Telegram intelligence, file type "WhatsApp chat export".
3. For live forwarding: register a Meta business account, app and number; provide a public HTTPS endpoint for the webhook. Not possible on a loopback-only instance.

## Sources

- [Groups API overview](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups/)
- [Groups messaging](https://developers.facebook.com/documentation/business-messaging/whatsapp/groups/groups-messaging/)
- [Group message webhook reference](https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/group/)
- [Developer community thread on the 8-participant cap](https://developers.facebook.com/community/threads/1084199161066371/) (community post, consistent with the overview page)
