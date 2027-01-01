import type { FastifyInstance } from "fastify";
import {
  API_KEY_SCOPE_VALUES,
  AI_MUTABLE_ENTITY_TYPE_VALUES,
  AI_MUTATION_STATUS_VALUES,
  AI_PROVIDER_OR_AGENT_VALUES,
  AUTONOMY_TIER_VALUES,
  EXPERT_LENS_VALUES,
  EXPERT_MESSAGE_ROLE_VALUES,
  HELMER_POWER_TYPE_VALUES,
  MARKET_OPPORTUNITY_STATUS_VALUES,
  PIVOT_ANALYSIS_STATUS_VALUES,
  PIVOT_PATH_TYPE_VALUES,
  GTM_BLUEPRINT_TARGET_TYPE_VALUES,
  PRIMARY_GTM_MOTION_VALUES,
  GTM_BLUEPRINT_STATUS_VALUES,
  GTM_CAMPAIGN_STATUS_VALUES,
  WORKSPACE_ROLE_VALUES,
} from "@prodspan/domain";
import { assistantIds } from "@prodspan/domain/helpers";
import { fields, type Entity } from "./entities";
import { entityPaths } from "./product";

type Schema = Record<string, unknown>;
interface Operation {
  operationId?: string;
  tags?: string[];
  security?: Schema[];
  parameters?: Schema[];
  requestBody?: Schema;
  responses: Record<string, Schema>;
}
interface Document {
  components: { schemas: Record<string, Schema> };
  paths: Record<string, Record<string, Operation>>;
}
const text = { type: "string" },
  flag = { type: "boolean" },
  uuid = { type: "string", format: "uuid" };
const strings = (values: readonly string[]) => ({ ...text, enum: values });
const array = (items: Schema) => ({ type: "array", items });
const object = (properties: Schema, required: string[] = []) => ({ type: "object", properties, required });
const ref = (name: string) => ({ $ref: "#/components/schemas/" + name });
const json = (schema: Schema) => ({ content: { "application/json": { schema } } });
const shape = (entity: Entity) =>
  object(
    Object.fromEntries(
      fields(entity).map((key) => {
        const schema = key.endsWith("_ids")
          ? array(uuid)
          : key.endsWith("_id")
            ? { oneOf: [uuid, { type: "null" }] }
            : key === "website_url"
              ? { oneOf: [{ ...text, format: "uri", maxLength: 2048 }, { type: "null" }] }
              : ["title", "name", "description", "summary", "status", "slug", "pql_definition"].includes(key)
                ? text
                : {};
        return [key, schema];
      }),
    ),
  );
