import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { chQuery, withWorkspace, type PoolClient } from "@prodspan/db";
import { evaluateOutcome } from "@prodspan/domain/outcomes";
import { forecastBetDuration } from "@prodspan/ai-expert";
import type { Principal } from "@prodspan/domain";
import { compilePql } from "@prodspan/query-lang";
import { indexProductWebsite, normalizePublicHttpsUrl } from "@prodspan/comp-intel";
import { resolveConnectorAccessToken } from "@prodspan/connectors";
import { decrypt, encrypt } from "@prodspan/security";
import { auth } from "./auth";
import { active, persist, snapshot, table, validateReferences, type Entity } from "./entities";
import { issueRoutes } from "./issues";
import { measureMetrics } from "./north-star";
import {
  auditIn,
  body,
  query,
  idOf,
  requireRole,
  limit,
  found,
  uuid,
  problem,
  decodeCursor,
  cursorOf,
  redis,
  type Row,
} from "./http";
import { invalidateOverview } from "./overview";
import { proposeMutation } from "./ledger";

export const entityPaths = {
  surfaces: "product_surface",
  issues: "clustered_issue",
  "north-star": "north_star_metric",
  "ost/nodes": "opportunity_node",
  "ost/edges": "opportunity_edge",
  bets: "strategic_bet",
  specs: "spec_document",
  decisions: "decision_log",
} as const;
const aliases: Record<string, string> = {
  position: "canvas_position",
  pql_metric_expr: "pql_definition",
  owner_id: "owner_user_id",
  target_kpis: "slo_targets",
  kind: "issue_kind",
  assignee_id: "assignee_user_id",
  cagan_risks: "cagan_four_risks",
  target_metrics: "success_criteria",
  markdown_body: "content_markdown",
  context: "context_markdown",
  decision: "decision_markdown",
  consequences: "consequences_markdown",
  options_considered: "alternatives_rejected",
  linked_bet_id: "bet_id",
  evidence_ids: "evidence_citations",
  target_metric_id: "north_star_metric_id",
};
function normalize(input: Row) {
  const obj = { ...input };
  for (const [alias, key] of Object.entries(aliases))
    if (input[alias] !== undefined && input[key] === undefined) obj[key] = input[alias];
  if (typeof obj.hypothesis === "string") obj.hypothesis = { statement: obj.hypothesis };
  if (Array.isArray(obj.surface_ids) && !obj.surface_id) obj.surface_id = obj.surface_ids[0] ?? null;
  return obj;
}
export async function graph(p: Principal, filters: Row = {}) {
  return withWorkspace(p.workspace_id, async (db) => {
    const nodes = (
      await db.query(
        `SELECT n.*,n.canvas_position AS position,
      (SELECT count(*)::int FROM clustered_issues i WHERE i.promoted_opportunity_id=n.id AND i.deleted_at IS NULL) AS linked_issues_count,
      (SELECT coalesce(json_agg(json_build_object('id',b.id,'status',b.status,'title',b.title)),'[]') FROM strategic_bets b WHERE b.opportunity_node_id=n.id AND b.deleted_at IS NULL) AS bets
      FROM opportunity_nodes n WHERE n.deleted_at IS NULL AND ($1::uuid IS NULL OR n.surface_id=$1 OR $1=ANY(n.surface_ids))
        AND ($2::text IS NULL OR n.status::text=$2) ORDER BY n.created_at,n.id`,
        [filters.surface_id, filters.status],
      )
    ).rows;
    const edges = (
      await db.query(
        "SELECT * FROM opportunity_edges WHERE source_node_id=ANY($1::uuid[]) AND target_node_id=ANY($1::uuid[]) ORDER BY id",
        [nodes.map((n) => n.id)],
      )
    ).rows;
    return { nodes, edges };
  });
}
export async function listEntities(p: Principal, type: Entity, q: Row = {}, next?: (cursor: string) => void) {
  const args: unknown[] = [],
    conditions = [active(type)];
  if (p.surface_allowlist) conditions.push(`surface_id=ANY($${args.push(p.surface_allowlist)}::uuid[])`);
  const filters: Record<string, string[]> = {
    strategic_bet: ["surface_id", "status", "lno_category", "owner_user_id", "opportunity_node_id"],
    spec_document: ["bet_id", "surface_id", "status"],
    decision_log: ["surface_id", "bet_id", "doc_type", "status"],
    opportunity_node: ["node_kind", "surface_id", "status", "north_star_metric_id"],
    opportunity_edge: ["source_node_id", "target_node_id", "edge_kind"],
    north_star_metric: ["surface_id"],
  };
  const input = normalize(q);
  for (const f of filters[type] ?? [])
    if (input[f] && input[f] !== "all") conditions.push(`${f}=$${args.push(input[f])}`);
  if (input.q && type !== "opportunity_edge") {
    const col = type === "north_star_metric" ? "name" : "title";
    conditions.push(`position(lower($${args.push(z.string().max(500).parse(input.q))}) in lower(${col}))>0`);
  }
  const paged = type !== "north_star_metric";
  const order = paged ? "created_at DESC,id DESC" : "is_primary DESC,created_at,id";
  const cursor = paged ? decodeCursor(q.cursor) : null;
  if (cursor) conditions.push(`(created_at,id)<($${args.push(cursor[0])},$${args.push(cursor[1])})`);
  const count = limit(q.limit, 100);
  const rows = await withWorkspace(p.workspace_id, async (db) =>
    (
      await db.query(
        `SELECT to_jsonb(t)-'search_tsv' AS item FROM ${table(type)} t
    WHERE ${conditions.join(" AND ")} ORDER BY ${order} LIMIT $${args.push(count + 1)}`,
        args,
      )
    ).rows.map((row) => row.item),
  );
  if (paged && rows.length > count) next?.(cursorOf([rows[count - 1].created_at, rows[count - 1].id]));
  const page = rows.slice(0, count);
  return type === "north_star_metric" ? measureMetrics(p, page, q) : page;
}

