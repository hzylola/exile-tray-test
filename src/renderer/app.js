import { DEFAULT_HOTKEY, hotkeyFromStroke } from "./hotkey.js";
import { draftFromSettings, draftsEqual, nextOptionsView } from "./optionsDraft.js";
import { formatDisplay, ratesFromLines } from "./prices/displayCurrency.js";
import { DEFAULT_RUMOURS, mergeRumourEdits } from "./rumours.js";
import { defaultRecommendSettings, insertRecommendRule } from "./recommend.js";

const api = window.exileTray;
let state = null;
let priceGame = "poe1";
let priceQuery = "";
let priceCategory = "";
let optionsView = { dirty: false, mounted: false, draft: null };
let optionsMessage = "";
let optionsError = "";
let hotkeyMessage = "";
let hotkeyStatusError = "";
let hotkeyRecording = false;
let hotkeyTarget = "hotkey";
let optionsPane = "expedition";
let addItemOpen = false;
let addItemQuery = "";
let rumourEditorOpen = false;
let statusRenderKey = "";
let pluginRenderKey = "";
let priceRenderKey = "";
let currencyMessage = "";

document.getElementById("disclaimer").textContent =
  "This product isn't affiliated with or endorsed by Grinding Gear Games in any way.";

for (const button of document.querySelectorAll("nav button")) {
  button.addEventListener("click", () => showTab(button.dataset.tab));
}

function shownAppName() {
  return (state && state.appName) || document.querySelector("h1")?.textContent || "Exile Tray";
}

function applyAppName() {
  const name = shownAppName();
  document.title = name;
  const heading = document.querySelector("h1");
  if (heading) heading.textContent = name;
}

function showTab(tab) {
  for (const other of document.querySelectorAll("nav button")) other.classList.toggle("active", other.dataset.tab === tab);
  for (const section of document.querySelectorAll(".tab")) section.classList.toggle("active", section.id === tab);
  if (tab === "prices") renderPrices();
  if (tab === "options") renderOptions();
  if (tab === "status") renderStatus();
}

function gameName(game) {
  return game === "poe2" ? "Path of Exile 2" : "Path of Exile";
}

function checkerName(game) {
  return game === "poe2" ? "Exiled Exchange 2" : "Awakened PoE Trade";
}

function checkerStatusLabel(pluginStatus, actionType, running) {
  if (pluginStatus === "removed") return "Removed";
  if (pluginStatus === "disabled") return "Disabled";
  if (actionType === "already-running" || (running && actionType !== "leave-idle")) return "Running";
  if (actionType === "leave-idle") return "Left running while the game is closed";
  if (actionType === "start") return "Starting";
  if (actionType === "disabled") return "Disabled";
  if (actionType === "missing") return "Not installed";
  if (running) return "Running";
  return "Idle";
}

function checkerNeedsInstaller(pluginStatus, actionType, running, path) {
  if (pluginStatus === "disabled" || pluginStatus === "removed") return false;
  if (running) return false;
  return !path || actionType === "missing";
}

function renderStatus() {
  const root = document.getElementById("status");
  if (!state) {
    root.textContent = "Starting…";
    return;
  }
  const statusKey = JSON.stringify({
    presence: state.decision?.presence,
    actions: state.decision?.actions,
    paths: state.paths,
    plugins: (state.plugins || []).map((plugin) => [plugin.manifest.id, plugin.status]),
    downloads: state.downloads,
    notice: state.notice,
    platform: state.platform,
    version: state.version,
  });
  if (statusKey === statusRenderKey && root.childElementCount) return;
  statusRenderKey = statusKey;
  const presence = state.decision.presence;
  const lines = [];
  lines.push(`<div class="card"><strong>${escapeHtml(shownAppName())} ${escapeHtml(state.version || "")}</strong><p class="muted">Installed version</p></div>`);
  lines.push(`<div class="card"><strong>Games</strong><p>Path of Exile: ${presence.poe1 ? "running" : "not running"}</p><p>Path of Exile 2: ${presence.poe2 ? "running" : "not running"}</p>`);
  if (presence.clientProcessWithoutWindow) {
    lines.push(`<p class="muted">A Path of Exile program is open, but its window is not ready yet. The two games use the same program names, so this app waits for the window title.</p>`);
  }
  if (state.platform !== "win32") {
    lines.push(`<p class="bad">Game detection runs on Windows. This window is only a preview on this computer.</p>`);
  }
  lines.push(`</div>`);

  for (const game of ["poe1", "poe2"]) {
    const path = state.paths[game];
    const action = state.decision.actions.find((item) => item.game === game);
    const pluginId = game === "poe1" ? "awakened-poe-trade" : "exiled-exchange-2";
    const plugin = (state.plugins || []).find((item) => item.manifest.id === pluginId);
    const running = action?.type === "already-running" || action?.type === "leave-idle";
    const status = checkerStatusLabel(plugin?.status, action?.type, running);
    const pathText = path ? path : (running ? "Running. Install path is not recorded yet." : "Install path not found yet.");
    lines.push(`<div class="card"><strong>${checkerName(game)}</strong><p>${gameName(game)} checker: ${status}</p><p class="muted">${pathText}</p>`);
    if (checkerNeedsInstaller(plugin?.status, action?.type, running, path)) {
      lines.push(`<div class="row"><button data-download="${game}">Download official installer</button>`);
      if (state.downloads[game]) {
        lines.push(`<button class="primary" data-run="${game}">Run installer</button>`);
      }
      lines.push(`</div><p class="muted">The installer is downloaded from the project's GitHub releases. It runs only after you click Run installer.</p>`);
    }
    lines.push(`</div>`);
  }

  if (state.notice) lines.push(`<div class="card">${escapeHtml(state.notice)}</div>`);
  lines.push(`<div class="card muted">When a game closes, its checker is left open. That is safer than forcing it shut, and the checker can attach again when the game returns. The official checkers keep their own tray icons. ${escapeHtml(shownAppName())} cannot hide those icons without modifying the official apps.</div>`);
  root.innerHTML = lines.join("");
  root.querySelectorAll("[data-download]").forEach((button) => {
    button.addEventListener("click", async () => {
      button.disabled = true;
      try {
        await api.downloadChecker(button.dataset.download);
      } catch (error) {
        alert(error.message || String(error));
      }
    });
  });
  root.querySelectorAll("[data-run]").forEach((button) => {
    button.addEventListener("click", async () => {
      try {
        await api.runInstaller(button.dataset.run);
      } catch (error) {
        alert(error.message || String(error));
      }
    });
  });
}