const query = {
  q: { ...text, description: "PQL filter, such as type:friction severity:high" },
  from: {
    ...text,
    description: "Inclusive ISO timestamp, Unix milliseconds or relative time such as now-7d",
  },
  to: { ...text, description: "Exclusive end of the time range. Defaults to now." },
  sort: { ...text, example: "timestamp:desc" },
  cursor: { ...text, description: "Opaque continuation token from the previous page" },
  limit: { type: "integer", minimum: 1, maximum: 500 },
};
const explore = {
  ...query,
  buckets: { type: "integer", minimum: 1, maximum: 240, default: 60 },
  group_by: strings(["facet_type", "signal_type", "severity", "surface_slug", "user_segment"]),
  fields: text,
};
const patch = array(
  object({ op: strings(["add", "remove", "replace", "test"]), path: text, value: {} }, ["op", "path"]),
);
const launchFields = {
  title: text,
  category: text,
  preferred_motions: array(strings(PRIMARY_GTM_MOTION_VALUES)),
  launch_target_date: { type: "string", format: "date" },
  monthly_gtm_budget_usd: { type: "number", minimum: 0 },
  arpu_monthly_usd: { type: "number", minimum: 0 },
  gross_margin_pct: { type: "number", minimum: 0, maximum: 100 },
  bounty_usd_per_1k_views: { type: "number", minimum: 1, maximum: 3 },
  dark_social_multiplier: { type: "number", minimum: 1, maximum: 10 },
};
const money = { type: "number", minimum: 0 };
const campaignFields = {
  campaign_name: text,
  spend_usd: money,
  budget_usd: money,
  clips_or_assets_shipped: { type: "integer", minimum: 0 },
  metadata_json: { type: "object" },
  status: strings(GTM_CAMPAIGN_STATUS_VALUES),
};
const growthQueries: Record<string, Schema> = {
  "radar/opportunities": {
    limit: query.limit,
    cursor: query.cursor,
    q: text,
    status: strings(MARKET_OPPORTUNITY_STATUS_VALUES),
    helmer_power: strings(HELMER_POWER_TYPE_VALUES),
    min_ceiling: { type: "integer" },
    min_dist_feasibility: { type: "integer" },
  },
  "pivot/analyses": { status: strings(PIVOT_ANALYSIS_STATUS_VALUES), surface_id: uuid },
  "gtm/blueprints": {
    blueprint_id: uuid,
    status: strings(GTM_BLUEPRINT_STATUS_VALUES),
    picker: strings(["1"]),
  },
  "gtm/campaigns": {
    blueprint_id: uuid,
    channel_type: strings(PRIMARY_GTM_MOTION_VALUES),
    status: strings(GTM_CAMPAIGN_STATUS_VALUES),
  },
};
const growthChanges: Record<string, Schema> = {
  "pivot/analyses/{id}": object({
    status: strings(PIVOT_ANALYSIS_STATUS_VALUES),
    path: strings(PIVOT_PATH_TYPE_VALUES),
    actuals: { type: "object", additionalProperties: { type: "integer", minimum: 0 } },
    human_decision: text,
    updated_at: { ...text, format: "date-time" },
  }),
  "gtm/blueprints/{id}": object({
    ...launchFields,
    status: strings(GTM_BLUEPRINT_STATUS_VALUES),
    expected_updated_at: { ...text, format: "date-time" },
    refresh_bottleneck: flag,
    checklist: object({
      index: { type: "integer" },
      status: strings(["todo", "in_progress", "done", "not_applicable"]),
    }),
    milestone: object({ offsetDays: { type: "integer" }, completed: flag }),
  }),
  "gtm/campaigns/{id}": object({ ...campaignFields, expected_updated_at: { ...text, format: "date-time" } }),
};
const helperId = strings(assistantIds);
const expertLens = strings(EXPERT_LENS_VALUES);
const expertThread = { id: uuid, title: text, lens: expertLens, helper_id: helperId };
const expertMessage = object({
  id: uuid,
  role: strings(EXPERT_MESSAGE_ROLE_VALUES),
  content_markdown: text,
  lens: expertLens,
  helper_id: helperId,
  structured_cards: array({ type: "object" }),
});
const steer = object({ synthesize: flag, propose: flag, guidance: text });
const evalScope = { eval_suite_id: text, model_id: text };
const inputs: Record<string, Schema> = {
  "ai/threads/{threadId}/checkpoints/{checkpointId}/steer": steer,
  "ai/threads/{threadId}/checkpoints/{checkpointId}/resume": steer,
  "ai/connections/{id}/mcp-lock": object(
    { tools: array({ type: "object" }), aliases: { type: "object", additionalProperties: text } },
    ["tools"],
  ),
  "ai/sagas": object({ steps: { ...array({ type: "object" }), minItems: 2, maxItems: 17 } }, ["steps"]),
  "ai/sagas/{sagaId}/rollback": object({ reason: text }),
  "evals/calibrations": object(evalScope, Object.keys(evalScope)),
  "evals/annotations": object(
    {
      trace_id: text,
      eval_suite_id: text,
      verdict: strings(["pass", "fail", "defer"]),
      split_role: strings(["train", "dev", "test_held_out"]),
      note: text,
      failure_tags: array(text),
    },
    ["trace_id", "eval_suite_id", "verdict", "split_role"],
  ),
  "surfaces/{id}/crawl": object({ url: { ...text, format: "uri", maxLength: 2048 } }),
  "workspaces/{id}": object({
    name: text,
    settings: { type: "object" },
    activation_tier: strings(["core_pulse", "growth_strategy", "full_lifecycle"]),
  }),
  "workspaces/{id}/charter": object({
    iron_laws_json: array(text),
    golden_rules_json: array(text),
    preferences_json: array(text),
    ground_truths_json: array(text),
    glossary_terms_json: { type: "object", additionalProperties: text },
  }),
  "expert/threads": object({
    title: { ...text, minLength: 1, maxLength: 240 },
    lens: expertLens,
    screen_context: { type: "object" },
  }),
  "expert/threads/{id}/messages": object(
    {
      content: { ...text, minLength: 1, maxLength: 8000 },
      helper_id: {
        ...helperId,
        description: "Speaker for this turn. Uses the helper’s default lens unless lens is supplied.",
      },
      lens: expertLens,
      screen_context: { type: "object" },
      provider_override: uuid,
      review_plan: flag,
    },
    ["content"],
  ),
  "ai/bridge/confirm": object(
    {
      user_code: { ...text, pattern: "^[A-Za-z0-9]{4}-[A-Za-z0-9]{4}$", writeOnly: true },
      connection_id: { type: ["string", "null"], format: "uuid" },
      expected_agent: strings([
        "claude_code",
        "codex_cli",
        "antigravity",
        "cursor",
        "gemini_cli",
        "custom_mcp",
      ]),
    },
    ["user_code"],
  ),
  "radar/opportunities": object(
    {
      title: text,
      category: text,
      persona: text,
      problemStatement: text,
      proposedSolution: text,
      whyNowCatalyst: text,
      asymmetricWedge: text,
      helmerPowerType: strings(HELMER_POWER_TYPE_VALUES),
      buyerBudgetLine: text,
      painCitations: array({ type: "object" }),
    },
    ["title", "category"],
  ),
  "radar/mine": object({
    sourceKind: text,
    community: strings(["hn", "reddit"]),
    query: text,
    records: array({ type: "object" }),
  }),
  "radar/opportunities/{id}/promote": object({ surface_id: uuid }),
  "pivot/analyses": object(
    { surface_id: uuid, measurements: { type: "object", additionalProperties: { type: "number" } } },
    ["surface_id"],
  ),
  "gtm/blueprints": object(
    {
      ...launchFields,
      target_entity_type: strings(GTM_BLUEPRINT_TARGET_TYPE_VALUES),
      target_entity_id: uuid,
    },
    ["target_entity_type", "target_entity_id"],
  ),
  "gtm/campaigns": object(
    {
      ...campaignFields,
      blueprint_id: uuid,
      channel_type: strings(PRIMARY_GTM_MOTION_VALUES),
      utm_campaign: text,
    },
    ["blueprint_id", "channel_type", "utm_campaign", "campaign_name"],
  ),
  "gtm/ingest/attribution": object(
    {
      batch_id: text,
      events: {
        ...array(
          object(
            {
              signal_type: strings([
                "gtm_campaign_metric",
                "acquisition_funnel_drop",
                "viral_referral_event",
              ]),
              timestamp: { ...text, format: "date-time" },
              signal_id: uuid,
              event_id: uuid,
              idempotency_key: { ...text, minLength: 8, maxLength: 256 },
              workspace_id: uuid,
              surface_id: uuid,
              surface_slug: text,
              user_id_hash: { ...text, pattern: "^usr_[0-9a-f]{32,64}$" },
              account_arr_usd: { type: "number", minimum: 0 },
              referrer_actor_hash: { ...text, pattern: "^usr_[0-9a-f]{32,64}$" },
              referral_mechanic: strings([
                "artifact_watermark",
                "invite_to_unlock",
                "affiliate_code",
                "public_embed",
              ]),
              funnel_step: strings([
                "landing_visit",
                "signup_started",
                "signup_completed",
                "aha_activated",
                "paywall_viewed",
                "checkout_started",
                "paid_converted",
              ]),
              campaign_id: uuid,
              blueprint_id: uuid,
              channel_type: strings(PRIMARY_GTM_MOTION_VALUES),
              utm_campaign: text,
              utm_medium: text,
              utm_source: text,
              metrics: { type: "object", additionalProperties: { type: "number" } },
              attributes: { type: "object", additionalProperties: text },
              numeric_attributes: { type: "object", additionalProperties: { type: "number" } },
            },
            ["signal_type", "timestamp"],
          ),
        ),
        minItems: 1,
        maxItems: 1000,
      },
    },
    ["events"],
  ),
  "auth/register": object(
    {
      email: { ...text, format: "email" },
      password: { ...text, minLength: 12, maxLength: 512, writeOnly: true },
      name: text,
      workspace_name: text,
    },
    ["email", "password", "name"],
  ),
  "auth/login": object({ email: { ...text, format: "email" }, password: { ...text, writeOnly: true } }, [
    "email",
    "password",
  ]),
  "api-keys": object(
    {
      name: text,
      prefix_kind: strings(["ps_ing", "ps_mcp", "ps_qry", "ps_adm"]),
      scopes: array(strings(API_KEY_SCOPE_VALUES)),
      expires_at: { ...text, format: "date-time" },
      ip_allowlist: array(text),
      surface_allowlist: array(uuid),
    },
    ["name", "prefix_kind"],
  ),
  workspaces: object({ name: text, slug: text }, ["name", "slug"]),
  releases: object(
    {
      surface_id: uuid,
      version_tag: text,
      commit_sha: { ...text, pattern: "^[a-fA-F0-9]{7,64}$" },
      deployed_at: { ...text, format: "date-time" },
      title: text,
      repo_full_name: text,
      pr_number: { type: "integer" },
      pr_url: { ...text, format: "uri" },
      author_handle: text,
    },
    ["surface_id", "version_tag", "commit_sha"],
  ),
  "signals/explore": object(explore),
  "signals/export": object({
    ...query,
    format: strings(["csv", "ndjson"]),
    max_rows: { type: "integer", minimum: 1, maximum: 50000 },
  }),
  views: object(
    {
      name: text,
      route: text,
      pql_query: text,
      view_config: { type: "object" },
      is_shared: flag,
      is_pinned: flag,
    },
    ["name"],
  ),
  "ai/mutations": object(
    {
      entity_type: strings(AI_MUTABLE_ENTITY_TYPE_VALUES),
      entity_id: uuid,
      operation: strings(["patch", "link", "create"]),
      patch_ops: patch,
      rationale: text,
      title: text,
      citations: array({}),
    },
    ["entity_type", "patch_ops", "rationale"],
  ),
  "issues/{id}/promote": object(
    { target_type: strings(["opportunity", "bet"]), parent_ost_node_id: uuid, title: text },
    ["target_type"],
  ),
  "issues/{id}/merge": object({ target_issue_id: uuid }, ["target_issue_id"]),
  "issues/{id}/split": object({ title: text, evidence_ids: array(uuid) }, ["title", "evidence_ids"]),
  "bets/{id}/outcome-check": object({ window: strings(["d7", "d30", "m3"]) }, ["window"]),
  "bets/{id}/forecast": object({
    base_scope_story_points_or_eng_days: { type: "number" },
    engineers_allocated: { type: "number" },
    open_dependency_blockers: { type: "integer" },
    propose: flag,
  }),
  mcp: object({ jsonrpc: { const: "2.0" }, id: {}, method: text, params: { type: "object" } }, [
    "jsonrpc",
    "method",
  ]),
};
const schemas = {
  Problem: object(
    {
      type: text,
      title: text,
      status: { type: "integer" },
      code: text,
      detail: text,
      instance: text,
      error: object({ code: text, request_id: text, retryable: flag }),
    },
    ["code", "detail", "status"],
  ),
  AuthOptions: object({ signup: { type: "boolean" }, oidc: { type: "boolean" } }, ["signup", "oidc"]),
  Onboarding: object(
    {
      surfaces: array(object({ id: uuid, slug: text, name: text })),
      sources: array(
        object({
          id: uuid,
          provider: text,
          name: text,
          status: text,
          surface_slug: { type: ["string", "null"] },
          last_synced_at: { type: ["string", "null"], format: "date-time" },
          last_webhook_at: { type: ["string", "null"], format: "date-time" },
          last_webhook_accepted: { type: ["integer", "null"] },
          consecutive_failures: { type: "integer" },
          latest_sync: { type: ["string", "null"] },
        }),
      ),
      idea: {
        anyOf: [
          { type: "null" },
          object({
            id: uuid,
            title: text,
            status: strings(["shortlisted", "rejected_generic", "promoted_to_bet"]),
            pain_evidence_count: { type: "integer" },
            promoted_bet_id: { type: ["string", "null"], format: "uuid" },
          }),
        ],
      },
      bets: array(object({ surface_id: uuid, title: text })),
      plans: array(object({ surface_id: uuid, id: uuid, title: text, campaigns: { type: "integer" } })),
      signals: {
        description: "Non-deleted signals from the last 30 days, or null while analytics is unavailable.",
        anyOf: [
          { type: "null" },
          array(
            object({
              surface_slug: text,
              total: { type: "integer" },
              tracked: { type: "integer" },
              imported: { type: "integer" },
            }),
          ),
        ],
      },
    },
    ["surfaces", "sources", "idea", "bets", "plans", "signals"],
  ),
  Identity: object({
    user: object({ id: uuid, email: text, full_name: text }),
    workspace_id: uuid,
    workspaces: array({ type: "object" }),
    role: strings(WORKSPACE_ROLE_VALUES),
    demo: flag,
    read_only: flag,
  }),
  Signal: object({
    signal_id: uuid,
    workspace_id: uuid,
    surface_id: uuid,
    surface_slug: text,
    timestamp: text,
    facet_type: text,
    signal_type: text,
    severity: text,
    source: text,
  }),
  Exploration: object({
    signals: array(ref("Signal")),
    histogram: array(object({ timestamp: text, count: { type: "integer" }, groups: { type: "object" } })),
    facets: { type: "object" },
    compiled_filters: array({}),
    releases: array(
      object({
        id: uuid,
        title: text,
        deployed_at: text,
        version_tag: text,
        commit_sha: text,
        surface_id: { oneOf: [uuid, { type: "null" }] },
      }),
    ),
    pagination: object({ total: { type: "integer" }, next_cursor: { type: ["string", "null"] } }),
  }),
};
const anonymous =
  /^(?:healthz?|readyz?|openapi\.json|auth\/(?:options|login|register|oidc(?:\/callback)?)|ai\/bridge\/(?:device|token))$/;
