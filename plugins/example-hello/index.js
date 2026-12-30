/**
 * ES module form of the example plugin.
 * If you use this file, set "entry": "index.js" and add a package.json with
 * { "type": "module" } in the plugin folder.
 */

export async function activate(host) {
  host.log("Example Hello is on.");
  host.tray.setItems([
    {
      id: "example-hello",
      label: "Example Hello",
      click: () => {
        host.overlay.showStatus("Example Hello plugin");
      },
    },
  ]);
}

export function deactivate() {
  // Release anything activate() started. The host also drops tray items.
}
