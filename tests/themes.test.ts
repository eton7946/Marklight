// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from "vitest";

import { mergeSettings } from "../src/settings";
import {
  cacheTheme,
  cachedTheme,
  customThemeId,
  customThemeName,
  isBuiltinTheme,
  themeBase,
} from "../src/themes";

describe("主題的設定值", () => {
  it("內建主題與自訂主題的寫法", () => {
    expect(isBuiltinTheme("dark")).toBe(true);
    expect(isBuiltinTheme("custom:dark")).toBe(false);
    expect(customThemeId("夜 晚")).toBe("custom:夜 晚");
    expect(customThemeName("custom:夜 晚")).toBe("夜 晚");
    expect(customThemeName("dark")).toBeNull();
    expect(customThemeName("custom:")).toBeNull();
  });

  it("偏好設定接受自訂主題，不認得的值退回預設", () => {
    expect(mergeSettings({ theme: "custom:my-theme" }).theme).toBe("custom:my-theme");
    expect(mergeSettings({ theme: "sepia" }).theme).toBe("sepia");
    expect(mergeSettings({ theme: "custom:" }).theme).toBe("system");
    expect(mergeSettings({ theme: "neon" }).theme).toBe("system");
    expect(mergeSettings({ theme: 3 }).theme).toBe("system");
  });
});

describe("themeBase", () => {
  it("讀開頭註解裡的 base", () => {
    expect(themeBase("/* base: dark */\n:root{}")).toBe("dark");
    expect(themeBase("\n  /*\n * 我的主題\n * Base : Sepia\n */")).toBe("sepia");
  });

  it("沒寫、寫錯、或不在開頭的註解裡，一律用亮色", () => {
    expect(themeBase(":root { --bg: #000; }")).toBe("light");
    expect(themeBase("/* base: neon */")).toBe("light");
    expect(themeBase(":root{}\n/* base: dark */")).toBe("light");
    expect(themeBase("")).toBe("light");
  });
});

describe("主題快取", () => {
  beforeEach(() => localStorage.clear());

  it("只回傳同一個主題的內容", () => {
    cacheTheme("夜", ":root{}");
    expect(cachedTheme("夜")).toBe(":root{}");
    expect(cachedTheme("晝")).toBeNull();
    cacheTheme(null);
    expect(cachedTheme("夜")).toBeNull();
  });

  it("壞掉的快取當作沒有", () => {
    localStorage.setItem("marklight.themeCache", "{壞掉");
    expect(cachedTheme("夜")).toBeNull();
    localStorage.setItem("marklight.themeCache", JSON.stringify({ name: "夜", css: 5 }));
    expect(cachedTheme("夜")).toBeNull();
  });
});