const lists = new Set([
  "radar/opportunities",
  "gtm/blueprints",
  "gtm/campaigns",
  "overview/attention-feed",
  "expert/threads",
  "briefings",
  "issues/{id}/signals",
  "releases",
  "views",
  "api-keys",
  "audit-logs",
  "ai/mutations",
  "workspaces",
  "workspaces/{id}/members",
]);
const response = (name: string, schema: Schema) => ({ description: name, ...json(schema) });

/** Document the routes Fastify actually registered, including connector and AI plugins.
 * Keeping this step separate from serialization preserves extension fields on API records. */
export function apiDocument(app: FastifyInstance) {
  const doc = structuredClone(app.swagger()) as unknown as Document;
  Object.assign(doc.components.schemas, schemas);
  const routes = new Map<string, Entity>(Object.entries(entityPaths));
  for (const entity of routes.values()) doc.components.schemas[entity] = shape(entity);
  for (const [path, operations] of Object.entries(doc.paths)) {
    const name = path.replace(/^\/(?:v1\/)?/, "");
    const collection = name.replace(/\/\{id\}$/, "");
    const entity = routes.get(collection);
    for (const [method, template] of Object.entries(operations)) {
      if (!template.responses) continue;
      // Fastify may share a single schema between the methods of an app.route().
      // Clone per operation so editing DELETE cannot change PATCH's ID, body or status.
      const op = structuredClone(template);
      operations[method] = op;
      op.operationId = method + path.replace(/[^\w]+/g, "_").replace(/_$/, "");
      op.tags = [name.split("/")[0]!];
      if (anonymous.test(name)) op.security = [];
      if (name === "mcp") op.security = [{ apiKey: [] }];
      if (name === "onboarding" || name === "ai/bridge/confirm") op.security = [{ session: [] }];
      if (name === "integrations/slack/actions") {
        op.security = [];
        op.requestBody = {
          content: {
            "application/x-www-form-urlencoded": { schema: object({ payload: text }, ["payload"]) },
          },
        };
        op.parameters = ["X-Slack-Signature", "X-Slack-Request-Timestamp"].map((name) => ({
          name,
          in: "header",
          required: true,
          schema: text,
        }));
      }
      if (name === "releases" && method === "get")
        op.parameters = [
          { in: "query", name: "surface_id", schema: uuid },
          { in: "query", name: "limit", schema: query.limit },
        ];
      if (name === "issues/{id}/signals" && method === "get")
        (op.parameters ??= []).push(
          ...Object.entries(query).map(([name, schema]) => ({ name, in: "query", schema })),
        );
      if (
        name !== "integrations/slack/actions" &&
        name !== "mcp" &&
        !anonymous.test(name) &&
        ["post", "put", "patch", "delete"].includes(method)
      ) {
        (op.parameters ??= []).push({
          in: "header",
          name: "X-ProdSpan-CSRF",
          description:
            "Required for writes made with a browser session. Copy the prodspan_csrf cookie value.",
          schema: text,
        });
      }
      if (method === "get" && name === "ai/mutations") {
        const params = {
          q: {
            ...text,
            maxLength: 500,
            description:
              "Literal search across title, rationale, agent, entity type and proposed or applied JSON patch paths.",
          },
          status: strings([...AI_MUTATION_STATUS_VALUES, "all"]),
          target_entity_type: strings(AI_MUTABLE_ENTITY_TYPE_VALUES),
          target_entity_id: uuid,
          sagaId: uuid,
          autonomy_tier: strings(AUTONOMY_TIER_VALUES),
          origin_agent: strings(AI_PROVIDER_OR_AGENT_VALUES),
          tainted: flag,
          cursor: query.cursor,
          limit: query.limit,
        };
        op.parameters = Object.entries(params).map(([name, schema]) => ({ in: "query", name, schema }));
      }
      if (method === "get" && name === "expert/demo") {
        op.parameters = [
          { in: "query", name: "helper_id", schema: helperId },
          { in: "query", name: "lens", schema: expertLens },
        ];
      }
      if (method === "post" && name === "expert/threads/{id}/messages") {
        (op.parameters ??= []).push(
          {
            in: "header",
            name: "Idempotency-Key",
            required: true,
            schema: { ...text, minLength: 1, maxLength: 128 },
          },
          { in: "header", name: "Last-Event-ID", schema: { type: "integer", minimum: 0, maximum: 100000 } },
        );
      }
      if (method === "get" && (name === "briefings" || name === "expert/threads")) {
        const briefing = name === "briefings";
        const params = {
          q: { ...text, maxLength: 240, description: "Case-insensitive text in the title or body." },
          cursor: uuid,
          limit: { type: "integer", minimum: 1, maximum: briefing ? 60 : 100, default: briefing ? 20 : 30 },
          ...(briefing
            ? {
                cadence: strings(["daily", "weekly"]),
                thread_id: uuid,
                period: text,
                surface_ids: { ...text, description: "Comma-separated surface UUIDs." },
              }
            : { lens: strings(EXPERT_LENS_VALUES) }),
        };
        op.parameters = Object.entries(params).map(([name, schema]) => ({ in: "query", name, schema }));
      }
      if (method === "get" && (name === "north-star" || name === "north-star/{id}")) {
        (op.parameters ??= []).push(
          ...Object.entries({ from: query.from, to: query.to }).map(([name, schema]) => ({
            in: "query",
            name,
            schema,
          })),
        );
      }
      if (name === "ai/mutations" && method === "post") {
        (op.parameters ??= []).push({
          in: "header",
          name: "X-ProdSpan-Workspace-Id",
          schema: uuid,
          description: "Required with a paired agent credential.",
        });
      }
      if (method === "post" || method === "patch" || method === "put") {
        const body = entity
          ? ref(entity)
          : Object.hasOwn(inputs, name)
            ? inputs[name]
            : /^ai\/mutations\/\{id\}\/(approve|reject|rollback)$/.test(name)
              ? object({ edited_patch_ops: patch, reason: text, approval_note: text })
              : undefined;
        if (body) op.requestBody = json(body);
        if (method === "patch" && growthChanges[name]) op.requestBody = json(growthChanges[name]);
        if (method === "post" && name === "radar/mine")
          op.requestBody = {
            content: {
              "application/json": { schema: inputs[name] },
              "multipart/form-data": {
                schema: object({ file: { type: "string", format: "binary" } }, ["file"]),
              },
            },
          };
        if (method === "patch" && name === "workspaces/{id}/members/{user}")
          op.requestBody = {
            required: true,
            ...json(object({ role: strings(WORKSPACE_ROLE_VALUES) }, ["role"])),
          };
      }
      if (method === "get" && (name === "signals" || name === "signals/explore")) {
        op.parameters = Object.entries(name === "signals" ? query : explore).map(([key, schema]) => ({
          in: "query",
          name: key,
          schema,
        }));
      }
      const queryShape = growthQueries[name];
      if (method === "get" && queryShape)
        op.parameters = Object.entries(queryShape).map(([name, schema]) => ({ in: "query", name, schema }));
      const success =
        method === "post" &&
        (entity ||
          [
            "expert/threads",
            "views",
            "releases",
            "workspaces/{id}/members",
            "auth/register",
            "workspaces",
            "api-keys",
            "radar/opportunities",
            "radar/opportunities/{id}/promote",
            "pivot/analyses",
            "gtm/blueprints",
            "gtm/campaigns",
            "issues/{id}/promote",
            "issues/{id}/links",
            "specs/{id}/export-github",
          ].includes(name))
          ? "201"
          : method === "post" && ["ai/mutations", "ai/sagas", "gtm/ingest/attribution"].includes(name)
            ? "202"
            : method === "delete" &&
                (entity ||
                  [
                    "mcp",
                    "api-keys/{id}",
                    "views/{id}",
                    "workspaces/{id}/members/{user}",
                    "expert/threads/{id}",
                  ].includes(name))
              ? "204"
              : "200";
      const value = { type: ["number", "null"] };
      const model =
        method === "get" && entity === "north_star_metric"
          ? {
              allOf: [
                ref(entity),
                object({
                  current_value: value,
                  previous_value: value,
                  delta: value,
                  period_delta_pct: value,
                  sample_count: { type: ["integer", "null"] },
                  freshness_at: { type: ["string", "null"], format: "date-time" },
                  measurement_formula: { type: ["string", "null"] },
                  measurement_status: strings(["live", "stored", "insufficient_data"]),
                }),
              ],
            }
          : entity
            ? ref(entity)
            : name === "signals" || name === "signals/{id}"
              ? ref("Signal")
              : name === "signals/explore"
                ? ref("Exploration")
                : name === "auth/options"
                  ? ref("AuthOptions")
                  : name === "onboarding"
                    ? ref("Onboarding")
                    : ["auth/me", "auth/login", "auth/register"].includes(name)
                      ? ref("Identity")
                      : { type: "object" };
      const isList =
        method === "get" && ((entity && collection === name) || lists.has(name) || name === "signals");
      if (success !== "200") delete op.responses["200"];
      if (success === "204") op.responses[success] = { description: "No content" };
      else if (name === "expert/threads") {
        const thread = object(expertThread);
        op.responses[success] = response(
          "Thread with latest speaker when available",
          isList ? array(thread) : thread,
        );
      } else if (method === "get" && name === "expert/threads/{id}") {
        op.responses[success] = response(
          "Thread and saved speakers by turn",
          object({ ...expertThread, messages: array(expertMessage) }),
        );
      } else if (method === "get" && name === "expert/demo") {
        op.responses[success] = response("Read-only sample answer", expertMessage);
      } else if (
        (method === "get" && ["signals/stream", "mcp"].includes(name)) ||
        (name === "expert/threads/{id}/messages" && method === "post")
      ) {
        op.responses[success] = {
          description:
            name === "expert/threads/{id}/messages"
              ? "Server-sent events. The meta event includes helperId when provided for this turn."
              : "Server-sent events",
          content: { "text/event-stream": { schema: text } },
        };
      } else if (name === "metrics") {
        op.responses[success] = {
          description: "Prometheus text exposition",
          content: { "text/plain": { schema: text } },
        };
      } else if (name === "signals/export") {
        op.responses[success] = {
          description: "Streamed download",
          content: { "text/csv": { schema: text }, "application/x-ndjson": { schema: text } },
        };
      } else if (isList || entity || "$ref" in model || success !== "200") {
        op.responses[success] = response(
          success === "202" ? (name === "ai/mutations" ? "Pending review" : "Accepted") : "Success",
          isList ? array(model) : model,
        );
      }
      if (
        method === "get" &&
        [
          "radar/opportunities",
          "expert/threads",
          "briefings",
          "issues/{id}/signals",
          "bets",
          "decisions",
          "specs",
        ].includes(name)
      )
        op.responses[success]!.headers = {
          "X-Next-Cursor": { schema: text, description: "Continuation token, absent on the last page." },
        };
      if (method === "post" && name === "radar/mine") {
        op.responses["202"] = response("Queued search", object({ job_id: uuid }, ["job_id"]));
        op.responses["200"] = response(
          "Imported citations",
          object({ citations: array({ type: "object" }), submitted: { type: "integer" } }),
        );
      }
      if (method === "get" && name === "ai/mutations") {
        const integer = { type: "integer", minimum: 0 };
        op.responses[success]!.headers = {
          "X-Next-Cursor": {
            schema: text,
            description: "Opaque token for the next page, absent at the end.",
          },
          "X-Total-Count": { schema: integer, description: "Matches across all pages." },
          "X-Status-Counts": {
            schema: text,
            description: "JSON status counts for all matching rows before the status filter.",
          },
          "X-Origin-Agents": { schema: text, description: "JSON list of all origins in this workspace." },
          "X-Recent-Auto-Applied": {
            schema: integer,
            description: "Automatic applications in this workspace in the last five minutes.",
          },
        };
      }
      op.responses.default = {
        description: "Request error",
        content: { "application/problem+json": { schema: ref("Problem") } },
      };
    }
  }
  return doc;
}
