/** D27/D28 trader-management and signals types, derived from the strict relay schemas (type-only: no schema code reaches the browser bundle). */
import type { z } from "zod";
import type { AdminDistributionsRelay, AdminTraderPolicyRelay, AdminTradersRelay, OwnTraderPolicyRelay, TraderActiveRelay, TraderPolicyBody, TraderPolicySetRelay, TraderSignalsRelay } from "@/bff/schemas.traders";

export type AdminTradersT = z.infer<typeof AdminTradersRelay>;
export type AdminTraderPolicyT = z.infer<typeof AdminTraderPolicyRelay>;
export type AdminDistributionsT = z.infer<typeof AdminDistributionsRelay>;
export type OwnTraderPolicyT = z.infer<typeof OwnTraderPolicyRelay>;
export type TraderSignalsT = z.infer<typeof TraderSignalsRelay>;
export type TraderPolicyBodyT = z.infer<typeof TraderPolicyBody>;
export type TraderActiveT = z.infer<typeof TraderActiveRelay>;
export type TraderPolicySetT = z.infer<typeof TraderPolicySetRelay>;
export type TraderSignalT = TraderSignalsT["signals"][number];
export type { TraderGroupT, InvitationT, AdministratorT, AccountRequestT, DeliveryT, RequestDecidedT, AccessCodeIssuedT, AdministratorInvitedT, TraderActivityT, TraderCreatedT, TraderPortfolioT } from "@/bff/schemas.traders";
export type { AccountProfileT, Capabilities } from "@/bff/schemas.onboarding";
