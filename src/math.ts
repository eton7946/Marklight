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

/**
 * 從公式的原始碼取出 TeX 內容，去掉前後的分隔符號。認得的寫法：
 * `$…$`、`$$…$$`、`` $`…`$ ``、`\(…\)`、`\[…\]`。
 */
export function texOf(source: string): { tex: string; display: boolean } {
  const text = source.trim();
  const strip = (open: string, close: string) => {
    const closed = text.endsWith(close) && text.length >= open.length + close.length;
    return text.slice(open.length, closed ? -close.length : undefined).trim();
  };
  if (text.startsWith("$$")) return { tex: strip("$$", "$$"), display: true };
  if (text.startsWith("\\[")) return { tex: strip("\\[", "\\]"), display: true };
  if (text.startsWith("\\(")) return { tex: strip("\\(", "\\)"), display: false };
  if (text.startsWith("$`")) return { tex: strip("$`", "`$"), display: false };
  return { tex: text.replace(/^\$|\$$/g, ""), display: false };
}

/**
 * 把核心輸出的公式元素（帶 data-math-style 的元素）換成排版結果。
 * `render` 決定輸出格式：畫面上用 KaTeX 的 HTML，匯出用 MathML。
 */
export function replaceMathElements(
  root: ParentNode,
  render: (tex: string, display: boolean) => string,
) {
  for (const el of root.querySelectorAll<HTMLElement>("[data-math-style]")) {
    const display = el.dataset.mathStyle === "display";
    const holder = document.createElement(display ? "div" : "span");
    holder.className = display ? "math-display" : "math-inline";
    holder.innerHTML = render((el.textContent ?? "").trim(), display);
    // ```math 區塊的輸出是 <pre><code data-math-style>，要連外層的 <pre> 一起換掉
    const target = el.parentElement?.tagName === "PRE" ? el.parentElement : el;
    target.replaceWith(holder);
  }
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
