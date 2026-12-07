import { OPERATIONS } from "./catalogue.js";

/**
 * The TYPED module interface (protocol "twins-module/1"). TWINS never hands a module a command line, a path, a URL or a credential: it chooses one of the module's DECLARED operations, validates the typed input,
 * encodes it as plain numeric lines on stdin, and validates every output line back into numbers. Anything else the module prints is a protocol violation and the result is rejected.
 */
export class ModuleInputError extends Error { constructor(readonly code: string, message: string) { super(message); this.name = "ModuleInputError"; } }
export interface SeriesInput { period: number; values: number[] }

export function validateOperationInput(operation: string, allowed: readonly string[], input: unknown): SeriesInput {
  const spec = OPERATIONS[operation];
  if (!spec || !allowed.includes(operation)) throw new ModuleInputError("OPERATION_NOT_DECLARED", "this module version does not declare that operation");
  if (typeof input !== "object" || input === null || Array.isArray(input)) throw new ModuleInputError("INPUT_INVALID", "input must be an object with period and values");
  const keys = Object.keys(input); if (keys.some((k) => k !== "period" && k !== "values")) throw new ModuleInputError("INPUT_INVALID", "input accepts only period and values");
  const { period, values } = input as { period: unknown; values: unknown };
  if (typeof period !== "number" || !Number.isInteger(period) || period < spec.input.period.min || period > spec.input.period.max) throw new ModuleInputError("INPUT_INVALID", `period must be an integer from ${spec.input.period.min} to ${spec.input.period.max}`);
  if (!Array.isArray(values) || values.length < spec.input.values.min || values.length > spec.input.values.max) throw new ModuleInputError("INPUT_INVALID", `values must hold ${spec.input.values.min}-${spec.input.values.max} numbers`);
  if (values.some((v) => typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) > 1e12)) throw new ModuleInputError("INPUT_INVALID", "values must be finite numbers (|v| <= 1e12)");
  return { period, values: values as number[] };
}
/** stdin: the period on the first line, then one value per line. Numbers only (no exponent ambiguity: fixed decimal). */
export const encodeInput = (i: SeriesInput): string => [String(i.period), ...i.values.map((v) => (Number.isInteger(v) ? String(v) : v.toFixed(10).replace(/0+$/, "").replace(/\.$/, "")))].join("\n") + "\n";

/** Parses module stdout. Exactly one line per input value; each is "-" (not enough data) or a plain decimal. */
export function parseSeriesOutput(stdout: string, expected: number): Array<number | null> {
  const lines = stdout.replace(/\n$/, "").split("\n");
  if (stdout === "" || lines.length !== expected) throw new ModuleInputError("OUTPUT_PROTOCOL_VIOLATION", "the module returned a different number of lines than values supplied");
  return lines.map((l) => { if (l === "-") return null; if (!/^-?\d{1,15}(\.\d{1,12})?$/.test(l)) throw new ModuleInputError("OUTPUT_PROTOCOL_VIOLATION", "the module returned a line that is not a number"); return Number(l); });
}
/** Health line: "OK twins-module/1 <id> <version>"; must name exactly the installed module and version. */
export function parseHealth(stdout: string, moduleId: string, version: string): boolean { return stdout.trim() === `OK twins-module/1 ${moduleId} ${version}`; }
