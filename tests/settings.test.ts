import { describe, expect, it } from "vitest";

import { defaultSettings, mergeSettings } from "../src/settings";

describe("mergeSettings", () => {
  it("沒有存過或內容不是物件時用預設值", () => {
    for (const saved of [null, undefined, 42, "x", []]) {
      expect(mergeSettings(saved)).toEqual(defaultSettings());
    }
  });

  it("舊版只有部分欄位的設定，缺的補預設值", () => {
    const merged = mergeSettings({ syntax: { inlineMath: true } });
    expect(merged.syntax).toEqual({
      inlineMath: true,
      highlight: false,
      alerts: false,
      mathCode: false,
      mathBrackets: false,
    });
    expect(merged.theme).toBe("system");
  });

  it("讀回完整的設定", () => {
    const saved = {
      syntax: {
        inlineMath: true,
        highlight: true,
        alerts: true,
        mathCode: true,
        mathBrackets: true,
      },
      theme: "sepia",
      customCss: "body { color: red }",
      focusMode: true,
      typewriterMode: true,
      toolbarOpen: false,
      floatingTools: false,
      smartPunctuation: true,
      codeLineNumbers: true,
      tocDepth: 3,
      folder: "C:\\notes",
      autoSave: true,
      zoom: 1.5,
      exportEmbedImages: false,
      recentFiles: ["C:\\notes\\a.md"],
      recentFolders: ["C:\\notes"],
      keys: { bold: "Mod-Shift-b", focus: "" },
    };
    expect(mergeSettings(saved)).toEqual(saved);
  });

  it("縮放倍率會限制在合理範圍並對齊級距", () => {
    expect(mergeSettings({ zoom: 99 }).zoom).toBe(3);
    expect(mergeSettings({ zoom: 0.01 }).zoom).toBe(0.5);
    expect(mergeSettings({ zoom: 1.234 }).zoom).toBe(1.2);
    expect(mergeSettings({ zoom: Number.NaN }).zoom).toBe(1);
  });

  it("型別不對或不認得的值被忽略", () => {
    const merged = mergeSettings({
      syntax: { inlineMath: "yes", unknown: true },
      theme: "neon",
      customCss: 5,
      focusMode: 1,
      folder: "",
      autoSave: "yes",
      zoom: "150%",
      recentFiles: "a.md",
      recentFolders: [1, null, {}],
      keys: { bold: 5, italic: null },
      extra: "x",
    });
    expect(merged).toEqual(defaultSettings());
  });
});
