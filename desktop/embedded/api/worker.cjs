// This utility process is the only writer to the desktop database. A private
// message port carries API requests and streamed response bodies, never TCP.
const { join } = require("node:path");
const { pathToFileURL } = require("node:url");
const port = process.parentPort;
const streams = new Map();
let engine;
let stopping = false;

async function boot({ data, sessionKey, vaultKey, origin }) {
  Object.assign(process.env, {
    NODE_ENV: "production",
    PRODSPAN_DESKTOP: "true",
    PRODSPAN_DESKTOP_DATA: data,
    PRODSPAN_DESKTOP_RESOURCES: __dirname,
    PRODSPAN_DEMO: "false",
    PRODSPAN_READ_ONLY: "false",
    PRODSPAN_ORIGIN: origin,
    PRODSPAN_VAULT_KEY: vaultKey,
    PRODSPAN_SESSION_SECRET: sessionKey,
    ARTIFACT_DIR: join(data, "artifacts"),
    EGRESS_PROXY_URL: "desktop:public-crawl",
    AI_LOCAL_ENDPOINT_ALLOWLIST: "127.0.0.1:11434,localhost:11434,[::1]:11434,127.0.0.1:1234,localhost:1234,[::1]:1234,127.0.0.1:8000,localhost:8000,[::1]:8000",
    REDIS_URL: "redis://desktop.invalid",
  });
  const { start } = await import(pathToFileURL(join(__dirname, "api/engine/index.mjs")).href);
  engine = await start();
  port.postMessage({ type: "ready", csrf: engine.csrf });
}

async function dispatch(message) {
  const { id } = message;
  const state = {};
  streams.set(id, state);
  try {
    const reply = await engine.handle(message);
    state.raw = reply.raw.res;
    if (!streams.has(id)) {
      state.raw.destroy();
      return;
    }
    const headers = {};
    for (const [name,value] of Object.entries(reply.headers)) {
      if (!/^(?:connection|set-cookie|transfer-encoding|keep-alive|content-length|date)$/i.test(name)) {
        headers[name] = String(value);
      }
    }
    port.postMessage({ type: "head", id, status: reply.statusCode, headers });
    for await (const bytes of reply.stream()) {
      if (!streams.has(id)) break;
      port.postMessage({ type: "data", id, bytes: Uint8Array.from(bytes) });
    }
    port.postMessage({ type: "end", id });
  } catch (error) {
    if (streams.has(id)) {
      if (process.env.PRODSPAN_DIAGNOSTICS === "1") console.error("Desktop transport",error);
      port.postMessage({ type: "error", id });
    }
  } finally {
    streams.delete(id);
  }
}

function cancel(id) {
  const request = streams.get(id);
  streams.delete(id);
  request?.raw?.destroy();
}

port.on("message", ({ data }) => {
  if (stopping) return;
  if (data.type === "start") {
    void boot(data).catch((error) => {
      console.error("Couldn’t open the ProdSpan workspace", error.name, error.code, error.message);
      if (process.env.PRODSPAN_DIAGNOSTICS === "1") console.error(error.stack);
      port.postMessage({ type: "failed", message: error.message });
    });
  } else if (data.type === "request") {
    void dispatch(data);
  } else if (data.type === "cancel") {
    cancel(data.id);
  } else if (data.type === "stop") {
    stopping = true;
    for (const id of streams.keys()) cancel(id);
    Promise.resolve(engine?.close()).then(() => process.exit(0), () => process.exit(1));
  }
});
