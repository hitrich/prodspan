import { randomUUID } from "node:crypto";
import { gunzip, zstdDecompress } from "node:zlib";
import { promisify } from "node:util";
import Fastify, { type FastifyRequest } from "fastify";
import cookie from "@fastify/cookie";
import cors from "@fastify/cors";
import swagger from "@fastify/swagger";
import parse from "secure-json-parse";
import { evolutionRoutes } from "./evolution";
import { evalRoutes } from "./evals";
import { chQuery, pool } from "@prodspan/db";
import type { ApiHooks } from "@prodspan/domain";
import { decrypt, encrypt } from "@prodspan/security";
import { registerMetrics } from "./metrics";
import { auth, authenticate, authRoutes } from "./auth";
import { audit, installErrors, origins, problem, redis } from "./http";
import { ledgerRoutes, proposeMutation } from "./ledger";
import { signalRoutes } from "./signals";
import { overviewRoutes } from "./overview";
import { radarRoutes } from "./radar";
import { readPull } from "./pivot-read";
import { pivotRoutes } from "./pivot";
import { launchRoutes } from "./launch";
import { attributionRoutes } from "./attribution";
import {
  authenticateRunPrincipal,
  authenticateBridgePrincipal,
  registerAi,
  translateNl,
  extractChange,
} from "@prodspan/ai-expert/api";
import { registerEngineRoutes } from "@prodspan/connectors";
import { productRoutes } from "./product";
import { mcpRoutes } from "./mcp";
import { apiDocument } from "./document";

export async function coreApi() {
  const app = Fastify({
    logger: process.env.LOG_LEVEL
      ? {
          level: process.env.LOG_LEVEL,
          redact: ["req.headers.authorization", "req.headers.cookie", 'res.headers["set-cookie"]'],
          serializers: { req: (r: FastifyRequest) => ({ method: r.method, route: r.routeOptions?.url }) },
        }
      : false,
    genReqId: () => randomUUID(),
    bodyLimit: 5 * 1024 * 1024,
    requestTimeout: 30000,
    routerOptions: { maxParamLength: 512 },
  });
  await app.register(cookie);
  await app.register(cors, {
    origin: origins(),
    credentials: true,
    methods: ["GET", "POST", "PATCH", "DELETE", "PUT", "OPTIONS"],
    exposedHeaders: [
      "X-Next-Cursor",
      "X-Total-Count",
      "X-Status-Counts",
      "X-Origin-Agents",
      "X-Recent-Auto-Applied",
      "Mcp-Session-Id",
      "X-Request-Id",
      "Server-Timing",
      "RateLimit-Limit",
      "RateLimit-Remaining",
      "RateLimit-Reset",
      "Retry-After",
    ],
  });
  await app.register(swagger, {
    openapi: {
      openapi: "3.1.0",
      info: { title: "ProdSpan API", version: "1.0.0" },
      components: {
        securitySchemes: {
          apiKey: { type: "http", scheme: "bearer" },
          session: { type: "apiKey", in: "cookie", name: "__Host-prodspan_session" },
        },
      },
      security: [{ apiKey: [] }, { session: [] }],
    },
  });
  installErrors(app);
  app.removeContentTypeParser("application/json");
  app.addContentTypeParser(
    /^application\/(?:[\w.-]+\+)?json(?:;.*)?$/i,
    { parseAs: "buffer" },
    async (req: FastifyRequest, buffer: Buffer) => {
      req.rawBody = buffer;
      const encoding = req.headers["content-encoding"]?.toLowerCase() ?? "identity";
      const maxOutputLength =
        req.url.startsWith("/v1/ingest/") || req.url.startsWith("/v1/gtm/ingest/")
          ? 16 * 1024 * 1024
          : 2 * 1024 * 1024;
      if (!["identity", "gzip", "zstd"].includes(encoding)) problem(415, "Unsupported content encoding");
      try {
        const data =
          encoding === "gzip"
            ? await promisify(gunzip)(buffer, { maxOutputLength })
            : encoding === "zstd"
              ? await promisify(zstdDecompress)(buffer, { maxOutputLength })
              : buffer;
        if (data.length > maxOutputLength) problem(413, "Request too large");
        return data.length
          ? parse.parse(data.toString("utf8"), { protoAction: "error", constructorAction: "error" })
          : {};
      } catch (error) {
        if (
          (error as { statusCode?: number }).statusCode === 413 ||
          (error as { code?: string }).code === "ERR_BUFFER_TOO_LARGE"
        )
          problem(413, "Request too large");
        return problem(400, "Malformed JSON payload");
      }
    },
  );
  app.addContentTypeParser(
    "application/x-www-form-urlencoded",
    { parseAs: "buffer" },
    async (r: FastifyRequest, bytes: Buffer) => {
      if (r.routeOptions.url !== "/v1/integrations/slack/actions") problem(415, "Unexpected form body");
      r.rawBody = bytes;
      return Object.fromEntries(new URLSearchParams(bytes.toString("utf8")));
    },
  );
  app.addContentTypeParser(
    "multipart/form-data",
    { parseAs: "buffer" },
    async (r: FastifyRequest, bytes: Buffer) => {
      if (
        !/^\/v1\/(?:ingest\/import|radar\/mine|competitors\/:[^/]+\/teardowns)$/.test(
          r.routeOptions.url ?? "",
        )
      )
        problem(415, "Unexpected multipart body");
      r.rawBody = bytes;
      // The body is already limited by Fastify. Parse MIME boundaries with Node's built-in decoder.
      const form = await new Response(new Uint8Array(bytes), {
        headers: { "Content-Type": r.headers["content-type"]! },
      })
        .formData()
        .catch(() => problem(400, "Malformed multipart form"));
      const fields: Record<string, unknown> = Object.create(null);
      for (const [name, value] of form.entries()) {
        if (Object.hasOwn(fields, name) || ["__proto__", "constructor", "prototype"].includes(name))
          problem(400, "Invalid or duplicate form field");
        if (typeof value === "string") fields[name] = value;
        else {
          if (name !== "file" && name !== "screenshot") problem(400, "Unexpected upload field");
          fields[name] = {
            filename: value.name,
            mimetype: value.type,
            data: Buffer.from(await value.arrayBuffer()),
          };
        }
      }
      return fields;
    },
  );
  authenticate(app, authenticateBridgePrincipal, authenticateRunPrincipal);
  registerMetrics(app);
  app.get("/health", async () => ({ status: "ok" }));
  app.get("/healthz", async () => ({ status: "ok" }));
  app.get("/v1/health", async () => ({ status: "ok" }));
  async function ready() {
    await Promise.all([pool.query("SELECT 1"), chQuery("SELECT 1"), redis?.ping()]);
    return { status: "ready" };
  }
  app.get("/ready", ready);
  app.get("/readyz", ready);
  app.get("/openapi.json", async () => apiDocument(app));
  app.get("/v1/openapi.json", async () => apiDocument(app));
  authRoutes(app);
  overviewRoutes(app);
  signalRoutes(app);
  evalRoutes(app);
  evolutionRoutes(app);
  ledgerRoutes(app);
  return app;
}

export async function buildApi() {
  const app = await coreApi();
  const hooks: ApiHooks = {
    auth,
    audit,
    encrypt,
    decrypt,
    propose: proposeMutation,
    translateNl,
    extractChange,
  };
  await registerAi(app, hooks, { readPull });
  await registerEngineRoutes(app, hooks);
  productRoutes(app);
  await radarRoutes(app);
  await pivotRoutes(app);
  await launchRoutes(app);
  await attributionRoutes(app);
  mcpRoutes(app);
  return app;
}
