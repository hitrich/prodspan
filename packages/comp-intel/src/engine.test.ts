import { describe, it, expect } from "vitest";
import { isPublicIp, publicUrl, resolvePublic } from "@prodspan/security/ssrf";
import { robotsDecision, canonicalize, change, threatScore, retryAfter } from "./index.js";
describe("isolated egress", () => {
  it.each([
    "127.0.0.1",
    "0.0.0.0",
    "10.0.0.1",
    "169.254.169.254",
    "192.168.1.1",
    "172.16.1.1",
    "100.64.0.1",
    "192.0.2.1",
    "::1",
    "::",
    "fc00::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::192.168.1.1",
    "2002:7f00:1::",
    "64:ff9b::a9fe:a9fe",
    "2001:db8::1",
    "2001::1",
    "ff02::1",
    "224.0.0.1",
    "255.255.255.255",
  ])("refuses non-public address %s", (ip) => expect(isPublicIp(ip)).toBe(false));
  it.each([
    "http://127.1",
    "http://2130706433",
    "http://0x7f000001",
    "http://[::1]",
    "http://localhost.",
    "ftp://example.org",
    "https://user:pwd@example.org",
    "https://example.org:8443",
    "file:///etc/hosts",
    "http://db.internal",
  ])("refuses non-public URL %s", (url) => expect(() => publicUrl(url)).toThrow());
  it("rejects mixed DNS responses, accepts public addresses", async () => {
    expect(isPublicIp("1.1.1.1")).toBe(true);
    expect(isPublicIp("2606:4700:4700::1111")).toBe(true);
    const resolve = async () => [
      { address: "1.1.1.1", family: 4 },
      { address: "10.0.0.1", family: 4 },
    ];
    await expect(
      resolvePublic("example.org", resolve as unknown as typeof import("node:dns/promises").lookup),
    ).rejects.toThrow();
  });
  it("distinguishes blocked sites from temporary failures", () => {
    const url = new URL("https://example.org/private");
    expect(robotsDecision(url, 200, "User-agent: *\nDisallow: /private").allowed).toBe(false);
    expect(
      robotsDecision(url, 200, "User-agent: ProdSpanBot\nDisallow: /\nAllow: /private\nCrawl-delay: 8"),
    ).toEqual({ allowed: true, delay: 8, retry: false });
    expect(robotsDecision(url, 404, "").allowed).toBe(true);
    expect(robotsDecision(url, 401, "").allowed).toBe(false);
    expect(robotsDecision(url, 503, "").retry).toBe(true);
    expect(retryAfter("20")).toBe(60);
  });
});
it("canonicalizes pricing pages and filters irrelevant changes", () => {
  const a = canonicalize(
    "<nav>old</nav><h1>Free plan</h1><script>ignore me</script><p>$15/mo</p>",
    "pricing",
  );
  expect(a.prices).toEqual([{ usd: 15, unit: "mo" }]);
  expect(a.text).not.toContain("ignore");
  expect(change(a.text, a.text, "pricing").noise).toBe(true);
  expect(change(a.text, a.text.replace("$15", "$20"), "pricing").noise).toBe(false);
});
it("counts pipeline, churn and thematic exposure once per account", () => {
  const data = [
    { account_id: "a", arr: 50000, lane: 3, signal_id: "one" },
    { account_id: "a", arr: 50000, lane: 1, signal_id: "two" },
    { account_id: "b", arr: 30000, lane: 2, signal_id: "three" },
  ];
  const p = { icp: 90, moat: 90, active: true, tracked: true };
  expect(threatScore(data, p)).toMatchObject({
    classification: "verified_icp_threat",
    count: 2,
    exposure: 69500,
  });
  expect(threatScore([], { ...p, active: false, tracked: false }).classification).toBe("feature_envy_noise");
});

it("matches tier prices even when a new plan appears before an existing plan", async () => {
  const { pricingDeltas, dhmScore } = await import("./index.js");
  const delta = pricingDeltas("Pro $40/user", "Basic $5/user\nPro $30/user");
  expect(delta).toContainEqual(
    expect.objectContaining({ tier_name: "Pro", pct_change: -25, billing_unit: "seat" }),
  );
  expect(delta).toContainEqual(
    expect.objectContaining({ tier_name: "Basic", pct_change: null, old_price_usd: null }),
  );
  expect(dhmScore({ delight: 4, hard_to_copy: 3, margin_enhancing: 3 })).toBe(67);
});
it("stabilizes property order inside OpenAPI endpoint definitions", () => {
  const fixture = (body: string) =>
    canonicalize('{"paths":{"/accounts":{"get":' + body + "}}}", "docs").content_sha256;
  expect(fixture('{"a":1,"b":2}')).toEqual(fixture('{"b":2,"a":1}'));
});
