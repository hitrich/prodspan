import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto";
import { setTimeout as pause } from "node:timers/promises";
import fastifyWebsocket from "@fastify/websocket";
import {
  agents,
  localCliAgents,
  localCliSpecs,
  LocalCliValidationError,
  protocol,
  resolveLocalCliBinary,
  runLocalCliTask,
  seal,
  task,
  ticket,
  unseal,
  validateLocalCliCwd,
  type LocalCliAgent,
  type Result,
  type Task,
} from "@prodspan/agent-bridge";
import type { ApiHooks, Principal } from "@prodspan/domain";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { Redis } from "ioredis";
import type { WebSocket } from "ws";
import { z } from "zod";
import { digest } from "../calculators/duration-model.js";
import {
  actor,
  connection,
  desktopLocalCliCwd,
  fail,
  id,
  isDesktopLocalCli,
  masked,
  one,
  rows,
  type Connection,
} from "./store.js";

const pairPrefix = "prodspan:pair:";
const runKey = (runId: string) => "prodspan:bridge:run:" + runId;
const jwtHeader = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
const claims = z
  .object({
    iss: z.literal("prodspan"),
    aud: z.literal("/v1/mcp"),
    scope: z.literal("mcp:read"),
    jti: id,
    sub: id,
    workspace_id: id,
    connection_id: id,
    exp: z.number().int(),
    iat: z.number().int(),
  })
  .strict();
const signature = (key: string, body: string) =>
  createHmac("sha256", Buffer.from(key, "base64url")).update(body).digest();
const sessionKey = (ws: string, conn: string) => "prodspan:bridge:session:" + ws + ":" + conn;
const changes = (ws: string) => "prodspan:pubsub:config:" + ws;
const revoked = z.object({
  event: z.literal("bridge.revoked"),
  user_id: id.optional(),
  connection_id: id.optional(),
});
function tokenHash(token: string, c: Connection) {
  return createHmac("sha256", token)
    .update(
      JSON.stringify([c.workspace_id, c.created_by, c.id, c.provider_or_agent, c.allowed_entity_scopes]),
    )
    .digest();
}
const pendingPair = (deviceDigest: string, c: Connection) =>
  digest([
    "pending",
    deviceDigest,
    c.workspace_id,
    c.created_by,
    c.id,
    c.provider_or_agent,
    c.allowed_entity_scopes,
  ]);