async function insertLinked(db: PoolClient, p: Principal, type: Entity, item: Row, data: Row) {
  if (type === "opportunity_node") {
    if (data.parent_node_id)
      await persist(db, p, "opportunity_edge", null, {
        source_node_id: data.parent_node_id,
        target_node_id: item.id,
        edge_kind:
          item.node_kind === "solution"
            ? "addressed_by"
            : item.node_kind === "assumption_test"
              ? "validated_by"
              : "decomposes_into",
      });
    for (const issue of z.array(uuid).max(100).default([]).parse(data.linked_issue_ids))
      await persist(db, p, "clustered_issue", await snapshot(db, "clustered_issue", issue, true), {
        promoted_opportunity_id: item.id,
        status: "promoted_to_opportunity",
      });
  }
  if (type === "clustered_issue") {
    const ids = [...new Set(z.array(uuid).max(100).default([]).parse(data.signal_ids))];
    if (!ids.length) return;
    const signals = await chQuery(
      `SELECT signal_id,source,timestamp,user_id,account_id,account_arr_usd,title,body,modality
      FROM product_signals WHERE workspace_id={ws:UUID} AND is_deleted=0 AND signal_id IN {ids:Array(UUID)}
        ${item.surface_id ? "AND surface_id={surface:UUID}" : ""} LIMIT 1 BY signal_id`,
      { ws: p.workspace_id, ids, surface: item.surface_id ?? "" },
    );
    if (signals.length !== ids.length)
      problem(422, "Select signals on the same surface and workspace.", "INVALID_REFERENCE");
    const accounts: Record<string, { arr_usd: number; signal_count: number }> = Object.create(null);
    for (const signal of signals) {
      const account = String(signal.account_id || "");
      if (account) {
        const entry = (accounts[account] ??= { arr_usd: 0, signal_count: 0 });
        entry.arr_usd = Math.max(entry.arr_usd, Number(signal.account_arr_usd));
        entry.signal_count++;
      }
      await persist(db, p, "issue_evidence_link", null, {
        issue_id: item.id,
        source_type: "clickhouse_signal",
        source: signal.source,
        external_ref_id: signal.signal_id,
        signal_id: signal.signal_id,
        signal_timestamp: String(signal.timestamp) + "Z",
        account_id: account || null,
        account_arr_usd: signal.account_arr_usd,
        excerpt_redacted: String(signal.body || signal.title || "").slice(0, 2000),
        evidence_stage: signal.modality === "qualitative" ? "qualitative_voice" : "quantitative_trigger",
        metadata: { manual: true, actor_id_hash: signal.user_id },
      });
    }
    await db.query(
      `UPDATE clustered_issues SET affected_accounts_map=$2,unique_accounts_count=$3,arr_at_risk_usd=$4,signal_count=$5 WHERE id=$1`,
      [
        item.id,
        accounts,
        Object.keys(accounts).length,
        Object.values(accounts).reduce((n, a) => n + a.arr_usd, 0),
        signals.length,
      ],
    );
    Object.assign(item, await snapshot(db, type, String(item.id)));
  }
}

