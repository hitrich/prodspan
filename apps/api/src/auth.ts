import { randomBytes, randomInt, createHmac } from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { hash, verify } from "@node-rs/argon2";
import * as oidc from "openid-client";
import { z } from "zod";
import {
  ACTIVATION_TIERS,
  AI_MUTABLE_ENTITY_TYPE_VALUES,
  AUTONOMY_TIER_VALUES,
  API_KEY_SCOPE_VALUES,
  WORKSPACE_ROLE_VALUES,
  type Principal,
  type ApiKeyScope,
} from "@prodspan/domain";
import {
  pool,
  withWorkspace,
  DEMO_WORKSPACE_ID,
  CUTROOM_WORKSPACE_ID,
  DEMO_USER_ID,
  eraseSignals,
  chQuery,
  type PoolClient,
} from "@prodspan/db";
import { parseCharter, glossaryMarkdown, charterSchema } from "@prodspan/ai-expert";
import { encrypt } from "@prodspan/security";
import { invalidateOverview } from "./overview";
import { onboardingStatus } from "./onboarding";
import {
  auditIn,
  invalidateEvidence,
  body,
  constantTime,
  cursorOf,
  decodeCursor,
  demo,
  digest,
  found,
  idempotency,
  limit,
  origins,
  problem,
  query,
  rateLimit,
  readOnly,
  redis,
  requireRole,
  uuid,
  idOf,
} from "./http";

const principals = new WeakMap<FastifyRequest, Principal>();
const sessionCookie = "__Host-prodspan_session";
const csrfCookie = "prodspan_csrf";
const random = () => randomBytes(32).toString("base64url");
const demoKey = random();
const alphabet = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
const base62 = (size: number) =>
  Array.from({ length: size }, () => alphabet[randomInt(alphabet.length)]).join("");
// Limit concurrent Argon2 allocations in the small self-hosted API container.
let passwordJobs = 0;
async function passwordJob<T>(job: () => Promise<T>) {
  if (passwordJobs >= 2) problem(429, "Sign-in capacity reached. Retry shortly.", "RATE_LIMIT_EXCEEDED");
  passwordJobs++;
  try {
    return await job();
  } finally {
    passwordJobs--;
  }
}
const memberships = async (user: string) =>
  (await pool.query("SELECT * FROM prodspan_user_memberships($1)", [user])).rows;

// An anonymous demo must never inherit access to a private workspace, even
// when its owner has also been invited there. Only the named fixtures qualify.
const visibleWorkspaces = async (actor: Principal) => {
  const rows = await memberships(actor.user_id);
  if (!actor.demo) return rows;
  return rows.filter(
    (row) =>
      (row.workspace_id === DEMO_WORKSPACE_ID && row.slug === "acme-ai-saas") ||
      (row.workspace_id === CUTROOM_WORKSPACE_ID && row.slug === "cutroom" && row.role === "owner"),
  );
};

function hashKey(token: string) {
  const secret =
    process.env.PRODSPAN_API_KEY_PEPPER || process.env.PRODSPAN_SESSION_SECRET || (demo() ? demoKey : "");
  if (secret.length < 32)
    problem(503, "Set PRODSPAN_SESSION_SECRET before issuing API keys", "SECRET_REQUIRED");
  return createHmac("sha256", secret).update(token).digest("hex");
}

export function auth(request: FastifyRequest, scope: string, write = false): Principal {
  const principal = principals.get(request);
  if (!principal) problem(401, "Sign in to continue", "UNAUTHENTICATED");
  if (principal.scopes && !principal.scopes.includes("admin:all") && !principal.scopes.includes(scope)) {
    if (scope !== "mcp:read" || !principal.scopes.includes("query:read"))
      problem(403, "Insufficient key scope", "INSUFFICIENT_SCOPE");
  }
  if (write) {
    if (readOnly()) problem(403, "This workspace is read only", "READ_ONLY");
    requireRole(
      principal,
      scope === "competitors:write" ||
        (scope === "rules:write" &&
          !/^\/v1\/alerts\/:[^/]+\/(ack|resolve)$/.test(request.routeOptions.url ?? ""))
        ? "product_lead"
        : "engineer",
    );
  }
  return principal;
}

function human(r: FastifyRequest) {
  const p = auth(r, "session");
  if (p.api_key_id) problem(403, "Use a browser session", "SESSION_REQUIRED");
  return p;
}

