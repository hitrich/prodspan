const { createHash, timingSafeEqual } = require("node:crypto");
const { isIPv4 } = require("node:net");

const START = "prodspan://setup/renderer/index.html";
const PERSONAL = "https://workspace.prodspan.invalid";
const LOCAL = "prodspan://setup/renderer/local.html";
const OIDC = "/v1/auth/oidc";
const CALLBACK = OIDC + "/callback";
const BAD_ADDRESS = "Enter the address of your ProdSpan server, such as https://prodspan.example.com.";
const NOT_PRODSPAN = "This address didn’t return ProdSpan’s sign-in options. Check your web app address.";
const OAUTH_EXACT_RULES = new Map([
  ["https://us.posthog.com/oauth/authorize/", { requireResponseType: true }],
  ["https://eu.posthog.com/oauth/authorize/", { requireResponseType: true }],
  ["https://github.com/login/oauth/authorize", { requireResponseType: false }],
  ["https://linear.app/oauth/authorize", { requireResponseType: true }],
  ["https://slack.com/oauth/v2/authorize", { requireResponseType: false }],
  ["https://app.intercom.com/oauth", { requireResponseType: false }],
  ["https://connect.stripe.com/oauth/authorize", { requireResponseType: true }],
]);
const ZENDESK_HOST = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.zendesk\.com$/;
const LOOPBACK_CALLBACK = /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/oauth\/callback$/;
const GITHUB_DEVICE_URL = "https://github.com/login/device";

