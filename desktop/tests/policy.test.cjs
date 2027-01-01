const { test } = require("node:test");
const assert = require("node:assert/strict");
const {
  serverAddress,
  webURL,
  partition,
  target,
  externalURL,
  constantTimeStringEqual,
  isLoopbackCallbackURL,
  oauthAuthorizeURL,
  oauthVerificationURL,
  providerRedirect,
  loginRedirect,
  isExport,
  probe,
  messageFor,
} = require("../src/policy.cjs");

const origin = "https://prodspan.example.org";
test("normalizes addresses copied from the web application", () => {
  for (const value of [origin, "PRODSPAN.example.org", origin + ":443/", "  " + origin + "/overview/  "]) {
    assert.deepEqual(serverAddress(value), { origin, insecure: false });
  }
  assert.equal(serverAddress("prodspan.example.org:8100").origin, origin + ":8100");
  for (const address of ["localhost", "127.0.0.1", "[::1]"]) {
    assert.deepEqual(serverAddress(address + ":3000"), {
      origin: "http://" + address + ":3000",
      insecure: false,
    });
  }
});

test("only explicitly insecure private IPv4 addresses require LAN consent", () => {
  for (const address of ["192.168.0.2", "10.0.0.5", "172.16.0.9", "172.31.255.254"]) {
    assert.equal(serverAddress("http://" + address).insecure, true);
    assert.equal(serverAddress("https://" + address).insecure, false);
  }
  for (const host of [
    "192.169.0.1",
    "172.32.0.1",
    "172.15.0.1",
    "169.254.169.254",
    "localhost.example.org",
  ]) {
    assert.throws(() => serverAddress("http://" + host), /HTTPS/);
  }
});

test("rejects non-web schemes, credentials, backing APIs and shared links", () => {
  for (const value of [
    "",
    null,
    {},
    "https://",
    "https:///host",
    "http://",
    "javascript:alert(1)",
    "file:///tmp/test",
    "ftp://example.org",
    "data:text/html,example",
    "https://user:pw@host.test",
    "user@host.test",
    origin + "/v1/",
    origin + "/overview?token=123",
    origin + "/#",
    origin + "/foo/../overview",
    origin + "\\@bad.test",
    origin + "\n.test",
    "example.org:65536",
    "a".repeat(2049),
  ]) {
    assert.throws(() => serverAddress(value));
  }
});

test("workspace keys include scheme, origin and port but no server credentials", () => {
  assert.match(partition(origin), /^persist:server-[0-9a-f]{64}$/);
  assert.equal(partition(serverAddress(origin + "/").origin), partition(origin));
  assert.notEqual(partition(origin + ":1234"), partition(origin));
  assert.notEqual(partition("http://example.org"), partition("https://example.org"));
  assert.equal(target(origin, true), origin + "/overview?welcome=1");
  assert.equal(target(origin, false), origin + "/overview");
});

test("only well-formed external HTTPS URLs can go to the operating system", () => {
  for (const value of [
    "http://example.org",
    "file://localhost/tmp",
    "mailto:user@example.org",
    "ms-settings:privacy",
    "https://good.test@bad.test/path",
    "https://good.test\n.evil",
    "https://invalid.test:1234567",
    "blob:" + origin + "/id",
    "https://user:secret@example.org",
    "//missing.test",
    "https://x/" + "y".repeat(8192),
    undefined,
  ]) {
    assert.equal(externalURL(value), null);
  }
  const evidence = "https://evidence.example.org/notes?a=one%20two#result";
  assert.equal(externalURL(evidence).href, evidence);
  assert.equal(webURL("http://localhost:3000/overview").origin, "http://localhost:3000");
});

test("the identity provider must return to the initiating server with its state", () => {
  const params = new URLSearchParams({
    redirect_uri: origin + "/v1/auth/oidc/callback",
    state: "test-state",
    client_id: "client",
    response_type: "code",
  });
  const auth = "https://id.example.org/authorize?" + params.toString();
  const provider = providerRedirect(auth, origin);
  assert.deepEqual(provider, { origin: "https://id.example.org", state: "test-state" });
  assert.equal(providerRedirect(auth.replace("https:", "http:"), origin), null);
  assert.equal(providerRedirect(auth, "https://other.test"), null);
  assert.equal(providerRedirect(auth + "&redirect_uri=other", origin), null);
  assert.equal(providerRedirect(auth + "&state=other", origin), null);
  assert.equal(loginRedirect("https://id.example.org/signin", origin, provider), true);
  const callback = origin + "/v1/auth/oidc/callback";
  assert.equal(loginRedirect(callback + "?state=test-state&code=authcode", origin, provider), true);
  assert.equal(loginRedirect(callback + "?state=test-state&state=other", origin, provider), false);
  for (const value of [
    origin,
    callback + "?state=wrong",
    "https://id.example.org.invalid",
    "file:///tmp/x",
  ]) {
    assert.equal(loginRedirect(value, origin, provider), false);
  }
});

