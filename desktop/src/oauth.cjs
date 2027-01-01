const http = require("node:http");
const { randomBytes } = require("node:crypto");
const {
  constantTimeStringEqual,
  isLoopbackCallbackURL,
  oauthAuthorizeURL,
  oauthVerificationURL,
} = require("./policy.cjs");

const DEFAULT_PRE_OPEN_TIMEOUT_MS = 60_000;
const DEFAULT_TIMEOUT_MS = 5 * 60 * 1000;
const DEFAULT_CLOSE_DELAY_MS = 500;

const PLAIN_HEADERS = {
  "Content-Type": "text/plain; charset=utf-8",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  Connection: "close",
};

const HTML_HEADERS = {
  "Content-Type": "text/html; charset=utf-8",
  "Content-Security-Policy":
    "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Content-Type-Options": "nosniff",
  Connection: "close",
};

function renderPage(title, heading, message, ok) {
  const accent = ok ? "#166534" : "#991b1b";
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${title}</title>
<style>
  :root { color-scheme: light dark; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; display: grid; place-items: center; min-height: 100vh; background: #fafafa; color: #18181b; }
  @media (prefers-color-scheme: dark) { body { background: #141416; color: #f4f4f5; } .card { background: #1d1d21; border-color: #2e2e35; } p { color: #a1a1aa; } }
  .card { max-width: 420px; margin: 24px; padding: 28px 28px 26px; border-radius: 14px; background: #ffffff; border: 1px solid #e4e4e7; box-shadow: 0 8px 30px rgba(0, 0, 0, 0.06); }
  .badge { display: inline-block; font-size: 12px; font-weight: 600; letter-spacing: 0.02em; color: ${accent}; margin-bottom: 10px; }
  h1 { margin: 0 0 10px; font-size: 20px; line-height: 1.3; }
  p { margin: 0; font-size: 14px; line-height: 1.55; color: #52525b; }
</style>
</head>
<body>
  <main class="card">
    <div class="badge">ProdSpan Desktop</div>
    <h1>${heading}</h1>
    <p>${message}</p>
  </main>
</body>
</html>`;
}

const PAGES = {
  success: renderPage(
    "Connected to ProdSpan",
    "Authorization complete",
    "You can close this browser tab and return to ProdSpan.",
    true,
  ),
  canceled: renderPage(
    "Authorization canceled — ProdSpan",
    "Authorization was canceled",
    "You can close this browser tab and return to ProdSpan.",
    false,
  ),
  failed: renderPage(
    "Authorization issue — ProdSpan",
    "Authorization didn’t complete",
    "Return to ProdSpan to view details or try connecting again.",
    false,
  ),
  invalidState: renderPage(
    "Invalid request — ProdSpan",
    "Invalid authorization state",
    "Return to ProdSpan and start the connection again.",
    false,
  ),
  incomplete: renderPage(
    "Incomplete response — ProdSpan",
    "Incomplete authorization response",
    "Return to ProdSpan and try connecting again.",
    false,
  ),
  expired: renderPage(
    "Link expired — ProdSpan",
    "This authorization link has already been used",
    "Return to ProdSpan to continue.",
    false,
  ),
};

function createOAuthManager({
  openExternal,
  focusWindow,
  exchangeWithApi,
  preOpenTimeoutMs = DEFAULT_PRE_OPEN_TIMEOUT_MS,
  timeoutMs = DEFAULT_TIMEOUT_MS,
  callbackCloseDelayMs = DEFAULT_CLOSE_DELAY_MS,
}) {
  let active = null;
  let generation = 0;

  function closeSession(session, outcome) {
    if (!session || session.closed) return;
    session.closed = true;
    clearTimeout(session.timer);
    clearTimeout(session.closeTimer);
    if (active === session) active = null;
    try {
      session.server.close();
      if (typeof session.server.closeAllConnections === "function") {
        session.server.closeAllConnections();
      }
    } catch {
      // Ignore socket close errors during teardown.
    }
    if (session.resolveOpen) {
      const resolve = session.resolveOpen;
      session.resolveOpen = null;
      resolve(outcome);
    }
  }

  function scheduleTimeout(session, delayMs) {
    clearTimeout(session.timer);
    session.timer = setTimeout(() => {
      closeSession(session, {
        ok: false,
        canceled: false,
        code: "OAUTH_TIMEOUT",
        error: "Authorization timed out. Try connecting again.",
      });
    }, delayMs);
    session.timer.unref?.();
  }

  async function handleRequest(session, req, res) {
    req.on("error", () => {});
    res.on("error", () => {});
    const remote = req.socket?.remoteAddress || "";
    if (remote !== "127.0.0.1" && remote !== "::ffff:127.0.0.1") {
      res.writeHead(403, PLAIN_HEADERS).end("Forbidden");
      return;
    }
    if (req.headers.host !== session.expectedHost) {
      res.writeHead(403, PLAIN_HEADERS).end("Forbidden");
      return;
    }
    if (req.method !== "GET") {
      res.writeHead(405, { ...PLAIN_HEADERS, Allow: "GET" }).end("Method Not Allowed");
      return;
    }
    if (typeof req.url !== "string" || req.url.length > 8192) {
      res.writeHead(414, PLAIN_HEADERS).end("URI Too Long");
      return;
    }
    let parsed;
    try {
      parsed = new URL(req.url, "http://" + session.expectedHost);
    } catch {
      res.writeHead(400, PLAIN_HEADERS).end("Bad Request");
      return;
    }
    if (parsed.pathname !== "/oauth/callback") {
      res.writeHead(404, PLAIN_HEADERS).end("Not Found");
      return;
    }
    if (!session.opened || session.settled || session.closed) {
      res.writeHead(410, HTML_HEADERS).end(PAGES.expired);
      return;
    }

    const states = parsed.searchParams.getAll("state");
    if (states.length !== 1 || !constantTimeStringEqual(states[0], session.expectedState)) {
      res.writeHead(400, HTML_HEADERS).end(PAGES.invalidState);
      return;
    }

    const codes = parsed.searchParams.getAll("code");
    const errors = parsed.searchParams.getAll("error");
    const descriptions = parsed.searchParams.getAll("error_description");
    const hasCode =
      codes.length === 1 && codes[0].length > 0 && codes[0].length <= 4096 && !/[\0\r\n]/.test(codes[0]);
    const hasError =
      errors.length === 1 && errors[0].length > 0 && errors[0].length <= 256 && !/[\0\r\n]/.test(errors[0]);
    if (codes.length > 1 || errors.length > 1 || descriptions.length > 1 || hasCode === hasError) {
      res.writeHead(400, HTML_HEADERS).end(PAGES.incomplete);
      return;
    }

    // Consume the single-use flow synchronously before any async API exchange.
    session.settled = true;
    clearTimeout(session.timer);

    const code = hasCode ? codes[0] : undefined;
    const oauthError = hasError ? errors[0] : undefined;
    const errorDescription = descriptions[0] ? descriptions[0].slice(0, 512) : undefined;

    let outcome;
    try {
      const payload = {
        state: session.expectedState,
        redirect_uri: session.redirectUri,
        ...(code !== undefined ? { code } : {}),
        ...(oauthError !== undefined ? { error: oauthError } : {}),
        ...(errorDescription !== undefined ? { error_description: errorDescription } : {}),
      };
      const reply = await exchangeWithApi(payload);
      if (reply && reply.status >= 200 && reply.status < 300) {
        outcome = { ok: true, result: reply.body };
      } else {
        const body = reply?.body && typeof reply.body === "object" ? reply.body : {};
        outcome = {
          ok: false,
          canceled: oauthError === "access_denied",
          code:
            typeof body.code === "string" && body.code
              ? body.code
              : oauthError || "OAUTH_EXCHANGE_FAILED",
          error:
            typeof body.message === "string" && body.message
              ? body.message
              : typeof body.error === "string" && body.error
                ? body.error
                : oauthError === "access_denied"
                  ? "Authorization was canceled in your browser."
                  : "Authorization couldn’t be completed. Return to ProdSpan and try again.",
        };
      }
    } catch {
      outcome = {
        ok: false,
        canceled: false,
        code: "WORKSPACE_UNAVAILABLE",
        error: "Couldn’t reach your local ProdSpan workspace to finish authorization.",
      };
    }

    const page = outcome.ok ? PAGES.success : outcome.canceled ? PAGES.canceled : PAGES.failed;

    if (session.closed) return;
    session.closed = true;
    clearTimeout(session.timer);
    if (active === session) active = null;

    // Stop accepting any new connections immediately while letting the browser
    // finish reading the static HTML response cleanly (avoiding TCP RST).
    try {
      session.server.close();
      if (typeof session.server.closeIdleConnections === "function") {
        session.server.closeIdleConnections();
      }
    } catch {
      // Ignore socket close errors during teardown.
    }

    const forceCloseSockets = () => {
      clearTimeout(session.closeTimer);
      try {
        if (typeof session.server.closeAllConnections === "function") {
          session.server.closeAllConnections();
        }
      } catch {
        // Ignore socket close errors during teardown.
      }
    };

    let resolved = false;
    const resolveOutcome = () => {
      if (resolved) return;
      resolved = true;
      try {
        focusWindow?.();
      } catch {
        // Ignore window focus errors.
      }
      if (session.resolveOpen) {
        const resolve = session.resolveOpen;
        session.resolveOpen = null;
        resolve(outcome);
      }
    };

    session.closeTimer = setTimeout(() => {
      forceCloseSockets();
      resolveOutcome();
    }, callbackCloseDelayMs);
    session.closeTimer.unref?.();

    if (!res.writableEnded && !res.destroyed) {
      res.once("close", forceCloseSockets);
      res.writeHead(200, HTML_HEADERS).end(page, resolveOutcome);
    } else {
      forceCloseSockets();
      resolveOutcome();
    }
  }

  async function begin() {
    const gen = ++generation;
    if (active) {
      closeSession(active, {
        ok: false,
        canceled: true,
        code: "OAUTH_REPLACED",
        error: "Authorization was replaced by a newer request.",
      });
    }

    const session = {
      sessionId: randomBytes(16).toString("hex"),
      redirectUri: "",
      expectedHost: "",
      expectedState: "",
      opened: false,
      settled: false,
      closed: false,
      server: null,
      timer: null,
      closeTimer: null,
      resolveOpen: null,
    };

    const server = http.createServer((req, res) => {
      void handleRequest(session, req, res);
    });
    server.keepAliveTimeout = 0;
    server.headersTimeout = 10_000;
    server.requestTimeout = 15_000;
    server.on("error", () => {
      closeSession(session, {
        ok: false,
        canceled: false,
        code: "OAUTH_SERVER_ERROR",
        error: "Local authorization listener stopped unexpectedly. Try connecting again.",
      });
    });
    session.server = server;

    const port = await new Promise((resolve, reject) => {
      const onError = (err) => {
        server.off("listening", onListening);
        reject(err);
      };
      const onListening = () => {
        server.off("error", onError);
        const addr = server.address();
        if (!addr || typeof addr !== "object" || typeof addr.port !== "number") {
          reject(Error("Failed to bind loopback callback port."));
          return;
        }
        resolve(addr.port);
      };
      server.once("error", onError);
      server.once("listening", onListening);
      server.listen({ host: "127.0.0.1", port: 0, exclusive: true });
    });

    const redirectUri = "http://127.0.0.1:" + port + "/oauth/callback";
    if (gen !== generation) {
      try {
        server.close();
        server.closeAllConnections?.();
      } catch {
        // Ignore close error.
      }
      throw Error("Authorization was replaced by a newer request.");
    }
    if (!isLoopbackCallbackURL(redirectUri)) {
      try {
        server.close();
      } catch {
        // Ignore close error.
      }
      throw Error("Couldn’t allocate a local OAuth callback port.");
    }

    session.redirectUri = redirectUri;
    session.expectedHost = "127.0.0.1:" + port;
    active = session;
    scheduleTimeout(session, preOpenTimeoutMs);

    return {
      sessionId: session.sessionId,
      redirectUri,
      expiresAt: new Date(Date.now() + timeoutMs).toISOString(),
    };
  }

  async function open(params) {
    const sessionId = params && typeof params === "object" ? params.sessionId : null;
    const authorizeUrl = params && typeof params === "object" ? params.authorizeUrl : null;
    const state = params && typeof params === "object" ? params.state : null;

    if (!active || typeof sessionId !== "string" || active.sessionId !== sessionId || active.opened || active.closed) {
      return {
        ok: false,
        canceled: false,
        code: "OAUTH_SESSION_INVALID",
        error: "Authorization session expired or is no longer active. Try connecting again.",
      };
    }

    const session = active;
    const valid = oauthAuthorizeURL(authorizeUrl, {
      expectedState: state,
      expectedRedirectUri: session.redirectUri,
    });
    if (!valid) {
      closeSession(session, {
        ok: false,
        canceled: false,
        code: "INVALID_OAUTH_URL",
        error: "Authorization URL was rejected by desktop security policy.",
      });
      return {
        ok: false,
        canceled: false,
        code: "INVALID_OAUTH_URL",
        error: "Authorization URL was rejected by desktop security policy.",
      };
    }

    session.opened = true;
    session.expectedState = state;
    scheduleTimeout(session, timeoutMs);

    const completion = new Promise((resolve) => {
      session.resolveOpen = resolve;
    });

    try {
      await openExternal(valid.href);
    } catch {
      closeSession(session, {
        ok: false,
        canceled: false,
        code: "OPEN_BROWSER_FAILED",
        error: "Couldn’t open your default browser. Check your browser settings and try again.",
      });
    }

    return completion;
  }

  async function cancel(sessionId) {
    if (!active) return;
    if (sessionId !== undefined && sessionId !== null && active.sessionId !== sessionId) return;
    closeSession(active, {
      ok: false,
      canceled: true,
      code: "OAUTH_CANCELED",
      error: "Authorization was canceled.",
    });
  }

  async function openVerificationUrl(rawUrl) {
    const valid = oauthVerificationURL(rawUrl);
    if (!valid) {
      return {
        ok: false,
        error: "Verification URL was rejected by desktop security policy.",
      };
    }
    try {
      await openExternal(valid.href);
      return { ok: true };
    } catch {
      return {
        ok: false,
        error: "Couldn’t open your default browser. Check your browser settings and try again.",
      };
    }
  }

  return {
    begin,
    open,
    cancel,
    openVerificationUrl,
    shutdown: () => cancel(),
    active: () => Boolean(active && !active.closed),
  };
}

module.exports = { createOAuthManager };