function formatPrice(line, rates) {
  const currency = state?.settings?.displayCurrency || "ecd";
  const divine = line.divineValue ?? (line.primaryCurrency === "divine" ? line.primaryValue : null);
  if (divine == null || !Number.isFinite(divine)) {
    if (line.primaryValue != null) return { text: `${line.primaryValue} ${line.primaryCurrency || ""}`.trim(), tier: "plain" };
    return { text: "?", tier: "plain" };
  }
  return formatDisplay(
    { divine, exalted: line.exaltedValue, chaos: line.chaosValue },
    currency,
    rates,
  );
}

function variantText(variant) {
  const parts = [];
  if (variant.baseType) parts.push(variant.baseType);
  if (variant.variant) parts.push(variant.variant);
  if (variant.links != null) parts.push(`${variant.links}-link`);
  if (variant.gemLevel != null) parts.push(`level ${variant.gemLevel}`);
  if (variant.gemQuality != null) parts.push(`${variant.gemQuality}%`);
  if (variant.corrupted === true) parts.push("corrupted");
  if (variant.mapTier != null) parts.push(`tier ${variant.mapTier}`);
  return parts.join(" · ");
}

function renderPrices() {
  const root = document.getElementById("prices");
  if (!root.querySelector("#price-search")) mountPrices(root);
  updatePrices(root);
}

function mountPrices(root) {
  root.innerHTML = `
    <div class="card">
      <div class="row">
        <button data-game="poe1">Path of Exile</button>
        <button data-game="poe2">Path of Exile 2</button>
        <button class="primary" id="refresh-prices">Update from poe.ninja</button>
      </div>
      <p id="price-league"></p>
      <p id="price-updated"></p>
      <p class="muted">Prices come from poe.ninja and are saved on this computer. Variants stay on separate rows. The display currency is chosen in Options.</p>
      <p id="price-busy" hidden>Updating prices… A full update can take about a minute, because requests are spaced out.</p>
      <p class="bad" id="price-error" hidden></p>
      <p class="bad" id="price-book-errors" hidden></p>
      <div class="row">
        <input id="price-search" type="text" placeholder="Search" />
        <select id="price-category"><option value="">All categories</option></select>
      </div>
    </div>
    <div class="card">
      <table>
        <thead><tr><th></th><th>Item</th><th>Variant</th><th>Category</th><th>Price</th></tr></thead>
        <tbody id="price-rows"></tbody>
      </table>
      <p class="muted" id="price-count"></p>
    </div>
  `;
  root.querySelectorAll("[data-game]").forEach((button) => {
    button.addEventListener("click", () => {
      priceGame = button.dataset.game;
      priceCategory = "";
      renderPrices();
    });
  });
  root.querySelector("#refresh-prices").addEventListener("click", () => api.refreshPrices(priceGame));
  root.querySelector("#price-search").addEventListener("input", (event) => {
    priceQuery = event.target.value;
    updatePrices(root);
  });
  root.querySelector("#price-category").addEventListener("change", (event) => {
    priceCategory = event.target.value;
    updatePrices(root);
  });
}

function updatePrices(root) {
  const book = state?.prices?.[priceGame];
  const lines = book?.lines || [];
  const updated = book?.updatedAt ? new Date(book.updatedAt).toLocaleString() : "not updated yet";
  const categories = [...new Set(lines.map((line) => line.categoryLabel))].sort();
  const query = priceQuery.trim().toLowerCase();
  const rows = lines.filter((line) => {
    if (priceCategory && line.categoryLabel !== priceCategory) return false;
    if (!query) return true;
    return `${line.name} ${variantText(line.variant)}`.toLowerCase().includes(query);
  }).slice(0, 300);
  const currency = state?.settings?.displayCurrency || "ecd";
  const rowKey = JSON.stringify({
    priceGame,
    priceQuery,
    priceCategory,
    currency,
    revision: state?.priceRevision ?? 0,
    updated: book?.updatedAt ?? null,
    count: lines.length,
    busy: Boolean(state?.priceBusy),
    error: state?.priceError || "",
    bookErrors: book?.errors || [],
  });
  const rowsUnchanged = priceRenderKey === rowKey && root.querySelector("#price-rows")?.childElementCount === rows.length;

  root.querySelectorAll("[data-game]").forEach((button) => {
    button.classList.toggle("primary", button.dataset.game === priceGame);
  });
  root.querySelector("#price-league").textContent = `League: ${book?.league ? book.league.name : "unknown"}`;
  root.querySelector("#price-updated").textContent = `Last updated: ${updated}`;
  const busy = root.querySelector("#price-busy");
  busy.hidden = !state?.priceBusy;
  const error = root.querySelector("#price-error");
  error.hidden = !state?.priceError;
  error.textContent = state?.priceError || "";
  const bookErrors = root.querySelector("#price-book-errors");
  bookErrors.hidden = !book?.errors?.length;
  bookErrors.textContent = book?.errors?.length ? book.errors.join(" · ") : "";

  const search = root.querySelector("#price-search");
  if (document.activeElement !== search && search.value !== priceQuery) search.value = priceQuery;

  const category = root.querySelector("#price-category");
  const categoryKey = categories.join("\n");
  if (category.dataset.key !== categoryKey) {
    const selected = priceCategory;
    category.innerHTML = `<option value="">All categories</option>${categories.map((name) => `<option>${escapeHtml(name)}</option>`).join("")}`;
    category.dataset.key = categoryKey;
    category.value = selected;
  } else if (document.activeElement !== category && category.value !== priceCategory) {
    category.value = priceCategory;
  }

  if (rowsUnchanged) return;
  priceRenderKey = rowKey;

  // Currency rates depend on the whole table. Computing them once keeps a
  // PoE 1 switch from repeating that scan for every visible row.
  const rates = ratesFromLines(lines);
  root.querySelector("#price-rows").innerHTML = rows.map((line) => {
    const price = formatPrice(line, rates);
    return `<tr>
            <td>${line.iconUrl ? `<img class="icon" alt="" src="${escapeAttr(line.iconUrl)}" />` : ""}</td>
            <td>${escapeHtml(line.name)}</td>
            <td>${escapeHtml(variantText(line.variant) || "—")}</td>
            <td>${escapeHtml(line.categoryLabel)}</td>
            <td class="price tier-${escapeAttr(price.tier)}">${escapeHtml(price.text)}</td>
          </tr>`;
  }).join("");
  root.querySelector("#price-count").textContent = `Showing ${rows.length} rows. Search to narrow the list.`;
}