test("save dialogs are limited to this workspace’s signal and briefing exports", () => {
  const blob = "blob:" + origin + "/1234";
  for (const name of [
    "signals.csv",
    "prodspan-dev.jsonl",
    "prodspan-test_held_out.jsonl",
    "signals.ndjson",
    "prodspan-weekly-2026-12-01.md",
    "prodspan-daily-2026-11-20.json",
  ]) {
    assert.ok(isExport(blob, name, origin));
    assert.ok(!isExport(blob, name, "https://other.test"));
    assert.ok(!isExport(origin + "/signals", name, origin));
  }
  for (const name of ["signals.csv.exe", "../signals.csv", "signals.csv:ADS", "signals.pdf", "unsafe.exe"]) {
    assert.ok(!isExport(blob, name, origin));
  }
});

test("probe omits credentials and refuses redirects, HTML and malformed or oversized metadata", async () => {
  const signal = AbortSignal.timeout(5000);
  const json = (body) =>
    new Response(body, { headers: { "content-type": "application/json; charset=utf-8" } });
  await probe(
    async (address, options) => {
      assert.equal(address, origin + "/v1/auth/options");
      assert.equal(options.signal, signal);
      assert.equal(options.credentials, "omit");
      assert.equal(options.redirect, "error");
      return json('{"signup":true,"oidc":false}');
    },
    origin,
    signal,
  );
  for (const response of [
    new Response("error", { status: 502 }),
    new Response("<html/>"),
    json("{}"),
    json("null"),
    json('{"signup":"yes","oidc":true}'),
    json("invalid"),
    json(" ".repeat(8999) + '{"signup":true,"oidc":false}'),
  ]) {
    await assert.rejects(
      probe(async () => response, origin, signal),
      /sign-in options/,
    );
  }
});

test("failed connections provide actionable messages without leaking URLs", () => {
  assert.match(messageFor(Error("ERR_CERT_AUTHORITY_INVALID")), /certificate/);
  assert.match(messageFor(new DOMException("Timed out", "TimeoutError")), /too long/);
  assert.match(messageFor(Error("ERR_INTERNET_DISCONNECTED")), /network/);
  assert.ok(!messageFor(Error("https://user:password@example.org")).includes("password"));
});

test("loopback callback URLs are restricted to 127.0.0.1 unprivileged ports on /oauth/callback", () => {
  assert.equal(isLoopbackCallbackURL("http://127.0.0.1:49152/oauth/callback"), true);
  assert.equal(isLoopbackCallbackURL("http://127.0.0.1:1024/oauth/callback"), true);
  assert.equal(isLoopbackCallbackURL("http://127.0.0.1:65535/oauth/callback"), true);
  for (const invalid of [
    "",
    null,
    "https://127.0.0.1:49152/oauth/callback",
    "http://localhost:49152/oauth/callback",
    "http://[::1]:49152/oauth/callback",
    "http://0.0.0.0:49152/oauth/callback",
    "http://127.0.0.1:80/oauth/callback",
    "http://127.0.0.1:1023/oauth/callback",
    "http://127.0.0.1:65536/oauth/callback",
    "http://127.0.0.1:04915/oauth/callback",
    "http://127.0.0.1:49152/oauth/callback/",
    "http://127.0.0.1:49152/oauth/callback?extra=1",
    "http://127.0.0.1:49152/oauth/callback#frag",
    "http://127.0.0.1:49152/other",
    "http://user@127.0.0.1:49152/oauth/callback",
  ]) {
    assert.equal(isLoopbackCallbackURL(invalid), false, String(invalid));
  }
});