// Only opt routes in after they apply the surface restriction at every data
// source. Workspace-wide aggregates, connectors and MCP require unscoped keys.
const boundedRoutes = new Set([
  "GET /v1/signals",
  "GET /v1/signals/:id",
  "GET /v1/signals/facets",
  "GET /v1/signals/histogram",
  "GET /v1/signals/stream",
  "GET /v1/signals/explore",
  "POST /v1/signals/explore",
  "POST /v1/signals/export",
  "GET /v1/surfaces",
  "GET /v1/surfaces/:id/metrics",
  "GET /v1/issues",
  "GET /v1/bets",
  "GET /v1/releases",
  "GET /v1/north-star",
  "GET /v1/decisions",
  "GET /v1/specs",
  "POST /v1/ingest/signals",
  "POST /v1/gtm/ingest/attribution",
]);
async function apiPrincipal(r: FastifyRequest, token: string): Promise<Principal> {
  const match = /^Bearer (ps_(?:ing|qry|adm|mcp)_[a-zA-Z0-9]{6,16})_[\w-]{43}$/.exec(token);
  if (!match) problem(401, "Invalid API key", "INVALID_API_KEY");
  const key = (await pool.query("SELECT * FROM prodspan_authenticate_api_key($1)", [match[1]])).rows[0];
  if (!key || !constantTime(key.key_hash, hashKey(token.slice(7))))
    problem(401, "Invalid API key", "INVALID_API_KEY");
  if (
    key.surface_allowlist &&
    (!key.surface_allowlist.length || !boundedRoutes.has(r.method + " " + r.routeOptions.url))
  )
    problem(403, "This operation requires a workspace-wide key", "INSUFFICIENT_SCOPE");
  return withWorkspace(key.workspace_id, async (db) => {
    const user = (
      await db.query(
        `SELECT m.user_id,m.role,array_to_json(k.scopes) AS scopes
      FROM api_keys k JOIN workspace_members m ON m.user_id=k.created_by AND m.workspace_id=k.workspace_id
      JOIN users u ON u.id=m.user_id
      WHERE k.id=$1 AND k.revoked_at IS NULL AND (k.expires_at IS NULL OR k.expires_at>now())
        AND (k.ip_allowlist IS NULL OR EXISTS (SELECT FROM unnest(k.ip_allowlist) cidr WHERE $2::inet <<= cidr))
        AND m.deleted_at IS NULL AND u.deleted_at IS NULL`,
        [key.api_key_id, r.ip],
      )
    ).rows[0];
    if (!user) problem(401, "Invalid API key", "INVALID_API_KEY");
    await db.query(
      `UPDATE api_keys SET last_used_at=now() WHERE id=$1 AND (last_used_at IS NULL OR last_used_at<now()-interval '5 minutes')`,
      [key.api_key_id],
    );
    return {
      ...user,
      api_key_id: key.api_key_id,
      workspace_id: key.workspace_id,
      surface_allowlist: key.surface_allowlist ?? undefined,
    };
  });
}

async function resolvePrincipal(r: FastifyRequest): Promise<Principal | undefined> {
  if (r.headers.authorization) return apiPrincipal(r, r.headers.authorization);
  const token = r.cookies[sessionCookie];
  // Native EventSource cannot set a custom workspace header.
  const streamWorkspace = r.routeOptions.url === "/v1/signals/stream" ? query(r).workspace_id : undefined;
  const requested = r.headers["x-prodspan-workspace-id"] ?? streamWorkspace;
  if (!token) {
    if (!demo()) return undefined;
    const actor: Principal = {
      workspace_id: DEMO_WORKSPACE_ID,
      user_id: DEMO_USER_ID,
      role: readOnly() ? "viewer" : "owner",
      demo: true,
    };
    if (requested && requested !== DEMO_WORKSPACE_ID) {
      if (
        requested !== CUTROOM_WORKSPACE_ID ||
        !(await visibleWorkspaces(actor)).some((row) => row.workspace_id === requested)
      )
        problem(403, "Demo workspace unavailable", "FORBIDDEN_ROLE");
      return { ...actor, workspace_id: CUTROOM_WORKSPACE_ID };
    }
    return actor;
  }
  const session = (await pool.query("SELECT * FROM prodspan_authenticate_session($1)", [digest(token)]))
    .rows[0];
  if (!session) problem(401, "Session expired", "UNAUTHENTICATED");
  if (!["GET", "HEAD", "OPTIONS"].includes(r.method)) {
    const csrf = r.headers["x-prodspan-csrf"];
    if (
      !origins().includes(r.headers.origin ?? "") ||
      (r.headers["sec-fetch-site"] && r.headers["sec-fetch-site"] !== "same-origin") ||
      typeof csrf !== "string" ||
      !constantTime(csrf, r.cookies[csrfCookie] ?? "") ||
      !constantTime(digest(csrf), session.csrf_token_hash)
    )
      problem(403, "CSRF verification failed", "INVALID_CSRF");
  }
  const workspace = uuid.parse(requested ?? session.workspace_id);
  const member = (await memberships(session.user_id)).find((row) => row.workspace_id === workspace);
  if (!member) problem(403, "Membership required", "FORBIDDEN_ROLE");
  if (Date.now() - new Date(session.last_active_at).getTime() > 60_000)
    await withWorkspace(session.workspace_id, (db) =>
      db.query("UPDATE user_sessions SET last_active_at=now() WHERE id=$1", [session.session_id]),
    );
  return {
    user_id: session.user_id,
    workspace_id: workspace,
    role: member.role,
    session_id: session.session_id,
  };
}

