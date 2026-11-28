/** Types of the capital and risk relay responses, derived from the strict relay schemas (type-only: no schema code reaches the browser bundle). */
import type { z } from "zod";
import type { CapitalProfileRelay, CapitalSetBody, PolicySetBody, RiskControlsRelay, RiskPolicyRelay, RiskStressRelay, SettingSavedRelay } from "@/bff/schemas.capital";

export type CapitalProfileResponse = z.infer<typeof CapitalProfileRelay>;
export type CapitalProfileT = CapitalProfileResponse["versions"][number];
export type RiskPolicyResponse = z.infer<typeof RiskPolicyRelay>;
export type RiskPolicyT = NonNullable<RiskPolicyResponse["policy"]>;
export type RiskControlsResponse = z.infer<typeof RiskControlsRelay>;
export type RiskStressResponse = z.infer<typeof RiskStressRelay>;
export type RiskControlT = RiskControlsResponse["controls"][number];
export type RiskCeilingsT = RiskPolicyResponse["ceilings"];
export type CapitalSetBodyT = z.infer<typeof CapitalSetBody>;
export type PolicySetBodyT = z.infer<typeof PolicySetBody>;
export type SettingSavedT = z.infer<typeof SettingSavedRelay>;