function leagueOptions(game, selected) {
  const leagues = state?.prices?.[game]?.leagues || [];
  const current = state?.prices?.[game]?.league;
  const options = [`<option value="">Current league${current ? ` (${escapeHtml(current.name)})` : ""}</option>`];
  for (const league of leagues) {
    const value = league.id;
    options.push(`<option value="${escapeAttr(value)}" ${value === selected ? "selected" : ""}>${escapeHtml(league.name)}</option>`);
  }
  if (selected && !leagues.some((league) => league.id === selected)) {
    options.push(`<option value="${escapeAttr(selected)}" selected>${escapeHtml(selected)}</option>`);
  }
  return options.join("");
}

function pluginStatusLabel(plugin) {
  if (plugin.status === "not-implemented") return "Not implemented yet";
  if (plugin.status === "enabled") return "On";
  if (plugin.status === "disabled") return "Off";
  if (plugin.status === "removed") return "Removed";
  if (plugin.status === "failed") return "Failed";
  return plugin.status;
}

function currentOptionsDraft() {
  if (optionsView.draft) return optionsView.draft;
  return draftFromSettings(state?.settings || {});
}

function markOptionsDirty() {
  const draft = readOptionsForm();
  const saved = draftFromSettings(state?.settings || {});
  optionsView = { dirty: !draftsEqual(draft, saved), mounted: true, draft };
  optionsMessage = "";
  optionsError = "";
}

function readOptionsForm() {
  const base = currentOptionsDraft();
  const value = (id, fallback) => document.getElementById(id)?.value ?? fallback;
  const checked = (id, fallback) => {
    const field = document.getElementById(id);
    return field ? Boolean(field.checked) : fallback;
  };
  return {
    ...base,
    checkerPathPoe1: value("path-poe1", base.checkerPathPoe1),
    checkerPathPoe2: value("path-poe2", base.checkerPathPoe2),
    startWithWindows: checked("start-windows", base.startWithWindows),
    hotkey: base.hotkey || state?.settings?.hotkey || DEFAULT_HOTKEY,
    altarsHotkey: base.altarsHotkey || "Ctrl+Shift+R",
    debugHotkey: base.debugHotkey || "Alt+W",
    debugShot: checked("debug-shot", base.debugShot),
    experimentalCapture: checked("experimental-capture", base.experimentalCapture),
    expeditionAutomatic: checked("runeshape-auto", base.runeshapeAutomatic) || checked("logbook-auto", base.logbookAutomatic),
    runeshapeAutomatic: checked("runeshape-auto", base.runeshapeAutomatic),
    logbookAutomatic: checked("logbook-auto", base.logbookAutomatic),
    altarsAutomatic: checked("altars-auto", base.altarsAutomatic),
    ninjaBaseUrl: value("ninja-url", base.ninjaBaseUrl),
    contact: value("contact", base.contact),
    priceRefreshHours: value("refresh-hours", base.priceRefreshHours),
    overlayTimeoutSeconds: value("overlay-timeout", base.overlayTimeoutSeconds),
    leaguePoe1: value("league-poe1", base.leaguePoe1),
    leaguePoe2: value("league-poe2", base.leaguePoe2),
    displayCurrency: value("display-currency", base.displayCurrency) || "ecd",
    gambleThresholdChaos: value("gamble-threshold", base.gambleThresholdChaos),
    gambleFloorChaos: value("gamble-floor", base.gambleFloorChaos),
    gamblesNeverBeatGuaranteed: checked("gambles-never", base.gamblesNeverBeatGuaranteed),
    recommendRules: base.recommendRules,
    gambleOrder: base.gambleOrder,
    rumours: readRumourTable(base.rumours),
  };
}

function readRumourTable(fallback) {
  const rows = [...document.querySelectorAll("[data-rumour-id]")];
  if (!rows.length) return fallback;
  const edits = rows.map((row) => ({
    id: row.dataset.rumourId,
    name: row.querySelector("[data-rumour-name]")?.value ?? "",
    description: row.querySelector("[data-rumour-desc]")?.value ?? "",
    rank: row.querySelector("[data-rumour-rank]")?.value ?? "B",
  }));
  return mergeRumourEdits(fallback || [], edits);
}

function renderPluginList() {
  const list = document.getElementById("plugin-list");
  if (!list) return;
  const plugins = state.plugins || [];
  const pluginKey = JSON.stringify({
    plugins: plugins.map((plugin) => [plugin.manifest.id, plugin.manifest.name, plugin.manifest.description, plugin.status, plugin.error, plugin.source]),
    catalog: state.catalog || [],
  });
  if (pluginKey === pluginRenderKey && list.childElementCount) return;
  pluginRenderKey = pluginKey;
  list.innerHTML = plugins.map((plugin) => `
          <div class="plugin-row">
            <div>
              <strong>${escapeHtml(plugin.manifest.name)}</strong>
              <p class="muted">${escapeHtml(plugin.manifest.description || "")}</p>
              <p>${escapeHtml(pluginStatusLabel(plugin))}${plugin.error ? ` · ${escapeHtml(plugin.error)}` : ""}</p>
            </div>
            <div class="row">
              ${plugin.status === "removed"
                ? `<button data-restore="${escapeAttr(plugin.manifest.id)}">${plugin.source === "catalog" ? "Install" : "Restore"}</button>`
                : `<button data-toggle="${escapeAttr(plugin.manifest.id)}" data-enabled="${plugin.status === "disabled" ? "1" : "0"}">${plugin.status === "disabled" ? "Enable" : "Disable"}</button>
                   <button data-remove="${escapeAttr(plugin.manifest.id)}">Remove</button>
                   ${catalogUpdateButton(plugin)}`}
            </div>
          </div>
        `).join("");
  bindPluginButtons(list);
}

function renderOptions(force = false) {
  const root = document.getElementById("options");
  const settings = state?.settings;
  if (!settings) return;
  optionsView = nextOptionsView(optionsView, draftFromSettings(settings));
  if (settings.experimentalCapture !== true) {
    const experimental = document.getElementById("experimental-capture");
    if (experimental) experimental.checked = false;
    if (optionsView.draft) optionsView.draft = { ...optionsView.draft, experimentalCapture: false };
  }
  if (!force && root.querySelector("#hotkey-card")) {
    if (!optionsView.dirty && !hotkeyRecording) {
      const draft = optionsView.draft || draftFromSettings(settings);
      syncLeagueSelect("league-poe1", "poe1", draft.leaguePoe1);
      syncLeagueSelect("league-poe2", "poe2", draft.leaguePoe2);
      syncOptionsForm(draft);
    }
    renderPluginList();
    const catalogNote = document.getElementById("catalog-note");
    if (catalogNote) catalogNote.textContent = state.catalogError ? `Plugin catalog: ${state.catalogError}. Installed plugins are still used.` : "";
    refreshHotkeyStatus();
    return;
  }
  const draft = optionsView.draft || draftFromSettings(settings);
  optionsView.mounted = true;
  root.innerHTML = `
    <div class="options-tabs">
      ${optionsTab("general", "General")}
      ${optionsTab("apt", "Awakened PoE Trade")}
      ${optionsTab("ee2", "Exiled Exchange 2")}
      ${optionsTab("expedition", "Z Trade Expedition")}
      ${optionsTab("altars", "Z Trade Altars (Beta)")}
      ${optionsTab("plugins", "Plugins")}
    </div>
    <div id="hotkey-card">${optionsPaneHtml(draft)}</div>
    <div class="row"><button class="primary" id="save-settings">Save options</button><button type="button" id="cancel-settings">Cancel</button><span id="save-status" class="${optionsError ? "bad" : "good"}">${escapeHtml(optionsError || optionsMessage)}</span></div>
  `;
  renderPluginList();
  bindOptionsPane(root);
}

