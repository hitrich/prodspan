import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { registerMcp } from "@prodspan/mcp-server";
import { withWorkspace } from "@prodspan/db";
import { requestPlaybook } from "@prodspan/ai-expert/api";
import { charterFor, glossaryMarkdown, simulateMarginImpact } from "@prodspan/ai-expert";
import type { Principal } from "@prodspan/domain";
import { auth } from "./auth";
import { found, problem, uuid, redis, type Row } from "./http";
import { graph, listEntities, forecast } from "./product";
import { surfaces } from "./overview";
import { issuesPage } from "./issues";
import { snapshot } from "./entities";
import { proposeMutation } from "./ledger";
import { selection, signalPage } from "./signals";

async function call(p: Principal, name: string, input: Row): Promise<unknown> {
  const ws = p.workspace_id;
  if (!p.scopes?.some((s) => s === "admin:all" || s === "mcp:read")) {
    if (["get_unicorn_candidates", "get_gtm_blueprint", "propose_pivot"].includes(name))
      problem(403, "A workspace MCP key is required", "INSUFFICIENT_SCOPE");
    const required = ["query_signals", "search_customer_evidence"].includes(name)
      ? "signals:read"
      : ["get_ost_and_bets", "get_decision_playbook"].includes(name)
        ? "strategy:read"
        : "query:read";
    if (!p.scopes?.includes(required)) problem(403, "Insufficient read scope", "INSUFFICIENT_SCOPE");
  }
  const rows = (sql: string, params: unknown[] = []) =>
    withWorkspace(ws, async (db) => (await db.query(sql, params)).rows);
  const surface = uuid.optional().parse(input.surface_id);
  const count = z.coerce.number().int().min(1).max(100).default(25).parse(input.limit);
  const create = (entity_type: string, data: Row, rationale: string) =>
    proposeMutation(p, {
      entity_type,
      operation: "create",
      rationale,
      tainted_context_warning: true,
      patch_ops: Object.entries(data)
        .filter(([, value]) => value !== undefined)
        .map(([k, value]) => ({ op: "add", path: "/" + k, value })),
    });
  switch (name) {
    case "get_unicorn_candidates":
      return rows(
        `SELECT id, title, category, why_now_catalyst, asymmetric_wedge, helmer_power_type, buyer_budget_line,
            product_weight_pct, distribution_weight_pct, unicorn_ceiling_score, distribution_feasibility_score, pain_evidence_count,
            evidence_citations_json, true AS tainted_context_warning
           FROM market_opportunities WHERE status='shortlisted' AND deleted_at IS NULL
             AND ($1::uuid IS NULL OR id=$1) ORDER BY unicorn_ceiling_score DESC,distribution_feasibility_score DESC,id LIMIT $2`,
        [uuid.optional().parse(input.opportunity_id), count],
      );
    case "get_gtm_blueprint": {
      const id = uuid.optional().parse(input.blueprint_id);
      const target = uuid.optional().parse(input.target_entity_id);
      const blueprint = found(
        (
          await rows(
            `SELECT b.*, (
           SELECT coalesce(jsonb_agg(c ORDER BY c.updated_at DESC),'[]'::jsonb)
           FROM gtm_channel_campaigns c WHERE c.blueprint_id=b.id AND c.deleted_at IS NULL
         ) AS campaigns FROM gtm_launch_blueprints b
         WHERE b.deleted_at IS NULL AND b.status<>'archived'
           AND ($1::uuid IS NULL OR b.id=$1) AND ($2::uuid IS NULL OR b.target_entity_id=$2)
         ORDER BY b.status IN ('active_launch','scaling') DESC,b.updated_at DESC,b.id LIMIT 1`,
            [id, target],
          )
        )[0],
      );
      return {
        ...blueprint,
        tainted_context_warning: true,
        growth_engineering_tasks: [
          "Capture utm_source, utm_medium and utm_campaign at signup and carry them through activation.",
          "Offer an optional How did you hear about us? question and measure unattributed signups separately.",
          "Instrument visit, signup, first value and paid conversion without storing personal details.",
          ...(blueprint.primary_gtm_motion === "clip_farming_ugc" ||
          blueprint.primary_gtm_motion === "plg_viral_loop"
            ? ["Create a share card with a product credit, source tag and referral event."]
            : []),
          ...(blueprint.bottleneck_verdict === "product_bottleneck"
            ? [
                "Review paid spend before increasing it. Trace the drop between signup and activation by cohort.",
              ]
            : []),
        ],
      };
    }
    case "propose_pivot":
      return proposeMutation(p, {
        entity_type: z.enum(["pivot_analysis", "gtm_launch_blueprint"]).parse(input.target_entity_type),
        entity_id: uuid.parse(input.target_entity_id),
        operation: "patch",
        rationale: z.string().trim().min(1).max(16000).parse(input.rationale),
        patch_ops: z.array(z.unknown()).min(1).max(100).parse(input.patch_ops),
        requested_tier: "tier_2_strict_hitl",
        tainted_context_warning: true,
      });
    case "query_signals":
      return (await signalPage(selection(p, input), { ...input, limit: count })).signals;
    case "get_surface_health":
      return (await surfaces(p, input)).filter((s) => !surface || s.id === surface);
    case "search_customer_evidence": {
      const term = z.string().trim().min(1).max(500).parse(input.query);
      const vector = z.array(z.number().finite()).length(1536).optional().parse(input.embedding);
      return rows(
        `SELECT source_id,source_kind,content_redacted,surface_id,issue_id,signal_timestamp,account_arr_usd,
        greatest(similarity(content_redacted,$1),coalesce(1-(embedding<=>$3::vector),0)) AS relevance
        FROM feedback_embeddings WHERE ($2::uuid IS NULL OR surface_id=$2)
          AND (position(lower($1) in lower(content_redacted))>0 OR similarity(content_redacted,$1)>.2 OR (embedding<=>$3::vector)<.3)
        ORDER BY relevance DESC,account_arr_usd DESC LIMIT $4`,
        [term, surface, vector ? JSON.stringify(vector) : null, count],
      );
    }
    case "get_top_issues":
      return (await issuesPage(p, { ...input, limit: count })).rows;
    case "get_competitor_gaps":
      return {
        gaps: await rows(
          "SELECT * FROM capability_matrix_cells WHERE deleted_at IS NULL AND parity_status='behind' AND ($1::uuid IS NULL OR surface_id=$1) ORDER BY arr_at_risk_usd DESC LIMIT $2",
          [surface, count],
        ),
        changes: await rows(
          "SELECT id,title,summary,threat_score,correlated_arr_exposed_usd,detected_at FROM competitor_diffs WHERE NOT noise_filtered AND classification='verified_icp_threat' AND ($1::uuid IS NULL OR surface_id=$1) ORDER BY threat_score DESC LIMIT $2",
          [surface, count],
        ),
      };
    case "get_ost_and_bets":
      return { ...(await graph(p, input)), bets: await listEntities(p, "strategic_bet", input) };
    case "simulate_margin_impact":
      return simulateMarginImpact(input);
    case "get_decision_playbook": {
      const type = z.string().parse(input.target_entity_type),
        target = uuid.parse(input.target_entity_id);
      const latest = (
        await rows(
          "SELECT * FROM decision_playbooks WHERE target_entity_type=$1 AND target_entity_id=$2 AND deleted_at IS NULL ORDER BY created_at DESC LIMIT 1",
          [type, target],
        )
      )[0];
      if (
        !latest &&
        input.generate_if_missing === true &&
        !p.agent_id &&
        p.scopes?.some((s) => s === "ai:invoke" || s === "admin:all")
      )
        return requestPlaybook(p, type, target);
      return found(latest);
    }
    case "propose_spec_draft":
      return create(
        "spec_document",
        {
          title: z.string().min(1).max(240).parse(input.title),
          content_markdown: z.string().min(1).max(200000).parse(input.markdown_body),
          bet_id: uuid.optional().parse(input.bet_id),
          acceptance_evals: input.acceptance_evals ?? [],
        },
        "Review a draft product specification from MCP",
      );
    case "propose_mutation":
      return proposeMutation(p, {
        entity_type: String(input.target_entity_type),
        entity_id: uuid.nullish().parse(input.target_entity_id),
        operation: input.operation,
        patch_ops: z.array(z.unknown()).parse(input.patch_ops),
        rationale: z.string().parse(input.rationale),
        tainted_context_warning: true,
      });
    case "update_duration_forecast":
      return forecast(p, uuid.parse(input.bet_id), input, "external");
    case "link_commit_evidence": {
      const sha = z
        .string()
        .regex(/^[a-f0-9]{7,64}$/i)
        .optional()
        .parse(input.sha);
      const pr_url = z.string().max(2048).url().startsWith("https://").optional().parse(input.pr_url);
      const eval_run_id = z.string().trim().min(1).max(256).optional().parse(input.eval_run_id);
      const reference = sha ?? pr_url ?? eval_run_id;
      const artifact = Object.fromEntries(
        Object.entries({ sha, pr_url, eval_run_id }).filter(([, v]) => v !== undefined),
      );
      if (!reference || !!input.issue_id === !!input.bet_id)
        problem(422, "Specify one issue or bet and a SHA, pull request URL or evaluation run.");
      if (input.bet_id) {
        const bet_id = uuid.parse(input.bet_id);
        const bet = await withWorkspace(ws, (db) => snapshot(db, "strategic_bet", bet_id));
        const links = z.record(z.unknown()).parse(bet.external_links);
        const artifacts = z.array(z.unknown()).max(499).default([]).parse(links.delivery_artifacts);
        return proposeMutation(p, {
          entity_type: "strategic_bet",
          entity_id: bet_id,
          operation: "patch",
          rationale: "Attach delivery evidence to the strategic bet",
          tainted_context_warning: true,
          patch_ops: [
            { op: "test", path: "/external_links", value: links },
            { op: "add", path: "/external_links/delivery_artifacts", value: [...artifacts, artifact] },
          ],
        });
      }
      return create(
        "issue_evidence_link",
        {
          issue_id: uuid.parse(input.issue_id),
          source_type: "external_ticket",
          source: eval_run_id ? "local_eval" : "github",
          evidence_stage: "technical_trace",
          external_ref_id: reference,
          metadata: artifact,
          external_url: pr_url,
        },
        "Attach delivery evidence",
      );
    }
    default:
      return problem(404, "Unknown MCP tool");
  }
}

