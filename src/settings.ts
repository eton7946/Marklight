// 偏好設定：存在 WebView 的 localStorage，跨次啟動保留。

import type { SyntaxSettings } from "./markdown-ext";

export const THEMES = ["system", "light", "dark", "sepia"] as const;
export type Theme = (typeof THEMES)[number];

export interface Settings {
  syntax: SyntaxSettings;
  theme: Theme;
  /** 使用者自訂的 CSS，套在內建主題之後。 */
  customCss: string;
  focusMode: boolean;
  typewriterMode: boolean;
  /** 檔案樹上次開啟的資料夾。 */
  folder: string | null;
}

const KEY = "marklight.settings";

/** 預設值對照 Typora：行內公式、螢光標記、提示區塊預設關閉。 */
export const defaultSettings = (): Settings => ({
  syntax: { inlineMath: false, highlight: false, alerts: false },
  theme: "system",
  customCss: "",
  focusMode: false,
  typewriterMode: false,
  folder: null,
});

/** 把存下來的內容併進預設值；型別不對或不認得的欄位一律忽略。 */
export function mergeSettings(saved: unknown): Settings {
  const settings = defaultSettings();
  if (typeof saved !== "object" || saved === null) return settings;
  const s = saved as Record<string, unknown>;

  if (typeof s.syntax === "object" && s.syntax !== null) {
    const syntax = s.syntax as Record<string, unknown>;
    for (const key of Object.keys(settings.syntax) as (keyof SyntaxSettings)[]) {
      if (typeof syntax[key] === "boolean") settings.syntax[key] = syntax[key];
    }
  }
  if (THEMES.includes(s.theme as Theme)) settings.theme = s.theme as Theme;
  if (typeof s.customCss === "string") settings.customCss = s.customCss;
  if (typeof s.focusMode === "boolean") settings.focusMode = s.focusMode;
  if (typeof s.typewriterMode === "boolean") settings.typewriterMode = s.typewriterMode;
  if (typeof s.folder === "string" && s.folder !== "") settings.folder = s.folder;
  return settings;
}

export function loadSettings(): Settings {
  try {
    return mergeSettings(JSON.parse(localStorage.getItem(KEY) ?? "null"));
  } catch {
    // 設定檔壞了就用預設值
    return defaultSettings();
  }
}

export function saveSettings(settings: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // 存不了（例如隱私模式）不影響使用，只是下次啟動會回到預設值
  }
}