export async function forecast(
  p: Principal,
  id: string,
  input: Row,
  mode: "direct" | "proposal" | "external",
) {
  const { bet, history } = await withWorkspace(p.workspace_id, async (db) => {
    const bet = await snapshot(db, "strategic_bet", id);
    const records = (
      await db.query(
        `SELECT (extract(epoch FROM shipped_at-created_at)/86400)/estimated_duration_days AS ratio
      FROM strategic_bets WHERE deleted_at IS NULL AND shipped_at>created_at AND estimated_duration_days>0
      AND ($1::uuid IS NULL OR surface_id=$1) ORDER BY shipped_at DESC LIMIT 100`,
        [bet.surface_id],
      )
    ).rows;
    return { bet, history: records.map((row) => Number(row.ratio)) };
  });
  const model = forecastBetDuration(
    {
      ...input,
      bet_id: id,
      surface_id: bet.surface_id ?? undefined,
      base_scope_story_points_or_eng_days: Number(
        input.base_scope_story_points_or_eng_days ??
          input.estimated_effort_days ??
          bet.estimated_effort_days ??
          bet.estimated_duration_days,
      ),
    },
    history,
  );
  const {
    duration_p50_days,
    duration_p90_days,
    duration_confidence,
    estimated_duration_days,
    ai_duration_rationale,
  } = model;
  const values = {
    duration_p50_days,
    duration_p90_days,
    duration_confidence,
    estimated_duration_days,
    ai_duration_rationale,
  };
  if (mode === "direct") {
    const saved = await withWorkspace(p.workspace_id, async (db) =>
      persist(db, p, "strategic_bet", await snapshot(db, "strategic_bet", id, true), {
        ...values,
        target_ship_date: model.target_ship_date,
      }),
    );
    return { ...model, ...saved };
  }
  const proposal = await proposeMutation(
    p,
    {
      entity_type: "strategic_bet",
      entity_id: id,
      rationale: ai_duration_rationale,
      patch_ops: Object.entries(values).map(([k, value]) => ({ op: "replace", path: "/" + k, value })),
      citations: [{ id: model.evidence_id, inputs_hash: model.inputs_hash }],
      tainted_context_warning: mode === "external",
    },
    mode === "proposal",
  );
  return { ...model, proposal };
}

