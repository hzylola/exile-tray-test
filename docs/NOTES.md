# Build notes

## Checker behaviour checked in source

Awakened PoE Trade and Exiled Exchange 2, current `main` tray and server sources:

- Both use `electron-updater` against their own GitHub releases.
- Portable builds set `PORTABLE_EXECUTABLE_DIR`, and that turns automatic download of updates off. This app therefore asks for the Setup installer, not the portable `.exe`.
- Each calls `OverlayController.attachByTitle` once. The default titles are `Path of Exile` and `Path of Exile 2`. The native watcher attaches again when a window with that title comes back, so a checker left running can follow a game close and reopen.
- Config lives in `%APPDATA%\awakened-poe-trade\apt-data\config.json` and `%APPDATA%\exiled-exchange-2\apt-data\config.json`. Saves use a direct `writeFile`.
- Each uses `requestSingleInstanceLock`.
- The tray menu is Settings/League, Open in Browser, Open config folder, and Quit.
- Settings/League only shows a reminder to open the game, press the overlay key, and click the cog. Exile Tray Test can show the same reminder.
- Open in Browser opens `http://localhost:<serverPort>`. Production listens on `127.0.0.1` with port `0`, so the port is chosen at startup. Exile Tray Test finds the running checker's listening port and confirms `GET /config`.
- Open config folder opens that app's `apt-data` folder. Exile Tray Test can open the same folder.
- Quit is `app.quit()` inside the checker. There is no command-line quit. Exile Tray Test asks the checker to quit over `ws://127.0.0.1:<port>/events` after confirming `GET /config` returns that checker's version. If the checker is still running after about 8 seconds, Exile Tray Test stops only that checker's process tree.
- Each checker creates its own tray icon. Those icons cannot be hidden unless the official apps are modified.

## Game detection

Current Steam and standalone clients of both games use the same executable names, including `PathOfExile.exe` and `PathOfExileSteam.exe`. A process name alone cannot choose the checker. Exile Tray Test waits for the exact window title.

## Plugins

Version 0.4.1 finds the official checkers from the Windows uninstall registry, Start Menu and Desktop shortcuts, Program Files, the per-user Programs folder, and a path remembered while the checker was running. Detection and launch events are written to `exile-tray.log` in the Exile Tray Test user data folder.

Version 0.4.2 finds the Runeshape panel from contrast inside the capture, so a darker 1920x1080 client area and a panel with only a few reward rows still read. Each scan writes its size, failure stage, and OCR rows to `exile-tray.log`. If the panel is not found, the capture is kept as `last-failed-scan.png` in the user data folder and is not uploaded. Options keeps unsaved edits until Save, and the scan hotkey is recorded from the physical key.

Version 0.5.9 prices the first Favours cells when the line lock sits one cell high, discards a saved Altars region that no longer matches the window chrome, and finishes every scan in the state shot. A state shot saves each picture it can and notes any part that failed.

Version 0.5.8 saves two state-shot pictures, reads a one-row Runeshape panel, finds Ritual Favours when the left columns are filled, and uses only the safe PrintWindow capture. The experimental capture helper is parked in parked/experimental-capture.

Version 0.5.6 keeps Uncharted Waters badges on the full map frame, rescans Altars only after a reroll click, and leaves the overlay on the game window after a status notice. Safe capture stays the default.

Version 0.5.5 uses the 0.5.3 PrintWindow capture by default and does not start the capture helper unless Options has Experimental version checked. That checkbox is off for new installs and upgrades. One PrintWindow frame supplies the cheap checks, the 70 ms confirmation, and the region scan for that tick. The world map still opens from the WORLD banner and its close button, and Favours still opens from its close button plus the FAVOURS banner. A positive cheap check waits for a second frame before the scan. Overlay badges are put back above the game with Electron, without the helper and without focusing the overlay. If Experimental version is on and the helper fails, Exile Tray Test switches back to the safe capture, clears the checkbox, and shows a short notice. The third Uncharted Waters row is read even when the tooltip clips a short word such as Sulphite.

