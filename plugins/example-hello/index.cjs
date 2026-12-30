module.exports = {
  async activate(host) {
    host.log("Example Hello is on.");
    host.tray.setItems([
      {
        id: "example-hello",
        label: "Example Hello",
        click() {
          host.overlay.showStatus("Example Hello plugin");
        },
      },
    ]);
  },
  deactivate() {},
};
