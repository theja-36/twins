/**
 * D22 "you pick it": STRICT relay schemas for choosing an option contract for a scanner candidate on an index. The browser sends the contract and the person's own premium levels;
 * it cannot name a user, a side, a quantity or a price source. The server decides which contracts are offered and checks every rule again.
 */
import { z } from "zod";

const id = z.string().max(64), ts = z.string().max(40), ymd = z.string().regex(/^\d{4}-\d{2}-\d{2}$/), price = z.number().positive().finite();
export const QuotedContract = z.object({ exchange: z.string().max(10), underlying: z.string().max(30), expiry: ymd, strike: price, optionType: z.enum(["CE", "PE"]), premium: price.nullable(), bid: price.nullable(), ask: price.nullable(), asOf: ts });
export const ContractChoicesRelay = z.object({ candidateId: id, underlying: z.string().max(30), setupSide: z.enum(["BUY", "SELL"]), optionType: z.enum(["CE", "PE"]), available: z.boolean(), reason: z.string().max(60).nullable(), quotesAsOf: ts.nullable(), contracts: z.array(QuotedContract).max(200), note: z.string().max(400) });
export const ChooseContractBody = z.object({ expiry: ymd, strike: price, optionType: z.enum(["CE", "PE"]), entry: price, stopLoss: price, targets: z.array(price).min(1).max(3) }).strict();
export const ContractChosenRelay = z.object({ candidateId: id, parentCandidateId: id, contract: z.object({ expiry: ymd, strike: price, optionType: z.enum(["CE", "PE"]) }), levels: z.object({ entry: price, stopLoss: price, targets: z.array(price).max(3), basis: z.literal("premium") }), note: z.string().max(400) });
export const CONTRACT_RELAY_SCHEMAS = { "opportunities.contractChoices": ContractChoicesRelay } as const;
export const CONTRACT_WRITE_BODIES = { "opportunities.chooseContract": ChooseContractBody } as const;
export const CONTRACT_WRITE_RESPONSES = { "opportunities.chooseContract": ContractChosenRelay } as const;
