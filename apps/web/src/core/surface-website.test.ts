import { describe, expect, it } from "vitest";
import type { Connector } from "./connector-model";
import type { ProductWebsiteSnapshot } from "./models";
import {
  anyDetectedPosthogOrigin,
  crawlErrorMessage,
  detectedOriginForSurface,
  formatWebsiteHost,
  normalizeWebsiteUrlInput,
  safeExternalHttpsUrl,
  surfaceWebsiteBadge,
  websiteSnapshotPreview,
} from "./surface-website";

const baseConnector: Connector = {
  id: "c1",
  name: "PostHog",
  provider: "posthog",
  status: "active",
  config: { project_id: "42", region: "us" },
  has_credentials: true,
  last_synced_at: null,
  last_webhook_at: null,
  last_webhook_accepted: null,
  last_error: null,
};

const snapshot: ProductWebsiteSnapshot = {
  schema_version: "site_index/v1",
  origin: "https://acme.example",
  entry_url: "https://acme.example/",
  crawled_at: "2027-01-01T12:00:00Z",
  site_title: "Acme Studio",
  meta_description: "Collaborative video editing in the browser.",
  value_proposition: "Edit and ship product demos in minutes.",
  headings: ["Edit faster", "Pricing"],
  ctas: ["Start free", "Book demo"],
  pricing_cues: ["$29/mo Pro", "Enterprise"],
  key_routes: [
    { path: "/", label: "Home", kind: "home" },
    { path: "/pricing", label: "Pricing", kind: "pricing" },
  ],
  summary_excerpt: "Browser-native editor for product teams.",
  pages_crawled: 2,
  pages_skipped: 0,
  injection_patterns_stripped: 0,
  pages: [
    {
      url: "https://acme.example/",
      path: "/",
      kind: "home",
      title: "Acme Studio",
      meta_description: "Collaborative video editing",
      headings: ["Edit faster"],
      ctas: ["Start free"],
      pricing_cues: [],
      text_excerpt: "Browser-native editor",
      status: 200,
      content_sha256: "abc",
    },
  ],
};

describe("surface website validation and metadata", () => {
  it("normalizes public HTTPS URLs identically to backend (strips query, hash, and trailing slashes)", () => {
    expect(normalizeWebsiteUrlInput("")).toEqual({ url: null });
    expect(normalizeWebsiteUrlInput("   ")).toEqual({ url: null });
    expect(normalizeWebsiteUrlInput("https://acme.example/")).toEqual({
      url: "https://acme.example",
    });
    expect(normalizeWebsiteUrlInput("https://acme.example:443/")).toEqual({
      url: "https://acme.example",
    });
    expect(normalizeWebsiteUrlInput("https://app.acme.example/editor/?token=secret#top")).toEqual({
      url: "https://app.acme.example/editor",
    });
    expect(formatWebsiteHost("https://app.acme.example/editor/")).toBe("app.acme.example/editor");
    expect(formatWebsiteHost("https://acme.example/")).toBe("acme.example");
  });

  it("rejects non-HTTPS, non-standard ports, credentialed, private, local, and malformed URLs", () => {
    const unsafe = [
      "http://acme.example",
      "https://acme.example:8443/",
      "https://acme.example:8080/app",
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "ftp://acme.example/file",
      "acme.example",
      "https://user:pass@acme.example",
      "https://localhost:3000",
      "https://app.localhost",
      "https://127.0.0.1/admin",
      "https://169.254.169.254/latest/meta-data",
      "https://10.0.0.5",
      "https://192.168.1.10",
      "https://172.16.0.1",
      "https://[::1]/",
      "https://intranet/path",
      "https://service.local",
      "https://acme.example/\u0000bad",
      "https://acme.example/" + "a".repeat(2050),
    ];
    for (const candidate of unsafe) {
      const result = normalizeWebsiteUrlInput(candidate);
      expect(result.error, candidate).toBeTruthy();
      expect(result.url, candidate).toBeNull();
      expect(safeExternalHttpsUrl(candidate), candidate).toBeNull();
    }
  });

  it("maps backend crawl error codes into clear user-facing copy", () => {
    expect(crawlErrorMessage({ body: { code: "ROBOTS_BLOCKED" } })).toMatch(/robots\.txt/i);
    expect(crawlErrorMessage({ body: { code: "UNSAFE_DESTINATION" } })).toMatch(/public https:\/\//i);
    expect(crawlErrorMessage({ body: { code: "CRAWL_TIMEOUT" } })).toMatch(/timed out/i);
    expect(crawlErrorMessage({ body: { code: "RATE_LIMIT_EXCEEDED" } })).toMatch(/too many scan/i);
    expect(crawlErrorMessage({ body: { code: "FORBIDDEN_ROLE" } })).toMatch(/product leads/i);
    expect(crawlErrorMessage({ body: { error: { code: "RESPONSE_TOO_LARGE" } } })).toMatch(/256 KB/i);
    expect(crawlErrorMessage(new Error("Custom error"))).toBe("Custom error");
  });

  it("resolves PostHog detected origins safely per surface", () => {
    const linked: Connector = {
      ...baseConnector,
      config: {
        ...baseConnector.config,
        surface_slug: "checkout",
        detected_origin: "https://pay.acme.example",
      },
    };
    const unlinked: Connector = {
      ...baseConnector,
      id: "c2",
      config: { ...baseConnector.config, detected_origin: "https://app.acme.example" },
    };
    const unsafe: Connector = {
      ...baseConnector,
      id: "c3",
      config: { ...baseConnector.config, surface_slug: "local", detected_origin: "http://localhost:3000" },
    };

    expect(detectedOriginForSurface([linked, unlinked], "checkout", 2)).toBe("https://pay.acme.example");
    expect(detectedOriginForSurface([unlinked], "editor", 1)).toBe("https://app.acme.example");
    expect(detectedOriginForSurface([unlinked], "editor", 2)).toBeNull();
    expect(detectedOriginForSurface([unsafe], "local", 1)).toBeNull();
    expect(anyDetectedPosthogOrigin([unsafe, linked])).toBe("https://pay.acme.example");
  });

  it("formats snapshot previews and surface website badges cleanly", () => {
    const preview = websiteSnapshotPreview(snapshot);
    expect(preview).toMatchObject({
      pagesCrawled: 2,
      title: "Acme Studio",
      summary: "Edit and ship product demos in minutes.",
    });
    expect(preview?.keyRoutes).toHaveLength(2);
    expect(surfaceWebsiteBadge({ website_url: "https://acme.example/", website_snapshot: snapshot })).toEqual(
      {
        host: "acme.example",
        pages: 2,
        scanned: true,
      },
    );
    expect(surfaceWebsiteBadge({ website_url: "https://acme.example/", website_snapshot: null })).toEqual({
      host: "acme.example",
      pages: 0,
      scanned: false,
    });
    expect(surfaceWebsiteBadge({ website_url: null, website_snapshot: null })).toBeNull();
  });
});
