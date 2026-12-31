import { expect, test, type APIRequestContext } from "@playwright/test";
import { setTimeout as sleep } from "node:timers/promises";

// Several sign-ups share one loopback IP. Wait for a fresh auth window when
// there is too little headroom for startup, signup and optional login checks.
// Never retry credentials, exempt the test identity or change server limits.
export async function expectSignedOut(request: APIRequestContext, necessary = 4) {
  let response = await request.get("/v1/auth/me");
  const headers = response.headers();
  const remaining = Number(headers["ratelimit-remaining"]);
  if (response.status() === 429 || (response.status() === 401 && remaining < necessary)) {
    const retry = Number(headers["retry-after"]) || Number(headers["ratelimit-reset"]) - Date.now() / 1000;
    const delay = Math.min(62000, Math.max(1000, Math.ceil(((retry || 60) + 1) * 1000)));
    test.setTimeout(test.info().timeout + delay);
    await sleep(delay);
    response = await request.get("/v1/auth/me");
  }
  expect(response.status()).toBe(401);
}
