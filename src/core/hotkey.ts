import { APP_NAME } from "./flavor.js";

export const DEFAULT_HOTKEY = "Ctrl+Shift+Q";

const MODIFIERS = new Set(["ctrl", "control", "shift", "alt", "meta", "win", "super"]);

const NAMED_KEYS: Record<string, string> = {
  space: "Space",
  tab: "Tab",
  enter: "Enter",
  return: "Enter",
  backspace: "Backspace",
  delete: "Delete",
  insert: "Insert",
  home: "Home",
  end: "End",
  pageup: "PageUp",
  pagedown: "PageDown",
  up: "Up",
  down: "Down",
  left: "Left",
  right: "Right",
  plus: "Plus",
  escape: "Escape",
  esc: "Escape",
};

export interface ParsedHotkey {
  ctrl: boolean;
  shift: boolean;
  alt: boolean;
  meta: boolean;
  key: string;
  accelerator: string;
  display: string;
}

export interface HotkeyCheck {
  ok: boolean;
  hotkey: string | null;
  accelerator: string | null;
  error: string | null;
}

export interface HotkeyStroke {
  code: string;
  ctrlKey?: boolean;
  shiftKey?: boolean;
  altKey?: boolean;
  metaKey?: boolean;
}

const CODE_KEYS: Record<string, string> = {
  Space: "Space",
  Tab: "Tab",
  Enter: "Enter",
  Backspace: "Backspace",
  Delete: "Delete",
  Insert: "Insert",
  Home: "Home",
  End: "End",
  PageUp: "PageUp",
  PageDown: "PageDown",
  ArrowUp: "Up",
  ArrowDown: "Down",
  ArrowLeft: "Left",
  ArrowRight: "Right",
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backquote: "`",
  NumpadAdd: "numadd",
  NumpadSubtract: "numsub",
  NumpadMultiply: "nummult",
  NumpadDivide: "numdiv",
  NumpadDecimal: "numdec",
  NumpadEnter: "Enter",
};

export function parseHotkey(input: string): ParsedHotkey | null {
  const checked = validateHotkey(input);
  if (!checked.ok || !checked.hotkey) return null;
  return describeHotkey(checked.hotkey);
}

export function validateHotkey(input: string): HotkeyCheck {
  const parts = String(input ?? "")
    .split("+")
    .map((part) => part.trim())
    .filter(Boolean);
  if (!parts.length) {
    return fail("Press a key combination, a function key, or a numpad key.");
  }

  let ctrl = false;
  let shift = false;
  let alt = false;
  let meta = false;
  let key: string | null = null;

  for (const part of parts) {
    const lower = part.toLowerCase();
    if (MODIFIERS.has(lower)) {
      if (lower === "ctrl" || lower === "control") ctrl = true;
      else if (lower === "shift") shift = true;
      else if (lower === "alt") alt = true;
      else meta = true;
      continue;
    }
    if (key) return fail("Use one key, with optional Ctrl, Shift, or Alt.");
    key = normalizeKey(part);
    if (!key) return fail(`"${part}" is not a key ${APP_NAME} can register.`);
  }

  if (!key) return fail("Press a key together with Ctrl, Shift, or Alt, or press a function key or numpad key.");
  const modified = ctrl || shift || alt || meta;
  if (!modified && !standaloneKeyAllowed(key)) {
    return fail("A letter or number alone would block typing. Add Ctrl, Shift, or Alt, or use F1–F24 or a numpad key.");
  }
  if (key === "Escape" && !modified) {
    return fail("Escape cancels recording. Choose another key.");
  }

  const display = formatHotkey({ ctrl, shift, alt, meta, key });
  const parsed = describeHotkey(display);
  return { ok: true, hotkey: display, accelerator: parsed?.accelerator ?? null, error: null };
}

