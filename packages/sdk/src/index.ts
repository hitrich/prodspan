import type { z } from "zod";
import type { OpenProductSignalV1Schema } from "./signal.js";

export type * from "./signal.js";

export type SignalInput = z.input<typeof OpenProductSignalV1Schema>;
export type CaptureInput = Omit<SignalInput, "schema_version" | "signal_id" | "source" | "timestamp"> &
  Partial<Pick<SignalInput, "signal_id" | "source" | "timestamp">>;
export interface Receipt {
  batch_id: string;
  accepted: number;
  rejected: number;
  deduplicated: number;
  errors: { index: number; message: string }[];
}
export interface ClientOptions {
  endpoint?: string;
  ingestKey?: string;
  baseUrl?: string;
  apiKey?: string;
  defaultSurface?: string;
  releaseSha?: string;
  environment?: SignalInput["environment"];
  batchSize?: number;
  flushAt?: number;
  flushMs?: number;
  flushIntervalMs?: number;
  maxQueueSize?: number;
  hashUserIdsLocally?: boolean;
  onError?: (error: unknown) => void;
  onReceipt?: (receipt: Receipt) => void;
}
type Segment = NonNullable<SignalInput["actor"]>["user_segment"];
export class ProdSpan {
  private readonly url: string;
  private readonly batchSize: number;
  private queue: SignalInput[] = [];
  private pending?: Promise<Receipt[]>;
  private timer?: ReturnType<typeof setTimeout>;
  private actor: SignalInput["actor"] = {};
  constructor(private options: ClientOptions) {
    const endpoint = options.endpoint
      ? new URL(options.endpoint)
      : new URL("/v1/ingest/signals", options.baseUrl);
    if (endpoint.protocol !== "https:" && !["localhost", "127.0.0.1", "[::1]"].includes(endpoint.hostname))
      throw new Error("Use TLS for remote ingestion");
    if (
      !options.ingestKey &&
      !options.apiKey &&
      (typeof location === "undefined" || endpoint.origin !== location.origin)
    )
      throw new Error("Provide an ingestion key or a same-origin proxy");
    this.url = endpoint.toString();
    this.batchSize = Math.max(1, Math.min(1000, options.batchSize ?? options.flushAt ?? 20));
  }
  identifyAccount(
    actor:
      | NonNullable<SignalInput["actor"]>
      | { accountId: string; arr?: number; domain?: string; name?: string; segment?: Segment },
  ) {
    this.actor =
      "accountId" in actor
        ? {
            account_id: actor.accountId,
            account_arr: actor.arr,
            account_domain: actor.domain,
            account_name: actor.name,
            user_segment: actor.segment,
          }
        : { ...actor };
  }
  capture(input: CaptureInput) {
    if (this.queue.length >= (this.options.maxQueueSize ?? 500)) throw new Error("ProdSpan buffer full");
    const signal: SignalInput = {
      source: "sdk_ts",
      signal_id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      surface_slug: this.options.defaultSurface,
      environment: this.options.environment,
      release_sha: this.options.releaseSha,
      ...input,
      schema_version: "ops/v1",
      actor: { ...this.actor, ...input.actor },
    };
    this.queue.push(signal);
    if (!this.timer || this.queue.length >= this.batchSize) {
      clearTimeout(this.timer);
      this.timer = setTimeout(
        () => {
          void this.flush().catch((error) => this.options.onError?.(error));
        },
        this.queue.length >= this.batchSize
          ? 0
          : (this.options.flushMs ?? this.options.flushIntervalMs ?? 3000),
      );
    }
    return signal.signal_id;
  }
  trackFeedback(input: {
    signalType?: SignalInput["signal_type"];
    title: string;
    body?: string;
    accountId?: string;
    metrics?: Record<string, number>;
  }) {
    return this.capture({
      signal_category: "qualitative",
      facet_type: "feedback",
      signal_type: input.signalType ?? "support_ticket",
      title: input.title,
      body: input.body,
      actor: input.accountId ? { account_id: input.accountId } : undefined,
      metrics: input.metrics,
    });
  }
  trackAiEval(input: {
    surface?: string;
    model: string;
    promptVersion?: string;
    evalName?: string;
    evalPassed: boolean;
    evalScore?: number;
    inputTokens: number;
    outputTokens: number;
    cachedTokens?: number;
    latencyMs: number;
    costUsd: number;
    userUndo?: boolean;
    accountId?: string;
    revenueUsd?: number;
    retryCount?: number;
  }) {
    return this.capture({
      signal_category: "ai_eval",
      facet_type: input.evalPassed ? "adoption" : "eval_fail",
      signal_type: input.evalPassed ? "feature_adoption" : "ai_eval_regression",
      title: input.evalName || "AI evaluation",
      surface_slug: input.surface ?? this.options.defaultSurface,
      actor: input.accountId ? { account_id: input.accountId } : undefined,
      metrics: { attributed_revenue_usd: input.revenueUsd ?? 0 },
      ai_telemetry: {
        model: input.model,
        prompt_version: input.promptVersion,
        eval_name: input.evalName,
        eval_passed: input.evalPassed,
        eval_score: input.evalScore,
        input_tokens: input.inputTokens,
        output_tokens: input.outputTokens,
        cached_tokens: input.cachedTokens,
        latency_ms: input.latencyMs,
        cost_usd: input.costUsd,
        user_undo: input.userUndo,
        retry_count: input.retryCount,
      },
    });
  }
  async trackFunnelDrop(input: {
    funnelName: string;
    funnelStep: string;
    accountId?: string;
    userId?: string;
    errorSignature?: string;
    metrics?: Record<string, number>;
  }) {
    let user_id_hash: string | undefined;
    if (input.userId && this.options.hashUserIdsLocally) {
      const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(input.userId));
      user_id_hash =
        "usr_" + Array.from(new Uint8Array(bytes), (b) => b.toString(16).padStart(2, "0")).join("");
    }
    return this.capture({
      signal_category: "quantitative",
      facet_type: "friction",
      signal_type: "funnel_dropoff",
      title: input.funnelName + " · " + input.funnelStep,
      actor: { ...this.actor, account_id: input.accountId ?? this.actor?.account_id, user_id_hash },
      attributes: input.userId && !user_id_hash ? { user_id: input.userId } : {},
      metrics: input.metrics,
      context: {
        funnel_name: input.funnelName,
        funnel_step: input.funnelStep,
        error_signature: input.errorSignature,
      },
    });
  }
  flush(): Promise<Receipt[]> {
    clearTimeout(this.timer);
    this.timer = undefined;
    return (this.pending ??= this.drain().finally(() => {
      this.pending = undefined;
    }));
  }
  private async drain() {
    const receipts: Receipt[] = [];
    while (this.queue.length) {
      const signals = this.queue.slice(0, this.batchSize);
      const body = JSON.stringify({ signals });
      const key = crypto.randomUUID();
      const bearer = this.options.ingestKey ?? this.options.apiKey;
      for (let attempt = 0; ; attempt++) {
        const res = await fetch(this.url, {
          method: "POST",
          body,
          headers: {
            ...(bearer ? { Authorization: "Bearer " + bearer } : {}),
            "Content-Type": "application/json",
            "Idempotency-Key": key,
          },
          signal: AbortSignal.timeout(15000),
          redirect: "error",
          keepalive: body.length < 16000,
        }).catch((error) => {
          if (attempt >= 3) throw error;
          return null;
        });
        if (res?.ok) {
          const receipt = (await res.json()) as Receipt;
          receipts.push(receipt);
          this.queue.splice(0, signals.length);
          this.options.onReceipt?.(receipt);
          break;
        }
        if (res && ((res.status !== 429 && res.status < 500) || attempt >= 3))
          throw new Error("Signal ingest failed (" + res.status + ")");
        const retry = Number(res?.headers.get("retry-after")) * 1000;
        await new Promise((resolve) =>
          setTimeout(resolve, Math.min(30_000, retry || 250 * 2 ** attempt + Math.random() * 100)),
        );
      }
    }
    return receipts;
  }
  /** Opt-in browser measurements. Only element tags are captured, never DOM text or input values. */
  observeBrowser() {
    const pagehide = () => void this.flush().catch((error) => this.options.onError?.(error));
    let last: EventTarget | null = null,
      lastTime = 0,
      count = 0;
    const click = (event: MouseEvent) => {
      if (!event.isTrusted) return;
      count = last === event.target && event.timeStamp - lastTime < 500 ? count + 1 : 1;
      last = event.target;
      lastTime = event.timeStamp;
      if (count === 3)
        this.capture({
          title: "Repeated clicks",
          signal_category: "quantitative",
          signal_type: "rage_click",
          facet_type: "friction",
          context: { selector: (event.target as Element)?.tagName },
        });
    };
    const observer =
      typeof PerformanceObserver !== "undefined"
        ? new PerformanceObserver((list) => {
            for (const entry of list.getEntries()) {
              const shift = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
              const cls = shift.hadRecentInput ? 0 : (shift.value ?? 0);
              if (cls > 0.1 || entry.duration > 200)
                this.capture({
                  title: "Web performance regression",
                  signal_category: "quantitative",
                  signal_type: "latency_cls_spike",
                  facet_type: "latency_cls",
                  metrics: { cls_score: cls, latency_ms: entry.duration },
                });
            }
          })
        : undefined;
    if (observer)
      for (const type of ["event", "layout-shift"])
        if (PerformanceObserver.supportedEntryTypes.includes(type))
          observer.observe({ type, buffered: true });
    window.addEventListener("pagehide", pagehide);
    document.addEventListener("click", click);
    return () => {
      observer?.disconnect();
      window.removeEventListener("pagehide", pagehide);
      document.removeEventListener("click", click);
    };
  }
}
export { ProdSpan as ProdSpanClient };