async function read(p: Principal, path: string): Promise<unknown> {
  if (
    !p.scopes?.some((s) => s === "admin:all" || s === "mcp:read") &&
    /^(specs|playbooks|briefing)\//.test(path) &&
    !p.scopes?.includes("strategy:read")
  )
    problem(403, "Insufficient read scope", "INSUFFICIENT_SCOPE");
  const mapping: Record<string, string> = {
    surfaces: "get_surface_health",
    "issues/top": "get_top_issues",
    "competitors/gaps": "get_competitor_gaps",
  };
  if (path === "charter/glossary") return { markdown: glossaryMarkdown(await charterFor(p.workspace_id)) };
  const name = mapping[path];
  if (name) return call(p, name, {});
  return withWorkspace(p.workspace_id, async (db) => {
    if (path === "mutations/inbox")
      return (await db.query("SELECT * FROM ai_mutation_ledger ORDER BY created_at DESC LIMIT 25")).rows;
    if (path === "briefing/latest")
      return found(
        (
          await db.query(`SELECT t.id,t.title,t.created_at,m.content_markdown,m.structured_cards AS sections,m.citations
      FROM expert_threads t JOIN expert_messages m ON m.thread_id=t.id AND m.sequence_num=1
      WHERE t.is_briefing AND t.deleted_at IS NULL ORDER BY t.created_at DESC LIMIT 1`)
        ).rows[0],
      );
    const id = uuid.parse(path.split("/")[1]);
    if (path.startsWith("specs/")) return snapshot(db, "spec_document", id);
    return found(
      (await db.query("SELECT * FROM decision_playbooks WHERE id=$1 AND deleted_at IS NULL", [id])).rows[0],
    );
  });
}

