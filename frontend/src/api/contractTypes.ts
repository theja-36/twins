/** D22 contract-choice types, derived from the strict relay schemas (type-only: no schema code reaches the browser bundle). */
import type { z } from "zod";
import type { ChooseContractBody, ContractChoicesRelay, ContractChosenRelay } from "@/bff/schemas.contract";

export type ContractChoicesT = z.infer<typeof ContractChoicesRelay>;
export type ContractChosenT = z.infer<typeof ContractChosenRelay>;
export type ChooseContractBodyT = z.infer<typeof ChooseContractBody>;
