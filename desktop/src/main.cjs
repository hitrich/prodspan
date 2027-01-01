const { app, dialog, ipcMain, Menu, nativeTheme, protocol, shell } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const full = require("./full.cjs");
const { registerLocal } = require("./local.cjs");
const { createOAuthManager } = require("./oauth.cjs");
const { START, LOCAL, PERSONAL, serverAddress, target, probe, messageFor, webURL } = require("./policy.cjs");
const { getSession, setupWindow, workspaceWindow } = require("./windows.cjs");

protocol.registerSchemesAsPrivileged([{ scheme: "prodspan", privileges: { standard: true, secure: true } }]);

const config = path.join(app.getPath("userData"), "connection.json");
const mac = process.platform === "darwin";
let server = "";
let setup;
let workspace;
let local;
let legacy;
const legacyPath = path.join(app.getPath("userData"), "local-workspace", "state.json");
const isPersonal = () => Boolean(local && local !== legacy);
let state;
let pending;
let quitting = false;
let pickingDirectory = false;

const oauth = createOAuthManager({
  openExternal: (url) => shell.openExternal(url),
  focusWindow: () => {
    if (isPersonal() && local && !local.isDestroyed()) reveal(local);
  },
  exchangeWithApi: (payload) =>
    full.requestApi({
      method: "POST",
      path: "/v1/connectors/oauth/exchange",
      body: payload,
    }),
});

function readServer() {
  try {
    const saved = JSON.parse(fs.readFileSync(config, "utf8"));
    return { server: serverAddress(saved.server).origin, local: saved.local === true };
  } catch {
    return { server: "", local: true };
  }
}

function saveServer(origin, useLocal = false) {
  fs.mkdirSync(path.dirname(config), { recursive: true });
  const file = config + ".tmp";
  fs.writeFileSync(file, JSON.stringify({ server: origin, local: useLocal || undefined }), { mode: 0o600 });
  fs.renameSync(file, config);
  server = origin;
}

function reveal(win) {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
}

function menu() {
  const current = () => workspace || (isPersonal() ? local : null);
  const enabled = Boolean(current() && !setup && !pending);
  const go = (welcome) => {
    const win = current();
    if (!win || setup || win.getChildWindows().length) return;
    void win.loadURL(target(win === local ? PERSONAL : server, welcome)).catch(() => {});
  };
  const history = (back) => {
    if (!current() || setup) return;
    const nav = current().webContents.navigationHistory;
    if (back && nav.canGoBack()) nav.goBack();
    if (!back && nav.canGoForward()) nav.goForward();
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(mac ? [{ role: "appMenu" }] : []),
      {
        label: "File",
        submenu: [
          { label: "Open Local Workspace", enabled: !isPersonal() && !pending, click: () => void showLocal() },
          ...(fs.existsSync(legacyPath) ? [
            { label: "Open 0.2 Projects", enabled: !legacy && !pending, click: () => void showLocal(true, true) },
          ] : []),
          {
            label: local ? "Connect to a Team…" : "Change Server…",
            enabled: Boolean((workspace || local) && !setup && !pending),
            accelerator: "CmdOrCtrl+,",
            click: () => void showSetup("change"),
          },
          { label: "Forget Server…", enabled: Boolean(server && !pending), click: () => void forget() },
          { type: "separator" },
          { role: "close" },
          ...(!mac ? [{ role: "quit" }] : []),
        ],
      },
      { role: "editMenu" },
      {
        label: "View",
        submenu: [
          ...(!legacy
            ? [
                { label: "Overview", enabled, accelerator: "CmdOrCtrl+Shift+O", click: () => go(false) },
                {
                  label: "Back",
                  enabled,
                  accelerator: mac ? "Cmd+[" : "Alt+Left",
                  click: () => history(true),
                },
                {
                  label: "Forward",
                  enabled,
                  accelerator: mac ? "Cmd+]" : "Alt+Right",
                  click: () => history(false),
                },
              ]
            : []),
          { role: "reload", enabled: !pending },
          { type: "separator" },
          { role: "resetZoom" },
          { role: "zoomIn" },
          { role: "zoomOut" },
          { type: "separator" },
          { role: "togglefullscreen" },
        ],
      },
      { role: "windowMenu" },
      {
        role: "help",
        submenu: [
          {
            label: "Getting Started",
            enabled: enabled || Boolean(local && !setup && !pending),
            click: () => (legacy ? legacy.webContents.send("local:guide") : go(true)),
          },
          ...(!mac ? [{ role: "about" }] : []),
        ],
      },
    ]),
  );
}

