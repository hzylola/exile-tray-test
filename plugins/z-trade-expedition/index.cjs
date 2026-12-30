/**
 * Z Trade Expedition.
 * The host captures the Path of Exile 2 window once, classifies it, and this
 * plugin reads Runeshape Combinations or Uncharted Waters rumours.
 */

module.exports = {
  async activate(host) {
    host.hotkeys.onScanHotkey(() => runExpedition(host));
  },
  deactivate() {},
};

async function runExpedition(host) {
  const route = host.scan.route ? host.scan.route() : null;
  if (route && route !== "expedition" && route !== "logbook" && route !== "unknown") return;
  if (host.games.focused() !== "poe2") {
    host.notice("Runeshape prices are for Path of Exile 2.");
    host.overlay.showStatus("Runeshape prices are for Path of Exile 2.");
    return;
  }
  const capture = await host.capture.captureFocusedGame();
  if (route === "logbook" && host.scan.runLogbook) {
    const scan = await host.scan.runLogbook(capture.path);
    host.overlay.showScan(capture, scan);
    host.notice(scan && scan.found ? `Read ${scan.badges.length} island rumours.` : ((scan && scan.status) || "Uncharted Waters tooltip not found"));
    return;
  }
  const prices = host.prices.lines("poe2");
  if (!prices.length) {
    host.notice("Prices are not loaded yet.");
    host.overlay.showStatus("Prices are not loaded yet.");
    return;
  }
  const settings = host.settings.get();
  const scan = await host.scan.run(capture.path, prices, settings.displayCurrency || "ecd");
  host.overlay.showScan(capture, scan);
  if (scan && scan.found) {
    const count = Array.isArray(scan.badges) ? scan.badges.filter((badge) => badge && !badge.label && badge.priceText !== "?").length : 0;
    host.notice(`Read ${count} priced rewards from the Runeshape panel.`);
  } else {
    host.notice((scan && scan.status) || "Runeshape panel not found");
  }
}