function optionsTab(id, label) {
  return `<button type="button" data-options-pane="${id}" class="${optionsPane === id ? "active" : ""}">${label}</button>`;
}

function optionsPaneHtml(draft) {
  if (optionsPane === "general") {
    return `
      <div class="card">
        <strong>General</strong>
        <label for="league-poe1">Path of Exile league</label>
        <select id="league-poe1">${leagueOptions("poe1", draft.leaguePoe1)}</select>
        <label for="league-poe2">Path of Exile 2 league</label>
        <select id="league-poe2">${leagueOptions("poe2", draft.leaguePoe2)}</select>
        <label for="display-currency">Currency used to display prices</label>
        <div class="row">
          <select id="display-currency">
            <option value="ecd" ${draft.displayCurrency === "ecd" ? "selected" : ""}>Exalted + Chaos + Divine</option>
            <option value="cd" ${draft.displayCurrency === "cd" ? "selected" : ""}>Chaos + Divine</option>
            <option value="auto" ${draft.displayCurrency === "auto" ? "selected" : ""}>Auto</option>
            <option value="divine" ${draft.displayCurrency === "divine" ? "selected" : ""}>Divine</option>
            <option value="exalted" ${draft.displayCurrency === "exalted" ? "selected" : ""}>Exalted</option>
            <option value="chaos" ${draft.displayCurrency === "chaos" ? "selected" : ""}>Chaos</option>
          </select>
          <span id="currency-status" class="good">${escapeHtml(currencyMessage)}</span>
        </div>
        <label for="refresh-hours">Refresh prices after (hours)</label>
        <input id="refresh-hours" type="text" value="${escapeAttr(draft.priceRefreshHours)}" />
        <label for="ninja-url">poe.ninja address</label>
        <input id="ninja-url" type="text" value="${escapeAttr(draft.ninjaBaseUrl)}" />
        <label for="contact">Contact name or email for poe.ninja</label>
        <input id="contact" type="text" value="${escapeAttr(draft.contact)}" />
        <label><input id="start-windows" type="checkbox" ${draft.startWithWindows ? "checked" : ""} /> Start with Windows</label>
        <label class="switch"><input id="experimental-capture" type="checkbox" ${draft.experimentalCapture ? "checked" : ""} /> Experimental version</label>
        <p class="muted">Experimental version is off by default. Leave it off to use the safe PrintWindow capture. Turn it on only to try the capture helper. If the helper fails, ${escapeHtml(shownAppName())} switches back to the safe version.</p>
        <label for="overlay-timeout">Seconds to keep reward prices on screen</label>
        <input id="overlay-timeout" type="text" value="${escapeAttr(draft.overlayTimeoutSeconds)}" />
        <strong>State shot / debugging</strong>
        <label class="switch"><input id="debug-shot" type="checkbox" ${draft.debugShot ? "checked" : ""} /> Enabled</label>
        <label>Debug hotkey</label>
        <div class="row">
          <button type="button" id="debug-hotkey-recorder" class="hotkey-recorder">${escapeHtml(hotkeyRecording && hotkeyTarget === "debugHotkey" ? "Press a key…" : draft.debugHotkey)}</button>
          <button type="button" id="debug-hotkey-reset">Reset to default</button>
          <button type="button" id="open-debug">Open debugging folder</button>
        </div>
        <p class="muted">State shots are off by default. When Enabled is on, ${escapeHtml(draft.debugHotkey || "Alt+W")} saves the last triggered scans already held in memory. It does not take a new capture unless that buffer is empty. Nothing is written before the keypress, and nothing is sent to the game.</p>
        <div class="row">
          <button type="button" id="record-debug">Record 5 minutes</button>
          <span class="muted">${state && state.debugRecording ? "Recording is active and will stop by itself." : "Deep debug is off."}</span>
        </div>
      </div>`;
  }
  if (optionsPane === "apt") {
    return `<div class="card"><strong>Awakened PoE Trade</strong><p>Settings for Awakened PoE Trade are managed inside the app. Open it from the tray menu.</p>
      <label>Awakened PoE Trade program</label>
      <div class="row"><input id="path-poe1" type="text" value="${escapeAttr(draft.checkerPathPoe1)}" /><button data-browse="poe1">Browse</button></div></div>`;
  }
  if (optionsPane === "ee2") {
    return `<div class="card"><strong>Exiled Exchange 2</strong><p>Settings for Exiled Exchange 2 are managed inside the app. Open it from the tray menu.</p>
      <label>Exiled Exchange 2 program</label>
      <div class="row"><input id="path-poe2" type="text" value="${escapeAttr(draft.checkerPathPoe2)}" /><button data-browse="poe2">Browse</button></div></div>`;
  }
  if (optionsPane === "altars") {
    return `<div class="card"><strong>Z Trade Altars (Beta)</strong>
      <p class="muted">Beta. Reads the Ritual Favours window and shows cached prices. It can be turned off without changing Expedition.</p>
      <label>Scan hotkey</label>
      <div class="row">
        <button type="button" id="altars-hotkey-recorder" class="hotkey-recorder">${escapeHtml(hotkeyRecording && hotkeyTarget === "altarsHotkey" ? "Press a key…" : draft.altarsHotkey)}</button>
        <button type="button" id="altars-hotkey-reset">Reset to default</button>
      </div>
      <label class="switch"><input id="altars-auto" type="checkbox" ${draft.altarsAutomatic ? "checked" : ""} /> Automatic mode</label>
      <p class="muted">Automatic mode watches only while Path of Exile 2 is focused. The hotkey still works. Plugins may share one key; the screen router then sends the capture to the matching plugin.</p>
      <p id="hotkey-status" class="${hotkeyStatusError ? "bad" : "good"}">${escapeHtml(hotkeyStatusError || hotkeyMessage || state.hotkeyError || "")}</p>
    </div>`;
  }
  if (optionsPane === "plugins") {
    return `<div class="card"><strong>Plugins</strong>
      <p class="muted">Each plugin can be turned off or removed without changing the others. Removing Awakened PoE Trade or Exiled Exchange 2 only stops ${escapeHtml(shownAppName())} from managing that official app. It does not uninstall it.</p>
      <div id="plugin-list"></div>
      <div class="row"><button id="open-plugins">Open plugins folder</button></div>
      <p class="muted">User plugins are loaded from ${escapeHtml(state.pluginsDir || "the plugins folder")}.</p>
      <p class="muted" id="catalog-note">${state.catalogError ? `Plugin catalog: ${escapeHtml(state.catalogError)}. Installed plugins are still used.` : ""}</p>
      <div class="row"><button id="check-updates">Check for updates</button></div>
    </div>`;
  }
  return expeditionPaneHtml(draft);
}

