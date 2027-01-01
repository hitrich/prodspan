const assert = require("node:assert/strict");
const http = require("node:http");
const { test } = require("node:test");
const { createOAuthManager } = require("../src/oauth.cjs");

function rawRequest({ port, method = "GET", path = "/oauth/callback", host }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        host: "127.0.0.1",
        port,
        method,
        path,
        headers: {
          Host: host ?? "127.0.0.1:" + port,
          Connection: "close",
        },
      },
      (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => {
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
      },
    );
    req.on("error", reject);
    req.end();
  });
}

function buildPostHogAuthorizeUrl(redirectUri, state) {
  const url = new URL("https://us.posthog.com/oauth/authorize/");
  url.searchParams.set("client_id", "ph_dcr_client_123");
  url.searchParams.set("response_type", "code");
  url.searchParams.set("redirect_uri", redirectUri);
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM");
  url.searchParams.set("code_challenge_method", "S256");
  return url.href;
}

test("completes loopback OAuth flow, forwards code to embedded API, focuses window, and closes server", async () => {
  const opened = [];
  const exchanged = [];
  let focusCalls = 0;
  const oauth = createOAuthManager({
    openExternal: async (url) => {
      opened.push(url);
    },
    focusWindow: () => {
      focusCalls += 1;
    },
    exchangeWithApi: async (payload) => {
      exchanged.push(payload);
      return {
        status: 200,
        body: { ok: true, provider: "posthog", grant_id: "grant_1", resources: [{ id: "42", name: "Main" }] },
      };
    },
  });

  const session = await oauth.begin();
  assert.match(session.redirectUri, /^http:\/\/127\.0\.0\.1:\d+\/oauth\/callback$/);
  assert.equal(oauth.active(), true);
  const port = Number(new URL(session.redirectUri).port);
  const state = "state_posthog_valid_0123456789abcdef";
  const authorizeUrl = buildPostHogAuthorizeUrl(session.redirectUri, state);

  const flow = oauth.open({ sessionId: session.sessionId, authorizeUrl, state });

  // Wait a tick for openExternal to run.
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(opened, [authorizeUrl]);

  // Stray favicon, wrong method, DNS-rebinding Host header, and wrong state must NOT abort or consume the flow.
  const favicon = await rawRequest({ port, path: "/favicon.ico" });
  assert.equal(favicon.status, 404);

  const postAttempt = await rawRequest({ port, method: "POST", path: "/oauth/callback?code=x&state=" + state });
  assert.equal(postAttempt.status, 405);
  assert.equal(postAttempt.headers.allow, "GET");

  const rebinding = await rawRequest({
    port,
    path: "/oauth/callback?code=x&state=" + state,
    host: "attacker.example:" + port,
  });
  assert.equal(rebinding.status, 403);

  const wrongState = await rawRequest({ port, path: "/oauth/callback?code=x&state=wrong_state_value_0123456" });
  assert.equal(wrongState.status, 400);
  assert.match(wrongState.headers["content-security-policy"], /default-src 'none'/);
  assert.equal(exchanged.length, 0);

  // Now deliver the legitimate single-use callback.
  const callback = await rawRequest({ port, path: "/oauth/callback?code=auth_code_999&state=" + state });
  assert.equal(callback.status, 200);
  assert.match(callback.headers["content-type"], /^text\/html/);
  assert.match(callback.headers["content-security-policy"], /default-src 'none'/);
  assert.equal(callback.headers["cache-control"], "no-store");
  assert.equal(callback.headers["referrer-policy"], "no-referrer");
  assert.equal(callback.headers["x-content-type-options"], "nosniff");
  assert.match(callback.body, /Authorization complete/);
  assert.doesNotMatch(callback.body, /auth_code_999/);

  const outcome = await flow;
  assert.deepEqual(outcome, {
    ok: true,
    result: { ok: true, provider: "posthog", grant_id: "grant_1", resources: [{ id: "42", name: "Main" }] },
  });
  assert.deepEqual(exchanged, [
    { state, redirect_uri: session.redirectUri, code: "auth_code_999" },
  ]);
  assert.equal(focusCalls, 1);
  assert.equal(oauth.active(), false);

  // Loopback server is closed immediately; subsequent connections must be refused.
  await assert.rejects(rawRequest({ port, path: "/oauth/callback?code=replay&state=" + state }), /ECONNREFUSED/);
});

