// 自訂主題：使用者放在主題資料夾裡的 CSS 檔。
// 偏好設定裡，內建主題存的是它的代號，自訂主題存成「custom:檔名」。

export const BUILTIN_THEMES = ["system", "light", "dark", "sepia"] as const;
export type BuiltinTheme = (typeof BUILTIN_THEMES)[number];
/** 自訂主題沒改到的部分要用哪一套內建配色。 */
export type ThemeBase = Exclude<BuiltinTheme, "system">;

const PREFIX = "custom:";

export const isBuiltinTheme = (theme: string): theme is BuiltinTheme =>
  (BUILTIN_THEMES as readonly string[]).includes(theme);

export const customThemeId = (name: string) => PREFIX + name;

/** 設定值指的是自訂主題時回傳它的名稱，否則回傳 null。 */
export function customThemeName(theme: string): string | null {
  return theme.startsWith(PREFIX) && theme.length > PREFIX.length
    ? theme.slice(PREFIX.length)
    : null;
}

/**
 * 主題檔開頭的註解可以寫 `base: dark` 來指定底色，例如 `/* base: dark *​/`；
 * 沒寫或寫了不認得的值就用亮色。
 */
export function themeBase(css: string): ThemeBase {
  const match = /^\s*\/\*([\s\S]*?)\*\//.exec(css);
  const base = match && /\bbase\s*:\s*(light|dark|sepia)\b/i.exec(match[1]);
  return base ? (base[1].toLowerCase() as ThemeBase) : "light";
}

const CACHE_KEY = "marklight.themeCache";

/** 上次套用的自訂主題內容。啟動時先用它，免得畫面先閃一下內建配色。 */
export function cachedTheme(name: string): string | null {
  try {
    const cache = JSON.parse(localStorage.getItem(CACHE_KEY) ?? "null") as unknown;
    if (typeof cache !== "object" || cache === null) return null;
    const { name: cachedName, css } = cache as Record<string, unknown>;
    return cachedName === name && typeof css === "string" ? css : null;
  } catch {
    return null;
  }
}

export function cacheTheme(name: string | null, css = "") {
  try {
    if (name === null) localStorage.removeItem(CACHE_KEY);
    else localStorage.setItem(CACHE_KEY, JSON.stringify({ name, css }));
  } catch {
    // 存不進去（空間滿了）只是下次啟動會閃一下，不影響使用
  }
}
