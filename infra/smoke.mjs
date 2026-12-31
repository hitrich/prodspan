// Run through stdin inside the API container. No external connections.
import assert from "node:assert/strict";

assert.equal(process.env.PRODSPAN_DEMO, "true", "Use only with the synthetic demo");
const api = "http://127.0.0.1:4000";
const web = "http://web:3000";
const get = async (origin, route) => {
  const response = await fetch(origin + route, { signal: AbortSignal.timeout(20000) });
  assert.equal(response.status, 200, route);
  assert.ok(response.headers.get("content-type")?.startsWith("application/json"), route);
  const body = await response.json();
  assert.ok(body && typeof body === "object", route);
  console.info(origin, route, response.status);
  return body;
};
const me = await get(api, "/v1/auth/me");
assert.equal(me.demo, true);
assert.equal(me.workspace_id, "01950000-0000-7000-8000-000000000001");
for (const path of [
  "/readyz",
  "/v1/overview/summary",
  "/v1/overview/attention-feed",
  "/v1/surfaces",
  "/v1/signals/explore",
  "/v1/issues/01950000-0000-7000-8000-000000000101/waterfall",
  "/v1/competitors",
  "/v1/ai/mutations",
  "/v1/rules",
]) {
  await get(api, path);
}
const page = await fetch(web + "/overview", { signal: AbortSignal.timeout(20000) });
assert.ok(page.ok);
assert.match(page.headers.get("content-security-policy") ?? "", /frame-ancestors 'none'/);
assert.match(await page.text(), /\/_next\/static\//);
assert.equal((await get(web, "/v1/auth/me")).workspace_id, me.workspace_id);
console.info("Web app, security headers and Next.js API rewrite passed");
