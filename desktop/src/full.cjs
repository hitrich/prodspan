const { app, safeStorage, utilityProcess } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const { randomBytes } = require("node:crypto");
const { serveWeb } = require("../embedded/web/assets.cjs");
const { PERSONAL } = require("./policy.cjs");

const assets = path.join(app.isPackaged ? process.resourcesPath : app.getAppPath(), "runtime");
const directory = path.join(app.getPath("userData"), "workspace");
const web = path.join(assets, "web");
const debug = !app.isPackaged && process.env.PRODSPAN_DIAGNOSTICS === "1";
let running;
let child;
let serial = 0;
const requests = new Map();

// Keep credentials out of renderer storage, environment inheritance and command lines.
// The keychain protects the per-profile key for provider secrets in the vault.
async function keys() {
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
  const file = path.join(directory, "profile.keys");
  if (!(await safeStorage.isAsyncEncryptionAvailable())) throw Error("Unlock your computer’s keychain and reopen ProdSpan.");
  if (fs.existsSync(file)) return JSON.parse((await safeStorage.decryptStringAsync(fs.readFileSync(file))).result);
  const data = { vaultKey: randomBytes(32).toString("base64"), sessionKey: randomBytes(32).toString("base64") };
  const temp = file + ".tmp";
  fs.writeFileSync(temp, await safeStorage.encryptStringAsync(JSON.stringify(data)), { mode: 0o600, flush: true });
  fs.renameSync(temp, file);
  return data;
}

function fail(id) {
  const item = requests.get(id);
  if (!item) return;
  requests.delete(id);
  if (item.controller) item.controller.error(Error("Workspace request interrupted"));
  else item.resolve(Response.json({ message: "Couldn’t reach your local workspace." }, { status: 503 }));
}

function onReply({ type, id, headers, status, bytes }) {
  const item = requests.get(id);
  if (!item) return;
  if (type === "head") {
    const empty = item.head || [204, 205, 304].includes(status);
    const body = empty ? null : new ReadableStream({
      start(controller) { item.controller = controller; },
      cancel() { requests.delete(id); child?.postMessage({ type: "cancel", id }); },
    });
    item.resolve(new Response(body, { headers, status }));
  } else if (type === "data") item.controller?.enqueue(bytes);
  else if (type === "end") {
    requests.delete(id);
    item.controller?.close();
  } else fail(id);
}

async function intercept(request) {
  const url = new URL(request.url);
  if (url.origin !== PERSONAL) return new Response(null, { status: 403 });
  if (url.pathname === "/_opening") {
    return new Response(await fs.promises.readFile(path.join(app.getAppPath(), "renderer/opening.html")), {
      headers: { "Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src 'self'; frame-ancestors 'none'" },
    });
  }
  if (!url.pathname.startsWith("/v1/")) return serveWeb(request, web);
  if (!running || !child) return new Response(null, { status: 503 });
  if (request.headers.has("origin") && request.headers.get("origin") !== PERSONAL) return new Response(null, { status: 403 });
  const headers = {};
  for (const [key, value] of request.headers) {
    if (/^(accept|content-type|content-encoding|if-(?:none-)?match|last-event-id|idempotency-key|x-prodspan-[a-z0-9-]+)$/i.test(key))
      headers[key] = value;
  }
  // Origin can be omitted by Chromium for an intercepted same-origin fetch.
  // Only the personal partition can reach this handler, and CSRF is still checked.
  headers.origin = PERSONAL;
  headers["sec-fetch-site"] = "same-origin";
  const payload = request.body ? new Uint8Array(await request.arrayBuffer()) : undefined;
  if (payload?.length > 5 * 1024 * 1024) return new Response(null, { status: 413 });
  const id = ++serial;
  return new Promise((resolve) => {
    requests.set(id, { resolve, head: request.method === "HEAD" });
    child.postMessage({ type: "request", id, headers, method: request.method, path: url.pathname + url.search, payload });
  });
}

let installed = false;
async function start(profile) {
  if (running) return running;
  if (!installed) {
    profile.protocol.handle("https", intercept);
    installed = true;
  }
  const secrets = await keys();
  if (running) return running;
  const env = {};
  for (const key of ["HOME", "PATH", "LANG", "TMPDIR", "TMP", "TEMP", "SystemRoot", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "WINDIR", "USER", "TZ", "LD_LIBRARY_PATH"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  if (debug) env.PRODSPAN_DIAGNOSTICS = "1";
  running = new Promise((resolve, reject) => {
    const worker = utilityProcess.fork(path.join(assets, "worker.cjs"), [], {
      serviceName: "ProdSpan workspace", env, stdio: debug ? "inherit" : "ignore",
    });
    child = worker;
    worker.once("exit", () => {
      if (child === worker) {
        child = undefined;
        running = undefined;
        for (const key of requests.keys()) fail(key);
      }
      reject(Error("ProdSpan couldn’t open its local data."));
    });
    worker.on("message", (message) => {
      if (message.type === "ready") {
        profile.cookies.set({url: PERSONAL, path:"/", secure:true, sameSite:"strict", name:"prodspan_csrf", value:message.csrf})
          .then(resolve, reject);
      } else if (message.type === "failed") {
        reject(Error(message.message));
        worker.kill();
      } else onReply(message);
    });
    worker.once("spawn", () => worker.postMessage({ type:"start", data: directory, origin:PERSONAL, ...secrets }));
  });
  return running;
}

async function shutdown() {
  const worker = child;
  if (!worker) return;
  await new Promise((resolve) => {
    const timeout = setTimeout(() => worker.kill(), 12000);
    worker.once("exit", () => { clearTimeout(timeout); resolve(); });
    worker.postMessage({ type: "stop" });
  });
}

module.exports = { start, shutdown, active: () => Boolean(child) };
