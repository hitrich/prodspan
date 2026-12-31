const { createHash } = require("node:crypto");
const { isIPv4 } = require("node:net");

const START = "prodspan://setup/renderer/index.html";
const PERSONAL = "https://workspace.prodspan.invalid";
const LOCAL = "prodspan://setup/renderer/local.html";
const OIDC = "/v1/auth/oidc";
const CALLBACK = OIDC + "/callback";
const BAD_ADDRESS = "Enter the address of your ProdSpan server, such as https://prodspan.example.com.";
const NOT_PRODSPAN = "This address didn’t return ProdSpan’s sign-in options. Check your web app address.";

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
  providerRedirect,
  loginRedirect,
  isExport,
  probe,
  messageFor,
};