type BridgeAuthentication = (workspaceId: string, bearer: string) => Promise<Principal>;
export function authenticate(
  app: FastifyInstance,
  authenticateBridge: BridgeAuthentication,
  authenticateRun: (bearer: string) => Promise<Principal>,
) {
  app.addHook("onResponse", async (r, reply) => {
    const p = principals.get(r);
    if (p && !["GET", "HEAD", "OPTIONS"].includes(r.method) && reply.statusCode < 300)
      invalidateEvidence(p.workspace_id);
  });
  app.addHook("preHandler", async (r, reply) => {
    const path = r.routeOptions.url ?? "";
    if (
      r.method === "OPTIONS" ||
      !path ||
      [
        "/health",
        "/healthz",
        "/ready",
        "/readyz",
        "/v1/health",
        "/openapi.json",
        "/v1/openapi.json",
      ].includes(path)
    )
      return;
    const publicRequest = /^\/v1\/auth\/(?:options|login|register|oidc(?:\/callback)?)$/.test(path);
    const external =
      /^\/(?:v1\/(?:ingest\/)?)?webhooks\/|^\/v1\/(?:ai\/bridge\/(?:session|device|token)|integrations\/slack\/actions)$/.test(
        path,
      );
    if (
      readOnly() &&
      !["GET", "HEAD"].includes(r.method) &&
      !/^\/v1\/(?:signals\/(?:explore|validate|nl-to-pql)|rules\/preview|ai\/(?:margin|forecast))$/.test(path)
    )
      problem(403, "This workspace is read only", "READ_ONLY");
    if (
      !external &&
      r.headers.origin &&
      !origins().includes(r.headers.origin) &&
      !["GET", "HEAD"].includes(r.method)
    )
      problem(403, "Origin is not allowed", "INVALID_ORIGIN");
    if (external || publicRequest) {
      await rateLimit(r, reply);
      return;
    }
    let actor: Principal | undefined;
    const bearer = r.headers.authorization;
    if (path === "/v1/mcp" && r.method === "POST" && bearer?.startsWith("Bearer eyJ")) {
      try {
        const principal = await authenticateRun(bearer.slice(7));
        if (!principal.agent_id) problem(401, "Invalid run token", "INVALID_RUN_TOKEN");
        actor = { ...principal, scopes: ["mcp:read"] };
      } catch {
        await rateLimit(r, reply);
        problem(401, "Invalid or expired run token", "INVALID_RUN_TOKEN");
      }
    } else if (path === "/v1/ai/mutations" && r.method === "POST" && bearer?.startsWith("Bearer ps_brg_")) {
      await rateLimit(r, reply);
      const workspace = uuid.parse(r.headers["x-prodspan-workspace-id"]);
      actor = await authenticateBridge(workspace, bearer.slice(7));
      if (!actor?.agent_id || actor.workspace_id !== workspace)
        problem(401, "Invalid bridge credential", "INVALID_BRIDGE_TOKEN");
      actor = { ...actor, scopes: ["mutations:propose"] };
    } else {
      try {
        actor = await resolvePrincipal(r);
      } catch (error) {
        if ((error as { statusCode?: number }).statusCode === 401) await rateLimit(r, reply);
        throw error;
      }
    }
    if (!actor) {
      await rateLimit(r, reply);
      problem(401, "Sign in to continue", "UNAUTHENTICATED");
    }
    principals.set(r, actor);
    await rateLimit(r, reply, actor);
    await idempotency(r, reply, actor);
  });
}

async function profile(p: Principal) {
  const user = found(
    (
      await pool.query("SELECT id,email,full_name,avatar_url FROM users WHERE id=$1 AND deleted_at IS NULL", [
        p.user_id,
      ])
    ).rows[0],
  );
  const { activation_tier, ...preferences } = await withWorkspace(p.workspace_id, async (db) =>
    found(
      (
        await db.query(
          `SELECT activation_tier, settings->'sprint_length_days' AS sprint_length_days,
     settings->'attention_arr_threshold_cents' AS attention_arr_threshold_cents
     FROM workspaces WHERE id=$1`,
          [p.workspace_id],
        )
      ).rows[0],
    ),
  );
  return {
    user,
    activation_tier,
    workspaces: await visibleWorkspaces(p),
    ...(p.role === "owner" ? { preferences } : {}),
    workspace_id: p.workspace_id,
    role: p.role,
    demo: !!p.demo,
    read_only: readOnly(),
  };
}
export async function issueSession(userId: string) {
  const membership = (await memberships(userId))[0];
  if (!membership) problem(403, "No active workspace membership", "FORBIDDEN_ROLE");
  const token = random(),
    csrf = random();
  await withWorkspace(membership.workspace_id, async (db) => {
    await db.query(
      "INSERT INTO user_sessions(workspace_id,user_id,token_hash,csrf_token_hash) VALUES ($1,$2,$3,$4)",
      [membership.workspace_id, userId, digest(token), digest(csrf)],
    );
    await db.query("UPDATE users SET last_login_at=now() WHERE id=$1", [userId]);
  });
  await redis?.sadd("prodspan:workspaces", membership.workspace_id).catch(() => undefined);
  return { token, csrf, membership };
}

async function session(reply: FastifyReply, userId: string) {
  const { token, csrf, membership } = await issueSession(userId);
  const cookie = { path: "/", secure: true, sameSite: "lax" as const, maxAge: 14 * 86400 };
  reply.setCookie(sessionCookie, token, { ...cookie, httpOnly: true }).setCookie(csrfCookie, csrf, cookie);
  return profile({ user_id: userId, workspace_id: membership.workspace_id, role: membership.role });
}

