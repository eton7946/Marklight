// 偏好設定：存在 WebView 的 localStorage，跨次啟動保留。

import type { SyntaxSettings } from "./markdown-ext";
import { clampTocDepth } from "./editor-options";
import { customThemeName, isBuiltinTheme } from "./themes";
import { clampZoom } from "./zoom";


export interface Settings {
  syntax: SyntaxSettings;
  /** 內建主題的代號，或「custom:檔名」代表主題資料夾裡的自訂主題。 */
  theme: string;
  /** 使用者自訂的 CSS，套在內建主題之後。 */
  customCss: string;
  focusMode: boolean;
  typewriterMode: boolean;
  /** 上方工具列的第二列（按鈕）有沒有展開。 */
  toolbarOpen: boolean;
  /** 選取文字時浮出格式按鈕、空白行顯示「＋」。 */
  floatingTools: boolean;
  /** 輸入時把直引號、連續減號、三個句點換成彎引號、破折號、刪節號。 */
  smartPunctuation: boolean;
  /** 程式碼區塊顯示行號（編輯區與匯出）。 */
  codeLineNumbers: boolean;
  /** `[toc]` 目錄顯示到第幾層標題（1–6）。 */
  tocDepth: number;
  /** 檔案樹上次開啟的資料夾。 */
  folder: string | null;
  /** 停止輸入幾秒後自動存檔（只對已經存過檔的文件）。 */
  autoSave: boolean;
  /** 畫面縮放倍率，1 是原始大小。 */
  zoom: number;
  /** 匯出 HTML 時把本機圖片內嵌進檔案。 */
  exportEmbedImages: boolean;
  /** 最近開啟的檔案與資料夾，最新的在前。 */
  recentFiles: string[];
  recentFolders: string[];
  /** 自訂的快捷鍵：指令代號 → CodeMirror 按鍵寫法；空字串代表停用。 */
  keys: Record<string, string>;
}

/** 偏好設定在 localStorage 裡的名稱。 */
export const SETTINGS_KEY = "marklight.settings";
const KEY = SETTINGS_KEY;

/** 預設值對照 Typora：行內公式、螢光標記、提示區塊預設關閉。 */
export const defaultSettings = (): Settings => ({
  syntax: {
    inlineMath: false,
    highlight: false,
    alerts: false,
    mathCode: false,
    mathBrackets: false,
  },
  theme: "system",
  customCss: "",
  focusMode: false,
  typewriterMode: false,
  toolbarOpen: true,
  floatingTools: true,
  smartPunctuation: false,
  codeLineNumbers: false,
  tocDepth: 6,
  folder: null,
  autoSave: false,
  zoom: 1,
  exportEmbedImages: true,
  recentFiles: [],
  recentFolders: [],
  keys: {},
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
  if (typeof s.theme === "string" && (isBuiltinTheme(s.theme) || customThemeName(s.theme))) {
    settings.theme = s.theme;
  }
  if (typeof s.customCss === "string") settings.customCss = s.customCss;
  if (typeof s.focusMode === "boolean") settings.focusMode = s.focusMode;
  if (typeof s.typewriterMode === "boolean") settings.typewriterMode = s.typewriterMode;
  if (typeof s.toolbarOpen === "boolean") settings.toolbarOpen = s.toolbarOpen;
  if (typeof s.floatingTools === "boolean") settings.floatingTools = s.floatingTools;
  if (typeof s.smartPunctuation === "boolean") settings.smartPunctuation = s.smartPunctuation;
  if (typeof s.codeLineNumbers === "boolean") settings.codeLineNumbers = s.codeLineNumbers;
  if (typeof s.tocDepth === "number") settings.tocDepth = clampTocDepth(s.tocDepth);
  if (typeof s.folder === "string" && s.folder !== "") settings.folder = s.folder;
  if (typeof s.autoSave === "boolean") settings.autoSave = s.autoSave;
  if (typeof s.zoom === "number") settings.zoom = clampZoom(s.zoom);
  if (typeof s.exportEmbedImages === "boolean") settings.exportEmbedImages = s.exportEmbedImages;
  for (const key of ["recentFiles", "recentFolders"] as const) {
    if (Array.isArray(s[key])) {
      settings[key] = s[key].filter((item): item is string => typeof item === "string").slice(0, 20);
    }
  }
  if (typeof s.keys === "object" && s.keys !== null && !Array.isArray(s.keys)) {
    for (const [id, key] of Object.entries(s.keys)) {
      if (typeof key === "string") settings.keys[id] = key;
    }
  }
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
