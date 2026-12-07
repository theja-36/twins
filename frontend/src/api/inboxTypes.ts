/** Types of the approval inbox relay answers (migration 0086). A plain module (not "use client"), so browser components import types from here, never from the BFF. */
import type { z } from "zod";
import type { InboxItemRelay } from "@/bff/schemas.inbox";

export type InboxItemT = z.infer<typeof InboxItemRelay>;
