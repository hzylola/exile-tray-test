import { GambleOrderEntry, RecommendRule, defaultRecommendSettings } from "./recommend.js";
import { RumourEntry, DEFAULT_RUMOURS } from "./rumours.js";

export interface OptionsDraft {
  checkerPathPoe1: string;
  checkerPathPoe2: string;
  startWithWindows: boolean;
  hotkey: string;
  altarsHotkey: string;
  debugHotkey: string;
  debugShot: boolean;
  experimentalCapture: boolean;
  expeditionAutomatic: boolean;
  runeshapeAutomatic: boolean;
  logbookAutomatic: boolean;
  altarsAutomatic: boolean;
  ninjaBaseUrl: string;
  contact: string;
  priceRefreshHours: string;
  overlayTimeoutSeconds: string;
  leaguePoe1: string;
  leaguePoe2: string;
  displayCurrency: string;
  recommendRules: RecommendRule[];
  gambleOrder: GambleOrderEntry[];
  gambleThresholdChaos: string;
  gambleFloorChaos: string;
  gamblesNeverBeatGuaranteed: boolean;
  rumours: RumourEntry[];
}

export interface OptionsViewState {
  dirty: boolean;
  mounted: boolean;
  draft: OptionsDraft | null;
}

/** Background state updates must not replace a form the user is still editing. */
export function shouldRenderOptionsForm(view: OptionsViewState): boolean {
  return !view.dirty || !view.mounted;
}

export function draftFromSettings(settings: {
  checkerPathPoe1?: string;
  checkerPathPoe2?: string;
  startWithWindows?: boolean;
  hotkey?: string;
  altarsHotkey?: string;
  debugHotkey?: string;
  debugShot?: boolean;
  experimentalCapture?: boolean;
  expeditionAutomatic?: boolean;
  runeshapeAutomatic?: boolean;
  logbookAutomatic?: boolean;
  altarsAutomatic?: boolean;
  ninjaBaseUrl?: string;
  contact?: string;
  priceRefreshHours?: number;
  overlayTimeoutSeconds?: number;
  leaguePoe1?: string;
  leaguePoe2?: string;
  displayCurrency?: string;
  recommendRules?: RecommendRule[];
  gambleOrder?: GambleOrderEntry[];
  gambleThresholdChaos?: number;
  gambleFloorChaos?: number;
  gamblesNeverBeatGuaranteed?: boolean;
  rumours?: RumourEntry[];
}): OptionsDraft {
  const defaults = defaultRecommendSettings();
  return {
    checkerPathPoe1: settings.checkerPathPoe1 ?? "",
    checkerPathPoe2: settings.checkerPathPoe2 ?? "",
    startWithWindows: Boolean(settings.startWithWindows),
    hotkey: settings.hotkey ?? "",
    altarsHotkey: settings.altarsHotkey ?? "Ctrl+Shift+R",
    debugHotkey: settings.debugHotkey ?? "Alt+W",
    debugShot: Boolean(settings.debugShot),
    experimentalCapture: settings.experimentalCapture === true,
    expeditionAutomatic: settings.expeditionAutomatic !== false,
    runeshapeAutomatic: settings.runeshapeAutomatic !== false,
    logbookAutomatic: settings.logbookAutomatic !== false,
    altarsAutomatic: settings.altarsAutomatic !== false,
    ninjaBaseUrl: settings.ninjaBaseUrl ?? "",
    contact: settings.contact ?? "",
    priceRefreshHours: String(settings.priceRefreshHours ?? 24),
    overlayTimeoutSeconds: String(settings.overlayTimeoutSeconds ?? 12),
    leaguePoe1: settings.leaguePoe1 ?? "",
    leaguePoe2: settings.leaguePoe2 ?? "",
    displayCurrency: settings.displayCurrency ?? "ecd",
    recommendRules: (settings.recommendRules ?? defaults.rules).map((rule) => ({ ...rule })),
    gambleOrder: (settings.gambleOrder ?? defaults.gambleOrder).map((entry) => ({ ...entry })),
    gambleThresholdChaos: String(settings.gambleThresholdChaos ?? defaults.gambleThresholdChaos),
    gambleFloorChaos: String(settings.gambleFloorChaos ?? defaults.gambleFloorChaos),
    gamblesNeverBeatGuaranteed: settings.gamblesNeverBeatGuaranteed !== false,
    rumours: (settings.rumours ?? DEFAULT_RUMOURS).map((entry) => ({ ...entry })),
  };
}

export function draftsEqual(left: OptionsDraft, right: OptionsDraft): boolean {
  return (Object.keys(left) as Array<keyof OptionsDraft>).every((key) => {
    const a = left[key];
    const b = right[key];
    if (typeof a === "object" || typeof b === "object") return JSON.stringify(a) === JSON.stringify(b);
    return a === b;
  });
}

/** Plugin list refreshes keep the current draft. Clean forms adopt the saved settings. */
export function nextOptionsView(
  view: OptionsViewState,
  incoming: OptionsDraft,
): OptionsViewState {
  if (view.dirty && view.draft) return { dirty: true, mounted: view.mounted, draft: view.draft };
  return { dirty: false, mounted: view.mounted, draft: incoming };
}