function expeditionPaneHtml(draft) {
  const rules = draft.recommendRules || defaultRecommendSettings().rules;
  const rumours = rumourEditorOpen ? (draft.rumours || DEFAULT_RUMOURS) : (draft.rumours || DEFAULT_RUMOURS).slice(0, 4);
  return `
    <div class="card">
      <strong>Scan hotkey</strong>
      <div class="row">
        <button type="button" id="hotkey-recorder" class="hotkey-recorder">${escapeHtml(hotkeyRecording && hotkeyTarget === "hotkey" ? "Press a key…" : draft.hotkey)}</button>
        <button type="button" id="hotkey-reset">Reset to default</button>
        <span class="muted">Click to record a new key</span>
      </div>
      <label class="switch"><input id="runeshape-auto" type="checkbox" ${draft.runeshapeAutomatic ? "checked" : ""} /> Automatic: Runeshape rewards</label>
      <label class="switch"><input id="logbook-auto" type="checkbox" ${draft.logbookAutomatic ? "checked" : ""} /> Automatic: Uncharted Waters</label>
      <div class="row"><button type="button" id="recalibrate">Recalibrate</button><span class="muted">Forget the saved panel, grid, and tooltip regions and detect them again.</span></div>
      <p class="muted">Default hotkey is Ctrl+Shift+Q. The hotkey is active only while a game window is focused. Both automatic checks are on by default.</p>
      <p id="hotkey-status" class="${hotkeyStatusError ? "bad" : "good"}">${escapeHtml(hotkeyStatusError || hotkeyMessage || state.hotkeyError || "")}</p>
    </div>
    <div class="card">
      <div class="row"><strong>Recommendation</strong><span class="muted">The highest matching row wins. Drag or use the arrows to change priority.</span><button type="button" id="reset-recommend">Reset to defaults</button></div>
      <table class="recommend-table"><thead><tr><th></th><th>Reward</th><th>Estimated value</th><th></th></tr></thead><tbody>
        ${rules.map((rule, index) => `<tr draggable="true" data-rule-id="${escapeAttr(rule.id)}">
          <td class="drag-handle">⋮⋮</td>
          <td>${escapeHtml(rule.name)}${rule.kind === "value" ? " · by estimated value" : ""}</td>
          <td>${rule.kind === "guaranteed-rest" ? "poe.ninja price" : rule.estimatedChaos != null ? `${escapeHtml(String(rule.estimatedChaos))} chaos` : "By position"}</td>
          <td class="row">
            <button type="button" data-rule-up="${index}">↑</button>
            <button type="button" data-rule-down="${index}">↓</button>
            ${rule.kind === "guaranteed-rest" ? "" : `<button type="button" data-rule-remove="${index}">×</button>`}
          </td>
        </tr>`).join("")}
      </tbody></table>
      <div class="row"><button type="button" id="add-item">+ Add item</button></div>
      <p class="muted">An estimated value places the item automatically by its value. Leave Estimated value empty to use the row's position.</p>
      ${addItemOpen ? addItemHtml(rules) : ""}
    </div>
    <div class="card">
      <strong>Gamble-only order</strong>
      <p class="muted">Used when the screen only offers gambles.</p>
      <table class="recommend-table"><tbody>
        ${(draft.gambleOrder || []).map((entry, index) => `<tr>
          <td>${index + 1}</td><td>${escapeHtml(entry.name)}</td>
          <td class="row"><button type="button" data-gamble-up="${index}">↑</button><button type="button" data-gamble-down="${index}">↓</button></td>
        </tr>`).join("")}
      </tbody></table>
      <label for="gamble-threshold">5x Random Currency wins when all guaranteed rows are below</label>
      <div class="row"><input id="gamble-threshold" type="text" value="${escapeAttr(draft.gambleThresholdChaos)}" /><span>chaos</span></div>
      <label for="gamble-floor">Any gamble wins when all guaranteed rows are below</label>
      <div class="row"><input id="gamble-floor" type="text" value="${escapeAttr(draft.gambleFloorChaos)}" /><span>chaos</span></div>
      <label class="switch"><input id="gambles-never" type="checkbox" ${draft.gamblesNeverBeatGuaranteed ? "checked" : ""} /> Gambles never beat guaranteed rows</label>
    </div>
    <div class="card">
      <div class="row"><strong>Logbook rumours</strong><span class="muted">Information only · Ranks: ConquestCapped</span></div>
      <table class="rumour-table"><thead><tr><th>Rumour</th><th>Description</th><th>Rank</th></tr></thead><tbody>
        ${rumours.map((entry) => `<tr data-rumour-id="${escapeAttr(entry.id)}">
          <td><input data-rumour-name type="text" value="${escapeAttr(entry.name)}" /></td>
          <td><input data-rumour-desc type="text" value="${escapeAttr(entry.description)}" /></td>
          <td><select data-rumour-rank>${["S", "A", "B", "C", "D"].map((rank) => `<option ${rank === entry.rank ? "selected" : ""}>${rank}</option>`).join("")}</select></td>
        </tr>`).join("")}
      </tbody></table>
      <button type="button" id="edit-rumours">${rumourEditorOpen ? "Show fewer rumours" : "Edit Logbook rumours…"}</button>
    </div>`;
}