async function createWorkspace(db: PoolClient, id: string, name: string, user: string, slug?: string) {
  const row = (
    await db.query(`INSERT INTO workspaces(id,name,slug) VALUES ($1,$2,$3) RETURNING id,name,slug,settings`, [
      id,
      name,
      slug ?? "team-" + randomBytes(5).toString("hex"),
    ])
  ).rows[0];
  await db.query("INSERT INTO workspace_members(workspace_id,user_id,role) VALUES ($1,$2,'owner')", [
    id,
    user,
  ]);
  return row;
}

async function registerAccount(
  email: string,
  name: string,
  workspace: string,
  password?: string,
  provider?: string,
  subject?: string,
) {
  if (process.env.PRODSPAN_ALLOW_SIGNUP !== "true")
    problem(403, "Registration is disabled", "SIGNUP_DISABLED");
  const hashValue = password
    ? await passwordJob(() => hash(password, { memoryCost: 65536, timeCost: 3, parallelism: 4 }))
    : null;
  const id = (await pool.query("SELECT prodspan_uuidv7() AS id")).rows[0].id;
  return withWorkspace(id, async (db) => {
    const user = (
      await db.query(
        "INSERT INTO users(email,full_name,password_hash,oidc_provider,oidc_subject) VALUES ($1,$2,$3,$4,$5) RETURNING id",
        [email, name, hashValue, provider, subject],
      )
    ).rows[0];
    await createWorkspace(db, id, workspace, user.id);
    return user.id as string;
  });
}

async function oidcConfig() {
  const {
    PRODSPAN_OIDC_ISSUER: issuer,
    PRODSPAN_OIDC_CLIENT_ID: clientId,
    PRODSPAN_OIDC_CLIENT_SECRET: secret,
  } = process.env;
  if (!issuer || !clientId || !secret || !redis)
    return problem(503, "OIDC is not configured", "OIDC_UNAVAILABLE");
  return oidc.discovery(new URL(issuer), clientId, secret);
}
const oidcPath = () => origins()[0] + "/v1/auth/oidc/callback";
export function authRoutes(app: FastifyInstance) {
  app.get("/v1/auth/options", async (_, reply) => {
    const {
      PRODSPAN_ALLOW_SIGNUP,
      PRODSPAN_OIDC_ISSUER,
      PRODSPAN_OIDC_CLIENT_ID,
      PRODSPAN_OIDC_CLIENT_SECRET,
    } = process.env;
    return reply.header("cache-control", "no-store").send({
      signup: !readOnly() && PRODSPAN_ALLOW_SIGNUP === "true",
      oidc: Boolean(redis && PRODSPAN_OIDC_ISSUER && PRODSPAN_OIDC_CLIENT_ID && PRODSPAN_OIDC_CLIENT_SECRET),
    });
  });
  app.get("/v1/auth/me", (r) => profile(human(r)));
  app.get("/v1/onboarding", (r, reply) => {
    reply.header("Cache-Control", "private, no-store");
    return onboardingStatus(human(r));
  });
  app.post("/v1/auth/register", async (r, reply) => {
    const { email, password, name, workspace_name } = z
      .object({
        email: z.string().email(),
        password: z.string().min(12).max(512),
        name: z.string().trim().min(1).max(160),
        workspace_name: z.string().trim().min(1).max(120).default("My workspace"),
      })
      .parse(r.body);
    const id = await registerAccount(email, name, workspace_name, password);
    reply.code(201);
    return session(reply, id);
  });
  app.post("/v1/auth/login", async (r, reply) => {
    const { email, password } = z
      .object({ email: z.string().email(), password: z.string().min(1).max(512) })
      .parse(r.body);
    const user = (
      await pool.query("SELECT id,password_hash FROM users WHERE email=$1 AND deleted_at IS NULL", [email])
    ).rows[0];
    if (
      !user?.password_hash ||
      !(await passwordJob(() => verify(user.password_hash, password).catch(() => false)))
    )
      problem(401, "Invalid email or password", "UNAUTHENTICATED");
    return session(reply, user.id);
  });
  app.post("/v1/auth/logout", async (r, reply) => {
    const p = human(r);
    if (p.session_id) {
      const session = (
        await pool.query("SELECT * FROM prodspan_authenticate_session($1)", [
          digest(r.cookies[sessionCookie] ?? ""),
        ])
      ).rows[0];
      if (session)
        await withWorkspace(session.workspace_id, (db) =>
          db.query("UPDATE user_sessions SET revoked_at=now() WHERE id=$1", [p.session_id]),
        );
    }
    reply
      .clearCookie(sessionCookie, { path: "/", secure: true })
      .clearCookie(csrfCookie, { path: "/", secure: true })
      .code(204)
      .send();
  });
  app.get("/v1/auth/oidc", async (_, reply) => {
    const config = await oidcConfig();
    const verifier = oidc.randomPKCECodeVerifier(),
      state = oidc.randomState(),
      nonce = oidc.randomNonce();
    const challenge = await oidc.calculatePKCECodeChallenge(verifier);
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: oidcPath(),
      scope: "openid profile email",
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
      state,
      nonce,
    });
    await redis!.set("prodspan:oidc:" + digest(state), JSON.stringify({ verifier, nonce }), "EX", 300);
    reply.setCookie("__Host-prodspan_oidc", state, {
      secure: true,
      httpOnly: true,
      path: "/",
      sameSite: "lax",
      maxAge: 300,
    });
    return reply.redirect(url.href);
  });
  app.get("/v1/auth/oidc/callback", async (r, reply) => {
    const config = await oidcConfig(),
      state = r.cookies["__Host-prodspan_oidc"];
    if (!state || state !== query(r).state) problem(401, "Invalid OIDC state", "UNAUTHENTICATED");
    const stored = await redis!.getdel("prodspan:oidc:" + digest(state));
    if (!stored) problem(401, "OIDC request expired", "UNAUTHENTICATED");
    const { verifier, nonce } = JSON.parse(stored);
    const url = new URL(oidcPath());
    url.search = new URL(r.url, oidcPath()).search;
    const token = await oidc.authorizationCodeGrant(config, url, {
      pkceCodeVerifier: verifier,
      expectedState: state,
      expectedNonce: nonce,
      idTokenExpected: true,
    });
    const claims = token.claims();
    if (!claims?.email || claims.email_verified !== true)
      problem(403, "A verified OIDC email is required", "UNVERIFIED_EMAIL");
    const user = (
      await pool.query(
        "SELECT id FROM users WHERE oidc_provider=$1 AND oidc_subject=$2 AND deleted_at IS NULL",
        [claims.iss, claims.sub],
      )
    ).rows[0];
    const id =
      user?.id ??
      (await registerAccount(
        String(claims.email),
        String(claims.name ?? claims.email),
        "My workspace",
        undefined,
        claims.iss,
        claims.sub,
      ));
    await session(reply, id);
    reply.clearCookie("__Host-prodspan_oidc", { secure: true, path: "/" });
    return reply.redirect(origins()[0] + "/overview");
  });
  workspaceRoutes(app);
  keyRoutes(app);
}