export function hotkeyFromStroke(stroke: HotkeyStroke): HotkeyCheck & { pending?: boolean; cancel?: boolean } {
  if (stroke.code === "Escape" && !stroke.ctrlKey && !stroke.shiftKey && !stroke.altKey && !stroke.metaKey) {
    return { ok: false, hotkey: null, accelerator: null, error: null, cancel: true };
  }
  if (isModifierCode(stroke.code)) {
    return { ok: false, hotkey: null, accelerator: null, error: null, pending: true };
  }
  const key = keyFromCode(stroke.code);
  if (!key) return { ...fail("That key cannot be used as the scan hotkey."), pending: false };
  const parts: string[] = [];
  if (stroke.ctrlKey) parts.push("Ctrl");
  if (stroke.shiftKey) parts.push("Shift");
  if (stroke.altKey) parts.push("Alt");
  if (stroke.metaKey) parts.push("Super");
  parts.push(displayKey(key));
  return validateHotkey(parts.join("+"));
}

export function keyFromCode(code: string): string | null {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3);
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code;
  if (/^Numpad[0-9]$/.test(code)) return `num${code.slice(6)}`;
  return CODE_KEYS[code] ?? null;
}

/** Register the swallowing global hotkey only while a game window is focused. */
export function shouldRegisterHotkey(focusedGame: "poe1" | "poe2" | null, appWindowFocused: boolean): boolean {
  return focusedGame !== null && !appWindowFocused;
}

function describeHotkey(display: string): ParsedHotkey | null {
  const parts = display.split("+");
  const key = acceleratorKey(parts[parts.length - 1] ?? "");
  if (!key) return null;
  const ctrl = parts.includes("Ctrl");
  const shift = parts.includes("Shift");
  const alt = parts.includes("Alt");
  const meta = parts.includes("Super");
  const acceleratorParts: string[] = [];
  if (ctrl) acceleratorParts.push("Control");
  if (shift) acceleratorParts.push("Shift");
  if (alt) acceleratorParts.push("Alt");
  if (meta) acceleratorParts.push("Super");
  acceleratorParts.push(key);
  return { ctrl, shift, alt, meta, key, accelerator: acceleratorParts.join("+"), display };
}

function normalizeKey(part: string): string | null {
  const trimmed = part.trim();
  if (!trimmed) return null;
  if (/^[a-z]$/i.test(trimmed)) return trimmed.toUpperCase();
  if (/^[0-9]$/.test(trimmed)) return trimmed;
  if (/^f([1-9]|1[0-9]|2[0-4])$/i.test(trimmed)) return `F${trimmed.slice(1)}`;
  const lower = trimmed.toLowerCase();
  if (/^num[0-9]$/.test(lower)) return lower;
  if (lower === "numadd" || lower === "numsub" || lower === "nummult" || lower === "numdiv" || lower === "numdec") return lower;
  if (lower === "numpadadd") return "numadd";
  if (NAMED_KEYS[lower]) return NAMED_KEYS[lower];
  if (trimmed.length === 1) return trimmed;
  return null;
}

function acceleratorKey(display: string): string | null {
  const key = normalizeKey(display);
  if (!key) return null;
  if (key.startsWith("num")) return key;
  return key;
}

function displayKey(key: string): string {
  if (/^num[0-9]$/.test(key)) return `Num${key.slice(3)}`;
  if (key === "numadd") return "NumAdd";
  if (key === "numsub") return "NumSub";
  if (key === "nummult") return "NumMult";
  if (key === "numdiv") return "NumDiv";
  if (key === "numdec") return "NumDec";
  return key;
}

function formatHotkey(parts: { ctrl: boolean; shift: boolean; alt: boolean; meta: boolean; key: string }): string {
  const out: string[] = [];
  if (parts.ctrl) out.push("Ctrl");
  if (parts.shift) out.push("Shift");
  if (parts.alt) out.push("Alt");
  if (parts.meta) out.push("Super");
  out.push(displayKey(parts.key));
  return out.join("+");
}

function standaloneKeyAllowed(key: string): boolean {
  return /^F([1-9]|1[0-9]|2[0-4])$/.test(key) || key.startsWith("num");
}

function isModifierCode(code: string): boolean {
  return code === "ControlLeft" || code === "ControlRight" || code === "ShiftLeft" || code === "ShiftRight"
    || code === "AltLeft" || code === "AltRight" || code === "MetaLeft" || code === "MetaRight";
}

function fail(error: string): HotkeyCheck {
  return { ok: false, hotkey: null, accelerator: null, error };
}