function addItemHtml(rules) {
  const lines = state?.prices?.poe2?.lines || [];
  const query = addItemQuery.trim().toLowerCase();
  const matches = lines.filter((line) => !query || String(line.name).toLowerCase().includes(query)).slice(0, 8);
  const positions = [];
  for (let i = 0; i < rules.length; i++) {
    const before = rules[i];
    const after = rules[i - 1];
    if (i === 0) positions.push(`<option value="">Place before ${escapeHtml(before.name)}</option>`);
    else positions.push(`<option value="${escapeAttr(after.id)}">Position between ${escapeHtml(after.name)} and ${escapeHtml(before.name)}</option>`);
  }
  return `<div class="add-panel" id="add-panel">
    <label for="add-query">From downloaded poe.ninja data</label>
    <input id="add-query" type="text" value="${escapeAttr(addItemQuery)}" />
    <div>${matches.map((line) => `<button type="button" data-pick-item="${escapeAttr(line.name)}">${escapeHtml(line.name)} · ${line.chaosValue == null ? "no price" : `${line.chaosValue} chaos`}</button>`).join("") || "<p class='muted'>No matching downloaded price.</p>"}</div>
    <label><input type="radio" name="add-mode" value="between" checked /> Choose position</label>
    <label><input type="radio" name="add-mode" value="value" /> Place by estimated value</label>
    <label for="add-position">Position</label>
    <select id="add-position">${positions.join("")}</select>
    <div class="row"><button type="button" id="add-cancel">Cancel</button><button type="button" class="primary" id="add-confirm">Add</button></div>
  </div>`;
}

function bindOptionsPane(root) {
  root.querySelectorAll("[data-options-pane]").forEach((button) => {
    button.addEventListener("click", () => {
      optionsView = { dirty: optionsView.dirty, mounted: true, draft: readOptionsForm() };
      optionsPane = button.dataset.optionsPane;
      renderOptions(true);
    });
  });
  root.querySelectorAll("input, select").forEach((field) => {
    if (field.id === "display-currency") {
      field.addEventListener("change", () => { void saveDisplayCurrency(); });
      return;
    }
    if (field.id === "add-query") {
      field.addEventListener("input", () => {
        addItemQuery = field.value;
        optionsView = { dirty: true, mounted: true, draft: readOptionsForm() };
        renderOptions(true);
      });
      return;
    }
    field.addEventListener("input", markOptionsDirty);
    field.addEventListener("change", markOptionsDirty);
  });
  root.querySelectorAll("[data-browse]").forEach((button) => {
    button.addEventListener("click", async () => {
      const chosen = await api.browseChecker(button.dataset.browse);
      if (!chosen) return;
      document.getElementById(button.dataset.browse === "poe1" ? "path-poe1" : "path-poe2").value = chosen;
      markOptionsDirty();
    });
  });
  root.querySelector("#hotkey-recorder")?.addEventListener("click", () => startHotkeyRecording("hotkey"));
  root.querySelector("#hotkey-reset")?.addEventListener("click", () => { void applyHotkey(DEFAULT_HOTKEY, "hotkey"); });
  root.querySelector("#altars-hotkey-recorder")?.addEventListener("click", () => startHotkeyRecording("altarsHotkey"));
  root.querySelector("#altars-hotkey-reset")?.addEventListener("click", () => { void applyHotkey("Ctrl+Shift+R", "altarsHotkey"); });
  root.querySelector("#debug-hotkey-recorder")?.addEventListener("click", () => startHotkeyRecording("debugHotkey"));
  root.querySelector("#debug-hotkey-reset")?.addEventListener("click", () => { void applyHotkey("Alt+W", "debugHotkey"); });
  root.querySelector("#save-settings")?.addEventListener("click", () => { void saveOptions(); });
  root.querySelector("#cancel-settings")?.addEventListener("click", () => {
    optionsView = { dirty: false, mounted: true, draft: draftFromSettings(state.settings) };
    optionsMessage = "";
    optionsError = "";
    renderOptions(true);
  });
  root.querySelector("#open-plugins")?.addEventListener("click", () => api.openPluginsFolder());
  root.querySelector("#check-updates")?.addEventListener("click", () => api.checkForUpdates());
  root.querySelector("#open-debug")?.addEventListener("click", () => api.openDebuggingFolder());
  root.querySelector("#record-debug")?.addEventListener("click", () => api.recordDebug());
  root.querySelector("#recalibrate")?.addEventListener("click", () => api.recalibrate());
  root.querySelector("#reset-recommend")?.addEventListener("click", () => {
    const defaults = defaultRecommendSettings();
    const draft = readOptionsForm();
    draft.recommendRules = defaults.rules;
    draft.gambleOrder = defaults.gambleOrder;
    draft.gambleThresholdChaos = String(defaults.gambleThresholdChaos);
    draft.gambleFloorChaos = String(defaults.gambleFloorChaos);
    draft.gamblesNeverBeatGuaranteed = true;
    optionsView = { dirty: true, mounted: true, draft };
    renderOptions(true);
  });
  root.querySelector("#add-item")?.addEventListener("click", () => {
    addItemOpen = true;
    renderOptions(true);
  });
  root.querySelector("#add-cancel")?.addEventListener("click", () => {
    addItemOpen = false;
    renderOptions(true);
  });
  root.querySelector("#edit-rumours")?.addEventListener("click", () => {
    optionsView = { dirty: optionsView.dirty, mounted: true, draft: readOptionsForm() };
    rumourEditorOpen = !rumourEditorOpen;
    renderOptions(true);
  });
  let picked = "";
  root.querySelectorAll("[data-pick-item]").forEach((button) => {
    button.addEventListener("click", () => { picked = button.dataset.pickItem; });
  });
  root.querySelector("#add-confirm")?.addEventListener("click", () => {
    if (!picked) return;
    const draft = readOptionsForm();
    const mode = root.querySelector("input[name='add-mode']:checked")?.value || "between";
    const line = (state?.prices?.poe2?.lines || []).find((item) => item.name === picked);
    const rule = { id: `added-${Date.now()}`, name: picked, kind: mode === "value" ? "value" : "fixed", estimatedChaos: line?.chaosValue ?? null };
    const afterId = document.getElementById("add-position")?.value || null;
    draft.recommendRules = insertRecommendRule(draft.recommendRules, rule, mode === "value" ? { mode: "value" } : { mode: "between", afterId });
    addItemOpen = false;
    optionsView = { dirty: true, mounted: true, draft };
    renderOptions(true);
  });
  bindRuleButtons(root);
}

function bindPluginButtons(root) {
  root.querySelectorAll("[data-toggle]").forEach((button) => {
    button.addEventListener("click", async () => {
      await api.setPluginEnabled(button.dataset.toggle, button.dataset.enabled === "1");
    });
  });
  root.querySelectorAll("[data-remove]").forEach((button) => {
    button.addEventListener("click", async () => {
      await api.removePlugin(button.dataset.remove);
    });
  });
  root.querySelectorAll("[data-restore]").forEach((button) => {
    button.addEventListener("click", async () => {
      await api.restorePlugin(button.dataset.restore);
    });
  });
  root.querySelectorAll("[data-install]").forEach((button) => {
    button.addEventListener("click", async () => {
      await api.installPlugin(button.dataset.install);
    });
  });
}

