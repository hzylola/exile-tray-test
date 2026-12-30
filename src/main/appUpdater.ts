import { app, dialog, shell } from "electron";
import { autoUpdater } from "electron-updater";
import {
  isNewerVersion,
  isPortableBuild,
  latestReleaseApiUrl,
  parseLatestRelease,
  releasePageUrl,
  updateMode,
  UPDATE_CHECK_HOURS,
} from "../core/update/policy.js";
import { APP_NAME } from "../core/flavor.js";

export interface UpdateNotice {
  message: string;
  releaseUrl?: string;
}

export class AppUpdater {
  private timer: NodeJS.Timeout | null = null;
  private checking = false;

  constructor(
    private readonly userAgent: string,
    private readonly notify: (notice: UpdateNotice) => void,
  ) {}

  start(): void {
    const mode = updateMode(app.isPackaged, isPortableBuild());
    if (mode === "disabled") return;
    if (mode === "self-update") {
      autoUpdater.autoDownload = true;
      autoUpdater.autoInstallOnAppQuit = true;
      autoUpdater.on("update-available", (info) => {
        this.notify({ message: `${APP_NAME} ${info.version} is downloading.` });
      });
      autoUpdater.on("update-not-available", () => {
        // Stay quiet unless the player asked.
      });
      autoUpdater.on("update-downloaded", (info) => {
        this.notify({ message: `${APP_NAME} ${info.version} is ready to install.` });
        void dialog.showMessageBox({
          type: "info",
          title: "Update ready",
          message: `${APP_NAME} ${info.version} has been downloaded.`,
          detail: `Restart ${APP_NAME} to install it. The official price checkers are not changed.`,
          buttons: ["Restart now", "Later"],
          defaultId: 0,
          cancelId: 1,
        }).then((result) => {
          if (result.response === 0) autoUpdater.quitAndInstall();
        });
      });
      autoUpdater.on("error", (error) => {
        this.notify({ message: `Update check failed. ${error.message}` });
      });
    }
    void this.check(false);
    this.timer = setInterval(() => {
      void this.check(false);
    }, UPDATE_CHECK_HOURS * 60 * 60 * 1000);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async check(manual: boolean): Promise<void> {
    const mode = updateMode(app.isPackaged, isPortableBuild());
    if (mode === "disabled") {
      if (manual) this.notify({ message: "Updates are checked from a packaged Windows build." });
      return;
    }
    if (this.checking) return;
    this.checking = true;
    try {
      if (mode === "self-update") {
        const result = await autoUpdater.checkForUpdates();
        if (manual && !result?.updateInfo) this.notify({ message: "No update information was returned." });
        if (manual && result?.updateInfo && !isNewerVersion(result.updateInfo.version, app.getVersion())) {
          this.notify({ message: `${APP_NAME} is up to date.` });
        }
        return;
      }
      await this.checkPortable(manual);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (manual) this.notify({ message: `Update check failed. ${message}`, releaseUrl: releasePageUrl() });
    } finally {
      this.checking = false;
    }
  }

  private async checkPortable(manual: boolean): Promise<void> {
    const response = await fetch(latestReleaseApiUrl(), {
      headers: {
        Accept: "application/vnd.github+json",
        "User-Agent": this.userAgent,
      },
    });
    if (!response.ok) throw new Error(`GitHub returned HTTP ${response.status}.`);
    const release = parseLatestRelease(await response.json());
    if (!isNewerVersion(release.version, app.getVersion())) {
      if (manual) this.notify({ message: `${APP_NAME} is up to date.` });
      return;
    }
    this.notify({
      message: `${APP_NAME} ${release.version} is available. The portable build does not replace itself.`,
      releaseUrl: release.htmlUrl,
    });
    const choice = await dialog.showMessageBox({
      type: "info",
      title: "Update available",
      message: `${APP_NAME} ${release.version} is available.`,
      detail: "This portable copy cannot update itself. Open the GitHub release to download the new file.",
      buttons: ["Open release", "Later"],
      defaultId: 0,
      cancelId: 1,
    });
    if (choice.response === 0) await shell.openExternal(release.htmlUrl);
  }
}
