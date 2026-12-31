const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("prodspanLocal", {
  dispatch: (command) => ipcRenderer.invoke("local:dispatch", command),
  assist: (request) => ipcRenderer.invoke("local:assist", request),
  copyDesign: () => ipcRenderer.invoke("local:copyDesign"),
  copy: (text) => ipcRenderer.invoke("local:copy", text),
  exportData: () => ipcRenderer.invoke("local:export"),
  importData: () => ipcRenderer.invoke("local:import"),
  connect: () => ipcRenderer.invoke("local:connect"),
});

ipcRenderer.on("local:guide", () => document.querySelector('[data-action="help"]')?.click());