function entityRoutes(app: FastifyInstance) {
  for (const [path, type] of Object.entries(entityPaths)) {
    const url = "/v1/" + path;
    const level = ["spec_document", "clustered_issue"].includes(type) ? "engineer" : "product_lead";
    if (!["product_surface", "clustered_issue"].includes(type)) {
      app.get(url, async (r, reply) =>
        listEntities(auth(r, "strategy:read"), type, query(r), (cursor) =>
          reply.header("X-Next-Cursor", cursor),
        ),
      );
      app.get(url + "/:id", async (r) => {
        const p = auth(r, "strategy:read"),
          id = idOf(r);
        return withWorkspace(p.workspace_id, async (db) => {
          const item = await snapshot(db, type, id);
          if (type === "north_star_metric") return (await measureMetrics(p, [item], query(r)))[0];
          if (type !== "strategic_bet") return item;
          const specs = (
            await db.query("SELECT * FROM spec_documents WHERE bet_id=$1 AND deleted_at IS NULL", [id])
          ).rows;
          const issues = (
            await db.query("SELECT * FROM clustered_issues WHERE promoted_bet_id=$1 AND deleted_at IS NULL", [
              id,
            ])
          ).rows;
          const playbooks = (
            await db.query(
              "SELECT id,title,verdict FROM decision_playbooks WHERE target_entity_type='strategic_bet' AND target_entity_id=$1 AND deleted_at IS NULL ORDER BY created_at DESC",
              [id],
            )
          ).rows;
          return { ...item, specs, issues, playbooks };
        });
      });
    }
    app.post(url, async (r, reply) => {
      const p = auth(r, "admin:write", true);
      requireRole(p, level);
      const data = normalize(body(r));
      return withWorkspace(p.workspace_id, async (db) => {
        const item = await persist(db, p, type, null, data);
        await insertLinked(db, p, type, item, data);
        reply.code(201);
        return item;
      });
    });
    app.patch(url + "/:id", async (r) => {
      const p = auth(r, "admin:write", true);
      requireRole(p, level);
      return withWorkspace(p.workspace_id, async (db) =>
        persist(db, p, type, await snapshot(db, type, idOf(r), true), normalize(body(r))),
      );
    });
    if (
      [
        "product_surface",
        "opportunity_node",
        "opportunity_edge",
        "north_star_metric",
        "strategic_bet",
        "decision_log",
        "spec_document",
        "clustered_issue",
      ].includes(type)
    )
      app.delete(url + "/:id", async (r, reply) => {
        const p = auth(r, "admin:write", true),
          id = idOf(r);
        requireRole(p, type === "product_surface" ? "owner" : "product_lead");
        await withWorkspace(p.workspace_id, async (db) => {
          const current = await snapshot(db, type, id, true);
          if (type === "decision_log" && current.status !== "proposed")
            problem(409, "Recorded decisions must be superseded or reversed.");
          if (type === "strategic_bet" && current.status !== "draft")
            problem(409, "Only drafts may be deleted. Close active bets through their lifecycle.");
          if (type === "spec_document" && current.status !== "draft")
            problem(409, "Archive approved specifications to preserve the review record.");
          if (type === "clustered_issue" && current.status !== "new")
            problem(409, "Only new issues may be deleted.");
          if (type === "opportunity_node")
            await db.query("DELETE FROM opportunity_edges WHERE source_node_id=$1 OR target_node_id=$1", [
              id,
            ]);
          if (type === "opportunity_edge") await db.query("DELETE FROM opportunity_edges WHERE id=$1", [id]);
          else await db.query(`UPDATE ${table(type)} SET deleted_at=now() WHERE id=$1`, [id]);
          await auditIn(db, p, type + ".deleted", type, id);
        });
        invalidateOverview(p.workspace_id);
        reply.code(204).send();
      });
  }
}

