"use client";

import { Button, Spinner } from "@prodspan/ui";
import {
  Check,
  CircleAlert,
  ExternalLink,
  Globe,
  MessageSquare,
  RefreshCw,
  ScanSearch,
  Sparkles,
  X,
} from "lucide-react";
import { useEffect, useState } from "react";
import { api, num, timeAgo, useApp } from "../shared";
import type { ProductWebsiteSnapshot, Surface } from "./models";
import {
  crawlErrorMessage,
  formatWebsiteHost,
  normalizeWebsiteUrlInput,
  safeExternalHttpsUrl,
  websiteSnapshotPreview,
} from "./surface-website";

const routeKindLabels: Record<string, string> = {
  home: "Home",
  pricing: "Pricing",
  features: "Features",
  docs: "Docs",
  auth: "Sign in",
  about: "About",
  other: "Page",
};

type CrawlResponse = {
  surface: Surface;
  snapshot: ProductWebsiteSnapshot;
};

export function SurfaceWebsitePanel({
  surface,
  detectedOrigin,
  onUpdated,
}: {
  surface: Surface;
  detectedOrigin?: string | null;
  onUpdated: () => void;
}) {
  const { session, toast, ask } = useApp();
  const canManage = !session.read_only && ["owner", "product_lead"].includes(session.role);
  const canScan = !session.read_only && !session.demo && session.role !== "viewer";
  const savedUrl = surface.website_url ?? "";

  const [input, setInput] = useState(savedUrl);
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState("");
  const [liveSnapshot, setLiveSnapshot] = useState<ProductWebsiteSnapshot | null | undefined>(undefined);
  const [liveCrawledAt, setLiveCrawledAt] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    setInput(surface.website_url ?? "");
    setLiveSnapshot(undefined);
    setLiveCrawledAt(undefined);
    setError("");
  }, [surface.id, surface.website_url, surface.website_crawled_at]);

  const snapshot = liveSnapshot !== undefined ? liveSnapshot : (surface.website_snapshot ?? null);
  const crawledAt =
    liveCrawledAt !== undefined
      ? liveCrawledAt
      : (surface.website_crawled_at ?? snapshot?.crawled_at ?? null);
  const preview = websiteSnapshotPreview(snapshot);
  const safeSaved = safeExternalHttpsUrl(savedUrl);
  const safeDetected = safeExternalHttpsUrl(detectedOrigin);
  const normalizedDraft = normalizeWebsiteUrlInput(input);
  const dirty = (normalizedDraft.url ?? "") !== (safeSaved ?? savedUrl.trim());
  const sameOrigin = (a: string | null, b: string | null) => {
    if (!a || !b) return false;
    try {
      return new URL(a).origin === new URL(b).origin;
    } catch {
      return false;
    }
  };
  const matchesDetected = sameOrigin(safeSaved, safeDetected);
  const offerDetected = canManage && !!safeDetected && !matchesDetected && input.trim() !== safeDetected;
  const busy = saving || scanning;

  async function saveUrl(rawValue: string) {
    if (!canManage || busy) return;
    const { url, error: validationError } = normalizeWebsiteUrlInput(rawValue);
    if (validationError) {
      setError(validationError);
      return;
    }
    setSaving(true);
    setError("");
    try {
      await api("/v1/surfaces/" + surface.id, { website_url: url }, "PATCH");
      setInput(url ?? "");
      if (url !== savedUrl) {
        setLiveSnapshot(null);
        setLiveCrawledAt(null);
      }
      toast(url ? "Website URL saved" : "Website URL removed");
      onUpdated();
    } catch (err) {
      setError(crawlErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  async function scanWebsite(overrideRaw?: string) {
    if (!canScan || busy) return;
    setError("");

    let body: { url?: string } = {};
    if (canManage) {
      const candidate = overrideRaw ?? input;
      const { url, error: validationError } = normalizeWebsiteUrlInput(candidate);
      if (validationError) {
        setError(validationError);
        return;
      }
      if (!url) {
        setError("Add a public https:// website URL before scanning.");
        return;
      }
      if (url !== safeSaved) {
        body = { url };
      }
    } else if (!safeSaved) {
      setError("Ask a product lead or workspace owner to add a website URL first.");
      return;
    }

    setScanning(true);
    try {
      const result = await api<CrawlResponse>("/v1/surfaces/" + surface.id + "/crawl", body, "POST");
      setLiveSnapshot(result.snapshot ?? result.surface?.website_snapshot ?? null);
      setLiveCrawledAt(
        result.surface?.website_crawled_at ?? result.snapshot?.crawled_at ?? new Date().toISOString(),
      );
      if (result.surface?.website_url) setInput(result.surface.website_url);
      const count = result.snapshot?.pages_crawled ?? result.snapshot?.pages?.length ?? 0;
      toast(
        count > 0
          ? `Scanned ${count} ${count === 1 ? "page" : "pages"} on ${formatWebsiteHost(result.snapshot?.origin || result.surface?.website_url)}`
          : "Website scan finished",
      );
      onUpdated();
    } catch (err) {
      setError(crawlErrorMessage(err));
    } finally {
      setScanning(false);
    }
  }

  const canClickScan = canScan && !busy && (canManage ? !!input.trim() : !!safeSaved);

  return (
    <section className="surface-website" aria-label="Product website">
      <div className="between wrap surface-website-head">
        <h3>
          <Globe size={15} aria-hidden="true" />
          Website / App URL
        </h3>
        {preview ? (
          <span className="surface-website-status" data-indexed="true">
            <Check size={13} aria-hidden="true" />
            {num(preview.pagesCrawled)} {preview.pagesCrawled === 1 ? "page" : "pages"} indexed
            {crawledAt && (
              <>
                {" · "}
                <time dateTime={crawledAt} title={new Date(crawledAt).toLocaleString()}>
                  {timeAgo(crawledAt)}
                </time>
              </>
            )}
          </span>
        ) : safeSaved ? (
          <span className="surface-website-status" data-indexed="false">
            Not scanned yet
          </span>
        ) : null}
      </div>

      {canManage ? (
        <form
          className="surface-website-form"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            if (dirty) void saveUrl(input);
            else if (canClickScan) void scanWebsite();
          }}
        >
          <div className="surface-website-input-row">
            <input
              className="field"
              type="url"
              name="website_url"
              aria-label="Website or app URL"
              placeholder="https://yourproduct.com"
              value={input}
              disabled={busy}
              maxLength={2048}
              onChange={(e) => {
                setInput(e.currentTarget.value);
                if (error) setError("");
              }}
            />
            {dirty && (
              <button type="submit" className="btn" disabled={busy}>
                {saving && <Spinner />}
                Save
              </button>
            )}
            {!dirty && safeSaved && (
              <button
                type="button"
                className="icon-btn"
                aria-label="Remove website URL"
                title="Remove website URL"
                disabled={busy}
                onClick={() => void saveUrl("")}
              >
                <X size={15} />
              </button>
            )}
          </div>
          {offerDetected && safeDetected && (
            <div className="surface-website-detected" role="status">
              <Sparkles size={14} aria-hidden="true" />
              <span>
                Detected from PostHog: <b>{formatWebsiteHost(safeDetected)}</b>
              </span>
              <button
                type="button"
                className="text-link"
                disabled={busy}
                onClick={() => {
                  setInput(safeDetected);
                  setError("");
                }}
              >
                Use URL
              </button>
            </div>
          )}
          {matchesDetected && <small className="surface-website-badge">Auto-detected from PostHog</small>}
          <div className="actions wrap surface-website-actions">
            {canScan && (
              <Button
                type="button"
                size="sm"
                finish="smoked"
                disabled={!canClickScan}
                loading={scanning}
                onClick={() => void scanWebsite()}
              >
                {preview ? (
                  <RefreshCw size={14} aria-hidden="true" />
                ) : (
                  <ScanSearch size={14} aria-hidden="true" />
                )}
                {scanning ? "Scanning…" : preview ? "Refresh scan" : "Scan website"}
              </Button>
            )}
            {safeSaved && (
              <a className="text-link" href={safeSaved} target="_blank" rel="noopener noreferrer nofollow">
                Open site <ExternalLink size={14} aria-hidden="true" />
              </a>
            )}
            {preview && (
              <button
                type="button"
                className="text-link"
                onClick={() =>
                  ask(
                    `Review our product website and user experience for ${surface.name}. What are the highest-leverage positioning, onboarding, or UX improvements we should prioritize next?`,
                    { lens: "cpo_skeptic" },
                  )
                }
              >
                <MessageSquare size={14} aria-hidden="true" /> Ask expert about site
              </button>
            )}
          </div>
        </form>
      ) : (
        <div className="surface-website-readonly">
          {safeSaved ? (
            <div className="between wrap">
              <a className="text-link" href={safeSaved} target="_blank" rel="noopener noreferrer nofollow">
                {formatWebsiteHost(safeSaved)} <ExternalLink size={14} aria-hidden="true" />
              </a>
              {canScan && (
                <Button
                  type="button"
                  size="sm"
                  disabled={!canClickScan}
                  loading={scanning}
                  onClick={() => void scanWebsite()}
                >
                  {preview ? (
                    <RefreshCw size={14} aria-hidden="true" />
                  ) : (
                    <ScanSearch size={14} aria-hidden="true" />
                  )}
                  {scanning ? "Scanning…" : preview ? "Refresh scan" : "Scan website"}
                </Button>
              )}
            </div>
          ) : (
            <p className="muted">
              No website URL set yet.
              {session.read_only ? "" : " A product lead or owner can add one to ground Ask expert."}
            </p>
          )}
        </div>
      )}

      {scanning && (
        <div className="surface-website-progress" role="status" aria-live="polite">
          <Spinner />
          <span>Scanning public pages and extracting product context…</span>
        </div>
      )}

      {error && (
        <p className="loss surface-website-error" role="alert">
          <CircleAlert size={15} aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}

      {preview ? (
        <div className="surface-website-preview">
          <div className="surface-website-preview-copy">
            <strong>{preview.title}</strong>
            {preview.summary && <p>{preview.summary}</p>}
          </div>
          {preview.keyRoutes.length > 0 && (
            <ul className="surface-website-routes" aria-label="Indexed key pages">
              {preview.keyRoutes.slice(0, 6).map((route) => (
                <li key={route.path + ":" + route.kind} title={route.path}>
                  <span>{routeKindLabels[route.kind] ?? route.kind}</span>
                  <code>{route.path}</code>
                </li>
              ))}
            </ul>
          )}
          {(preview.pages.length > 0 || preview.ctas.length > 0 || preview.pricingCues.length > 0) && (
            <details className="inspection-details surface-website-details">
              <summary>
                Indexed site details ({num(preview.pages.length || preview.pagesCrawled)}{" "}
                {(preview.pages.length || preview.pagesCrawled) === 1 ? "page" : "pages"})
              </summary>
              <div className="stack tight">
                {preview.ctas.length > 0 && (
                  <div className="surface-website-meta-block">
                    <small>Primary calls to action</small>
                    <p>{preview.ctas.slice(0, 6).join(" · ")}</p>
                  </div>
                )}
                {preview.pricingCues.length > 0 && (
                  <div className="surface-website-meta-block">
                    <small>Pricing signals</small>
                    <p>{preview.pricingCues.slice(0, 5).join(" · ")}</p>
                  </div>
                )}
                {preview.pages.length > 0 && (
                  <ul className="surface-website-pages">
                    {preview.pages.map((page) => (
                      <li key={page.url}>
                        <div>
                          <b>{page.title || page.path}</b>
                          <code>{page.path}</code>
                        </div>
                        {(page.meta_description || page.text_excerpt) && (
                          <small>{(page.meta_description || page.text_excerpt).slice(0, 180)}</small>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </details>
          )}
        </div>
      ) : (
        !scanning && (
          <p className="surface-website-hint">
            {safeSaved
              ? "Scan your public pages so Ask expert understands your positioning, key routes, and onboarding flow."
              : "Add your public https:// product URL and scan it so Ask expert knows what your product does — even before customer reports arrive."}
          </p>
        )
      )}
    </section>
  );
}
