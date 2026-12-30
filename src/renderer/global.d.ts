export {};

declare global {
  interface Window {
    exileTray: {
      getState: () => Promise<unknown>;
      saveSettings: (settings: unknown) => Promise<unknown>;
      refreshPrices: (game: string) => Promise<unknown>;
      downloadChecker: (game: string) => Promise<unknown>;
      runInstaller: (game: string) => Promise<unknown>;
      browseChecker: (game: string) => Promise<string | null>;
      recognizeFile: () => Promise<unknown>;
      setPluginEnabled: (id: string, enabled: boolean) => Promise<unknown>;
      removePlugin: (id: string) => Promise<unknown>;
      restorePlugin: (id: string) => Promise<unknown>;
      installPlugin: (id: string) => Promise<unknown>;
      checkForUpdates: () => Promise<unknown>;
      openPluginsFolder: () => Promise<unknown>;
      onState: (callback: (state: unknown) => void) => void;
      onPrices: (callback: (payload: unknown) => void) => void;
      onTab: (callback: (tab: string) => void) => void;
    };
  }
}