function savedViews(app: FastifyInstance) {
  app.get("/v1/views", async (r) => {
    const p = auth(r, "query:read"),
      module = query(r).module;
    return withWorkspace(
      p.workspace_id,
      async (db) =>
        (
          await db.query(
            `SELECT * FROM saved_views
      WHERE deleted_at IS NULL AND (owner_user_id=$1 OR is_shared) AND ($2::text IS NULL OR route=$2)
      ORDER BY is_pinned DESC,updated_at DESC`,
            [p.user_id, module ? "/" + (module === "issues" ? "signals" : module) : null],
          )
        ).rows,
    );
  });
  const view = z.object({
    name: z.string().trim().min(1).max(120),
    route: z.string().optional(),
    module: z.string().optional(),
    pql_query: z.string().max(8192).optional(),
    view_config: z.record(z.unknown()).optional(),
    time_range: z.unknown().optional(),
    columns: z.array(z.string()).optional(),
    is_shared: z.boolean().optional(),
    is_pinned: z.boolean().optional(),
  });
  app.post("/v1/views", async (r, reply) => {
    const p = auth(r, "admin:write", true),
      data = view.parse(r.body);
    const route = data.route ?? "/" + (data.module === "issues" ? "signals" : (data.module ?? "signals"));
    compilePql(data.pql_query ?? "", p.workspace_id);
    reply.code(201);
    return withWorkspace(
      p.workspace_id,
      async (db) =>
        (
          await db.query(
            `INSERT INTO saved_views(workspace_id,owner_user_id,name,route,pql_query,view_config,is_shared,is_pinned)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
            [
              p.workspace_id,
              p.user_id,
              data.name,
              route,
              data.pql_query ?? "",
              data.view_config ?? { time_range: data.time_range, columns: data.columns },
              data.is_shared ?? false,
              data.is_pinned ?? false,
            ],
          )
        ).rows[0],
    );
  });
  app.patch("/v1/views/:id", async (r) => {
    const p = auth(r, "admin:write", true),
      data = view.partial().parse(r.body);
    if (data.pql_query) compilePql(data.pql_query, p.workspace_id);
    return withWorkspace(p.workspace_id, async (db) =>
      found(
        (
          await db.query(
            `UPDATE saved_views SET name=coalesce($3,name),pql_query=coalesce($4,pql_query),
      view_config=view_config || $5::jsonb,is_shared=coalesce($6,is_shared),is_pinned=coalesce($7,is_pinned),route=coalesce($8,route)
      WHERE id=$1 AND owner_user_id=$2 AND deleted_at IS NULL RETURNING *`,
            [
              idOf(r),
              p.user_id,
              data.name,
              data.pql_query,
              {
                ...data.view_config,
                time_range: data.time_range ?? data.view_config?.time_range,
                columns: data.columns ?? data.view_config?.columns,
              },
              data.is_shared,
              data.is_pinned,
              data.route ?? (data.module ? "/" + (data.module === "issues" ? "signals" : data.module) : null),
            ],
          )
        ).rows[0],
      ),
    );
  });
  app.delete("/v1/views/:id", async (r, reply) => {
    const p = auth(r, "admin:write", true);
    await withWorkspace(p.workspace_id, async (db) =>
      found(
        (
          await db.query(
            "UPDATE saved_views SET deleted_at=now() WHERE id=$1 AND owner_user_id=$2 RETURNING id",
            [idOf(r), p.user_id],
          )
        ).rows[0],
      ),
    );
    reply.code(204).send();
  });
}

async function exportGithub(p: Principal, id: string, input: Row) {
  if (p.demo) problem(403, "Export requires a private workspace", "DEMO_MODE");
  const data = z
    .object({
      connector_id: uuid,
      repo: z.string().regex(/^[\w-]+\/[\w.-]+$/),
      branch_name: z
        .string()
        .regex(/^[\w-]+(?:\/[\w-]+)*$/)
        .default("prodspan/spec-" + id),
      file_path: z
        .string()
        .regex(/^(?:[\w-]+\/)*[\w-]+\.md$/)
        .default("SPEC.md"),
    })
    .parse(input);
  const { spec, encryptedCredentials } = await withWorkspace(p.workspace_id, async (db) => {
    const spec = await snapshot(db, "spec_document", id);
    const conn = found(
      (
        await db.query<{ config: Row; encrypted_credentials: Buffer | null }>(
          "SELECT config,encrypted_credentials FROM connectors WHERE provider='github' AND status='active' AND id=$1 AND deleted_at IS NULL",
          [data.connector_id],
        )
      ).rows[0],
    );
    if (!conn.encrypted_credentials) problem(422, "Connect a GitHub token before exporting");
    const configured = conn.config.repos ?? (conn.config.repo ? [conn.config.repo] : []);
    if (!Array.isArray(configured) || !configured.includes(data.repo))
      problem(403, "Repository is not permitted", "FORBIDDEN_REPOSITORY");
    return { spec, encryptedCredentials: conn.encrypted_credentials };
  });
  const { accessToken: token } = await resolveConnectorAccessToken({
    workspaceId: p.workspace_id,
    connectorId: data.connector_id,
    provider: "github",
    encryptedCredentials,
    decryptFn: decrypt,
    encryptFn: encrypt,
    store: redis ?? null,
    persist: async (nextBuf, prevBuf) => {
      const updated = await withWorkspace(p.workspace_id, (db) =>
        db.query(
          "UPDATE connectors SET encrypted_credentials=$2, updated_at=now() WHERE id=$1 AND deleted_at IS NULL AND encrypted_credentials=$3",
          [data.connector_id, nextBuf, prevBuf],
        ),
      );
      return (updated.rowCount ?? 0) > 0;
    },
    reload: async () =>
      withWorkspace(
        p.workspace_id,
        async (db) =>
          (
            await db.query<{ encrypted_credentials: Buffer | null }>(
              "SELECT encrypted_credentials FROM connectors WHERE id=$1 AND deleted_at IS NULL",
              [data.connector_id],
            )
          ).rows[0]?.encrypted_credentials ?? null,
      ),
  });
  const github = async (path: string, body?: Row, method = "POST") => {
    const res = await fetch("https://api.github.com/repos/" + data.repo + path, {
      method: body ? method : "GET",
      redirect: "error",
      headers: {
        Authorization: "Bearer " + token,
        Accept: "application/vnd.github+json",
        "User-Agent": "ProdSpan/1.0",
        "Content-Type": "application/json",
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(15000),
    });
    if (!res.ok)
      problem(
        422,
        `GitHub rejected the export (HTTP ${res.status}). Check repository permissions and branch name.`,
        "GITHUB_EXPORT_FAILED",
      );
    return (await res.json()) as Row;
  };
  const base = String((await github("")).default_branch);
  const commit = await github("/commits/" + encodeURIComponent(base));
  const tree = await github("/git/trees", {
    base_tree: ((commit.commit as Row).tree as Row).sha,
    tree: [
      { path: data.file_path, mode: "100644", type: "blob", content: spec.content_markdown },
      {
        path: data.file_path.replace(/\.md$/, ".evals.json"),
        mode: "100644",
        type: "blob",
        content: JSON.stringify(spec.acceptance_evals, null, 2),
      },
    ],
  });
  const child = await github("/git/commits", {
    message: "Add product specification and acceptance checks",
    tree: tree.sha,
    parents: [commit.sha],
  });
  await github("/git/refs", { ref: "refs/heads/" + data.branch_name, sha: child.sha });
  const pr = await github("/pulls", {
    title: spec.title,
    head: data.branch_name,
    base,
    body: "Review the product specification and acceptance checks from ProdSpan.",
    draft: true,
  });
  const sync = {
    repo: data.repo,
    branch: data.branch_name,
    file_path: data.file_path,
    pr_url: pr.html_url,
    last_commit_sha: child.sha,
    synced_at: new Date(),
  };
  await withWorkspace(p.workspace_id, async (db) => {
    await db.query(
      "UPDATE spec_documents SET git_sync_ref=$2,status='synced_to_git' WHERE id=$1 AND version=$3",
      [id, sync, spec.version],
    );
    await auditIn(db, p, "spec.exported", "spec_document", id, sync);
  });
  return sync;
}

export async function crawlSurface(
  p: Principal,
  id: string,
  input: Row = {},
  deps: {
    indexer?: typeof indexProductWebsite;
    withWorkspaceFn?: typeof withWorkspace;
  } = {},
) {
  const indexer = deps.indexer ?? indexProductWebsite;
  const runInWorkspace = deps.withWorkspaceFn ?? withWorkspace;
  if (p.api_key_id || p.agent_id) {
    problem(403, "Use an interactive browser session to scan a product website", "SESSION_REQUIRED");
  }
  if (p.demo) {
    problem(403, "Live website scanning requires a private workspace", "DEMO_MODE");
  }
  requireRole(p, "engineer");
  if (p.surface_allowlist && !p.surface_allowlist.includes(id)) {
    found(undefined);
  }
  const payload = z
    .object({ url: z.string().trim().min(1).max(2048).optional() })
    .strict()
    .parse(input);
  const current = await runInWorkspace(p.workspace_id, (db) => snapshot(db, "product_surface", id));
  const existingUrl =
    typeof current.website_url === "string" && current.website_url.trim() ? current.website_url : null;

  let targetUrl: string;
  if (payload.url !== undefined) {
    targetUrl = normalizePublicHttpsUrl(payload.url);
    if (targetUrl !== existingUrl) {
      // Persisting a different website_url mutates the surface definition (matches PATCH /v1/surfaces/:id).
      requireRole(p, "product_lead");
    }
  } else if (existingUrl) {
    targetUrl = normalizePublicHttpsUrl(existingUrl);
  } else {
    problem(422, "Add a public HTTPS website URL before scanning.", "MISSING_WEBSITE_URL");
  }

  const siteSnapshot = await indexer(targetUrl, {
    egressProxyUrl: process.env.EGRESS_PROXY_URL,
  });

  const surface = await runInWorkspace(p.workspace_id, async (db) => {
    const updated = found(
      (
        await db.query<{ data: Row }>(
          `UPDATE product_surfaces
           SET website_url=$2, website_snapshot=$3::jsonb, website_crawled_at=$4
           WHERE id=$1 AND deleted_at IS NULL
           RETURNING to_jsonb(product_surfaces) AS data`,
          [id, targetUrl, JSON.stringify(siteSnapshot), siteSnapshot.crawled_at],
        )
      ).rows[0],
    ).data;
    await auditIn(db, p, "product_surface.crawled", "product_surface", id, {
      url: targetUrl,
      origin: siteSnapshot.origin,
      pages_crawled: siteSnapshot.pages_crawled,
      pages_skipped: siteSnapshot.pages_skipped,
      injection_patterns_stripped: siteSnapshot.injection_patterns_stripped,
    });
    return updated;
  });
  invalidateOverview(p.workspace_id);
  return { surface, snapshot: siteSnapshot };
}

export function productRoutes(app: FastifyInstance) {
  app.get("/v1/releases", async (r) => {
    const p = auth(r, "query:read"),
      q = query(r);
    const surface = uuid.optional().parse(q.surface_id);
    return withWorkspace(
      p.workspace_id,
      async (db) =>
        (
          await db.query(
            `SELECT * FROM releases WHERE ($1::uuid IS NULL OR surface_id=$1)
       AND ($2::uuid[] IS NULL OR surface_id=ANY($2)) ORDER BY deployed_at DESC,id DESC LIMIT $3`,
            [surface, p.surface_allowlist, limit(q.limit, 100)],
          )
        ).rows,
    );
  });
  app.post("/v1/releases", async (r, reply) => {
    const p = auth(r, "admin:write", true);
    const data = z
      .object({
        surface_id: uuid,
        version_tag: z.string().trim().min(1).max(160),
        commit_sha: z
          .string()
          .regex(/^[a-f0-9]{7,64}$/i)
          .transform((v) => v.toLowerCase()),
        title: z.string().trim().min(1).max(240).optional(),
        deployed_at: z.string().datetime({ offset: true }).optional(),
        repo_full_name: z
          .string()
          .regex(/^[\w.-]+\/[\w.-]+$/)
          .optional(),
        pr_number: z.number().int().positive().optional(),
        pr_url: z.string().url().startsWith("https://").optional(),
        author_handle: z.string().max(128).optional(),
      })
      .strict()
      .parse(r.body);
    const release = await withWorkspace(p.workspace_id, async (db) => {
      await validateReferences(db, { surface_id: data.surface_id });
      const row = found(
        (
          await db.query(
            `INSERT INTO releases(workspace_id,surface_id,version_tag,commit_sha,title,deployed_at,repo_full_name,pr_number,pr_url,author_handle)
        VALUES($1,$2,$3,$4,$5,coalesce($6,now()),$7,$8,$9,$10) RETURNING *`,
            [
              p.workspace_id,
              data.surface_id,
              data.version_tag,
              data.commit_sha,
              data.title ?? data.version_tag,
              data.deployed_at,
              data.repo_full_name ?? "",
              data.pr_number,
              data.pr_url,
              data.author_handle,
            ],
          )
        ).rows[0],
      );
      await auditIn(db, p, "release.created", "release", row.id, {
        surface_id: data.surface_id,
        commit_sha: data.commit_sha,
      });
      return row;
    });
    invalidateOverview(p.workspace_id);
    reply.code(201);
    return release;
  });
  entityRoutes(app);
  app.post("/v1/surfaces/:id/crawl", async (r) => {
    const p = auth(r, "admin:write", true);
    return crawlSurface(p, idOf(r), body(r));
  });
  savedViews(app);
  issueRoutes(app);
  app.get("/v1/ost/graph", (r) => graph(auth(r, "strategy:read"), query(r)));
  app.post("/v1/bets/:id/forecast", async (r) => {
    const p = auth(r, "admin:write", true);
    requireRole(p, "product_lead");
    const input = body(r);
    return forecast(p, idOf(r), input, input.propose === true ? "proposal" : "direct");
  });
  app.post("/v1/bets/:id/outcome-check", async (r) => {
    const p = auth(r, "admin:write", true);
    requireRole(p, "product_lead");
    const checkpoint = z.enum(["d7", "d30", "m3"]).parse(String(body(r).window).toLowerCase());
    return withWorkspace(p.workspace_id, (db) =>
      evaluateOutcome(db, p.workspace_id, idOf(r), ({ d7: 7, d30: 30, m3: 90 } as const)[checkpoint]),
    );
  });
  app.post("/v1/specs/:id/export-github", async (r, reply) => {
    const p = auth(r, "admin:write", true);
    const result = await exportGithub(p, idOf(r), body(r));
    reply.code(201);
    return result;
  });
}