export function mcpRoutes(app: FastifyInstance) {
  registerMcp(app, {
    authenticate(r) {
      const p = auth(r, "mcp:read");
      if (r.method !== "POST" && !p.scopes?.some((s) => s === "mcp:read" || s === "admin:all"))
        problem(403, "MCP streaming requires an MCP key", "INSUFFICIENT_SCOPE");
      if (!p.api_key_id && !p.agent_id) problem(403, "MCP requires a scoped API key", "INSUFFICIENT_SCOPE");
      return p;
    },
    call,
    read,
    subscribe(p, emit, close) {
      const sub = redis?.duplicate({ lazyConnect: true });
      const channels = ["mutations", "alerts", "handoffs"].map(
        (channel) => "prodspan:pubsub:" + channel + ":" + p.workspace_id,
      );
      sub?.on("error", () => undefined);
      const config = "prodspan:pubsub:config:" + p.workspace_id;
      sub?.on("message", (channel, text) => {
        if (channel === config) {
          try {
            const change = JSON.parse(text);
            if (change.api_key_id === p.api_key_id || change.user_id === p.user_id) close();
          } catch {
            /* Ignore malformed notifications. */
          }
          return;
        }
        emit({
          jsonrpc: "2.0",
          method: "notifications/resources/updated",
          params: { uri: channel === channels[0] ? "prodspan://mutations/inbox" : "prodspan://issues/top" },
        });
      });
      void sub?.subscribe(...channels, config).catch(() => undefined);
      return () => sub?.disconnect();
    },
  });
}
