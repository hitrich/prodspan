const { contextBridge, ipcRenderer } = require("electron");

// Attached ONLY to the bundled personal workspace (https://workspace.prodspan.invalid).
// Remote team origins never receive this preload or any privileged desktop IPC.
contextBridge.exposeInMainWorld("prodspanWorkspace", {
  oauth: {
    begin: () => ipcRenderer.invoke("workspace:oauth:begin"),
    open: (options) => ipcRenderer.invoke("workspace:oauth:open", options),
    cancel: (sessionId) => ipcRenderer.invoke("workspace:oauth:cancel", sessionId),
    openVerificationUrl: (url) => ipcRenderer.invoke("workspace:oauth:openVerificationUrl", url),
  },
  pickDirectory: (options) => ipcRenderer.invoke("workspace:pickDirectory", options),
});