function workspaceActor(r: FastifyRequest, write = true) {
  const p = human(r);
  if (idOf(r) !== p.workspace_id) problem(403, "Select the matching workspace", "FORBIDDEN_ROLE");
  if (write) requireRole(p, "owner");
  return p;
}
function workspaceRoutes(app: FastifyInstance) {
  app.get("/v1/workspaces", (r) => visibleWorkspaces(human(r)));
  app.post("/v1/workspaces", async (r, reply) => {
    const actor = human(r);
    if (actor.demo) problem(403, "Disable demo mode first", "DEMO_MODE");
    const { name, slug } = z
      .object({
        name: z.string().trim().min(1).max(120),
        slug: z.string().regex(/^[a-z0-9][a-z0-9-]{1,62}$/),
      })
      .parse(r.body);
    const id = (await pool.query("SELECT prodspan_uuidv7() AS id")).rows[0].id;
    reply.code(201);
    const row = await withWorkspace(id, (db) => createWorkspace(db, id, name, actor.user_id, slug));
    await redis?.sadd("prodspan:workspaces", id).catch(() => undefined);
    return row;
  });
  app.get("/v1/workspaces/:id", async (r) => {
    const p = workspaceActor(r, false);
    return withWorkspace(p.workspace_id, async (db) =>
      found(
        (await db.query("SELECT id,name,slug,activation_tier FROM workspaces WHERE id=$1", [p.workspace_id]))
          .rows[0],
      ),
    );
  });
  app.patch("/v1/workspaces/:id", async (r) => {
    const p = workspaceActor(r);
    const { name, settings, llm_config, activation_tier } = z
      .object({
        name: z.string().trim().min(1).max(120).optional(),
        activation_tier: z.enum(ACTIVATION_TIERS).optional(),
        settings: z.record(z.unknown()).optional(),
        llm_config: z.record(z.unknown()).optional(),
      })
      .parse(r.body);
    if (settings && /secret|password|token|api[_-]?key|credentials/i.test(JSON.stringify(settings)))
      problem(422, "Secrets must be stored in the vault");
    if (settings?.sprint_length_days !== undefined)
      z.number().int().min(1).max(90).parse(settings.sprint_length_days);
    if (settings?.attention_arr_threshold_cents !== undefined)
      z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).parse(settings.attention_arr_threshold_cents);
    if (settings?.autonomy_policy !== undefined)
      z.record(z.enum(AI_MUTABLE_ENTITY_TYPE_VALUES), z.enum(AUTONOMY_TIER_VALUES)).parse(
        settings.autonomy_policy,
      );
    const config = llm_config ? encrypt(JSON.stringify(llm_config), p.workspace_id) : null;
    return withWorkspace(p.workspace_id, async (db) => {
      const record = (
        await db.query(
          `UPDATE workspaces SET name=coalesce($1,name), settings=settings||$2::jsonb,
        encrypted_llm_config=coalesce($3,encrypted_llm_config),llm_config_key_id=coalesce($4,llm_config_key_id)
        , activation_tier=coalesce($6,activation_tier) WHERE id=$5 RETURNING id,name,slug,settings,activation_tier`,
          [
            name,
            settings ?? {},
            config,
            config ? (process.env.PRODSPAN_VAULT_KEY_ID ?? "v1") : null,
            p.workspace_id,
            activation_tier,
          ],
        )
      ).rows[0];
      await auditIn(db, p, "workspace.updated", "workspace", p.workspace_id);
      invalidateOverview(p.workspace_id);
      return found(record);
    });
  });
  app.get("/v1/workspaces/:id/charter", async (r) => {
    const p = workspaceActor(r, false);
    return withWorkspace(p.workspace_id, async (db) => {
      const row = (await db.query("SELECT * FROM workspace_charters")).rows[0];
      const charter = parseCharter(row ?? {}, p.workspace_id);
      return { ...row, ...charter, glossary_md: glossaryMarkdown(charter) };
    });
  });
  app.patch("/v1/workspaces/:id/charter", async (r) => {
    const p = workspaceActor(r, false);
    auth(r, "session", true);
    requireRole(p, "product_lead");
    const patch = charterSchema.partial().strict().parse(r.body);
    if (p.role !== "owner" && patch.iron_laws_json !== undefined)
      problem(403, "Only owners can edit iron laws.", "IRON_LAW_EDIT_OWNER_ONLY");
    return withWorkspace(p.workspace_id, async (db) => {
      await db.query("INSERT INTO workspace_charters(workspace_id) VALUES($1) ON CONFLICT DO NOTHING", [
        p.workspace_id,
      ]);
      const before = found((await db.query("SELECT * FROM workspace_charters FOR UPDATE")).rows[0]);
      const c = parseCharter({ ...before, ...patch }, p.workspace_id);
      const saved = found(
        (
          await db.query(
            `UPDATE workspace_charters SET iron_laws_json=$1,golden_rules_json=$2,
        preferences_json=$3,glossary_terms_json=$4,ground_truths_json=$5 WHERE id=$6 RETURNING *`,
            [
              JSON.stringify(c.iron_laws_json),
              JSON.stringify(c.golden_rules_json),
              JSON.stringify(c.preferences_json),
              c.glossary_terms_json,
              JSON.stringify(c.ground_truths_json),
              before.id,
            ],
          )
        ).rows[0],
      );
      await auditIn(db, p, "charter.updated", "workspace_charter", before.id, { fields: Object.keys(patch) });
      return saved;
    });
  });
  app.get("/v1/workspaces/:id/members", async (r) => {
    const p = workspaceActor(r, false);
    return withWorkspace(
      p.workspace_id,
      async (db) =>
        (
          await db.query(`SELECT m.user_id,u.full_name,u.email,m.role,m.joined_at
      FROM workspace_members m JOIN users u ON u.id=m.user_id WHERE m.deleted_at IS NULL ORDER BY m.joined_at`)
        ).rows,
    );
  });
  app.post("/v1/workspaces/:id/members", async (r, reply) => {
    const p = workspaceActor(r);
    if (p.demo) problem(403, "Demo workspace membership is locked", "DEMO_MODE");
    const { email, role } = z
      .object({ email: z.string().email(), role: z.enum(WORKSPACE_ROLE_VALUES) })
      .parse(r.body);
    return withWorkspace(p.workspace_id, async (db) => {
      const user = found(
        (await db.query("SELECT id FROM users WHERE email=$1 AND deleted_at IS NULL", [email])).rows[0],
      );
      const member = (
        await db.query(
          "INSERT INTO workspace_members(workspace_id,user_id,role,invited_by) VALUES ($1,$2,$3,$4) RETURNING *",
          [p.workspace_id, user.id, role, p.user_id],
        )
      ).rows[0];
      await auditIn(db, p, "member.added", "workspace_member", member.id, { role });
      reply.code(201);
      return member;
    });
  });
  app.route({
    method: ["PATCH", "DELETE"],
    url: "/v1/workspaces/:id/members/:user",
    handler: async (r, reply) => {
      const p = workspaceActor(r);
      const user = z.object({ user: uuid }).parse(r.params).user;
      if (p.demo || user === p.user_id) problem(409, "You cannot change your own role", "CONFLICT");
      const role = r.method === "DELETE" ? null : z.enum(WORKSPACE_ROLE_VALUES).parse(body(r).role);
      const changed = await withWorkspace(p.workspace_id, async (db) => {
        // Serialize membership changes to avoid two owners removing each other concurrently.
        await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [p.workspace_id]);
        if (
          !(
            await db.query(
              "SELECT 1 FROM workspace_members WHERE user_id=$1 AND role='owner' AND deleted_at IS NULL",
              [p.user_id],
            )
          ).rowCount
        )
          problem(403, "Owner access required", "FORBIDDEN_ROLE");
        const member = found(
          (
            await db.query(
              "UPDATE workspace_members SET role=coalesce($2::workspace_role,role), deleted_at=CASE WHEN $2::workspace_role IS NULL THEN now() END WHERE user_id=$1 AND deleted_at IS NULL RETURNING *",
              [user, role],
            )
          ).rows[0],
        );
        await db.query("UPDATE user_sessions SET revoked_at=now() WHERE user_id=$1", [user]);
        await db.query("UPDATE api_keys SET revoked_at=now() WHERE created_by=$1 AND revoked_at IS NULL", [
          user,
        ]);
        if (!role || role === "viewer")
          await db.query(
            `UPDATE ai_connections SET status='disconnected',bridge_token_hash=NULL,
        bridge_token_prefix=NULL,token_expires_at=NULL WHERE created_by=$1 AND deleted_at IS NULL
        AND connection_kind IN ('cli_agent_bridge','mcp_external_client')`,
            [user],
          );
        await auditIn(db, p, role ? "member.role_changed" : "member.removed", "workspace_member", member.id, {
          role,
        });
        return member;
      });
      await redis
        ?.publish(
          "prodspan:pubsub:config:" + p.workspace_id,
          JSON.stringify({ event: "bridge.revoked", user_id: user }),
        )
        .catch(() => undefined);
      if (!role) return reply.code(204).send();
      return changed;
    },
  });
  app.delete("/v1/workspaces/:id/subjects/:actorHash", async (r) => {
    const p = workspaceActor(r);
    if (p.demo) problem(403, "Erasure requires a private workspace", "DEMO_MODE");
    const hash = z.object({ actorHash: z.string().trim().min(1).max(256) }).parse(r.params).actorHash;
    const result = await withWorkspace(p.workspace_id, async (db) => {
      await db.query("SET LOCAL app.erasing_subject='on'");
      const embeddings = await db.query(
        "DELETE FROM feedback_embeddings WHERE metadata->>'actor_id_hash'=$1",
        [hash],
      );
      const links = await db.query("DELETE FROM issue_evidence_links WHERE metadata->>'actor_id_hash'=$1", [
        hash,
      ]);
      const op = (await db.query("SELECT prodspan_uuidv7() AS id")).rows[0].id;
      await auditIn(db, p, "gdpr.erasure_requested", "subject", op, { subject_digest: digest(hash) });
      return {
        erasure_id: op,
        requested_at: new Date(),
        pg_deleted_rows: (embeddings.rowCount ?? 0) + (links.rowCount ?? 0),
      };
    });
    // Page below ClickHouse's result limit. Keep the source rows until every
    // PostgreSQL batch has committed, so interrupted requests can be retried.
    let cursor = "";
    for (;;) {
      const batch = await chQuery<{ signal_id: string }>(
        `SELECT signal_id FROM product_signals
        WHERE workspace_id={ws:UUID} AND user_id={actor:String}
        ${cursor ? "AND signal_id>{cursor:UUID}" : ""} ORDER BY signal_id LIMIT 5000`,
        { ws: p.workspace_id, actor: hash, cursor },
      );
      if (!batch.length) break;
      const ids = batch.map((row) => row.signal_id);
      result.pg_deleted_rows += await withWorkspace(p.workspace_id, async (db) => {
        await db.query("SET LOCAL app.erasing_subject='on'");
        const embeddings = await db.query(
          "DELETE FROM feedback_embeddings WHERE source_kind='product_signal' AND source_id=ANY($1::uuid[])",
          [ids],
        );
        const links = await db.query("DELETE FROM issue_evidence_links WHERE signal_id=ANY($1::uuid[])", [
          ids,
        ]);
        return (embeddings.rowCount ?? 0) + (links.rowCount ?? 0);
      });
      if (batch.length < 5000) break;
      cursor = ids.at(-1)!;
    }
    let traceCursor = "";
    for (;;) {
      const batch = await chQuery<{ trace_id: string }>(
        `SELECT DISTINCT trace_id FROM ai_eval_traces
        WHERE workspace_id={ws:UUID} AND user_id={actor:String} AND trace_id>{last:String} ORDER BY trace_id LIMIT 5000`,
        { ws: p.workspace_id, actor: hash, last: traceCursor },
      );
      if (!batch.length) break;
      const ids = batch.map((t) => t.trace_id);
      result.pg_deleted_rows += await withWorkspace(p.workspace_id, async (db) => {
        await db.query("SET LOCAL app.erasing_subject='on'");
        const labels = await db.query("DELETE FROM eval_trace_annotations WHERE trace_id=ANY($1::text[])", [
          ids,
        ]);
        await db.query(
          `DELETE FROM temporal_causal_edges WHERE
           (source_entity_type='ai_eval_trace' AND source_entity_id=ANY($1::text[]))
           OR (target_entity_type='ai_eval_trace' AND target_entity_id=ANY($1::text[]))`,
          [ids],
        );
        return labels.rowCount ?? 0;
      });
      if (batch.length < 5000) break;
      traceCursor = ids.at(-1)!;
    }
    invalidateEvidence(p.workspace_id);
    await eraseSignals(p.workspace_id, hash);
    invalidateOverview(p.workspace_id);
    await withWorkspace(p.workspace_id, (db) =>
      auditIn(db, p, "gdpr.erasure_executed", "subject", result.erasure_id),
    );
    return result;
  });
  app.get("/v1/audit-logs", async (r, reply) => {
    const p = human(r),
      q = query(r);
    requireRole(p, "owner");
    const cursor = decodeCursor(q.cursor),
      count = limit(q.limit);
    const rows = await withWorkspace(p.workspace_id, async (db) =>
      (
        await db.query(
          `SELECT to_jsonb(a) AS row FROM audit_logs a WHERE
      ($1::uuid IS NULL OR actor_user_id=$1) AND ($2::text IS NULL OR action=$2)
      AND ($3::timestamptz IS NULL OR created_at>=$3) AND ($4::timestamptz IS NULL OR created_at<$4)
      AND ($5::timestamptz IS NULL OR (created_at,id)<($5,$6::uuid))
      ORDER BY created_at DESC,id DESC LIMIT $7`,
          [q.actor_id, q.action, q.from, q.to, cursor?.[0], cursor?.[1], count + 1],
        )
      ).rows.map((r) => r.row),
    );
    if (rows.length > count)
      reply.header("X-Next-Cursor", cursorOf([rows[count - 1].created_at, rows[count - 1].id]));
    return rows.slice(0, count);
  });
}
const scopes: Record<string, readonly ApiKeyScope[]> = {
  ps_ing: ["ingest:write"],
  ps_qry: ["signals:read", "query:read", "strategy:read"],
  ps_mcp: ["mcp:read", "mutations:propose", "ai:invoke"],
  ps_adm: API_KEY_SCOPE_VALUES,
};
const keyFields =
  "id,key_prefix,name,array_to_json(scopes) AS scopes,surface_allowlist,ip_allowlist,expires_at,last_used_at,created_at,revoked_at";