test("enforces single-use settlement even when two callbacks arrive concurrently while exchange is in flight", async () => {
  let releaseExchange;
  let exchangeCount = 0;
  const oauth = createOAuthManager({
    openExternal: async () => {},
    focusWindow: () => {},
    exchangeWithApi: async () => {
      exchangeCount += 1;
      await new Promise((resolve) => {
        releaseExchange = resolve;
      });
      return { status: 200, body: { ok: true, grant_id: "grant_once" } };
    },
  });

  const session = await oauth.begin();
  const port = Number(new URL(session.redirectUri).port);
  const state = "state_concurrent_check_0123456789abcdef";
  const flow = oauth.open({
    sessionId: session.sessionId,
    authorizeUrl: buildPostHogAuthorizeUrl(session.redirectUri, state),
    state,
  });

  const first = rawRequest({ port, path: "/oauth/callback?code=code_1&state=" + state });
  // Wait until the first request has entered exchangeWithApi.
  while (!releaseExchange) await new Promise((r) => setTimeout(r, 5));

  const second = await rawRequest({ port, path: "/oauth/callback?code=code_2&state=" + state });
  assert.equal(second.status, 410);
  assert.equal(exchangeCount, 1);

  releaseExchange();
  const firstRes = await first;
  assert.equal(firstRes.status, 200);
  assert.deepEqual(await flow, { ok: true, result: { ok: true, grant_id: "grant_once" } });
});

test("handles provider denial safely without interpolating untrusted error_description into HTML", async () => {
  const exchanged = [];
  const oauth = createOAuthManager({
    openExternal: async () => {},
    focusWindow: () => {},
    exchangeWithApi: async (payload) => {
      exchanged.push(payload);
      return { status: 400, body: { code: "OAUTH_DENIED", message: "Access was denied by PostHog." } };
    },
  });

  const session = await oauth.begin();
  const port = Number(new URL(session.redirectUri).port);
  const state = "state_provider_denied_0123456789abcdef";
  const flow = oauth.open({
    sessionId: session.sessionId,
    authorizeUrl: buildPostHogAuthorizeUrl(session.redirectUri, state),
    state,
  });

  const xss = encodeURIComponent('<script>alert("xss")</script>');
  const callback = await rawRequest({
    port,
    path: `/oauth/callback?error=access_denied&error_description=${xss}&state=${state}`,
  });
  assert.equal(callback.status, 200);
  assert.match(callback.body, /Authorization was canceled/);
  assert.doesNotMatch(callback.body, /<script>/);

  const outcome = await flow;
  assert.deepEqual(outcome, {
    ok: false,
    canceled: true,
    code: "OAUTH_DENIED",
    error: "Access was denied by PostHog.",
  });
  assert.equal(exchanged[0].error, "access_denied");
  assert.equal(oauth.active(), false);
});

test("rejects unvetted authorize URLs before calling openExternal and tears down the loopback listener", async () => {
  let calledExternal = false;
  const oauth = createOAuthManager({
    openExternal: async () => {
      calledExternal = true;
    },
    focusWindow: () => {},
    exchangeWithApi: async () => ({ status: 200, body: {} }),
  });

  const session = await oauth.begin();
  const port = Number(new URL(session.redirectUri).port);
  const state = "state_unvetted_url_0123456789abcdef";
  const outcome = await oauth.open({
    sessionId: session.sessionId,
    authorizeUrl:
      "https://evil.example/oauth/authorize?client_id=x&response_type=code&state=" +
      state +
      "&redirect_uri=" +
      encodeURIComponent(session.redirectUri),
    state,
  });

  assert.equal(calledExternal, false);
  assert.equal(outcome.ok, false);
  assert.equal(outcome.code, "INVALID_OAUTH_URL");
  assert.equal(oauth.active(), false);
  await assert.rejects(rawRequest({ port, path: "/oauth/callback?code=x&state=" + state }), /ECONNREFUSED/);
});

test("supports explicit cancel, replacement by newer begin(), and automatic timeout cleanup", async () => {
  const oauth = createOAuthManager({
    openExternal: async () => {},
    focusWindow: () => {},
    exchangeWithApi: async () => ({ status: 200, body: {} }),
    timeoutMs: 60,
  });

  // 1. Cancel closes listener and resolves pending open().
  const first = await oauth.begin();
  const firstPort = Number(new URL(first.redirectUri).port);
  const state1 = "state_cancel_flow_0123456789abcdef";
  const flow1 = oauth.open({
    sessionId: first.sessionId,
    authorizeUrl: buildPostHogAuthorizeUrl(first.redirectUri, state1),
    state: state1,
  });
  await oauth.cancel(first.sessionId);
  assert.deepEqual(await flow1, {
    ok: false,
    canceled: true,
    code: "OAUTH_CANCELED",
    error: "Authorization was canceled.",
  });
  await assert.rejects(rawRequest({ port: firstPort, path: "/oauth/callback" }), /ECONNREFUSED/);

  // 2. Starting a new begin() replaces and closes the previous flow.
  const second = await oauth.begin();
  const secondPort = Number(new URL(second.redirectUri).port);
  const state2 = "state_replace_flow_0123456789abcdef";
  const flow2 = oauth.open({
    sessionId: second.sessionId,
    authorizeUrl: buildPostHogAuthorizeUrl(second.redirectUri, state2),
    state: state2,
  });
  const third = await oauth.begin();
  assert.equal((await flow2).code, "OAUTH_REPLACED");
  await assert.rejects(rawRequest({ port: secondPort, path: "/oauth/callback" }), /ECONNREFUSED/);

  // 3. Timeout closes the loopback listener automatically.
  const thirdPort = Number(new URL(third.redirectUri).port);
  const state3 = "state_timeout_flow_0123456789abcdef";
  const outcome3 = await oauth.open({
    sessionId: third.sessionId,
    authorizeUrl: buildPostHogAuthorizeUrl(third.redirectUri, state3),
    state: state3,
  });
  assert.equal(outcome3.ok, false);
  assert.equal(outcome3.code, "OAUTH_TIMEOUT");
  assert.equal(oauth.active(), false);
  await assert.rejects(rawRequest({ port: thirdPort, path: "/oauth/callback" }), /ECONNREFUSED/);
});

