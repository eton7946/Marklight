import { describe, expect, it } from "vitest";

import { effectiveKeys, findConflict, formatKey, keyFromEvent, withKey } from "../src/keys";

const ev = (key: string, code: string, mods = "") => ({
  key,
  code,
  ctrlKey: mods.includes("c"),
  metaKey: mods.includes("m"),
  altKey: mods.includes("a"),
  shiftKey: mods.includes("s"),
});

describe("keyFromEvent", () => {
  it("Windows / Linux：Ctrl 是 Mod", () => {
    expect(keyFromEvent(ev("b", "KeyB", "c"), false)).toBe("Mod-b");
    expect(keyFromEvent(ev("S", "KeyS", "cs"), false)).toBe("Mod-Shift-s");
    expect(keyFromEvent(ev("%", "Digit5", "as"), false)).toBe("Alt-Shift-5");
    expect(keyFromEvent(ev("/", "Slash", "c"), false)).toBe("Mod-/");
  });

  it("macOS：⌘ 是 Mod，Ctrl 另外算", () => {
    expect(keyFromEvent(ev("b", "KeyB", "m"), true)).toBe("Mod-b");
    expect(keyFromEvent(ev("b", "KeyB", "c"), true)).toBe("Ctrl-b");
    expect(keyFromEvent(ev("b", "KeyB", "mc"), true)).toBe("Mod-Ctrl-b");
  });

  it("符號鍵以實體按鍵為準，不受 Shift 影響", () => {
    expect(keyFromEvent(ev("{", "BracketLeft", "cs"), false)).toBe("Mod-Shift-[");
    expect(keyFromEvent(ev("}", "BracketRight", "cs"), false)).toBe("Mod-Shift-]");
    expect(keyFromEvent(ev("~", "Backquote", "cs"), false)).toBe("Mod-Shift-`");
    expect(keyFromEvent(ev("+", "Equal", "cs"), false)).toBe("Mod-Shift-=");
    expect(keyFromEvent(ev("-", "Minus", "c"), false)).toBe("Mod--");
  });

  it("功能鍵可以單獨使用", () => {
    expect(keyFromEvent(ev("F8", "F8"), false)).toBe("F8");
    expect(keyFromEvent(ev("F8", "F8", "s"), false)).toBe("Shift-F8");
  });

  it("只按修飾鍵或單純打字的按鍵不算", () => {
    expect(keyFromEvent(ev("Control", "ControlLeft", "c"), false)).toBeNull();
    expect(keyFromEvent(ev("a", "KeyA"), false)).toBeNull();
    expect(keyFromEvent(ev("A", "KeyA", "s"), false)).toBeNull();
    expect(keyFromEvent(ev("Enter", "Enter"), false)).toBeNull();
  });

  it("其他鍵盤配置下以實體按鍵位置為準", () => {
    // 俄文鍵盤按 Ctrl+B：key 是西里爾字母，code 仍是 KeyB
    expect(keyFromEvent(ev("и", "KeyB", "c"), false)).toBe("Mod-b");
  });
});

describe("formatKey", () => {
  it("顯示成慣用的寫法", () => {
    expect(formatKey("Mod-Shift-s", false)).toBe("Ctrl+Shift+S");
    expect(formatKey("Mod-Shift-s", true)).toBe("⌘+Shift+S");
    expect(formatKey("Alt-Shift-5", true)).toBe("⌥+Shift+5");
    expect(formatKey("F8", false)).toBe("F8");
    expect(formatKey("Mod-/", false)).toBe("Ctrl+/");
    expect(formatKey("Mod--", false)).toBe("Ctrl+-");
    expect(formatKey("", false)).toBe("未設定");
  });
});

describe("自訂與衝突", () => {
  const commands = [
    { id: "save", label: "儲存", defaultKey: "Mod-s" },
    { id: "bold", label: "粗體", defaultKey: "Mod-b" },
    { id: "focus", label: "專注模式", defaultKey: "F8" },
  ];

  it("自訂覆蓋預設，空字串代表停用", () => {
    const keys = effectiveKeys(commands, { bold: "Mod-Shift-b", focus: "" });
    expect([...keys]).toEqual([
      ["save", "Mod-s"],
      ["bold", "Mod-Shift-b"],
      ["focus", ""],
    ]);
  });

  it("找出衝突，會考慮已經改過的按鍵", () => {
    expect(findConflict(commands, {}, "bold", "Mod-s")?.id).toBe("save");
    expect(findConflict(commands, { save: "Mod-Alt-s" }, "bold", "Mod-s")).toBeNull();
    expect(findConflict(commands, { save: "Mod-Alt-s" }, "bold", "Mod-Alt-s")?.id).toBe("save");
    expect(findConflict(commands, {}, "save", "Mod-s")).toBeNull();
    expect(findConflict(commands, { focus: "" }, "bold", "")).toBeNull();
  });

  it("改回預設值時移除自訂紀錄", () => {
    let overrides = withKey(commands, {}, "bold", "Mod-Shift-b");
    expect(overrides).toEqual({ bold: "Mod-Shift-b" });
    overrides = withKey(commands, overrides, "bold", "Mod-b");
    expect(overrides).toEqual({});
  });
});
