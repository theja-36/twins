"use client";
/**
 * Phase 9 step 32 (TG-10): the human-labelled accuracy check. Reads through the authenticated relay (the backend answers only an administrator), and the two writes: drawing a sample and
 * recording one label. Nothing polls. After a label, the next message is fetched fresh: the order is the sample's, never the screen's.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiFetch, getSessionRoute } from "./client";
import { CONTROL_QUERY } from "./controlHooks";
import type { ApiError } from "@/state/dataState";
import type { CreateSampleResultT, CreateSampleT, LabelEvaluationT, LabelNextT, MessageLabelsT, RecordLabelResultT, RecordLabelT } from "./messageLabelTypes";

export const useMessageLabels = () => useQuery({ queryKey: ["labels", "list"], queryFn: () => getSessionRoute<MessageLabelsT>("/admin/message-labels"), ...CONTROL_QUERY });
/** step 35: `agreementOnly` reads only the sample's agreement set (the second labeller's share). */
export const useLabelNext = (sampleId: string | null, agreementOnly = false) => useQuery({ queryKey: ["labels", "next", sampleId, agreementOnly ? "agreement" : "all"], queryFn: () => getSessionRoute<LabelNextT>(`/admin/message-labels/samples/${sampleId}/next${agreementOnly ? "?set=agreement" : ""}`), enabled: !!sampleId, ...CONTROL_QUERY });
export const useLabelEvaluation = (sampleId: string | null, on: boolean) => useQuery({ queryKey: ["labels", "evaluation", sampleId], queryFn: () => getSessionRoute<LabelEvaluationT>(`/admin/message-labels/samples/${sampleId}/evaluation`), enabled: !!sampleId && on, ...CONTROL_QUERY });
export const useCreateSample = () => {
  const qc = useQueryClient();
  return useMutation<CreateSampleResultT, ApiError, CreateSampleT>({ mutationFn: (body) => apiFetch("/api/session/admin/message-labels/samples", { method: "POST", body }), onSettled: () => qc.invalidateQueries({ queryKey: ["labels", "list"] }) });
};
export const useRecordLabel = (sampleId: string | null) => {
  const qc = useQueryClient();
  return useMutation<RecordLabelResultT, ApiError, RecordLabelT>({ mutationFn: (body) => apiFetch(`/api/session/admin/message-labels/samples/${sampleId}/labels`, { method: "POST", body }),
    onSettled: () => Promise.all([qc.invalidateQueries({ queryKey: ["labels", "next", sampleId] }), qc.invalidateQueries({ queryKey: ["labels", "list"] }), qc.invalidateQueries({ queryKey: ["labels", "evaluation", sampleId] })]) });
};
