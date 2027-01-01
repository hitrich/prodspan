import { describe, expect, it } from "vitest";
import { recordLookup, resultLabel, toolPhaseLabel } from "./copilot-activity-model";
import {
  buildContextChips,
  extractSavedCards,
  hasStructuredMarkdown,
  resolveAnswerContext,
  zeroEvidenceGuidance,
} from "./expert-context";
import { readableSources } from "./playbook-model";
import { safePath } from "./safe-path";

describe("Ask expert context badges, tool trace, and zero-evidence guidance", () => {
  it("resolves live SSE and persisted advisory context without rendering metadata-only cards", () => {
    const live = resolveAnswerContext({
      meta: { groundingBasis: "product_and_site_context", contextSources: ["product_website"] },
      audit: {
        groundingBasis: "product_and_site_context",
        contextSources: ["product_website", "local_codebase"],
      },
      done: {
        groundingBasis: "product_and_site_context",
        contextSources: ["product_website", "local_codebase"],
      },
      cards: [],
      refs: {},
    });
    expect(live).toEqual({
      groundingBasis: "product_and_site_context",
      contextSources: ["product_website", "local_codebase"],
      renderableCards: [],
    });
    expect(buildContextChips(live.groundingBasis, live.contextSources)).toEqual([
      { key: "product_website", label: "Product website", tone: "source" },
      { key: "local_codebase", label: "Local repo", tone: "source" },
      { key: "advisory", label: "Hypotheses — no customer reports yet", tone: "advisory" },
    ]);

    const savedRow = {
      role: "assistant",
      groundingBasis: "general_advisory",
      contextSources: ["workspace_plan"],
      structured_cards: [
        { helperId: "orbit", groundingBasis: "general_advisory", contextSources: ["workspace_plan"] },
      ],
    };
    const saved = resolveAnswerContext({
      row: savedRow,
      cards: extractSavedCards(savedRow),
      refs: {},
    });
    expect(saved.renderableCards).toEqual([]);
    expect(saved.groundingBasis).toBe("general_advisory");
    expect(buildContextChips(saved.groundingBasis, saved.contextSources)).toEqual([
      { key: "workspace_plan", label: "Workspace plan", tone: "source" },
      { key: "advisory", label: "Discovery advice — no customer reports yet", tone: "advisory" },
    ]);

    // Infers context sources from verified citations when explicit fields absent
    const inferred = resolveAnswerContext({
      refs: {
        ev_web_11111111: { sourceKind: "product_website", verificationStatus: "verified" },
        ev_sig_22222222: { sourceKind: "product_signal", verificationStatus: "verified" },
        ev_sig_33333333: { sourceKind: "clickhouse_query", verificationStatus: "verified" },
      },
    });
    expect(inferred.contextSources).toEqual(["product_website", "customer_reports", "posthog_analytics"]);
    expect(hasStructuredMarkdown("## Plan\n\n- Step 1")).toBe(true);
    expect(hasStructuredMarkdown("Single short sentence.")).toBe(false);
  });

  it("tracks live tool-calling steps including inspect_product_website", () => {
    const startFrame = {
      event: "tool_start",
      data: { callId: "c1", toolName: "inspect_product_website", label: "Inspecting product website" },
    };
    expect(toolPhaseLabel(startFrame)).toBe("Inspecting product website…");

    const afterStart = recordLookup([], startFrame);
    expect(afterStart).toEqual([
      { id: "c1", toolName: "inspect_product_website", label: "Inspecting product website" },
    ]);
    expect(resultLabel(afterStart[0]!)).toBe("Checking");

    const afterResult = recordLookup(afterStart, {
      event: "tool_result",
      data: {
        callId: "c1",
        toolName: "inspect_product_website",
        status: "ok",
        citationIds: ["ev_web_aaaaaaaa", "ev_web_bbbbbbbb"],
      },
    });
    expect(afterResult).toEqual([
      {
        id: "c1",
        toolName: "inspect_product_website",
        label: "Inspecting product website",
        result: "ok",
        records: 2,
      },
    ]);
    expect(resultLabel(afterResult[0]!)).toBe("2 records");
  });

  it("maps product_website citations and allows /sources in safePath", () => {
    const sources = readableSources(
      {
        ev_web_12345678: {
          sourceKind: "product_website",
          sourceUri: "/surfaces?drawer=surface:editor",
          excerpt: "Acme Studio · Browser-native editor",
          verificationStatus: "verified",
        },
      },
      safePath,
    );
    expect(sources).toEqual([
      {
        heading: "Product website",
        text: "Acme Studio · Browser-native editor",
        href: "/surfaces?drawer=surface:editor",
        stale: false,
      },
    ]);
    expect(safePath("/sources?setup=connector&provider=posthog")).toBe(true);
    expect(safePath("//evil.example/sources")).toBe(false);
    expect(safePath("/sources\nmalicious")).toBe(false);
  });

  it("produces crisp actionable next steps instead of date-range copy on an empty workspace", () => {
    const emptyDesktop = zeroEvidenceGuidance(
      { sampleSize: 0, emptyWorkspace: true, hasWebsite: false },
      "No matching evidence is available.",
      true,
    );
    expect(emptyDesktop).not.toBeNull();
    expect(emptyDesktop?.description).not.toContain("longer date range");
    expect(emptyDesktop?.actions.map((a) => a.label)).toEqual([
      "Add website URL",
      "Connect PostHog (30-day sync)",
      "Connect your Local CLI",
      "Import feedback",
    ]);

    const withSiteWeb = zeroEvidenceGuidance(
      { sampleSize: 0, emptyWorkspace: true, hasWebsite: true },
      "No matching evidence is available.",
      false,
    );
    expect(withSiteWeb?.actions.map((a) => a.label)).toEqual([
      "Connect PostHog (30-day sync)",
      "Connect AI model",
      "Import feedback",
    ]);

    // Non-empty workspace with restrictive filter keeps existing filter guidance
    expect(
      zeroEvidenceGuidance(
        { sampleSize: 5, emptyWorkspace: false },
        "No matching evidence is available.",
        true,
      ),
    ).toBeNull();
  });
});
