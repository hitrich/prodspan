import { describe, it, expect, vi, afterEach } from "vitest";
import { randomBytes } from "node:crypto";
import {
  applyPatch,
  computeCanonicalSnapshotSha256 as digest,
  decrypt,
  encrypt,
  evaluateMutationPolicy,
  FORBIDDEN_PATCH_POINTERS,
  STRATEGIC_BET_HIGH_IMPACT_PATHS,
  validPatch,
  type MutationPolicyInput,
} from "./index";

const input: MutationPolicyInput = {
  humanSponsorRole: "owner",
  allowedEntityScopes: [
    "clustered_issue",
    "strategic_bet",
    "capability_matrix_cell",
    "spec_document",
    "decision_log",
    "north_star_metric",
    "check_rule",
  ],
  targetEntityType: "clustered_issue",
  currentEntityState: { friction_category: "unknown" },
  patchOps: [{ op: "replace", path: "/friction_category", value: "sso" }],
  trustedDeterministic: true,
  taintedContextWarning: false,
  workspacePolicy: { clustered_issue: "tier_1_guarded_auto", capability_matrix_cell: "tier_1_guarded_auto" },
  tier1CountLast5Min: 0,
};
describe("Mutation policy", () => {
  it.each([
    ["market_opportunity", "/evidence_citations_json/0", "MARKET_OPPORTUNITY_ANTI_SLOP_LOCK"],
    ["pivot_analysis", "/recommended_path", "PIVOT_DECISION_LOCK"],
    ["gtm_launch_blueprint", "/channel_plans_json/0/budget", "GTM_LAUNCH_BLUEPRINT_LOCK"],
  ] as const)("holds %s decisions for review even under deterministic automation", (type, path, reason) => {
    const result = evaluateMutationPolicy({
      ...input,
      allowedEntityScopes: [type],
      targetEntityType: type,
      patchOps: [{ op: "replace", path, value: "changed" }],
      workspacePolicy: { [type]: "tier_1_guarded_auto" },
    });
    expect(result).toMatchObject({
      allowed: true,
      effectiveTier: "tier_2_strict_hitl",
      escalationReason: reason,
    });
  });
  it("requires explicitly enabled, trusted computations for guarded auto-apply", () => {
    expect(evaluateMutationPolicy(input).effectiveTier).toBe("tier_1_guarded_auto");
    expect(evaluateMutationPolicy({ ...input, workspacePolicy: {} }).effectiveTier).toBe("tier_0_suggest");
    expect(evaluateMutationPolicy({ ...input, trustedDeterministic: undefined }).effectiveTier).toBe(
      "tier_2_strict_hitl",
    );
    expect(evaluateMutationPolicy({ ...input, taintedContextWarning: true }).effectiveTier).toBe(
      "tier_2_strict_hitl",
    );
    expect(
      evaluateMutationPolicy({ ...input, tier1CountLast5Min: 10, tier1Cap5Min: 500 }).circuitBreakerTripped,
    ).toBe(true);
  });
  it("intersects role and entity scopes", () => {
    expect(evaluateMutationPolicy({ ...input, humanSponsorRole: "viewer" }).allowed).toBe(false);
    expect(evaluateMutationPolicy({ ...input, allowedEntityScopes: [] }).allowed).toBe(false);
  });
  it.each([...FORBIDDEN_PATCH_POINTERS])("protects %s at root and nested paths", (field) => {
    for (const suffix of ["", "/nested"])
      expect(validPatch([{ op: "replace", path: "/" + field + suffix, value: 3 }])).toBe(false);
  });
  it.each([...STRATEGIC_BET_HIGH_IMPACT_PATHS])("locks bet field %s", (field) => {
    expect(
      evaluateMutationPolicy({
        ...input,
        targetEntityType: "strategic_bet",
        patchOps: [{ op: "add", path: "/" + field, value: "x" }],
      }).escalationReason,
    ).toBe("BET_LIFECYCLE_LOCK");
  });
  it.each(["spec_document", "decision_log", "north_star_metric", "check_rule"])(
    "prevents automatic edits to %s",
    (type) => {
      expect(evaluateMutationPolicy({ ...input, targetEntityType: type }).effectiveTier).toBe(
        "tier_2_strict_hitl",
      );
    },
  );
  it("allows only unknown parity fills, never flips", () => {
    const candidate = {
      ...input,
      targetEntityType: "capability_matrix_cell",
      patchOps: [{ op: "replace", path: "/parity_status", value: "parity" }],
    };
    expect(
      evaluateMutationPolicy({ ...candidate, currentEntityState: { parity_status: "unknown" } })
        .effectiveTier,
    ).toBe("tier_1_guarded_auto");
    for (const currentEntityState of [null, {}, { parity_status: "ahead" }])
      expect(evaluateMutationPolicy({ ...candidate, currentEntityState }).escalationReason).toBe(
        "CAPABILITY_FLIP_LOCK",
      );
  });
  it("rejects prototype paths, malformed escapes, and move/copy operations", () => {
    for (const path of ["/tags/__proto__/a", "/tags/constructor/prototype", "/tags/~9", ""])
      expect(validPatch([{ op: "add", path, value: 1 }])).toBe(false);
    expect(validPatch([{ op: "move", from: "/id", path: "/title" }])).toBe(false);
  });
  it("verifies canonical snapshots without mutating originals", () => {
    const before = { tags: ["a", "b"], value: { z: 1, a: true } };
    const after = applyPatch(before, [{ op: "replace", path: "/tags/0", value: "c" }]);
    expect(before.tags[0]).toBe("a");
    expect(digest(before)).toBe(digest({ value: { a: true, z: 1 }, tags: ["a", "b"] }));
    expect(digest(after)).not.toBe(digest(before));
  });
});
describe("Workspace credential vault", () => {
  afterEach(() => vi.unstubAllEnvs());
  it("requires a 256-bit key", () => {
    vi.stubEnv("PRODSPAN_VAULT_KEY", "");
    expect(() => encrypt("secret", "a")).toThrow();
  });
  it("authenticates the workspace and envelope through key rotation", () => {
    const old = randomBytes(32).toString("base64");
    vi.stubEnv("PRODSPAN_VAULT_KEY", old);
    vi.stubEnv("PRODSPAN_VAULT_KEY_ID", "one");
    const blob = encrypt("test-credential", "a");
    expect(blob).not.toEqual(encrypt("test-credential", "a"));
    expect(() => decrypt(blob, "b")).toThrow();
    vi.stubEnv("PRODSPAN_VAULT_KEY", randomBytes(32).toString("base64"));
    vi.stubEnv("PRODSPAN_VAULT_KEY_ID", "two");
    vi.stubEnv("PRODSPAN_VAULT_PREVIOUS_KEYS", JSON.stringify({ one: old }));
    expect(decrypt(blob, "a")).toBe("test-credential");
    blob[blob.length - 1] = blob[blob.length - 1]! ^ 1;
    expect(() => decrypt(blob, "a")).toThrow();
  });
});