async function showLocal(remember = true, archived = false) {
  if (pending || workspace?.getChildWindows().length) return;
  if (local && (local === legacy) === archived) {
    setup?.destroy();
    return reveal(local);
  }
  const previous = local;
  const previousLegacy = legacy;
  const oldSetup = setup;
  const oldWorkspace = workspace;
  const owner = oldSetup || oldWorkspace || previous;
  const win = archived ? setupWindow(owner, LOCAL) : workspaceWindow(PERSONAL, owner, () => {
    if (!setup && !pending) void showSetup("change");
  });
  local = win;
  legacy = archived ? win : null;
  win.once("closed", () => {
    if (local === win) {
      local = null;
      if (!archived) void oauth.cancel();
    }
    if (legacy === win) legacy = null;
    menu();
  });
  menu();
  try {
    if (archived) {
      await win.loadURL(LOCAL);
    } else {
      const ready = full.start(getSession(PERSONAL));
      await Promise.all([ready, win.loadURL(PERSONAL + "/_opening").then(() => {
        if (!win.isDestroyed() && !quitting) reveal(win);
      })]);
      if (!win.isDestroyed() && !quitting) await win.loadURL(target(PERSONAL, false));
    }
    if (win.isDestroyed() || quitting || local !== win) return;
    if (server && remember) saveServer(server, true);
    if (!setup || setup === oldSetup) reveal(win);
    previous?.destroy();
    oldWorkspace?.destroy();
    oldSetup?.destroy();
  } catch (error) {
    if (win.isDestroyed() || quitting) return;
    if (!app.isPackaged) console.error("Desktop workspace", error);
    local = previous;
    legacy = previousLegacy;
    if (app.isPackaged || process.env.PRODSPAN_DIAGNOSTICS !== "1") {
      dialog.showErrorBox("Couldn’t open your workspace", "Your saved work is still on this computer. Check your available disk space, unlock your keychain and reopen ProdSpan.");
    }
    win.destroy();
    if (owner && !owner.isDestroyed()) reveal(owner);
  }
}

async function showSetup(view, message = "") {
  state = { server, view, message, version: app.getVersion() };
  if (!setup) {
    const win = setupWindow(workspace || local);
    setup = win;
    win.on("closed", () => {
      if (setup !== win) return;
      setup = null;
      pending?.abort();
      pending = null;
      if (!quitting && (workspace || local)) reveal(workspace || local);
      menu();
    });
  }
  const win = setup;
  menu();
  try {
    await win.loadURL(START);
    if (setup !== win) return;
    reveal(win);
    workspace?.hide();
    local?.hide();
  } catch {
    if (setup === win && !quitting && state.view === view) {
      dialog.showErrorBox("ProdSpan couldn’t open", "Reinstall the desktop app to restore its setup files.");
      win.destroy();
    }
  }
}

function cancel() {
  if (setup && (workspace || local) && !pending) setup.close();
}

async function forget() {
  const win = setup || workspace || local;
  if (!server || !win || pending || win.getChildWindows().length) return;
  const answer = await dialog.showMessageBox(win, {
    type: "warning",
    buttons: ["Forget Server", "Cancel"],
    defaultId: 1,
    cancelId: 1,
    message: "Forget " + new URL(server).host + "?",
    detail:
      "This removes the team address and its sign-in from this computer. Your local projects and the team’s data stay where they are.",
  });
  if (answer.response !== 0 || win.isDestroyed() || pending) return;
  const job = new AbortController();
  pending = job;
  menu();
  try {
    if (!setup) await showSetup("connecting");
    workspace?.destroy();
    const profile = getSession(server);
    await profile.closeAllConnections();
    await profile.clearAuthCache();
    await profile.clearData();
    fs.rmSync(config, { force: true });
    server = "";
    if (pending === job) pending = null;
    if (setup) await showLocal();
  } catch {
    if (setup)
      await showSetup("offline", "Some local data couldn’t be cleared. Try forgetting this server again.");
  } finally {
    if (pending === job) pending = null;
    menu();
  }
}

function track(win) {
  const offline = (message) => {
    if (workspace !== win || quitting) return;
    workspace = null;
    void showSetup("offline", message);
    win.destroy();
  };
  win.once("closed", () => {
    if (workspace === win) {
      workspace = null;
      menu();
    }
  });
  win.webContents.on("did-fail-load", (_, code, description, _url, mainFrame) => {
    if (mainFrame && code !== -3) offline(messageFor(Error(description)));
  });
  win.webContents.on("did-navigate", (_, _url, status) => {
    if (status >= 400)
      offline("Your server returned an error (" + status + "). Try again or contact your administrator.");
  });
  win.webContents.on("render-process-gone", () => {
    offline("The workspace closed unexpectedly. Reconnect to reopen it.");
  });
}

