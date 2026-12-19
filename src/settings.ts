// 偏好設定：存在 WebView 的 localStorage，跨次啟動保留。

import type { SyntaxSettings } from "./markdown-ext";

export interface Settings {
  syntax: SyntaxSettings;
}

const KEY = "marklight.settings";

/** 預設值對照 Typora：行內公式、螢光標記、提示區塊預設關閉。 */
export const defaultSettings = (): Settings => ({
  syntax: { inlineMath: false, highlight: false, alerts: false },
});

export function loadSettings(): Settings {
  const settings = defaultSettings();
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<Settings>;
    for (const key of Object.keys(settings.syntax) as (keyof SyntaxSettings)[]) {
      if (typeof saved.syntax?.[key] === "boolean") {
        settings.syntax[key] = saved.syntax[key];
      }
    }
  } catch {
    // 設定檔壞了就用預設值
  }
  return settings;
}

export function saveSettings(settings: Settings) {
  try {
    localStorage.setItem(KEY, JSON.stringify(settings));
  } catch {
    // 存不了（例如隱私模式）不影響使用，只是下次啟動會回到預設值
  }
}
