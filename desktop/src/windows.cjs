const { app, BrowserWindow, dialog, nativeTheme, session, shell } = require("electron");
const { readFile } = require("node:fs/promises");
const path = require("node:path");
const {
  START,
  PERSONAL,
  LOCAL,
  OIDC,
  CALLBACK,
  partition,
  webURL,
  externalURL,
  providerRedirect,
  loginRedirect,
  isExport,
} = require("./policy.cjs");

const localCSP = [
  "default-src 'none'",
  "img-src 'self' data:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "script-src 'self'",
  "connect-src 'none'",
  "frame-ancestors 'none'",
  "base-uri 'none'",
  "form-action 'none'",
].join("; ");
const mime = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".js": "text/javascript",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".webp": "image/webp",
  ".woff2": "font/woff2",
};

async function localResource(request) {
  const url = new URL(request.url);
  const type = mime[path.extname(url.pathname)];
  if (
    request.method !== "GET" ||
    url.host !== "setup" ||
    !type ||
    !/^\/(renderer|assets)\/[a-z0-9_-]+\.[a-z0-9]+$/i.test(url.pathname)
  ) {
    return new Response(null, { status: 404 });
  }
  try {
    const bytes = await readFile(path.join(app.getAppPath(), url.pathname));
    return new Response(bytes, {
      headers: {
        "Content-Type": type,
        "Content-Security-Policy": localCSP,
        "X-Content-Type-Options": "nosniff",
        "Referrer-Policy": "no-referrer",
      },
    });
  } catch {
    return new Response(null, { status: 404 });
  }
}

const configured = new WeakSet();
function getSession(origin) {
  const profile = session.fromPartition(origin === PERSONAL ? "persist:personal" : origin ? partition(origin) : "setup");
  if (configured.has(profile)) return profile;
  configured.add(profile);
  if (!origin) profile.protocol.handle("prodspan", localResource);
  const canWrite = (contents, permission, source) =>
    Boolean(
      origin &&
        permission === "clipboard-sanitized-write" &&
        webURL(source)?.origin === origin &&
        contents &&
        !contents.isDestroyed() &&
        webURL(contents.getURL())?.origin === origin,
    );
  profile.setPermissionCheckHandler(canWrite);
  profile.setPermissionRequestHandler((contents, permission, answer, details) => {
    answer(details.isMainFrame && canWrite(contents, permission, details.requestingUrl));
  });
  profile.setDevicePermissionHandler(() => false);
  profile.on("will-download", (event, item, contents) => {
    if (
      !origin ||
      !contents ||
      webURL(contents.getURL())?.origin !== origin ||
      !isExport(item.getURL(), item.getFilename(), origin)
    ) {
      event.preventDefault();
      return;
    }
    item.setSaveDialogOptions({
      title: "Save ProdSpan export",
      defaultPath: path.join(app.getPath("downloads"), item.getFilename()),
      properties: ["showOverwriteConfirmation", "createDirectory"],
    });
  });
  return profile;
}

const asking = new WeakSet();
async function openLink(win, raw) {
  const url = externalURL(raw);
  if (win.isDestroyed() || !win.isVisible() || asking.has(win)) return;
  asking.add(win);
  try {
    if (!url) {
      if (webURL(raw)?.protocol === "http:") {
        await dialog.showMessageBox(win, {
          type: "warning",
          message: "This link doesn’t use HTTPS",
          detail: "To open this page outside ProdSpan, ask for a secure link.",
        });
      }
      return;
    }
    const result = await dialog.showMessageBox(win, {
      type: "question",
      buttons: ["Open in Browser", "Cancel"],
      defaultId: 1,
      cancelId: 1,
      message: "Open " + url.host + " in your browser?",
      detail: url.href,
    });
    if (result.response === 0 && !win.isDestroyed()) await shell.openExternal(url.href);
  } catch {
    if (!win.isDestroyed())
      dialog.showErrorBox("Couldn’t open link", "Check your default browser and try again.");
  } finally {
    asking.delete(win);
  }
}