function webURL(value) {
  if (typeof value !== "string" || value.length > 8192 || /[\s\\\p{Cc}]/u.test(value)) return null;
  if (!/^https?:\/\/[^/?#]+/i.test(value) || value.split(/[/?#]/)[2].includes("@")) return null;
  try {
    const url = new URL(value);
    return url.username || url.password ? null : url;
  } catch {
    return null;
  }
}

function privateIP(host) {
  if (!isIPv4(host)) return false;
  const [a, b] = host.split(".").map(Number);
  return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168);
}

function serverAddress(text) {
  if (typeof text !== "string" || text.length > 2048) throw Error(BAD_ADDRESS);
  let value = text.trim();
  const loopback = ["localhost", "127.0.0.1", "[::1]"];
  if (!value.includes("://")) {
    const host = value.split("/")[0].replace(/:\d+$/, "").toLowerCase();
    value = (loopback.includes(host) ? "http://" : "https://") + value;
  }
  const url = webURL(value);
  if (!url || !/^https?:\/\/[^/?#]+(?:\/overview)?\/?$/i.test(value)) throw Error(BAD_ADDRESS);
  if (url.origin === PERSONAL) throw Error("Use File → Open Local Workspace for your personal projects.");
  const insecure = url.protocol === "http:" && !loopback.includes(url.hostname);
  if (insecure && !privateIP(url.hostname)) {
    throw Error(
      "Use HTTPS to protect your sign-in. HTTP is available only on this computer or a private IP address.",
    );
  }
  return { origin: url.origin, insecure };
}

function partition(origin) {
  return "persist:server-" + createHash("sha256").update(origin).digest("hex");
}

function target(origin, welcome) {
  return origin + "/overview" + (welcome ? "?welcome=1" : "");
}

function externalURL(value) {
  const url = webURL(value);
  return url?.protocol === "https:" ? url : null;
}

function constantTimeStringEqual(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");
  if (left.length !== right.length) return false;
  return timingSafeEqual(left, right);
}

function isLoopbackCallbackURL(value) {
  if (typeof value !== "string" || value.length > 256 || /[\s\\\p{Cc}]/u.test(value)) return false;
  const match = LOOPBACK_CALLBACK.exec(value);
  if (!match) return false;
  const port = Number(match[1]);
  return Number.isInteger(port) && port >= 1024 && port <= 65535;
}

// Allow only vetted HTTPS connector OAuth authorize endpoints bound to the
// active ephemeral loopback callback and expected single-use state.
function oauthAuthorizeURL(value, options) {
  const expectedState = options?.expectedState;
  const expectedRedirectUri = options?.expectedRedirectUri;
  if (
    typeof expectedState !== "string" ||
    expectedState.length < 16 ||
    expectedState.length > 512 ||
    /[\s\p{Cc}]/u.test(expectedState) ||
    !isLoopbackCallbackURL(expectedRedirectUri)
  ) {
    return null;
  }
  const url = externalURL(value);
  if (!url || url.port !== "" || url.hash !== "") return null;
  let rule = OAUTH_EXACT_RULES.get(url.origin + url.pathname);
  if (!rule && ZENDESK_HOST.test(url.hostname) && url.pathname === "/oauth/authorizations/new") {
    rule = { requireResponseType: true };
  }
  if (!rule) return null;
  const query = url.searchParams;
  const clientIds = query.getAll("client_id");
  if (clientIds.length !== 1 || !clientIds[0] || clientIds[0].length > 512 || /[\s\p{Cc}]/u.test(clientIds[0])) return null;
  const states = query.getAll("state");
  if (states.length !== 1 || !constantTimeStringEqual(states[0], expectedState)) return null;
  const redirects = query.getAll("redirect_uri");
  if (redirects.length !== 1 || redirects[0] !== expectedRedirectUri) return null;
  const responseTypes = query.getAll("response_type");
  if (rule.requireResponseType) {
    if (responseTypes.length !== 1 || responseTypes[0] !== "code") return null;
  } else if (responseTypes.length > 0 && (responseTypes.length !== 1 || responseTypes[0] !== "code")) {
    return null;
  }
  const challenges = query.getAll("code_challenge");
  const methods = query.getAll("code_challenge_method");
  if (challenges.length > 0 || methods.length > 0) {
    if (
      challenges.length !== 1 ||
      !/^[A-Za-z0-9_-]{32,256}$/.test(challenges[0]) ||
      methods.length !== 1 ||
      methods[0] !== "S256"
    ) {
      return null;
    }
  }
  return url;
}

function oauthVerificationURL(value) {
  const url = externalURL(value);
  if (!url || url.port !== "" || url.search !== "" || url.hash !== "") return null;
  return url.href === GITHUB_DEVICE_URL ? url : null;
}

// ProdSpan's OIDC start endpoint redirects to a provider and receives a single
// callback. No unrelated external navigation inherits the provider's access.
function providerRedirect(value, origin) {
  const url = externalURL(value);
  if (!url || url.origin === origin) return null;
  const query = url.searchParams;
  if (query.getAll("redirect_uri").length !== 1 || query.get("redirect_uri") !== origin + CALLBACK)
    return null;
  if (
    query.get("response_type") !== "code" ||
    query.getAll("state").length !== 1 ||
    !query.get("state") ||
    !query.get("client_id")
  )
    return null;
  return { origin: url.origin, state: query.get("state") };
}

function loginRedirect(value, origin, provider) {
  const url = webURL(value);
  if (!url) return false;
  if (url.origin === provider.origin) return true;
  return (
    url.origin === origin &&
    url.pathname === CALLBACK &&
    url.searchParams.getAll("state").length === 1 &&
    url.searchParams.get("state") === provider.state
  );
}

function isExport(url, name, origin) {
  try {
    return (
      new URL(url).origin === origin &&
      url.startsWith("blob:") &&
      /^(?:signals\.(?:csv|ndjson)|prodspan-(?:dev|test_held_out)\.jsonl|prodspan-[a-z-]+-\d{4}-\d{2}-\d{2}\.(?:md|json))$/.test(name)
    );
  } catch {
    return false;
  }
}

async function probe(fetch, origin, signal) {
  const reply = await fetch(origin + "/v1/auth/options", {
    signal,
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    headers: { Accept: "application/json" },
  });
  if (!reply.ok || !reply.body || !/^application\/json\b/i.test(reply.headers.get("content-type") || "")) {
    await reply.body?.cancel();
    throw Error(NOT_PRODSPAN);
  }
  const bytes = [];
  let length = 0;
  for await (const chunk of reply.body) {
    length += chunk.length;
    if (length > 8192) throw Error(NOT_PRODSPAN);
    bytes.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(bytes).toString());
  } catch {
    throw Error(NOT_PRODSPAN);
  }
  if (typeof body?.signup !== "boolean" || typeof body.oidc !== "boolean") throw Error(NOT_PRODSPAN);
}

function messageFor(error) {
  if (error?.message === NOT_PRODSPAN) return NOT_PRODSPAN;
  if (/CERT_|SSL_|TLS_/i.test(error?.message)) {
    return "ProdSpan couldn’t verify this server’s certificate. Ask your administrator to check HTTPS.";
  }
  if (error?.name === "TimeoutError" || /TIMED_OUT/.test(error?.message)) {
    return "Your server took too long to respond. Check your network or VPN and try again.";
  }
  return "ProdSpan couldn’t reach your server. Check the address, your network or VPN, then try again.";
}

module.exports = {
  START,
  PERSONAL,
  LOCAL,
  OIDC,
  CALLBACK,
  serverAddress,
  partition,
  target,
  webURL,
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
};