Version 0.4.9 shows only the row total on each reward overlay badge. A quantity above 1 no longer adds a per-unit breakdown under the total. An older installed Expedition scan library cannot put that breakdown back on the overlay.

Version 0.4.8 keeps the transparent reward overlay window shown and clears its content instead of hiding the native window, so Windows cannot flash the previous scan. A capture waits until that cleared frame has painted. Status and the tray tooltip show the installed version. Overlay show and hide events are written to exile-tray.log with the scan session id.

Version 0.4.7 adds Restart and Quit to each checker's Exile Tray Test submenu. Restart backs up a valid config.json, asks the checker to quit, stops only that checker if it stays open, restores the backup if config.json is missing or invalid, and starts the checker again. Quit uses the same stop. Exile Tray Test does not start a checker the user quit until the game is next started or Restart is chosen. Each step is written to exile-tray.log.

Version 0.4.6 labels every Runeshape row that has no price. Skill, support, and generic unique rows, and any row with no poe.ninja match, show "No poe.ninja data". Verisium Pile shows "Not tradeable". These labels stay 12px, with no trend mark. A panel that has only those rows shows the labels and does not show "No priced rewards on this panel". Priced-reward counts still count only actual prices. Unmatched rows are still written to exile-tray.log with the raw OCR text and the reason.

Version 0.4.5 keeps Runeshape recognition unchanged. Switching the Prices view between Path of Exile and Path of Exile 2 no longer recomputes currency rates once per visible row. A single-price badge shows a weekly trend mark from the poe.ninja response already downloaded. Chaos + Divine is a display currency option. Badge size follows the row total.

Version 0.4.4 draws a price range as two badges inside one purple frame. Each end uses its own currency style in Exalted + Chaos + Divine mode. A single-currency mode keeps both ends in that currency. The overlay badge no longer shows a "level not shown" line.

Version 0.4.3 keeps Options and Prices controls in place while the window refreshes. The default price display is Exalted + Chaos + Divine. A click in the game hides the reward overlay. Reward matching searches poe.ninja exchange categories first, then the rest of the table if needed. A tradeable row with no price shows ? and is written to `exile-tray.log`. A shown "(Level N)" matches that poe.ninja variant. Uncut Skill, Support, and Spirit gems with no level show a price range. The scan hotkey captures first with the overlay hidden, then shows Scanning, and replaces each row placeholder as soon as that row is read. A stale price refresh shows Scanning, then hides it before the capture. Startup replaces an older bundled Expedition plugin, and a later plugin update reloads the scan code.

Version 0.4 loads built-in checker plugins, catalog plugins, and user plugins from the user plugins folder. Each plugin has a manifest and `activate` / `deactivate`. Disabling or removing one plugin does not unload the others. Catalog downloads are accepted only when the SHA-256 checksum matches. See `PLUGINS.md`.

App updates come from GitHub Releases of `hzylola/exile-tray-test`. The Setup build uses electron-updater. The portable build only notifies and links to the release.

Z Trade Altars reads the Ritual Favours grid locally from one hotkey capture. Uniques listed twice on poe.ninja, once on the normal base and once on a Runeforged or Runemastered base, use the normal base price. A range stays only when the icon still maps to more than one ordinary variant.

## Reward recognition

Version 0.2 reads the Path of Exile 2 Runeshape Combinations panel. The book is anchored to the left edge and scales with window height, so detection uses the captured window height rather than fixed 16:9 pixels. Reward text is read with a bundled Tesseract build on Windows.

The scan function itself still only reads the supplied image and the cached price lines. The host may download prices before that scan when the saved copy is older than the Options interval. If that download fails, the scan uses the saved copy.

The overlay is a click-through window placed on the same game-window rectangle, including a second monitor. Escape is observed without swallowing the key. The OCR worker is separate from the tray and from the official price checkers.

saxe78/poe2pricer remains an MIT reference only. No code from that project is included.