async function readTicket(workspaceId: string, token: string) {
  if (!id.safeParse(workspaceId).success || !/^ps_brg_[a-f0-9]{12}_[\w-]{43}$/.test(token))
    fail("INVALID_BRIDGE_TOKEN", 401);
  const [c] = await rows<Connection & { sponsor_role: Principal["role"] }>(
    workspaceId,
    `
    SELECT c.*,array_to_json(c.allowed_entity_scopes) AS allowed_entity_scopes,m.role AS sponsor_role
      FROM ai_connections c JOIN workspace_members m ON m.user_id=c.created_by AND m.workspace_id=c.workspace_id
      JOIN users u ON u.id=c.created_by JOIN workspaces w ON w.id=c.workspace_id
      WHERE c.bridge_token_prefix=$1 AND c.connection_kind IN ('cli_agent_bridge','mcp_external_client')
        AND c.deleted_at IS NULL AND c.revoked_at IS NULL AND c.token_expires_at>now()
        AND m.role<>'viewer' AND m.deleted_at IS NULL AND u.deleted_at IS NULL AND w.deleted_at IS NULL`,
    [token.slice(0, 19)],
  );
  if (!c?.bridge_token_hash || !timingSafeEqual(tokenHash(token, c), Buffer.from(c.bridge_token_hash, "hex")))
    fail("INVALID_BRIDGE_TOKEN", 401);
  return c;
}
/** Authenticates POST /v1/ai/mutations only. The ledger enforces entity and role policies. */
export async function authenticateBridgePrincipal(workspaceId: string, bearer: string): Promise<Principal> {
  const c = await readTicket(workspaceId, bearer);
  return {
    user_id: c.created_by,
    agent_id: c.id,
    role: c.sponsor_role,
    workspace_id: c.workspace_id,
    scopes: ["mutations:propose"],
  };
}
type Session = { conn: Connection; ws?: WebSocket; token: string; seen: number; queued: Task[] };
type ReplyHandler = {
  dispatched?: () => Promise<void>;
  until: number;
  connId: string;
  receive: (r: Result) => void;
};
export type LocalCliProbeInfo = {
  command: string;
  binary_path: string;
  cwd: string;
  execution_mode: "plan_first_human_confirmed";
};
const MAX_CONCURRENT_LOCAL_RUNS = 2;
export class Bridge {
  private sessions = new Map<string, Session>();
  private pending = new Map<string, ReplyHandler>();
  private localRuns = new Map<string, { connId: string; controller: AbortController }>();
  private redis = new Redis(process.env.REDIS_URL ?? "redis://127.0.0.1:6379", {
    maxRetriesPerRequest: 1,
    lazyConnect: true,
  });
  private updates = this.redis.duplicate({ lazyConnect: true });
  private subscribed = new Set<string>();
  private timer = setInterval(() => {
    for (const [key, s] of this.sessions) {
      if (Date.now() - s.seen > 60000 || Number(s.conn.token_expires_at) < Date.now()) this.revoke(key);
    }
    for (const [runId, p] of this.pending) {
      if (p.until < Date.now()) {
        p.receive({ kind: "result", runId, status: "failed", text: "" });
        this.pending.delete(runId);
        const session = this.sessions.get(p.connId);
        if (session) session.queued = session.queued.filter((task) => task.runId !== runId);
      }
    }
  }, 1000).unref();
  constructor(private hooks: ApiHooks) {
    this.redis.on("error", () => {});
    this.updates.on("error", () => {});
    this.updates.on("message", (channel, body) => {
      let raw: unknown;
      try {
        raw = JSON.parse(body);
      } catch {
        return;
      }
      const event = revoked.safeParse(raw);
      if (!event.success) return;
      for (const { conn } of this.sessions.values()) {
        if (
          channel === changes(conn.workspace_id) &&
          (event.data.connection_id === conn.id || event.data.user_id === conn.created_by)
        )
          this.revoke(conn.id);
      }
    });
  }
  async invalidate(c: Connection) {
    this.revoke(c.id);
    await this.redis
      .publish(changes(c.workspace_id), JSON.stringify({ event: "bridge.revoked", connection_id: c.id }))
      .catch(() => {});
  }
  async handoffChanged(ws: string) {
    await this.redis.publish("prodspan:pubsub:handoffs:" + ws, "1").catch(() => {});
  }
  revoke(connId: string) {
    const s = this.sessions.get(connId);
    if (s) {
      this.sessions.delete(connId);
      s.ws?.close(4401, "Revoked");
      void this.redis.del(sessionKey(s.conn.workspace_id, connId)).catch(() => {});
      if (![...this.sessions.values()].some((x) => x.conn.workspace_id === s.conn.workspace_id)) {
        this.subscribed.delete(s.conn.workspace_id);
        void this.updates.unsubscribe(changes(s.conn.workspace_id)).catch(() => {});
      }
    }
    for (const [runId, p] of this.pending)
      if (p.connId === connId) {
        p.receive({ kind: "result", runId, status: "cancelled", text: "" });
        this.pending.delete(runId);
      }
    for (const [runId, run] of this.localRuns)
      if (run.connId === connId) {
        this.localRuns.delete(runId);
        run.controller.abort();
      }
  }
  connected(connId: string) {
    return this.sessions.has(connId);
  }
  probeLocal(c: Connection): LocalCliProbeInfo {
    if (!isDesktopLocalCli(c) || c.revoked_at) fail("BRIDGE_DISCONNECTED", 503);
    const agent = localCliAgents.parse(c.provider_or_agent);
    const cwd = validateLocalCliCwd(desktopLocalCliCwd(c) ?? "");
    const binaryPath = resolveLocalCliBinary(agent);
    const spec = localCliSpecs[agent];
    if (!binaryPath) {
      throw new LocalCliValidationError(
        "LOCAL_CLI_NOT_INSTALLED",
        `CLI binary "${spec.command}" was not found in PATH.`,
        503,
      );
    }
    return {
      command: spec.command,
      binary_path: binaryPath,
      cwd,
      execution_mode: spec.executionMode,
    };
  }
  available(c: Connection) {
    if (isDesktopLocalCli(c)) {
      if (c.revoked_at) return false;
      try {
        this.probeLocal(c);
        return true;
      } catch {
        return false;
      }
    }
    return this.connected(c.id);
  }
  assertLocalCapacity(connId: string) {
    for (const run of this.localRuns.values()) {
      if (run.connId === connId) fail("HANDOFF_IN_PROGRESS", 409);
    }
    if (this.localRuns.size >= MAX_CONCURRENT_LOCAL_RUNS) fail("TOO_MANY_LOCAL_RUNS", 429);
  }
  cancelRun(runId: string, connId?: string): boolean {
    const local = this.localRuns.get(runId);
    if (local && (!connId || local.connId === connId)) {
      this.localRuns.delete(runId);
      local.controller.abort();
      return true;
    }
    const pending = this.pending.get(runId);
    if (pending && (!connId || pending.connId === connId)) {
      this.pending.delete(runId);
      const session = this.sessions.get(pending.connId);
      if (session) session.queued = session.queued.filter((t) => t.runId !== runId);
      pending.receive({ kind: "result", runId, status: "cancelled", text: "" });
      return true;
    }
    return false;
  }
  dispatchLocal(
    c: Connection,
    t: Task,
    receive: (r: Result, errorReason?: string) => void,
  ): LocalCliProbeInfo {
    if (!isDesktopLocalCli(c) || c.revoked_at) fail("BRIDGE_DISCONNECTED", 503);
    const parsed = task.parse(t);
    this.assertLocalCapacity(c.id);
    const info = this.probeLocal(c);
    const agent: LocalCliAgent = localCliAgents.parse(c.provider_or_agent);
    const controller = new AbortController();
    this.localRuns.set(parsed.runId, { connId: c.id, controller });
    void runLocalCliTask({
      agent,
      cwd: info.cwd,
      prompt: parsed.prompt,
      timeoutMs: parsed.timeoutMs,
      signal: controller.signal,
      onStart: () => {
        if (this.localRuns.has(parsed.runId)) {
          receive({ kind: "result", runId: parsed.runId, status: "in_progress", text: "" });
        }
      },
    })
      .then((res) => {
        this.localRuns.delete(parsed.runId);
        receive({ kind: "result", runId: parsed.runId, status: res.status, text: res.text }, res.error);
      })
      .catch((error) => {
        this.localRuns.delete(parsed.runId);
        receive(
          { kind: "result", runId: parsed.runId, status: "failed", text: "" },
          error instanceof Error ? error.message : "Local CLI execution failed.",
        );
      });
    return info;
  }
  async authenticateRun(token: string): Promise<Principal> {
    const invalid = (): never => fail("INVALID_RUN_TOKEN", 401);
    if (token.length > 2048) return invalid();
    const [header, body, mac, ...extra] = token.split(".");
    if (header !== jwtHeader || !body || !mac || extra.length || !/^[\w-]{43}$/.test(mac)) return invalid();
    let data: z.infer<typeof claims>;
    try {
      data = claims.parse(JSON.parse(Buffer.from(body, "base64url").toString()));
    } catch {
      return invalid();
    }
    const now = Math.floor(Date.now() / 1000);
    if (data.iat > now || data.exp <= now || data.exp - data.iat > 300) return invalid();
    const record = await this.redis.get(runKey(data.jti));
    if (!record) return invalid();
    const [key, hash] = z.tuple([z.string(), z.string()]).parse(JSON.parse(record));
    if (!timingSafeEqual(signature(key, header + "." + body), Buffer.from(mac, "base64url")))
      return invalid();
    const [active] = await rows<{ role: Principal["role"] }>(
      data.workspace_id,
      `SELECT m.role FROM ai_connections c JOIN workspace_members m ON m.workspace_id=c.workspace_id AND m.user_id=c.created_by
       JOIN users u ON u.id=m.user_id JOIN workspaces w ON w.id=m.workspace_id
       WHERE c.id=$1 AND c.created_by=$2 AND c.bridge_token_hash=$3 AND c.token_expires_at>now()
       AND c.revoked_at IS NULL AND c.deleted_at IS NULL AND m.deleted_at IS NULL AND m.role<>'viewer'
       AND u.deleted_at IS NULL AND w.deleted_at IS NULL`,
      [data.connection_id, data.sub, hash],
    );
    if (!active) return invalid();
    return {
      workspace_id: data.workspace_id,
      user_id: data.sub,
      agent_id: data.connection_id,
      role: active.role,
      scopes: ["mcp:read"],
    };
  }
  polling(connId: string) {
    const session = this.sessions.get(connId);
    return !!session && !session.ws;
  }
  dispatch(connId: string, t: Task, receive: (r: Result) => void, dispatched?: () => Promise<void>) {
    const s = this.sessions.get(connId);
    if (
      !s ||
      s.queued.length >= 4 ||
      (s.ws && s.ws.readyState !== 1) ||
      Date.now() - s.seen > 60000 ||
      Number(s.conn.token_expires_at) < Date.now()
    )
      fail("BRIDGE_DISCONNECTED", 503);
    task.parse(t);
    this.pending.set(t.runId, { connId, receive, dispatched, until: Date.now() + t.timeoutMs });
    if (s.ws) {
      try {
        s.ws.send(JSON.stringify(seal(s.token, "server", t)));
      } catch (error) {
        this.pending.delete(t.runId);
        throw error;
      }
    } else s.queued.push(t);
  }
  async invoke(
    c: Connection,
    prompt: string,
    capability: Task["capability"],
    timeoutMs = 35000,
    promptPrefixHash?: string,
    interactive = false,
    signal?: AbortSignal,
  ) {
    if (isDesktopLocalCli(c)) {
      if (!interactive) fail("INTERACTIVE_SESSION_REQUIRED", 403);
      if (c.revoked_at) fail("BRIDGE_DISCONNECTED", 503);
      if (signal?.aborted) fail("ABORTED", 499);
      this.assertLocalCapacity(c.id);
      const info = this.probeLocal(c);
      const agent = localCliAgents.parse(c.provider_or_agent);
      const runId = randomUUID();
      const controller = new AbortController();
      const onAbort = () => controller.abort();
      signal?.addEventListener("abort", onAbort, { once: true });
      this.localRuns.set(runId, { connId: c.id, controller });
      try {
        const res = await runLocalCliTask({
          agent,
          cwd: info.cwd,
          prompt,
          timeoutMs: Math.min(Math.max(timeoutMs, 5000), 120000),
          signal: controller.signal,
        });
        if (res.status === "completed" && res.text.trim()) return res.text;
        if (res.status === "cancelled") fail("ABORTED", 499);
        throw new Error(res.error || "Local CLI declined or unavailable");
      } finally {
        signal?.removeEventListener("abort", onAbort);
        this.localRuns.delete(runId);
      }
    }
    const runId = randomUUID(),
      key = randomBytes(32).toString("base64url");
    const iat = Math.floor(Date.now() / 1000);
    const body =
      jwtHeader +
      "." +
      Buffer.from(
        JSON.stringify(
          claims.parse({
            iss: "prodspan",
            aud: "/v1/mcp",
            scope: "mcp:read",
            sub: c.created_by,
            workspace_id: c.workspace_id,
            connection_id: c.id,
            jti: runId,
            iat,
            exp: iat + 300,
          }),
        ),
      ).toString("base64url");
    const scopedMcpJwt = body + "." + signature(key, body).toString("base64url");
    const mcpReadOnlyEndpoint = new URL(
      "/v1/mcp",
      process.env.PRODSPAN_ORIGIN?.split(",")[0] || "http://127.0.0.1:3000",
    ).href;
    await this.redis.set(runKey(runId), JSON.stringify([key, c.bridge_token_hash]), "EX", 300);
    try {
      return await new Promise<string>((resolve, reject) => {
        this.dispatch(
          c.id,
          {
            kind: "invoke",
            runId,
            scopedMcpJwt,
            mcpReadOnlyEndpoint,
            promptPrefixHash,
            capability,
            prompt,
            timeoutMs,
            executionMode: "plan_first_human_confirmed",
            handoffFirewallPassed: true,
          },
          (r) => {
            if (r.status === "completed" && r.text.trim()) resolve(r.text);
            else if (r.status !== "in_progress") reject(new Error("Bridge declined or unavailable"));
          },
        );
      });
    } finally {
      await this.redis.del(runKey(runId)).catch(() => {});
    }
  }
  private async authenticate(request: FastifyRequest, ws?: WebSocket) {
    const parsed = id.safeParse(
      request.headers["x-prodspan-workspace-id"] ?? request.headers["x-prodspan-workspace"],
    );
    const token = request.headers.authorization?.match(/^Bearer (ps_brg_[a-f0-9]{12}_[\w-]{43})$/)?.[1];
    if (!parsed.success || !token) fail("INVALID_BRIDGE_TOKEN", 401);
    const c = await readTicket(parsed.data, token);
    const active = this.sessions.get(c.id);
    if (active && !ws && !active.ws) return active;
    if (active) this.revoke(c.id);
    if ([...this.sessions.values()].filter((s) => s.conn.workspace_id === c.workspace_id).length >= 10)
      fail("TOO_MANY_BRIDGES", 429);
    return { conn: c, ws, token, seen: Date.now(), queued: [] } as Session;
  }
  private async receive(s: Session, payload: unknown) {
    const c = s.conn;
    const frame = await unseal(
      s.token,
      "client",
      payload,
      async (nonce) =>
        !!(await this.redis.set("prodspan:bridge:nonce:" + c.id + ":" + nonce, "1", "EX", 121, "NX")),
    ).catch(() => fail("INVALID_BRIDGE_FRAME", 401));
    if (frame.kind === "heartbeat" && frame.agent !== c.provider_or_agent) fail("AGENT_MISMATCH", 401);
    if (frame.kind !== "heartbeat" && frame.kind !== "result") fail("UNSUPPORTED_BRIDGE_FRAME", 400);
    const first = this.sessions.get(c.id) !== s;
    if (first && frame.kind !== "heartbeat") fail("HEARTBEAT_REQUIRED", 401);
    if (first || Date.now() - s.seen > 15000) {
      const current = await one<Connection>(
        c.workspace_id,
        `UPDATE ai_connections SET last_heartbeat_at=now(),status='connected'
         WHERE id=$1 AND bridge_token_hash=$2 AND deleted_at IS NULL AND revoked_at IS NULL AND token_expires_at>now()
           AND EXISTS (SELECT 1 FROM workspace_members m WHERE m.user_id=ai_connections.created_by AND m.deleted_at IS NULL AND m.role<>'viewer') RETURNING *`,
        [c.id, c.bridge_token_hash],
      );
      await this.redis.set(sessionKey(c.workspace_id, c.id), current.provider_or_agent, "EX", 60);
      if (first) {
        if (!this.subscribed.has(c.workspace_id)) {
          await this.updates.subscribe(changes(c.workspace_id));
          this.subscribed.add(c.workspace_id);
        }
        const sponsor = await one<{ role: Principal["role"] }>(
          c.workspace_id,
          "SELECT role FROM workspace_members WHERE user_id=$1 AND deleted_at IS NULL AND role<>'viewer'",
          [c.created_by],
        );
        await this.hooks.audit(
          { workspace_id: c.workspace_id, user_id: c.created_by, agent_id: c.id, role: sponsor.role },
          "ai.bridge.connected",
          "ai_connection",
          c.id,
        );
      }
      this.sessions.set(c.id, s);
      s.seen = Date.now();
    }
    if (frame.kind === "result") {
      const p = this.pending.get(frame.runId);
      if (p?.connId === c.id) {
        p.receive(frame);
        if (frame.status !== "in_progress") this.pending.delete(frame.runId);
      }
    }
  }
  async register(app: FastifyInstance) {
    await app.register(fastifyWebsocket, { options: { maxPayload: 131072 } });
    app.addHook("onClose", async () => {
      clearInterval(this.timer);
      for (const k of this.sessions.keys()) this.revoke(k);
      for (const [runId, run] of this.localRuns) {
        this.localRuns.delete(runId);
        run.controller.abort();
      }
      this.redis.disconnect();
      this.updates.disconnect();
    });
    app.post("/v1/ai/bridge/device", async (r) => {
      const { agent } = z.object({ agent: agents }).parse(r.body);
      const device_code = randomBytes(32).toString("base64url");
      const user_code = randomBytes(4)
        .toString("hex")
        .toUpperCase()
        .replace(/^(.{4})/, "$1-");
      const key = digest(device_code);
      if (!(await this.redis.set(pairPrefix + user_code, JSON.stringify({ key, agent }), "EX", 300, "NX")))
        fail("TRY_AGAIN", 409);
      await this.redis.set(pairPrefix + key, "waiting", "EX", 300);
      return { device_code, user_code, expires_in: 300, interval: 3 };
    });
    app.post("/v1/ai/bridge/confirm", async (r) => {
      const a = actor(this.hooks, r, "engineer", "bridge:connect");
      if (a.agent_id || a.api_key_id) fail("SESSION_REQUIRED", 403);
      const b = z
        .object({
          user_code: z
            .string()
            .trim()
            .toUpperCase()
            .regex(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/),
          connection_id: id.nullish(),
          expected_agent: agents.optional(),
        })
        .parse(r.body);
      const stored = await this.redis.getdel(pairPrefix + b.user_code);
      if (!stored) fail("INVALID_OR_EXPIRED_CODE", 400);
      const { agent, key } = z.object({ agent: agents, key: z.string() }).parse(JSON.parse(stored));
      if (b.expected_agent && b.expected_agent !== agent) {
        await this.redis.del(pairPrefix + key);
        fail("AGENT_MISMATCH", 422);
      }
      const c = b.connection_id
        ? await connection(a.workspace_id, b.connection_id)
        : await one<Connection>(
            a.workspace_id,
            `INSERT INTO ai_connections (workspace_id,created_by,name,connection_kind,provider_or_agent)
         VALUES ($1,$2,$3,$4,$5) RETURNING *, array_to_json(allowed_entity_scopes) AS allowed_entity_scopes`,
            [
              a.workspace_id,
              a.user_id,
              agent + " " + b.user_code.slice(0, 4),
              agent === "custom_mcp" ? "mcp_external_client" : "cli_agent_bridge",
              agent,
            ],
          );
      if (c.created_by !== a.user_id || c.provider_or_agent !== agent) fail("BRIDGE_OWNER_MISMATCH", 403);
      // The browser approves a device digest only. Mint the bearer credential
      // once, on the CLI's subsequent redemption, so no bearer is stored.
      await this.invalidate(c);
      const paired = await one<Connection>(
        a.workspace_id,
        `UPDATE ai_connections SET bridge_token_prefix=NULL,
        bridge_token_hash=$2,token_expires_at=now()+interval '1 minute',status='disconnected',revoked_at=NULL WHERE id=$1 AND deleted_at IS NULL
        RETURNING *,array_to_json(allowed_entity_scopes) AS allowed_entity_scopes`,
        [c.id, pendingPair(key, c)],
      );
      await this.hooks.audit({ ...a, agent_id: c.id }, "ai.bridge.paired", "ai_connection", c.id);
      if (!(await this.redis.set(pairPrefix + key, JSON.stringify([a.workspace_id, c.id]), "EX", 60, "XX")))
        fail("INVALID_OR_EXPIRED_CODE");
      return masked(paired);
    });
    app.post("/v1/ai/bridge/token", async (r, reply) => {
      const { device_code } = z.object({ device_code: z.string().length(43) }).parse(r.body);
      const key = pairPrefix + digest(device_code);
      if ((await this.redis.get(key)) === "waiting")
        return reply.code(202).send({ status: "authorization_pending" });
      const raw = await this.redis.getdel(key);
      if (!raw) fail("INVALID_OR_EXPIRED_CODE", 401);
      const [workspace, connectionId] = z.tuple([id, id]).parse(JSON.parse(raw));
      const c = await connection(workspace, connectionId);
      const prefix = "ps_brg_" + randomBytes(6).toString("hex");
      const token = prefix + "_" + randomBytes(32).toString("base64url");
      const expires_at = new Date(Date.now() + 86400000).toISOString();
      const [approved] = await rows(
        workspace,
        `UPDATE ai_connections SET bridge_token_prefix=$2,bridge_token_hash=$3,token_expires_at=$4
        WHERE id=$1 AND bridge_token_prefix IS NULL AND bridge_token_hash=$5 AND token_expires_at>now()
        AND revoked_at IS NULL AND deleted_at IS NULL
        AND EXISTS (SELECT 1 FROM workspace_members m WHERE m.user_id=ai_connections.created_by AND m.deleted_at IS NULL AND m.role<>'viewer')
        RETURNING id`,
        [
          connectionId,
          prefix,
          tokenHash(token, c).toString("hex"),
          expires_at,
          pendingPair(digest(device_code), c),
        ],
      );
      if (!approved) fail("INVALID_OR_EXPIRED_CODE", 401);
      return reply.header("Cache-Control", "no-store").send(
        ticket.parse({
          workspace_id: workspace,
          connection_id: connectionId,
          user_id: c.created_by,
          agent: c.provider_or_agent,
          token,
          expires_at,
        }),
      );
    });
    app.get("/v1/ai/bridge/session", { websocket: true }, (ws, r) => {
      if (ws.protocol !== protocol) {
        ws.close(1002);
        return;
      }
      const pending = this.authenticate(r, ws);
      let from = Date.now(),
        count = 0;
      const cutoff = setTimeout(() => ws.close(4401), 10000);
      pending.catch(() => ws.close(4401));
      ws.on("message", (bytes) => {
        if (Date.now() - from > 1000) {
          from = Date.now();
          count = 0;
        }
        if (++count > 60) {
          ws.close(1008);
          return;
        }
        pending
          .then(async (s) => {
            await this.receive(s, JSON.parse(bytes.toString()));
            clearTimeout(cutoff);
            ws.send(
              JSON.stringify(
                seal(s.token, "server", { kind: "heartbeat", agent: agents.parse(s.conn.provider_or_agent) }),
              ),
            );
          })
          .catch(() => ws.close(4401));
      });
      ws.on("close", () => {
        clearTimeout(cutoff);
        void pending
          .then((s) => {
            if (this.sessions.get(s.conn.id) === s) {
              this.revoke(s.conn.id);
              return rows(
                s.conn.workspace_id,
                "UPDATE ai_connections SET status='disconnected' WHERE id=$1 AND revoked_at IS NULL",
                [s.conn.id],
              );
            }
          })
          .catch(() => {});
      });
    });
    app.post("/v1/ai/bridge/session", async (r, reply) => {
      const s = await this.authenticate(r);
      await this.receive(s, r.body);
      for (let i = 0; i < 15 && !s.queued.length; i++) await pause(100);
      if (this.sessions.get(s.conn.id) !== s) fail("REVOKED", 401);
      s.queued = s.queued.filter((t) => this.pending.has(t.runId));
      const payload = s.queued.shift() ?? {
        kind: "heartbeat" as const,
        agent: agents.parse(s.conn.provider_or_agent),
      };
      if (payload.kind === "handoff") {
        const active = this.pending.get(payload.runId);
        if (!active) fail("HANDOFF_EXPIRED", 410);
        try {
          await active.dispatched?.();
        } catch (error) {
          active.receive({ kind: "result", runId: payload.runId, status: "failed", text: "" });
          this.pending.delete(payload.runId);
          throw error;
        }
        if (this.sessions.get(s.conn.id) !== s || this.pending.get(payload.runId) !== active)
          fail("HANDOFF_EXPIRED", 410);
      }
      return reply
        .type("text/event-stream")
        .send("data: " + JSON.stringify(seal(s.token, "server", payload)) + "\n\n");
    });
  }
}