async function connect(address) {
  if (pending || !setup) return { ok: false, message: "A connection is already in progress." };
  let parsed;
  try {
    parsed = serverAddress(address);
  } catch (err) {
    return { ok: false, message: err.message };
  }
  const { origin, insecure } = parsed;
  const first = server !== origin;
  const win = setup;
  const job = new AbortController();
  pending = job;
  menu();
  let next;
  let timer;
  try {
    if (first && insecure) {
      const answer = await dialog.showMessageBox(win, {
        type: "warning",
        buttons: ["Connect Anyway", "Cancel"],
        defaultId: 1,
        cancelId: 1,
        message: "Connect to " + new URL(origin).host + " over HTTP?",
        detail:
          "This connection is unencrypted. Use it only with a test workspace on a trusted private network. Anyone on the network could read your sign-in or workspace data.",
      });
      if (answer.response !== 0) return { ok: false, message: "Enter an HTTPS address to connect securely." };
    }
    if (workspace && !first) {
      reveal(workspace);
      win.destroy();
      return { ok: true };
    }
    const signal = job.signal;
    timer = setTimeout(() => job.abort(new DOMException("Timed out", "TimeoutError")), 12000);
    const profile = getSession(origin);
    await probe(profile.fetch.bind(profile), origin, signal);
    signal.throwIfAborted();
    next = workspaceWindow(origin, win);
    let validPage = false;
    next.webContents.once("did-navigate", (_, url, status) => {
      validPage = status >= 200 && status < 300 && webURL(url)?.origin === origin;
    });
    signal.addEventListener("abort", () => next?.destroy(), { once: true });
    await next.loadURL(target(origin, first));
    signal.throwIfAborted();
    if (!validPage)
      return {
        ok: false,
        message: "Your server couldn’t open Overview. Check the web app address and try again.",
      };
    if (first || local) {
      try {
        saveServer(origin);
      } catch {
        return {
          ok: false,
          message: "ProdSpan couldn’t save this address. Check your disk space and try again.",
        };
      }
    }
    const old = workspace;
    workspace = next;
    next = null;
    track(workspace);
    reveal(workspace);
    old?.destroy();
    if (isPersonal()) void oauth.cancel();
    local?.destroy();
    win.destroy();
    return { ok: true };
  } catch (err) {
    return { ok: false, message: messageFor(job.signal.reason || err) };
  } finally {
    clearTimeout(timer);
    if (next && !next.isDestroyed()) next.destroy();
    if (pending === job) pending = null;
    menu();
  }
}

function handle(channel, fn) {
  ipcMain.handle("desktop:" + channel, (event, ...args) => {
    const page = setup?.webContents;
    if (!page || event.sender !== page || event.senderFrame !== page.mainFrame || page.getURL() !== START) {
      throw Error("This command is only available on the setup screen.");
    }
    return fn(...args);
  });
}

function handleWorkspace(channel, fn) {
  ipcMain.handle("workspace:" + channel, (event, ...args) => {
    const win = isPersonal() ? local : null;
    const page = win && !win.isDestroyed() ? win.webContents : null;
    if (
      !page ||
      event.sender !== page ||
      event.senderFrame !== page.mainFrame ||
      webURL(event.senderFrame.url)?.origin !== PERSONAL
    ) {
      throw Error("This command is only available in your personal workspace.");
    }
    return fn(win, ...args);
  });
}

async function pickDirectory(win, options) {
  if (pickingDirectory || win.isDestroyed()) return null;
  pickingDirectory = true;
  try {
    let defaultPath;
    const requested = options && typeof options === "object" ? options.defaultPath : undefined;
    if (
      typeof requested === "string" &&
      requested.length > 0 &&
      requested.length <= 1024 &&
      !/[\0\r\n]/.test(requested) &&
      path.isAbsolute(requested)
    ) {
      try {
        if (fs.statSync(requested).isDirectory()) defaultPath = requested;
      } catch {
        // Ignore missing or unreadable defaultPath.
      }
    }
    const result = await dialog.showOpenDialog(win, {
      title: "Choose a repository folder",
      properties: ["openDirectory"],
      ...(defaultPath ? { defaultPath } : {}),
    });
    if (result.canceled || !result.filePaths.length || win.isDestroyed()) return null;
    return result.filePaths[0];
  } finally {
    pickingDirectory = false;
  }
}

async function launch() {
  if (setup || workspace || local) return reveal(setup || workspace || local);
  const saved = readServer();
  server = saved.server;
  if (saved.local) return showLocal(false);
  await showSetup("connecting");
  if (server && setup) {
    const win = setup;
    const result = await connect(server);
    if (!result.ok && setup === win) await showSetup("offline", result.message);
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("before-quit", (event) => {
    void oauth.shutdown();
    if (full.active()) {
      event.preventDefault();
      if (!quitting) void full.shutdown().finally(() => app.quit());
    }
    quitting = true;
  });
  if (mac) process.once("SIGTERM", () => app.quit());
  app.on("second-instance", () => {
    if (app.isReady()) void launch();
  });
  app.on("window-all-closed", () => {
    if (!mac) app.quit();
  });
  app.whenReady().then(() => {
    if (app.commandLine.hasSwitch("dark-mode")) nativeTheme.themeSource = "dark";
    app.setAppUserModelId("app.prodspan.desktop");
    handle("state", () => state);
    handle("openLocal", showLocal);
    registerLocal(
      () => legacy,
      () => {
        if (!setup && !pending) return showSetup("change");
      },
    );
    handle("connect", connect);
    handle("cancel", cancel);
    handle("forget", forget);
    handleWorkspace("oauth:begin", () => oauth.begin());
    handleWorkspace("oauth:open", (_win, params) => oauth.open(params));
    handleWorkspace("oauth:cancel", (_win, sessionId) => oauth.cancel(sessionId));
    handleWorkspace("oauth:openVerificationUrl", (_win, url) => oauth.openVerificationUrl(url));
    handleWorkspace("pickDirectory", pickDirectory);
    app.on("activate", () => void launch());
    return launch();
  });
}
