const { app, dialog, ipcMain, Menu, nativeTheme, protocol } = require("electron");
const fs = require("node:fs");
const path = require("node:path");
const { registerLocal } = require("./local.cjs");
const { START, LOCAL, serverAddress, target, probe, messageFor, webURL } = require("./policy.cjs");
const { getSession, setupWindow, workspaceWindow } = require("./windows.cjs");

protocol.registerSchemesAsPrivileged([{ scheme: "prodspan", privileges: { standard: true, secure: true } }]);

const config = path.join(app.getPath("userData"), "connection.json");
const mac = process.platform === "darwin";
let server = "";
let setup;
let workspace;
let local;
let state;
let pending;
let quitting = false;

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
  const active = Boolean(workspace && !setup);
  const enabled = active && !pending;
  const go = (welcome) => {
    if (!workspace || setup || workspace.getChildWindows().length) return;
    void workspace.loadURL(target(server, welcome)).catch(() => {});
  };
  const history = (back) => {
    if (!workspace || setup) return;
    const nav = workspace.webContents.navigationHistory;
    if (back && nav.canGoBack()) nav.goBack();
    if (!back && nav.canGoForward()) nav.goForward();
  };
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(mac ? [{ role: "appMenu" }] : []),
      {
        label: "File",
        submenu: [
          { label: "Open Local Workspace", enabled: !local && !pending, click: () => void showLocal() },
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
          ...(!local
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
            click: () => (local ? local.webContents.send("local:guide") : go(true)),
          },
          ...(!mac ? [{ role: "about" }] : []),
        ],
      },
    ]),
  );
}

async function showLocal(remember = true) {
  if (pending || workspace?.getChildWindows().length) return;
  if (local) {
    setup?.destroy();
    return reveal(local);
  }
  const win = setupWindow(setup || workspace, LOCAL);
  local = win;
  win.once("closed", () => {
    if (local === win) local = null;
    menu();
  });
  menu();
  try {
    await win.loadURL(LOCAL);
    if (win.isDestroyed() || quitting) return;
    if (server && remember) saveServer(server, true);
    reveal(win);
    workspace?.destroy();
    setup?.destroy();
  } catch {
    if (win.isDestroyed() || quitting) return;
    dialog.showErrorBox(
      "Couldn’t open the local workspace",
      "Check your available disk space and reopen ProdSpan.",
    );
    win.destroy();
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
  app.on("before-quit", () => {
    quitting = true;
  });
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
      () => local,
      () => {
        if (!setup && !pending) return showSetup("change");
      },
    );
    handle("connect", connect);
    handle("cancel", cancel);
    handle("forget", forget);
    app.on("activate", () => void launch());
    return launch();
  });
}