interface Span {
  name: string;
  attributes: Record<string, unknown>;
  status: { code: number };
  duration: readonly [number, number];
  spanContext(): { traceId: string; spanId: string };
}
export class ProdSpanSpanProcessor {
  constructor(private client: ProdSpan) {}
  onStart() {}
  onEnd(span: Span) {
    const attrs = Object.entries(span.attributes).filter(
      ([key]) => key.startsWith("gen_ai.") || key.startsWith("prodspan."),
    );
    if (!attrs.length && span.status.code !== 2) return;
    const context = span.spanContext();
    const telemetry = Object.fromEntries(attrs);
    const model = telemetry["gen_ai.request.model"] ?? telemetry["gen_ai.response.model"];
    const latency = span.duration[0] * 1000 + span.duration[1] / 1e6;
    const grade = telemetry["prodspan.eval.passed"] ?? telemetry["prodspan.ai.eval.passed"];
    const passed = String(grade) === "true" ? true : String(grade) === "false" ? false : undefined;
    const failed = span.status.code === 2;
    const tokens = (field: string) => Math.max(0, Math.trunc(Number(telemetry[field]) || 0));
    const score = Number(telemetry["prodspan.eval.score"]);
    this.client.capture({
      source: "otlp_http",
      signal_category: model ? "ai_eval" : "quantitative",
      signal_type:
        model && passed === false ? "ai_eval_regression" : failed ? "ux_friction" : "feature_adoption",
      facet_type: model && passed === false ? "eval_fail" : failed ? "friction" : "adoption",
      title: span.name.slice(0, 300) || "Telemetry span",
      severity: failed ? "high" : "info",
      ...(typeof telemetry["prodspan.surface"] === "string"
        ? { surface_slug: telemetry["prodspan.surface"] }
        : {}),
      ...(model
        ? {
            ai_telemetry: {
              model: String(model).slice(0, 128),
              provider:
                String(telemetry["gen_ai.provider.name"] ?? telemetry["gen_ai.system"] ?? "").slice(0, 64) ||
                undefined,
              input_tokens: tokens("gen_ai.usage.input_tokens"),
              cached_tokens: tokens("gen_ai.usage.cache_read.input_tokens"),
              output_tokens: tokens("gen_ai.usage.output_tokens"),
              cost_usd: Math.max(0, Number(telemetry["prodspan.cost_usd"]) || 0),
              latency_ms: latency,
              eval_passed: passed,
              eval_score: score >= 0 && score <= 1 ? score : undefined,
            },
          }
        : {}),
      attributes: Object.fromEntries(
        attrs
          .filter(
            ([key]) =>
              !/prompt|completion|content|input\.messages|output\.messages|system_instructions|tool\.(call\.arguments|call\.result)/i.test(
                key,
              ),
          )
          .map(([key, v]) => [key, String(v).slice(0, 1024)]),
      ),
      metrics: { latency_ms: latency },
      context: { trace_id: context.traceId, span_id: context.spanId },
    });
  }
  async forceFlush() {
    await this.client.flush();
  }
  async shutdown() {
    await this.forceFlush();
  }
}