function syncLeagueSelect(id, game, selected) {
  const field = document.getElementById(id);
  if (!field || document.activeElement === field) return;
  const html = leagueOptions(game, selected);
  if (field.dataset.key !== html) {
    field.innerHTML = html;
    field.dataset.key = html;
  }
  if (field.value !== selected) field.value = selected;
}

function syncOptionsForm(draft) {
  setFieldValue("path-poe1", draft.checkerPathPoe1);
  setFieldValue("path-poe2", draft.checkerPathPoe2);
  setFieldValue("ninja-url", draft.ninjaBaseUrl);
  setFieldValue("contact", draft.contact);
  setFieldValue("refresh-hours", draft.priceRefreshHours);
  setFieldValue("overlay-timeout", draft.overlayTimeoutSeconds);
  setFieldValue("league-poe1", draft.leaguePoe1);
  setFieldValue("league-poe2", draft.leaguePoe2);
  setFieldValue("display-currency", draft.displayCurrency);
  setFieldValue("gamble-threshold", draft.gambleThresholdChaos);
  setFieldValue("gamble-floor", draft.gambleFloorChaos);
  const start = document.getElementById("start-windows");
  if (start && document.activeElement !== start) start.checked = Boolean(draft.startWithWindows);
  const experimental = document.getElementById("experimental-capture");
  if (experimental && document.activeElement !== experimental) experimental.checked = draft.experimentalCapture === true;
  const recorder = document.getElementById("hotkey-recorder");
  if (recorder && !hotkeyRecording) recorder.textContent = draft.hotkey;
}

function bindRuleButtons(root) {
  const move = (list, index, delta) => {
    const next = index + delta;
    if (next < 0 || next >= list.length) return list;
    const copy = list.map((item) => ({ ...item }));
    const [row] = copy.splice(index, 1);
    copy.splice(next, 0, row);
    return copy;
  };
  root.querySelectorAll("[data-rule-up]").forEach((button) => {
    button.addEventListener("click", () => {
      const draft = readOptionsForm();
      draft.recommendRules = move(draft.recommendRules, Number(button.dataset.ruleUp), -1);
      optionsView = { dirty: true, mounted: true, draft };
      renderOptions(true);
    });
  });
  root.querySelectorAll("[data-rule-down]").forEach((button) => {
    button.addEventListener("click", () => {
      const draft = readOptionsForm();
      draft.recommendRules = move(draft.recommendRules, Number(button.dataset.ruleDown), 1);
      optionsView = { dirty: true, mounted: true, draft };
      renderOptions(true);
    });
  });
  root.querySelectorAll("[data-rule-remove]").forEach((button) => {
    button.addEventListener("click", () => {
      const draft = readOptionsForm();
      draft.recommendRules = draft.recommendRules.filter((_, index) => index !== Number(button.dataset.ruleRemove));
      optionsView = { dirty: true, mounted: true, draft };
      renderOptions(true);
    });
  });
  root.querySelectorAll("[data-gamble-up]").forEach((button) => {
    button.addEventListener("click", () => {
      const draft = readOptionsForm();
      draft.gambleOrder = move(draft.gambleOrder, Number(button.dataset.gambleUp), -1);
      optionsView = { dirty: true, mounted: true, draft };
      renderOptions(true);
    });
  });
  root.querySelectorAll("[data-gamble-down]").forEach((button) => {
    button.addEventListener("click", () => {
      const draft = readOptionsForm();
      draft.gambleOrder = move(draft.gambleOrder, Number(button.dataset.gambleDown), 1);
      optionsView = { dirty: true, mounted: true, draft };
      renderOptions(true);
    });
  });
  let dragId = "";
  root.querySelectorAll("[data-rule-id]").forEach((row) => {
    row.addEventListener("dragstart", () => { dragId = row.dataset.ruleId; });
    row.addEventListener("dragover", (event) => event.preventDefault());
    row.addEventListener("drop", () => {
      const draft = readOptionsForm();
      const from = draft.recommendRules.findIndex((rule) => rule.id === dragId);
      const to = draft.recommendRules.findIndex((rule) => rule.id === row.dataset.ruleId);
      if (from < 0 || to < 0 || from === to) return;
      const copy = draft.recommendRules.map((rule) => ({ ...rule }));
      const [moved] = copy.splice(from, 1);
      copy.splice(to, 0, moved);
      draft.recommendRules = copy;
      optionsView = { dirty: true, mounted: true, draft };
      renderOptions(true);
    });
  });
}

function setFieldValue(id, value) {
  const field = document.getElementById(id);
  if (!field || document.activeElement === field) return;
  if (field.value !== String(value ?? "")) field.value = String(value ?? "");
}

function refreshHotkeyStatus() {
  if (hotkeyRecording) return;
  const status = document.getElementById("hotkey-status");
  if (!status) return;
  const text = hotkeyStatusError || hotkeyMessage || state?.hotkeyError || "";
  status.className = hotkeyStatusError || state?.hotkeyError ? "bad" : "good";
  status.textContent = text;
}

function startHotkeyRecording(target = "hotkey") {
  hotkeyTarget = target;
  hotkeyRecording = true;
  hotkeyStatusError = "";
  hotkeyMessage = "Press the new hotkey. Escape cancels.";
  const button = document.getElementById(hotkeyTarget === "altarsHotkey" ? "altars-hotkey-recorder" : hotkeyTarget === "debugHotkey" ? "debug-hotkey-recorder" : "hotkey-recorder");
  if (button) button.textContent = "Press a key…";
  const status = document.getElementById("hotkey-status");
  if (status) {
    status.className = "muted";
    status.textContent = hotkeyMessage;
  }
}

function stopHotkeyRecording() {
  hotkeyRecording = false;
  const draft = currentOptionsDraft();
  const button = document.getElementById(hotkeyTarget === "altarsHotkey" ? "altars-hotkey-recorder" : hotkeyTarget === "debugHotkey" ? "debug-hotkey-recorder" : "hotkey-recorder");
  if (button) button.textContent = draft[hotkeyTarget] || draft.hotkey;
}

async function applyHotkey(hotkey, target = hotkeyTarget) {
  const result = await api.saveSettings({ [target]: hotkey });
  if (!result?.ok) {
    hotkeyStatusError = result?.error || "The hotkey could not be saved.";
    hotkeyMessage = "";
    renderOptions(true);
    return;
  }
  const saved = draftFromSettings(result.settings);
  const draft = { ...readOptionsForm(), [target]: result.settings[target] };
  optionsView = { dirty: !draftsEqual(draft, saved), mounted: true, draft };
  hotkeyStatusError = result.hotkeyError || "";
  hotkeyMessage = hotkeyStatusError ? "" : "Saved";
  renderOptions(true);
}

