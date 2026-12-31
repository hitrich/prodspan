const { app, clipboard, dialog, ipcMain } = require("electron");
const { readFile, stat, writeFile } = require("node:fs/promises");
const path = require("node:path");
const { createStore, MAX_BYTES } = require("../local/store.cjs");
const { Worker } = require("node:worker_threads");
const { designPrompt } = require("./design.cjs");
const { LOCAL } = require("./policy.cjs");

const filters = [{ name: "ProdSpan backup", extensions: ["json"] }];

// A long transcript shouldn't block native menus, window events or other saves.
// A worker gets one snapshot of the active product, then exits after its answer.
function assist(project, request) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(path.join(__dirname, "analysis-worker.cjs"), {
      workerData: { project, request },
    });
    worker.once("error", reject);
    worker.once("message", resolve);
    worker.once("exit", (code) => {
      if (code !== 0) reject(Error("Couldn’t finish checking the notes. Try again."));
    });
  });
}

function registerLocal(getLocalWindow, connect) {
  // Opening a saved team workspace must not create or read local projects.
  let store;
  function workspace() {
    if (!store) {
      store = createStore(app.getPath("userData"));
      if (store.recovered) {
        void dialog.showMessageBox(getLocalWindow(), {
          type: "warning",
          message: "ProdSpan opened your previous save",
          detail: "The latest save couldn’t be read. Check your most recent change before continuing.",
        });
      }
    }
    return store;
  }

  function activeProject() {
    const state = workspace().dispatch({ type: "get" });
    return state.projects.find((item) => item.id === state.activeProjectId);
  }
  app.once("will-quit", () => store?.close());

  function handle(channel, fn) {
    ipcMain.handle("local:" + channel, (event, value) => {
      const win = getLocalWindow();
      if (
        !win ||
        win.isDestroyed() ||
        event.sender !== win.webContents ||
        event.senderFrame !== event.sender.mainFrame ||
        event.senderFrame.url !== LOCAL
      ) {
        throw Error("Open your local workspace to do this.");
      }
      return fn(win, value);
    });
  }

  handle("dispatch", (_, command) => workspace().dispatch(command));
  handle("assist", (_, request) => assist(activeProject(), request));
  handle("copyDesign", () => {
    clipboard.writeText(designPrompt(activeProject().brief));
    return true;
  });
  handle("copy", (_, value) => {
    if (typeof value !== "string" || value.length > MAX_BYTES) return false;
    clipboard.writeText(value);
    return true;
  });
  handle("connect", connect);

  // File paths only come from a native picker. Local and remote renderers never receive them.
  handle("export", async (win) => {
    const date = new Date().toISOString().slice(0, 10);
    const result = await dialog.showSaveDialog(win, {
      title: "Back up all local products",
      defaultPath: path.join(app.getPath("documents"), "ProdSpan-" + date + ".json"),
      properties: ["showOverwriteConfirmation", "createDirectory"],
      filters,
    });
    if (result.canceled || !result.filePath || win.isDestroyed()) return false;
    const data = workspace().exportData();
    try {
      await writeFile(result.filePath, data, { mode: 0o600, flush: true });
    } catch {
      throw Error(
        "Couldn’t save the backup. Choose a folder you can write to and check the available space.",
      );
    }
    return true;
  });
  handle("import", async (win) => {
    const result = await dialog.showOpenDialog(win, {
      title: "Restore a ProdSpan backup",
      properties: ["openFile"],
      filters,
    });
    if (result.canceled || !result.filePaths.length || win.isDestroyed()) return null;
    const [file] = result.filePaths;
    const info = await stat(file).catch(() => null);
    if (!info?.isFile() || info.size > MAX_BYTES) throw Error("Choose a ProdSpan backup up to 16 MB.");
    const text = await readFile(file, "utf8").catch(() => {
      throw Error("Couldn’t open that backup. Try another copy.");
    });
    if (win.isDestroyed()) return null;
    return workspace().importData(text);
  });
}

module.exports = { registerLocal };
