/**
 * Phase 9 step 32 (TG-10): STRICT relay schemas for the human-labelled accuracy check of the message-typing rules (built from the real routes, proved by
 * tests/integration/telegram/messageLabels.test.ts). Undeclared fields are stripped: who drew a sample (an administrator's id) never reaches the browser, and the message a labeller is shown
 * can carry no rule result (the schema declares none). The two writes take exactly their fields.
 */
import { z } from "zod";

const txt = (n = 400) => z.string().max(n), id = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i), ts = z.string().max(40), num = z.number().finite(), int = z.number().int().nonnegative();
const RULE_TYPES = ["NEW_SIGNAL", "REVISION", "CANCEL", "EXIT_UPDATE", "TARGET_UPDATE", "PERFORMANCE_CLAIM", "COMMENTARY", "UNCLASSIFIED"] as const;
export const HUMAN_LABELS = ["NEW_SIGNAL", "REVISION", "CANCEL", "EXIT_UPDATE", "TARGET_UPDATE", "PERFORMANCE_CLAIM", "COMMENTARY", "UNSURE"] as const;
const Strata = z.partialRecord(z.enum(RULE_TYPES), z.object({ population: int, drawn: int }));
const Kind = z.enum(["PILOT", "EVALUATION"]); // step 35: a PILOT is preliminary, never accuracy evidence
const Sample = z.object({ id, version: z.literal("label-sample-v1"), seed: txt(40), windowFrom: ts, windowTo: ts, requested: int, size: int, strata: Strata, createdAt: ts, kind: Kind, asOf: ts.nullable(), expected: int.nullable(), agreementSet: int, labelledByMe: int.optional(), labellers: int.optional(), labels: int.optional() });
export const MessageLabelsRelay = z.object({ version: z.literal("label-sample-v1"), rulesVersion: txt(60), labels: z.array(z.enum(HUMAN_LABELS)).max(10), minLabelled: int, samples: z.array(Sample).max(20), notes: z.array(txt(400)).max(10) });
export const LabelNextRelay = z.object({ sample: z.object({ id, size: int, labelledByMe: int, kind: Kind, agreementSet: int }), labels: z.array(z.enum(HUMAN_LABELS)).max(10),
  next: z.object({ messageId: id, position: int, text: txt(2000), channel: txt(200).nullable(), at: ts, isEdit: z.boolean(), isReply: z.boolean(), inAgreementSet: z.boolean() }).nullable() });
const Rate = z.object({ correct: int, n: int, rate: num.nullable(), ci95: z.tuple([num, num]).nullable() });
export const LabelEvaluationRelay = z.object({
  sample: z.object({ id, seed: txt(40), size: int, windowFrom: ts, windowTo: ts, strata: Strata, createdAt: ts, kind: Kind, asOf: ts.nullable(), agreementSet: int }), rulesVersion: txt(60), version: z.literal("label-evaluation-v1"),
  evaluation: z.object({ version: z.literal("label-evaluation-v1"), sampleSize: int, labelled: int, referenced: int, unsure: int, disagreed: int, enoughToRead: z.boolean(), minLabelled: int, preliminary: z.boolean(), agreement: Rate, typedAccuracy: Rate,
    abstention: z.object({ unclassified: int, n: int, rate: num.nullable(), ci95: z.tuple([num, num]).nullable() }),
    perType: z.array(z.object({ type: z.enum(RULE_TYPES), support: int, predicted: int, truePositives: int, precision: num.nullable(), recall: num.nullable() })).max(10),
    confusion: z.record(z.string().max(40), z.record(z.string().max(40), int)), interLabeller: z.object({ labellers: int, both: int, agreed: int, rawAgreement: num.nullable(), kappa: num.nullable() }) }),
});
export const CreateSampleBody = z.strictObject({ size: z.number().int().min(10).max(2000), seed: z.string().regex(/^[A-Za-z0-9_-]{1,40}$/), days: z.number().int().min(1).max(90),
  /** step 35, the TG-10 pilot */ kind: Kind.optional(), asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?Z$/).optional(), expect: z.number().int().min(1).max(2000).optional(), agreementSet: z.number().int().min(0).max(2000).optional() });
export const CreateSampleRelay = z.object({ sample: Sample.extend({ population: int, populationCapped: z.boolean() }) });
export const RecordLabelBody = z.strictObject({ messageId: id, label: z.enum(HUMAN_LABELS), note: z.string().max(300).optional() });
export const RecordLabelRelay = z.object({ status: z.enum(["RECORDED", "DUPLICATE"]), sampleId: id, messageId: id });
export type MessageLabelsT = z.infer<typeof MessageLabelsRelay>; export type LabelNextT = z.infer<typeof LabelNextRelay>; export type LabelEvaluationT = z.infer<typeof LabelEvaluationRelay>;
export type CreateSampleT = z.infer<typeof CreateSampleBody>; export type RecordLabelT = z.infer<typeof RecordLabelBody>; export type RecordLabelResultT = z.infer<typeof RecordLabelRelay>; export type CreateSampleResultT = z.infer<typeof CreateSampleRelay>;
export const MESSAGE_LABEL_RELAY_SCHEMAS = { "admin.messageLabels.list": MessageLabelsRelay, "admin.messageLabels.next": LabelNextRelay, "admin.messageLabels.evaluation": LabelEvaluationRelay } as const;
export const MESSAGE_LABEL_WRITE_BODIES = { "admin.messageLabels.create": CreateSampleBody, "admin.messageLabels.label": RecordLabelBody } as const;
export const MESSAGE_LABEL_WRITE_RESPONSES = { "admin.messageLabels.create": CreateSampleRelay, "admin.messageLabels.label": RecordLabelRelay } as const;
