import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_HOTKEY, hotkeyFromStroke, parseHotkey, shouldRegisterHotkey, validateHotkey } from "../src/core/hotkey.js";
import { readFileSync } from "node:fs";
import { draftFromSettings, nextOptionsView, shouldRenderOptionsForm } from "../src/core/optionsDraft.js";
import { recognizeRewardImage } from "../src/core/recognition/recognize.js";
import { sanitizeSettings } from "../src/core/settings.js";

describe("hotkey policy", () => {
  it("defaults to Ctrl+Shift+Q", () => {
    expect(DEFAULT_HOTKEY).toBe("Ctrl+Shift+Q");
    expect(parseHotkey(DEFAULT_HOTKEY)?.accelerator).toBe("Control+Shift+Q");
    expect(sanitizeSettings({ hotkey: "Ctrl+Q" }).hotkey).toBe("Ctrl+Q");
    expect(sanitizeSettings({ hotkey: "Q" }).hotkey).toBe(DEFAULT_HOTKEY);
    expect(sanitizeSettings({ hotkey: "F6" }).hotkey).toBe("F6");
    expect(sanitizeSettings({ hotkey: "Num5" }).hotkey).toBe("Num5");
  });

  it("accepts function keys, numpad keys, and modifier combinations", () => {
    expect(parseHotkey("F6")?.accelerator).toBe("F6");
    expect(parseHotkey("Num5")?.accelerator).toBe("num5");
    expect(parseHotkey("Ctrl+F8")?.accelerator).toBe("Control+F8");
    expect(parseHotkey("Alt+Shift+Q")?.accelerator).toBe("Shift+Alt+Q");
    expect(validateHotkey("Q").ok).toBe(false);
    expect(validateHotkey("Q").error).toMatch(/block typing/);
    expect(validateHotkey("4").ok).toBe(false);
  });

  it("records the physical key code so a Hebrew layout still maps to the same accelerator", () => {
    expect(hotkeyFromStroke({ code: "F6" }).hotkey).toBe("F6");
    expect(hotkeyFromStroke({ code: "KeyQ", ctrlKey: true, shiftKey: true }).accelerator).toBe("Control+Shift+Q");
    expect(hotkeyFromStroke({ code: "Numpad3" }).accelerator).toBe("num3");
    expect(hotkeyFromStroke({ code: "KeyQ" }).ok).toBe(false);
    expect(hotkeyFromStroke({ code: "Escape" }).cancel).toBe(true);
    expect(hotkeyFromStroke({ code: "ShiftLeft", shiftKey: true }).pending).toBe(true);
    expect(hotkeyFromStroke({ code: "NumpadAdd" }).accelerator).toBe("numadd");
    expect(hotkeyFromStroke({ code: "F24" }).hotkey).toBe("F24");
  });

  it("keeps an unsaved Options draft when a background update arrives", () => {
    const saved = draftFromSettings({ hotkey: "Ctrl+Shift+Q", contact: "", priceRefreshHours: 24, overlayTimeoutSeconds: 12 });
    const draft = { ...saved, contact: "player", checkerPathPoe2: "D:\\Games\\Exiled Exchange 2.exe" };
    const view = nextOptionsView({ dirty: true, mounted: true, draft }, saved);
    expect(shouldRenderOptionsForm(view)).toBe(false);
    expect(view.draft?.contact).toBe("player");
    expect(view.draft?.checkerPathPoe2).toBe("D:\\Games\\Exiled Exchange 2.exe");
    const clean = nextOptionsView({ dirty: false, mounted: true, draft: saved }, { ...saved, hotkey: "F6" });
    expect(shouldRenderOptionsForm(clean)).toBe(true);
    expect(clean.draft?.hotkey).toBe("F6");
  });

  it("checks shortcut registration when Options saves a hotkey", () => {
    const main = readFileSync(new URL("../src/main/index.ts", import.meta.url), "utf8");
    expect(main).toContain("probeHotkeyAvailability");
    expect(main).toContain("could not be registered");
    const renderer = readFileSync(new URL("../src/renderer/app.js", import.meta.url), "utf8");
    expect(renderer).toContain("if (!force && root.querySelector(\"#hotkey-card\"))");
    expect(renderer).toContain("syncOptionsForm");
    expect(renderer).toContain('from "./hotkey.js"');
    expect(renderer).toContain('from "./prices/displayCurrency.js"');
    expect(renderer).not.toContain("../core/hotkey.js");
  });

  it("registers the swallowing hotkey only while a game is focused", () => {
    expect(shouldRegisterHotkey("poe2", false)).toBe(true);
    expect(shouldRegisterHotkey(null, false)).toBe(false);
    expect(shouldRegisterHotkey("poe1", true)).toBe(false);
  });
});

describe("reward recognition boundary", () => {
  it("reads an image file and reports a read error for a truncated image", async () => {
    const dir = await mkdtemp(join(tmpdir(), "exile-tray-img-"));
    const image = join(dir, "reward.png");
    await writeFile(image, Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
    const result = await recognizeRewardImage({ game: "poe2", imagePath: image });
    expect(result.ready).toBe(true);
    expect(result.status).toBe("error");
    expect(result.items).toEqual([]);
    expect(result.attribution.join(" ")).toContain("Tesseract");
  });
});
