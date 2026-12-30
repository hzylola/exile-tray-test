import { BUILTIN_MANIFESTS } from "../core/plugins/state.js";
import { ExilePlugin } from "../core/plugins/types.js";
import { BuiltinPlugin } from "../main/pluginRuntime.js";

/**
 * Built-in plugins follow the same activate/deactivate lifecycle as user plugins.
 * The host still owns Windows work such as starting an official checker,
 * and it does that work only while the matching plugin is enabled.
 * Z Trade plugins are installed from the catalog instead of being built in.
 */
export function createBuiltinPlugins(): BuiltinPlugin[] {
  return BUILTIN_MANIFESTS.map((manifest) => ({
    manifest,
    plugin: lifecyclePlugin(manifest.name),
  }));
}

function lifecyclePlugin(name: string): ExilePlugin {
  return {
    activate(host) {
      host.log(`${name} is enabled.`);
    },
    deactivate() {
      // Removing a checker plugin only stops Exile Tray from managing that app.
    },
  };
}
