import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("exileTray", {
  getState: () => ipcRenderer.invoke("state:get"),
  saveSettings: (settings: unknown) => ipcRenderer.invoke("settings:save", settings),
  refreshPrices: (game: string) => ipcRenderer.invoke("prices:refresh", game),
  downloadChecker: (game: string) => ipcRenderer.invoke("checker:download", game),
  runInstaller: (game: string) => ipcRenderer.invoke("checker:run-installer", game),
  browseChecker: (game: string) => ipcRenderer.invoke("checker:browse", game),
  recognizeFile: () => ipcRenderer.invoke("recognition:pick"),
  setPluginEnabled: (id: string, enabled: boolean) => ipcRenderer.invoke("plugins:set-enabled", id, enabled),
  removePlugin: (id: string) => ipcRenderer.invoke("plugins:remove", id),
  restorePlugin: (id: string) => ipcRenderer.invoke("plugins:restore", id),
  installPlugin: (id: string) => ipcRenderer.invoke("plugins:install", id),
  checkForUpdates: () => ipcRenderer.invoke("updates:check"),
  openPluginsFolder: () => ipcRenderer.invoke("plugins:open-folder"),
  openDebuggingFolder: () => ipcRenderer.invoke("debug:open-folder"),
  recordDebug: () => ipcRenderer.invoke("debug:record"),
  recalibrate: () => ipcRenderer.invoke("regions:recalibrate"),
  onState: (callback: (state: unknown) => void) => {
    ipcRenderer.on("state:update", (_event, state) => callback(state));
  },
  onPrices: (callback: (payload: unknown) => void) => {
    ipcRenderer.on("prices:update", (_event, payload) => callback(payload));
  },
  onTab: (callback: (tab: string) => void) => {
    ipcRenderer.on("ui:tab", (_event, tab) => callback(tab));
  },
});