function keyRoutes(app: FastifyInstance) {
  app.get("/v1/api-keys", async (r) => {
    const p = human(r);
    requireRole(p, "engineer");
    return withWorkspace(
      p.workspace_id,
      async (db) =>
        (
          await db.query(
            `SELECT ${keyFields} FROM api_keys WHERE ($1 OR created_by=$2) AND revoked_at IS NULL ORDER BY created_at DESC`,
            [p.role === "owner", p.user_id],
          )
        ).rows,
    );
  });
  app.post("/v1/api-keys", async (r, reply) => {
    const p = human(r);
    const input = z
      .object({
        name: z.string().trim().min(1).max(120),
        prefix_kind: z.enum(["ps_ing", "ps_qry", "ps_mcp", "ps_adm"]),
        scopes: z.array(z.enum(API_KEY_SCOPE_VALUES)).min(1).optional(),
        expires_at: z.coerce.date().min(new Date()).nullish(),
        ip_allowlist: z.array(z.string()).min(1).max(128).optional(),
        surface_allowlist: z.array(uuid).min(1).max(128).optional(),
      })
      .strict()
      .parse(r.body);
    requireRole(p, input.prefix_kind === "ps_adm" ? "owner" : "engineer");
    const allowed = scopes[input.prefix_kind]!,
      requested =
        input.scopes ??
        (input.prefix_kind === "ps_mcp" ? ["mcp:read"] : input.prefix_kind === "ps_adm" ? [] : allowed);
    if (!requested.length || !requested.every((s) => allowed.includes(s as ApiKeyScope)))
      problem(422, "Invalid scope for this key type", "INSUFFICIENT_SCOPE");
    const prefix = input.prefix_kind + "_" + base62(8),
      token = prefix + "_" + base62(43);
    return withWorkspace(p.workspace_id, async (db) => {
      const surfaces = input.surface_allowlist ? [...new Set(input.surface_allowlist)] : null;
      if (surfaces) {
        if (!["ps_qry", "ps_ing"].includes(input.prefix_kind))
          problem(422, "Surface restrictions are available for query and ingestion keys.");
        const found = await db.query(
          "SELECT id FROM product_surfaces WHERE id=ANY($1::uuid[]) AND deleted_at IS NULL FOR KEY SHARE",
          [surfaces],
        );
        if (found.rowCount !== surfaces.length)
          problem(422, "Select active surfaces belonging to this workspace", "INVALID_REFERENCE");
      }
      const row = (
        await db.query(
          `INSERT INTO api_keys(workspace_id,created_by,name,key_prefix,key_hash,scopes,expires_at,ip_allowlist,surface_allowlist)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ${keyFields}`,
          [
            p.workspace_id,
            p.user_id,
            input.name,
            prefix,
            hashKey(token),
            requested,
            input.expires_at,
            input.ip_allowlist,
            surfaces,
          ],
        )
      ).rows[0];
      await auditIn(db, p, "api_key.created", "api_key", row.id, { scopes: requested });
      reply.code(201);
      return { ...row, plaintext_key: token };
    });
  });
  app.delete("/v1/api-keys/:id", async (r, reply) => {
    const p = human(r);
    requireRole(p, "engineer");
    await withWorkspace(p.workspace_id, async (db) => {
      const row = found(
        (
          await db.query(
            "UPDATE api_keys SET revoked_at=now() WHERE id=$1 AND ($2 OR created_by=$3) RETURNING id",
            [idOf(r), p.role === "owner", p.user_id],
          )
        ).rows[0],
      );
      await auditIn(db, p, "api_key.revoked", "api_key", row.id);
    });
    await redis
      ?.publish(
        "prodspan:pubsub:config:" + p.workspace_id,
        JSON.stringify({ event: "api_key.revoked", api_key_id: idOf(r) }),
      )
      .catch(() => undefined);
    reply.code(204).send();
  });
}
