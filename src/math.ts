// 公式排版：包一層 KaTeX，加上快取，語法錯誤時顯示錯誤訊息而不是丟例外。

import katex from "katex";
import "katex/dist/katex.min.css";

const cache = new Map<string, string>();
const CACHE_LIMIT = 500;

export function renderMath(tex: string, display: boolean): string {
  const key = (display ? "D" : "I") + tex;
  let html = cache.get(key);
  if (html === undefined) {
    html = katex.renderToString(tex, {
      displayMode: display,
      throwOnError: false,
      strict: "ignore",
      trust: false,
      output: "html",
    });
    if (cache.size >= CACHE_LIMIT) cache.clear();
    cache.set(key, html);
  }
  return html;
}

/** 從公式的原始碼取出 TeX 內容，去掉前後的 `$` 或 `$$`。 */
export function texOf(source: string): { tex: string; display: boolean } {
  const text = source.trim();
  if (text.startsWith("$$")) {
    const inner = text.slice(2, text.endsWith("$$") && text.length >= 4 ? -2 : undefined);
    return { tex: inner.trim(), display: true };
  }
  return { tex: text.replace(/^\$|\$$/g, ""), display: false };
}

/**
 * 匯出用：輸出 MathML。瀏覽器原生就能顯示，不需要另外帶 KaTeX 的樣式與字型，
 * 匯出的 HTML 才能是單一檔案。
 */
export function renderMathML(tex: string, display: boolean): string {
  return katex.renderToString(tex, {
    displayMode: display,
    throwOnError: false,
    strict: "ignore",
    trust: false,
    output: "mathml",
  });
}