test("connector OAuth authorize URLs allow only vetted HTTPS provider endpoints and bound parameters", () => {
  const expectedState = "state_token_with_high_entropy_0123456789abcdef";
  const expectedRedirectUri = "http://127.0.0.1:54321/oauth/callback";
  const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";
  const opts = { expectedState, expectedRedirectUri };

  const makeUrl = (base, extra = {}) => {
    const u = new URL(base);
    u.searchParams.set("client_id", "client-123");
    u.searchParams.set("state", expectedState);
    u.searchParams.set("redirect_uri", expectedRedirectUri);
    for (const [k, v] of Object.entries(extra)) {
      if (v === null) u.searchParams.delete(k);
      else u.searchParams.set(k, v);
    }
    return u.href;
  };

  // All 8 vetted provider authorize endpoints pass with valid parameters.
  for (const valid of [
    makeUrl("https://us.posthog.com/oauth/authorize/", {
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
    }),
    makeUrl("https://eu.posthog.com/oauth/authorize/", {
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
    }),
    makeUrl("https://github.com/login/oauth/authorize", {
      code_challenge: challenge,
      code_challenge_method: "S256",
    }),
    makeUrl("https://github.com/login/oauth/authorize", { response_type: "code" }),
    makeUrl("https://linear.app/oauth/authorize", {
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
    }),
    makeUrl("https://slack.com/oauth/v2/authorize", { scope: "channels:read" }),
    makeUrl("https://app.intercom.com/oauth"),
    makeUrl("https://acme-support.zendesk.com/oauth/authorizations/new", {
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "S256",
    }),
    makeUrl("https://connect.stripe.com/oauth/authorize", { response_type: "code" }),
  ]) {
    const parsed = oauthAuthorizeURL(valid, opts);
    assert.ok(parsed, "Expected allowlisted OAuth URL to pass: " + valid);
    assert.equal(parsed.href, valid);
  }

  // Reject unvetted origins, wrong paths, custom ports, HTTP, fragments, userinfo,
  // missing/wrong state or redirect_uri, duplicate params, and PKCE downgrades.
  for (const invalid of [
    makeUrl("https://evil.example.com/oauth/authorize/", { response_type: "code" }),
    makeUrl("https://us.posthog.com/oauth/authorize", { response_type: "code" }),
    makeUrl("https://us.posthog.com/oauth/authorize/extra", { response_type: "code" }),
    makeUrl("http://us.posthog.com/oauth/authorize/", { response_type: "code" }),
    makeUrl("https://us.posthog.com:8443/oauth/authorize/", { response_type: "code" }),
    makeUrl("https://us.posthog.com/oauth/authorize/", { response_type: "token" }),
    makeUrl("https://us.posthog.com/oauth/authorize/"), // missing response_type=code
    makeUrl("https://linear.app/oauth/authorize"), // missing response_type=code
    makeUrl("https://connect.stripe.com/oauth/authorize"), // missing response_type=code
    makeUrl("https://github.com/login/oauth/authorize", { response_type: "token" }),
    makeUrl("https://github.com/login/oauth/authorize") + "#frag",
    makeUrl("https://zendesk.com/oauth/authorizations/new", { response_type: "code" }),
    makeUrl("https://a.b.zendesk.com/oauth/authorizations/new", { response_type: "code" }),
    makeUrl("https://-bad.zendesk.com/oauth/authorizations/new", { response_type: "code" }),
    makeUrl("https://acme.zendesk.com.evil.test/oauth/authorizations/new", { response_type: "code" }),
    makeUrl("https://acme.zendesk.com/oauth/other", { response_type: "code" }),
    makeUrl("https://us.posthog.com/oauth/authorize/", { response_type: "code", state: "wrong_state_value_0123456789" }),
    makeUrl("https://us.posthog.com/oauth/authorize/", {
      response_type: "code",
      redirect_uri: "http://127.0.0.1:54322/oauth/callback",
    }),
    makeUrl("https://us.posthog.com/oauth/authorize/", { response_type: "code", client_id: null }),
    makeUrl("https://us.posthog.com/oauth/authorize/", { response_type: "code" }) + "&state=duplicate",
    makeUrl("https://us.posthog.com/oauth/authorize/", { response_type: "code" }) +
      "&redirect_uri=https://evil.test/cb",
    makeUrl("https://us.posthog.com/oauth/authorize/", {
      response_type: "code",
      code_challenge: challenge,
      code_challenge_method: "plain",
    }),
    makeUrl("https://us.posthog.com/oauth/authorize/", {
      response_type: "code",
      code_challenge: "too-short",
      code_challenge_method: "S256",
    }),
    "https://user:pass@github.com/login/oauth/authorize?client_id=c&state=" +
      expectedState +
      "&redirect_uri=" +
      encodeURIComponent(expectedRedirectUri),
  ]) {
    assert.equal(oauthAuthorizeURL(invalid, opts), null, "Expected OAuth URL to be rejected: " + invalid);
  }

  // Reject weak expectedState or non-loopback expectedRedirectUri.
  const validGithub = makeUrl("https://github.com/login/oauth/authorize");
  assert.equal(oauthAuthorizeURL(validGithub, { expectedState: "short", expectedRedirectUri }), null);
  assert.equal(
    oauthAuthorizeURL(validGithub, {
      expectedState,
      expectedRedirectUri: "https://workspace.prodspan.invalid/oauth/callback",
    }),
    null,
  );
  assert.equal(constantTimeStringEqual("abc", "abc"), true);
  assert.equal(constantTimeStringEqual("abc", "abd"), false);
  assert.equal(constantTimeStringEqual("abc", "abcd"), false);
});

test("OAuth device verification URL allows only exact https://github.com/login/device", () => {
  assert.equal(oauthVerificationURL("https://github.com/login/device")?.href, "https://github.com/login/device");
  for (const invalid of [
    "",
    null,
    "http://github.com/login/device",
    "https://github.com/login/device/",
    "https://github.com/login/device?user_code=1234",
    "https://github.com/login/device#top",
    "https://github.com:8443/login/device",
    "https://user@github.com/login/device",
    "https://github.com/login/oauth/authorize",
    "https://evil.test/login/device",
  ]) {
    assert.equal(oauthVerificationURL(invalid), null, String(invalid));
  }
});