test("openVerificationUrl opens only https://github.com/login/device", async () => {
  const opened = [];
  const oauth = createOAuthManager({
    openExternal: async (url) => {
      opened.push(url);
    },
    focusWindow: () => {},
    exchangeWithApi: async () => ({ status: 200, body: {} }),
  });

  assert.deepEqual(await oauth.openVerificationUrl("https://github.com/login/device"), { ok: true });
  assert.deepEqual(opened, ["https://github.com/login/device"]);

  const bad = await oauth.openVerificationUrl("https://github.com/login/device?redirect=https://evil.test");
  assert.equal(bad.ok, false);
  assert.equal(opened.length, 1);
});

test("rejects malformed empty or dual code+error callbacks without consuming the session and handles open/API errors", async () => {
  const oauth = createOAuthManager({
    openExternal: async () => {},
    focusWindow: () => {},
    exchangeWithApi: async () => {
      throw Error("IPC channel closed");
    },
    preOpenTimeoutMs: 50,
  });

  // Pre-open timeout cleans up an abandoned begin() listener automatically.
  const abandoned = await oauth.begin();
  const abandonedPort = Number(new URL(abandoned.redirectUri).port);
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(oauth.active(), false);
  await assert.rejects(rawRequest({ port: abandonedPort, path: "/oauth/callback" }), /ECONNREFUSED/);

  // Malformed callbacks (empty code, or both code and error) return 400 and leave session usable.
  const session = await oauth.begin();
  const port = Number(new URL(session.redirectUri).port);
  const state = "state_malformed_and_ipc_0123456789abcdef";
  const authorizeUrl = buildPostHogAuthorizeUrl(session.redirectUri, state);
  const flow = oauth.open({ sessionId: session.sessionId, authorizeUrl, state });

  // Duplicate open() on the same session is rejected without killing the active session.
  const dup = await oauth.open({ sessionId: session.sessionId, authorizeUrl, state });
  assert.equal(dup.ok, false);
  assert.equal(dup.code, "OAUTH_SESSION_INVALID");

  assert.equal((await rawRequest({ port, path: `/oauth/callback?code=&state=${state}` })).status, 400);
  assert.equal(
    (await rawRequest({ port, path: `/oauth/callback?code=abc&error=access_denied&state=${state}` })).status,
    400,
  );

  // Valid callback hits failing exchangeWithApi -> WORKSPACE_UNAVAILABLE, failure HTML, closed server.
  const res = await rawRequest({ port, path: `/oauth/callback?code=valid_code&state=${state}` });
  assert.equal(res.status, 200);
  assert.match(res.body, /Authorization didn’t complete/);
  const outcome = await flow;
  assert.equal(outcome.ok, false);
  assert.equal(outcome.code, "WORKSPACE_UNAVAILABLE");
  assert.equal(oauth.active(), false);
  await assert.rejects(rawRequest({ port, path: "/oauth/callback" }), /ECONNREFUSED/);

  // Browser launch failure closes the loopback server cleanly.
  const brokenBrowser = createOAuthManager({
    openExternal: async () => {
      throw Error("No default browser");
    },
    focusWindow: () => {},
    exchangeWithApi: async () => ({ status: 200, body: {} }),
  });
  const s2 = await brokenBrowser.begin();
  const port2 = Number(new URL(s2.redirectUri).port);
  const state2 = "state_browser_fail_0123456789abcdef";
  const outcome2 = await brokenBrowser.open({
    sessionId: s2.sessionId,
    authorizeUrl: buildPostHogAuthorizeUrl(s2.redirectUri, state2),
    state: state2,
  });
  assert.equal(outcome2.ok, false);
  assert.equal(outcome2.code, "OPEN_BROWSER_FAILED");
  assert.equal(brokenBrowser.active(), false);
  await assert.rejects(rawRequest({ port: port2, path: "/oauth/callback" }), /ECONNREFUSED/);
});