function createWindow(origin, previous, owner, preload) {
  const bounds = previous?.getBounds();
  const win = new BrowserWindow({
    title: owner ? "Sign in to ProdSpan" : origin && origin !== PERSONAL ? "ProdSpan — " + new URL(origin).host : "ProdSpan",
    icon: path.join(app.getAppPath(), "assets", "icon.png"),
    show: false,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#161616" : "#fafafa",
    width: 1280,
    height: 850,
    minWidth: 840,
    minHeight: 580,
    useContentSize: true,
    ...bounds,
    ...(owner && { parent: owner, modal: true, width: 590, height: 740, minWidth: 400, minHeight: 460 }),
    webPreferences: {
      session: getSession(origin),
      ...(preload && { preload: path.join(__dirname, preload) }),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      nodeIntegrationInWorker: false,
      nodeIntegrationInSubFrames: false,
      webviewTag: false,
      webSecurity: true,
      allowRunningInsecureContent: false,
      devTools: !app.isPackaged,
      navigateOnDragDrop: false,
    },
  });
  if (bounds) win.setBounds(bounds);
  if (previous?.isMaximized()) win.maximize();
  if (owner && process.platform !== "darwin") win.removeMenu();
  const page = win.webContents;
  page.on("page-title-updated", (event) => event.preventDefault());
  page.on("will-attach-webview", (event) => event.preventDefault());
  page.setWindowOpenHandler(({ url }) => {
    if (!owner) void openLink(win, url);
    return { action: "deny" };
  });
  return win;
}

function setupWindow(previous, page = START) {
  const win = createWindow(null, previous, null, page === LOCAL ? "local-preload.cjs" : "preload.cjs");
  const guard = (event) => {
    if (event.url === page && event.isMainFrame) return;
    event.preventDefault();
    if (event.isMainFrame) void openLink(win, event.url);
  };
  win.webContents.on("will-frame-navigate", guard);
  win.webContents.on("will-redirect", guard);
  return win;
}

// Keep an identity provider out of the workspace and its navigation history.
// The modal shares *only* this server's browser partition, including the
// HttpOnly OIDC state cookie. Return to the original page after a successful login.
function signIn(owner, origin) {
  if (owner.getChildWindows().length) return;
  const login = createWindow(origin, null, owner);
  const page = login.webContents;
  let provider;
  let returning = false;
  const fail = () => {
    if (login.isDestroyed()) return;
    login.destroy();
    if (!owner.isDestroyed())
      void dialog.showMessageBox(owner, {
        type: "warning",
        message: "Couldn’t complete single sign-on",
        detail: "Check your server’s sign-in settings or try signing in with your email and password.",
      });
  };
  const guard = (event) => {
    const { url, isMainFrame } = event;
    const dest = webURL(url);
    if (!isMainFrame) {
      if (dest?.protocol !== "https:") event.preventDefault();
      return;
    }
    if (!provider) {
      if (url === origin + OIDC) return;
      provider = providerRedirect(url, origin);
      if (provider) {
        const answer = dialog.showMessageBoxSync(owner, {
          type: "question",
          buttons: ["Continue", "Cancel"],
          defaultId: 1,
          cancelId: 1,
          message: "Sign in with " + new URL(provider.origin).host + "?",
          detail: "Continue only if you recognize your organization’s sign-in provider.",
        });
        if (answer === 0) {
          login.setTitle("Sign in — " + new URL(provider.origin).host);
          return;
        }
        event.preventDefault();
        setImmediate(() => {
          if (!login.isDestroyed()) login.destroy();
        });
        return;
      }
    } else if (returning && url === origin + "/overview") {
      return;
    } else if (loginRedirect(url, origin, provider)) {
      returning = dest.origin === origin && dest.pathname === CALLBACK;
      return;
    }
    event.preventDefault();
    setImmediate(fail);
  };
  page.on("will-frame-navigate", guard);
  page.on("will-redirect", guard);
  page.on("did-navigate", (_, url, status) => {
    if (status >= 400) return fail();
    if (returning && url === origin + "/overview") {
      login.destroy();
      if (!owner.isDestroyed()) owner.webContents.reload();
    }
  });
  login.once("ready-to-show", () => {
    if (!login.isDestroyed()) login.show();
  });
  void login.loadURL(origin + OIDC).catch(fail);
}

function workspaceWindow(origin, previous, connectTeam) {
  const win = createWindow(origin, previous, null, origin === PERSONAL ? "workspace-preload.cjs" : null);
  const guard = (event) => {
    const url = webURL(event.url);
    if (url?.origin === origin) {
      if (event.isMainFrame && origin === PERSONAL && url.pathname === "/_connect-team") {
        event.preventDefault();
        connectTeam();
        return;
      }
      if (event.isMainFrame && origin !== PERSONAL && url.pathname === OIDC) {
        event.preventDefault();
        signIn(win, origin);
      }
      return;
    }
    event.preventDefault();
    if (event.isMainFrame) void openLink(win, event.url);
  };
  win.webContents.on("will-frame-navigate", guard);
  win.webContents.on("will-redirect", guard);
  return win;
}

module.exports = { getSession, setupWindow, workspaceWindow };
