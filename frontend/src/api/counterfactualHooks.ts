"use client";
/**
 * Phase 9 step 30 (OL-02): the trader's HYPOTHETICAL results for decisions not taken. A read of its own route (/counterfactuals), never mixed with an analytics or performance query: the query key
 * starts with "hypothetical" so no analytics invalidation or cache ever touches it. Nothing here writes.
 */
import { useQuery } from "@tanstack/react-query";
import { getSessionRoute } from "./client";
import type { CounterfactualsT } from "./counterfactualTypes";

export const useCounterfactuals = () => useQuery({ queryKey: ["hypothetical", "counterfactuals"], queryFn: () => getSessionRoute<CounterfactualsT>("/counterfactuals?limit=200"), staleTime: 5 * 60_000, retry: false, refetchOnWindowFocus: false });
