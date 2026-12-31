const { readFile } = require("node:fs/promises");
const path = require("node:path");

const origin = "https://workspace.prodspan.invalid";
const headers = {
  "Content-Security-Policy": [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "worker-src 'self' blob:",
  ].join("; "),
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  "Cache-Control": "no-store",
};
const types = {
  ".css": "text/css; charset=utf-8",
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".ts": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
};

// Only packaged UI files are readable. Client routes all use one document.
// API requests are dispatched independently, never interpreted as paths.
async function serveWeb(request, webRoot) {
  const url = new URL(request.url);
  const route = url.pathname;
  if (url.origin !== origin || /^\/v1(?:\/|$)/.test(route)) return new Response(null, { status: 404 });
  if (request.method !== "GET" && request.method !== "HEAD") return new Response(null, { status: 405 });

  let file;
  if (/^\/(?:[\w-]+\/)*[\w-]*$/.test(route) || route === "/index.html") {
    file = "index.html";
  } else if (
    /^\/(?:mark\.png|(?:static|fonts|helpers)\/(?:[\w-]+\/)*[\w-]+(?:\.worker)?\.[a-z0-9]+)$/.test(route)
  ) {
    file = route.slice(1);
  }
  const type = file && types[path.extname(file)];
  if (!type) return new Response(null, { status: 404 });
  try {
    const bytes = await readFile(path.join(webRoot, file));
    return new Response(request.method === "HEAD" ? null : bytes, {
      headers: { ...headers, "Content-Type": type },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

module.exports = { serveWeb };
