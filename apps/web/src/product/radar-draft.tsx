"use client";

import type { MarketPainCitation } from "@prodspan/idea-gtm/radar";
import { useEffect, useState } from "react";
import type { Session } from "../shared";
import type { Dossier } from "./radar";

const scope = (session: Session) => session.workspace_id + "." + session.user.id;
export const draftKey = (session: Session, id?: string) =>
  "prodspan.radar.draft.v1." + scope(session) + "." + (id || "new");

function original(row?: Dossier) {
  const profile = row?.icp_profile_json;
  const candidate = profile?.candidate;
  return {
    title: row?.title ?? "",
    category: row?.category ?? "",
    persona: profile?.persona ?? "",
    companySize: profile?.company_size ?? "",
    problemStatement: candidate?.problemStatement ?? "",
    proposedSolution: candidate?.proposedSolution ?? "",
    whyNowCatalyst: row?.why_now_catalyst ?? "",
    catalystDate: candidate?.catalystDate ?? "",
    helmerPowerType: row?.helmer_power_type ?? "",
    greenwaldBarrier: String(candidate?.greenwaldBarrier ?? "none"),
    categorySaturationLevel: String(candidate?.categorySaturationLevel ?? "fragmented_legacy"),
    asymmetricWedge: row?.asymmetric_wedge ?? "",
    buyerBudgetLine: row?.buyer_budget_line ?? "",
    incumbentCannibalizationProof: candidate?.incumbentCannibalizationProof ?? "",
    estimatedAcvUsd: String(candidate?.estimatedAcvUsd ?? ""),
    addressableAccountsCount: String(candidate?.addressableAccountsCount ?? ""),
    grossMarginEstimatePct: String(candidate?.grossMarginEstimatePct ?? ""),
    expansionMultiplierNrr: String(candidate?.expansionMultiplierNrr ?? 1),
    estimatedCacPaybackMonths: String(candidate?.estimatedCacPaybackMonths ?? ""),
    hasReachableNicheCommunities: candidate?.hasReachableNicheCommunities ?? false,
    hasOrganicVisualOrShareableOutput: candidate?.hasOrganicVisualOrShareableOutput ?? false,
    requiresEnterpriseFieldSalesForFirst100: candidate?.requiresEnterpriseFieldSalesForFirst100 ?? false,
    singlePlatformDependencyRisk: candidate?.singlePlatformDependencyRisk ?? false,
  };
}

type Draft = {
  fields: ReturnType<typeof original>;
  reports: MarketPainCitation[];
  step: number;
};

function isReport(item: MarketPainCitation) {
  return (
    item?.trustZone === "untrusted_external_data" &&
    typeof item.citationId === "string" &&
    typeof item.excerptRedacted === "string" &&
    typeof item.sourceDomain === "string" &&
    typeof item.sourceUrl === "string" &&
    item.sourceUrl.startsWith("https://") &&
    Number.isFinite(Date.parse(item.observedAt))
  );
}

export function readDraft(key: string): Draft | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const { fields, step, reports } = JSON.parse(raw);
    if (!fields || ![0, 1, 2].includes(step)) return null;
    if (!Array.isArray(reports) || reports.length > 100 || !reports.every(isReport)) return null;
    // Keep the submission shape fixed even if local data is incomplete or has extra keys.
    const allowed = original();
    for (const [name, value] of Object.entries(allowed)) {
      if (typeof fields[name] !== typeof value) return null;
      Object.assign(allowed, { [name]: fields[name] });
    }
    return { fields: allowed, reports, step };
  } catch {
    return null;
  }
}

function load(key: string, initial?: Dossier) {
  const saved = readDraft(key);
  if (saved) return { draft: saved, dirty: true };
  const fields = original(initial);
  const reports = initial?.icp_profile_json.synthetic ? [] : (initial?.evidence_citations_json ?? []);
  return { draft: { fields, reports, step: 0 }, dirty: false };
}

// Only accepted, redacted citations are part of the draft. Never persist a raw
// quote, an uploaded file, a source search or a pending public URL.
export function useReviewDraft(session: Session, initial?: Dossier) {
  const key = draftKey(session, initial?.id);
  const [{ draft, dirty }, update] = useState(() => load(key, initial));
  const [storageError, fail] = useState(false);
  useEffect(() => {
    if (!dirty) return;
    try {
      localStorage.setItem(key, JSON.stringify(draft));
      fail(false);
    } catch {
      fail(true);
    }
  }, [key, draft, dirty]);
  function change(patch: Partial<Draft>) {
    update((state) => ({
      dirty: state.dirty || !!patch.fields || !!patch.reports,
      draft: { ...state.draft, ...patch },
    }));
  }
  function clear() {
    try {
      localStorage.removeItem(key);
      return true;
    } catch {
      return false;
    }
  }
  return { ...draft, dirty, storageError, change, clear };
}
