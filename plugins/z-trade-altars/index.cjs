/**
 * Z Trade Altars (Beta).
 * Prices the Ritual Favours window. The host router sends this plugin only the
 * capture that matches Ritual, so Expedition is not slowed by a Favours search.
 */

module.exports = {
  async activate(host) {
    host.hotkeys.onScanHotkey(() => runAltars(host));
  },
  deactivate() {},
};

async function runAltars(host) {
  const route = host.scan.route ? host.scan.route() : null;
  if (route && route !== "altars" && route !== "unknown") return;
  if (host.games.focused() !== "poe2") return;
  const prices = host.prices.lines("poe2");
  if (!prices.length) {
    host.notice("Prices are not loaded yet.");
    host.overlay.showStatus("Prices are not loaded yet.");
    return;
  }
  const capture = await host.capture.captureFocusedGame();
  if (!route && host.scan.ritualPresent && !(await host.scan.ritualPresent(capture.path))) return;
  const settings = host.settings.get();
  const scan = await host.scan.runRitual(capture.path, prices, settings.displayCurrency || "ecd");
  host.overlay.showScan(capture, scan);
  if (scan && scan.found) {
    const count = Array.isArray(scan.badges)
      ? scan.badges.filter((badge) => badge && !badge.label && badge.priceText !== "?").length
      : 0;
    host.notice(`Read ${count} priced rewards from the Ritual Favours window.`);
  } else {
    host.notice((scan && scan.status) || "Ritual Favours window not found");
  }
}