async function saveDisplayCurrency() {
  const currency = document.getElementById("display-currency")?.value || "ecd";
  const status = document.getElementById("currency-status");
  const result = await api.saveSettings({ displayCurrency: currency });
  if (!result?.ok) {
    currencyMessage = "";
    if (status) {
      status.className = "bad";
      status.textContent = result?.error || "The display currency could not be saved.";
    }
    return;
  }
  if (state) state.settings = result.settings;
  const form = readOptionsForm();
  form.displayCurrency = result.settings.displayCurrency;
  const saved = draftFromSettings(result.settings);
  optionsView = { dirty: !draftsEqual(form, saved), mounted: true, draft: form };
  currencyMessage = "Saved";
  if (status) {
    status.className = "good";
    status.textContent = currencyMessage;
  }
  priceRenderKey = "";
}

async function saveOptions() {
  const draft = readOptionsForm();
  const result = await api.saveSettings({
    checkerPathPoe1: draft.checkerPathPoe1,
    checkerPathPoe2: draft.checkerPathPoe2,
    startWithWindows: draft.startWithWindows,
    hotkey: draft.hotkey,
    altarsHotkey: draft.altarsHotkey,
    debugHotkey: draft.debugHotkey,
    debugShot: draft.debugShot,
    experimentalCapture: draft.experimentalCapture,
    expeditionAutomatic: draft.runeshapeAutomatic || draft.logbookAutomatic,
    runeshapeAutomatic: draft.runeshapeAutomatic,
    logbookAutomatic: draft.logbookAutomatic,
    altarsAutomatic: draft.altarsAutomatic,
    recommendRules: draft.recommendRules,
    gambleOrder: draft.gambleOrder,
    gambleThresholdChaos: Number(draft.gambleThresholdChaos),
    gambleFloorChaos: Number(draft.gambleFloorChaos),
    gamblesNeverBeatGuaranteed: draft.gamblesNeverBeatGuaranteed,
    rumours: draft.rumours,
    ninjaBaseUrl: draft.ninjaBaseUrl,
    contact: draft.contact,
    priceRefreshHours: Number(draft.priceRefreshHours),
    overlayTimeoutSeconds: Number(draft.overlayTimeoutSeconds),
    leaguePoe1: draft.leaguePoe1,
    leaguePoe2: draft.leaguePoe2,
    displayCurrency: draft.displayCurrency,
  });
  if (!result?.ok) {
    optionsError = result?.error || "Options could not be saved.";
    optionsMessage = "";
    optionsView = { dirty: true, mounted: true, draft };
    renderOptions(true);
    return;
  }
  optionsView = { dirty: false, mounted: true, draft: draftFromSettings(result.settings) };
  optionsError = result.hotkeyError || "";
  optionsMessage = optionsError ? "" : "Saved";
  if (result.hotkeyError) {
    hotkeyStatusError = result.hotkeyError;
    hotkeyMessage = "";
  }
  renderOptions(true);
}

function catalogUpdateButton(plugin) {
  const entry = (state.catalog || []).find((item) => item.id === plugin.manifest.id);
  if (!entry?.updateAvailable) return "";
  return `<button data-install="${escapeAttr(plugin.manifest.id)}">Update to ${escapeHtml(entry.availableVersion)}</button>`;
}

function renderLater() {
  const root = document.getElementById("later");
  root.innerHTML = `
    <div class="card">
      <strong>Z Trade</strong>
      <p>Expedition reads the Path of Exile 2 Runeshape Combinations panel after one hotkey press and draws prices from the saved poe.ninja table. Altars reads the Ritual Favours window the same way. One hotkey press captures the game once and prices whichever of those panels is open.</p>
      <p>You can also test a screenshot file here.</p>
      <button id="pick-image">Test an image file</button>
      <pre id="recognize-result" class="muted"></pre>
    </div>
  `;
  root.querySelector("#pick-image").addEventListener("click", async () => {
    const result = await api.recognizeFile();
    root.querySelector("#recognize-result").textContent = result ? JSON.stringify(result, null, 2) : "";
  });
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}
function escapeAttr(value) {
  return escapeHtml(value);
}

function render() {
  renderStatus();
  renderPrices();
  renderOptions();
  if (!document.getElementById("later").dataset.ready) {
    renderLater();
    document.getElementById("later").dataset.ready = "1";
  }
}

document.addEventListener("keydown", (event) => {
  if (!hotkeyRecording) return;
  if (event.repeat) return;
  event.preventDefault();
  event.stopPropagation();
  const result = hotkeyFromStroke({
    code: event.code,
    ctrlKey: event.ctrlKey,
    shiftKey: event.shiftKey,
    altKey: event.altKey,
    metaKey: event.metaKey,
  });
  if (result.pending) return;
  if (result.cancel) {
    stopHotkeyRecording();
    hotkeyMessage = "";
    hotkeyStatusError = "";
    const status = document.getElementById("hotkey-status");
    if (status) status.textContent = "";
    return;
  }
  if (!result.ok || !result.hotkey) {
    hotkeyStatusError = result.error || "That key cannot be used as the scan hotkey.";
    hotkeyMessage = "";
    const status = document.getElementById("hotkey-status");
    if (status) {
      status.className = "bad";
      status.textContent = hotkeyStatusError;
    }
    return;
  }
  stopHotkeyRecording();
  void applyHotkey(result.hotkey, hotkeyTarget);
}, true);

api.getState().then((next) => {
  state = next;
  applyAppName();
  render();
});
api.onState((next) => {
  const prices = next.prices ?? state?.prices ?? null;
  const priceRevision = next.priceRevision ?? state?.priceRevision ?? 0;
  state = { ...next, prices, priceRevision };
  applyAppName();
  renderStatus();
  if (document.getElementById("prices").classList.contains("active")) renderPrices();
  if (document.getElementById("options").classList.contains("active")) renderOptions();
});
api.onPrices((payload) => {
  if (!state) return;
  state = {
    ...state,
    prices: payload.prices,
    priceRevision: payload.priceRevision,
    priceError: payload.priceError,
    priceBusy: payload.priceBusy,
  };
  if (document.getElementById("prices").classList.contains("active")) renderPrices();
  if (document.getElementById("options").classList.contains("active")) renderOptions();
});
api.onTab((tab) => {
  showTab(tab === "settings" ? "options" : tab);
  render();
});
