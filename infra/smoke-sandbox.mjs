// Run in the isolated demo after starting the API with the production sandbox guard.
import assert from "node:assert/strict";

assert.equal(process.env.PRODSPAN_DEMO, "true");
assert.equal(process.env.PRODSPAN_READ_ONLY, "true");
assert.equal(process.env.PRODSPAN_ALLOW_UNAUTH_PUBLIC_SANDBOX, "true");
const url = "http://127.0.0.1:" + (process.env.PORT || "4000");
async function get(path) {
  const response = await fetch(url + path, { signal: AbortSignal.timeout(20000) });
  assert.equal(response.status, 200, path);
  return response.json();
}
const profile = await get("/v1/auth/me");
assert.equal(profile.workspace_id, "01950000-0000-7000-8000-000000000001");
assert.equal(profile.demo, true);
assert.equal(profile.role, "viewer");
assert.equal(profile.read_only, true);
await get("/v1/signals/explore");
const expert = await get("/v1/expert/demo?lens=cpo_skeptic");
assert.ok(expert.content_markdown && expert.structured_cards.length && Object.keys(expert.citations).length);
assert.equal(expert.pending_actions.length, 0);
const denied = await fetch(url + "/v1/expert/threads", {
  method: "POST",
  headers: { "content-type": "application/json", origin: process.env.PRODSPAN_ORIGIN },
  body: "{}",
  signal: AbortSignal.timeout(5000),
});
assert.equal(denied.status, 403);
console.info("Sandbox viewer, explorer, cited Expert response and rejected write passed");
