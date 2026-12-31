const { contextBridge, ipcRenderer } = require("electron");

// This preload is attached only to the local setup window.
contextBridge.exposeInMainWorld("prodspanDesktop", {
  state: () => ipcRenderer.invoke("desktop:state"),
  connect: (address) => ipcRenderer.invoke("desktop:connect", address),
  openLocal: () => ipcRenderer.invoke("desktop:openLocal"),
  cancel: () => ipcRenderer.invoke("desktop:cancel"),
  forget: () => ipcRenderer.invoke("desktop:forget"),
});
