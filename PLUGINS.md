# Exile Tray Test plugins

This guide is for a person or an AI coding assistant adding a plugin to Exile Tray Test 0.5.9.

Exile Tray Test is a small host. Features live in plugins. A plugin can be added, enabled, disabled, or removed without changing the other plugins.

This product isn't affiliated with or endorsed by Grinding Gear Games in any way.

## Rules that every plugin must follow

- Read the screen after the player presses the plugin hotkey, or when the host automatic watcher has already decided a matching window is open.
- Take at most one screenshot for that scan. The host enforces this.
- Do not press keys, click, or move the mouse in the game.
- Do not read game memory or game files.
- Do not start your own background scan loop. The host owns the automatic watcher.
- Do not download prices during a scan unless the host has already decided the saved copy is older than the refresh interval. Prefer `host.prices`.

## Where plugins live

Built-in plugins ship with the app:

| Id | Name |
| --- | --- |
| `awakened-poe-trade` | Awakened PoE Trade wrapper. Starts and manages the official install. Does not modify it. |
| `exiled-exchange-2` | Exiled Exchange 2 wrapper. Same rule. |

Catalog plugins are installed from this repository and can be updated separately:

| Id | Name |
| --- | --- |
| `z-trade-expedition` | Z Trade Expedition. Runeshape Combinations prices. |
| `z-trade-altars` | Z Trade Altars. Ritual Favours prices. |

The catalog is `catalog/plugins.json`. Each entry has a GitHub Release download URL and a SHA-256 checksum. Exile Tray Test installs a catalog plugin only when that checksum matches. If the catalog cannot be downloaded, the plugins already installed stay in use.

User plugins are loaded from the Exile Tray Test user folder:

- Windows: `%APPDATA%\exile-tray-test\plugins\<plugin-folder>\`
- The Options window has **Open plugins folder**.

Removing a built-in checker plugin only stops Exile Tray Test from managing that official app. It does not uninstall Awakened PoE Trade or Exiled Exchange 2.

## Folder layout

```text
my-plugin/
  plugin.json
  index.cjs
```

`plugin.json`:

```json
{
  "id": "my-plugin",
  "name": "My Plugin",
  "version": "0.1.0",
  "description": "What this plugin does.",
  "apiVersion": 1,
  "entry": "index.cjs"
}
```

Rules for the manifest:

- `id` uses lowercase letters, numbers, and hyphens.
- `apiVersion` must be `1`.
- `entry` is a relative file inside the plugin folder. It cannot contain `..`.
- Do not set `builtin`.
- Do not reuse a built-in id.

## Lifecycle

The entry file must export two functions:

```js
async function activate(host) {
  // Register tray items, hotkey handlers, and any other setup.
}

function deactivate() {
  // Undo what activate started. The host also drops this plugin's tray items.
}

module.exports = { activate, deactivate };
```

The host calls `activate(host)` when the plugin is enabled at startup, or when the user enables it in Options. It calls `deactivate()` when the plugin is disabled, removed, or Exile Tray Test quits.

If `activate` throws, the host marks that plugin as failed and keeps the other plugins running.

An ES module entry is also accepted if the plugin folder contains `package.json` with `{ "type": "module" }` and the file uses `export`.

## Host services

`host.apiVersion` is `1`.

`host.pluginId` is this plugin's id.

`host.log(message)` writes a short notice.

`host.settings.get()` returns the current Options values, including `hotkey`, `leaguePoe1`, `leaguePoe2`, `displayCurrency`, and `priceRefreshHours`.

`host.games.snapshot()` returns the latest window titles, process names, and foreground title.

`host.games.focused()` returns `"poe1"`, `"poe2"`, or `null`. The two games share process names, so the window title is what chooses the game. The titles are exactly `Path of Exile` and `Path of Exile 2`.

`host.prices.lines(game)`, `host.prices.updatedAt(game)`, and `host.prices.league(game)` read the cached poe.ninja table. A plugin should not fetch poe.ninja itself.

`host.tray.setItems(items)` adds tray menu entries for this plugin. Each item has `id`, `label`, optional `enabled`, optional `submenu`, and optional `click`.

`host.hotkeys.onScanHotkey(handler)` runs the handler after the player presses the configured hotkey. The hotkey is registered only while a game window is focused.

`host.capture.captureFocusedGame()` takes one screenshot of the focused game window. It throws if the hotkey is not being handled, or if this key press already captured the window.

`host.ocr.readText(imagePath)` reads text from an image file with the bundled OCR program.

`host.overlay.showBadges(capture, badges, status)` draws click-through badges on the captured window rectangle. Each badge uses `x` and `y` from 0 to 1, plus `priceText` and optional `detail`. A range badge also carries `low` and `high`, each with `text` and `tier`.

`host.overlay.showStatus(message)` shows a short overlay message.

`host.overlay.hide()` hides the overlay.

## Minimal plugin

Copy `plugins/example-hello` or the packaged `resources/plugin-template` folder into the user plugins folder. Then open Options and confirm the plugin is listed.

The example adds one tray entry and shows an overlay message. It does not capture the screen.

## Checklist for a new plugin

1. Create the folder, `plugin.json`, and entry file.
2. Keep `apiVersion` at 1.
3. Put all setup in `activate` and all cleanup in `deactivate`.
4. Use host services instead of opening the game or poe.ninja directly.
5. If the plugin needs a screenshot, call `host.capture.captureFocusedGame()` only from the hotkey handler.
6. Enable the plugin in Options and confirm the other plugins still work.
7. Disable it and confirm its tray entries disappear.

## What the host will not do

- It will not load a plugin that asks for a different `apiVersion`.
- It will not let a user plugin replace a built-in plugin id.
- It will not hide the official checker tray icons. Those apps are left unmodified so their own updates keep arriving.
