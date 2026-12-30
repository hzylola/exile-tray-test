import { GameId } from "./types.js";
import { checkerTrayActions } from "./checkers/trayActions.js";
import { PluginRecord } from "./plugins/types.js";

export interface TrayMenuNode {
  id: string;
  label: string;
  enabled?: boolean;
  submenu?: TrayMenuNode[];
}

export function buildTrayMenuModel(plugins: PluginRecord[]): TrayMenuNode[] {
  const items: TrayMenuNode[] = [];
  const awakened = plugins.find((plugin) => plugin.manifest.id === "awakened-poe-trade");
  const exchange = plugins.find((plugin) => plugin.manifest.id === "exiled-exchange-2");
  if (awakened && awakened.status !== "removed") {
    items.push(checkerNode("poe1", "Awakened PoE Trade (PoE 1)", awakened.status === "enabled"));
  }
  if (exchange && exchange.status !== "removed") {
    items.push(checkerNode("poe2", "Exiled Exchange 2 (PoE 2)", exchange.status === "enabled"));
  }
  const expedition = plugins.find((plugin) => plugin.manifest.id === "z-trade-expedition");
  const altars = plugins.find((plugin) => plugin.manifest.id === "z-trade-altars");
  items.push({
    id: "z-trade",
    label: "Z Trade",
    submenu: [
      {
        id: "z-trade-expedition",
        label: expeditionLabel(expedition),
        enabled: expedition?.status === "enabled",
      },
      {
        id: "z-trade-altars",
        label: altarsLabel(altars),
        enabled: altars?.status === "enabled",
      },
    ],
  });
  items.push({ id: "update-prices", label: "Update from poe.ninja" });
  items.push({ id: "check-updates", label: "Check for updates" });
  items.push({ id: "options", label: "Options" });
  items.push({ id: "quit", label: "Quit" });
  return items;
}

function expeditionLabel(expedition: PluginRecord | undefined): string {
  if (!expedition || expedition.status === "removed") return "Expedition (not installed)";
  if (expedition.status === "enabled") return "Expedition";
  return "Expedition (off)";
}

function altarsLabel(altars: PluginRecord | undefined): string {
  if (!altars || altars.status === "removed") return "Altars (Beta, not installed)";
  if (altars.status === "enabled") return "Altars (Beta)";
  return "Altars (Beta, off)";
}

function checkerNode(game: GameId, label: string, enabled: boolean): TrayMenuNode {
  return {
    id: game === "poe1" ? "awakened-poe-trade" : "exiled-exchange-2",
    label,
    enabled,
    submenu: checkerTrayActions(game).map((action) => ({
      id: `${game}:${action.id}`,
      label: action.label,
      enabled: enabled && action.available,
    })),
  };
}
