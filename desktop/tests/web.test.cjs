const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");
const { serveWeb } = require("../embedded/web/assets.cjs");

const root = path.join(__dirname, "../embedded/web");
const origin = "https://workspace.prodspan.invalid";
const get = (route, method = "GET") => serveWeb(new Request(origin + route, { method }), root);

test("workspace deep links and reloads open the full app with local assets", async () => {
  const content = await (await get("/index.html")).text();
  assert.match(content, /src="\/static\/app.js"/);
  for (const route of ["/", "/overview", "/signals?mode=ai_traces", "/issues/abc-123", "/rules/a"]) {
    const response = await get(route);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /^text\/html/);
    assert.match(response.headers.get("content-security-policy"), /script-src 'self';/);
    assert.equal(response.headers.get("x-content-type-options"), "nosniff");
    assert.equal(await response.text(), content);
  }
  const head = await get("/overview", "HEAD");
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
});

test("desktop assets never serve foreign origins, API routes, or source files", async () => {
  assert.equal((await serveWeb(new Request("https://example.org/overview"), root)).status, 404);
  assert.equal((await get("/overview", "POST")).status, 405);
  for (const route of [
    "/v1",
    "/v1/me",
    "/static/%2e%2e/assets.cjs",
    "/static/%2F..%2Fassets.cjs",
    "/assets.cjs",
    "/entry.jsx",
    "/build.mjs",
    "/static/missing.js",
  ]) {
    assert.equal((await get(route)).status, 404, route);
  }
});
