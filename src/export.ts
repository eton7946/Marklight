// 匯出：把核心產生的 HTML 補上公式、圖表、目錄，組成可獨立開啟的單一 HTML 檔，
// 或放進列印專用的區域交給系統列印（另存成 PDF）。

import { renderDiagram } from "./diagram";
import { renderMathML } from "./math";

/** 匯出文件的樣式：固定亮色，內嵌在輸出的 HTML 裡。 */
export const EXPORT_CSS = `
:root { color-scheme: light; }
body {
  max-width: 820px; margin: 0 auto; padding: 40px 32px 80px;
  color: #24292f; background: #fff;
  font: 16px/1.75 system-ui, -apple-system, "Segoe UI", "PingFang TC",
    "Microsoft JhengHei", "Noto Sans TC", sans-serif;
  overflow-wrap: break-word;
}
h1, h2, h3, h4, h5, h6 { line-height: 1.3; margin: 1.4em 0 0.6em; }
h1, h2 { padding-bottom: 0.25em; border-bottom: 1px solid #e3e5e8; }
h1 { font-size: 2em; } h2 { font-size: 1.6em; } h3 { font-size: 1.3em; }
a { color: #2f6fde; }
code, pre {
  font-family: ui-monospace, "Cascadia Code", "SF Mono", Menlo, Consolas, monospace;
  font-size: 0.875em; background: #f1f3f5; border-radius: 4px;
}
code { padding: 0.15em 0.35em; }
pre { padding: 12px 16px; overflow-x: auto; }
pre code { padding: 0; background: none; font-size: 1em; }
blockquote { margin: 1em 0; padding: 0 1em; color: #6b7280; border-left: 4px solid #e3e5e8; }
table { border-collapse: collapse; margin: 1em 0; }
th, td { padding: 6px 12px; border: 1px solid #e3e5e8; }
th { background: #f6f7f9; }
img { max-width: 100%; }
hr { border: 0; border-top: 1px solid #e3e5e8; margin: 2em 0; }
mark { background: #fff3a3; }
li:has(> input[type="checkbox"]) { list-style: none; margin-left: -1.4em; }
.math-display { margin: 1em 0; text-align: center; overflow-x: auto; }
.diagram { margin: 1em 0; text-align: center; }
.diagram svg { max-width: 100%; height: auto; }
.diagram-error { color: #cf222e; white-space: pre-wrap; text-align: left; }
.toc { padding: 10px 16px; margin: 1em 0; border: 1px solid #e3e5e8; border-radius: 6px; background: #f6f7f9; }
.toc a { display: block; text-decoration: none; }
.toc a:hover { text-decoration: underline; }
.markdown-alert { margin: 1em 0; padding: 0.5em 1em; border-left: 4px solid #2f6fde; }
.markdown-alert-title { font-weight: 600; margin: 0 0 0.25em; }
.markdown-alert-tip { border-left-color: #1a7f37; }
.markdown-alert-important { border-left-color: #8250df; }
.markdown-alert-warning { border-left-color: #9a6700; }
.markdown-alert-caution { border-left-color: #cf222e; }
.footnotes { margin-top: 3em; font-size: 0.9em; color: #6b7280; border-top: 1px solid #e3e5e8; }
@media print {
  body { max-width: none; padding: 0; }
  pre, table, .diagram, .math-display, img { break-inside: avoid; }
  h1, h2, h3, h4 { break-after: avoid; }
  a { color: inherit; }
}
`;

const escapeHtml = (text: string) =>
  text.replace(/[&<>"]/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[ch]!);

/** 組成完整的 HTML 文件。 */
export function htmlDocument(title: string, body: string): string {
  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="generator" content="Marklight">
<title>${escapeHtml(title)}</title>
<style>${EXPORT_CSS}</style>
</head>
<body>
${body}
</body>
</html>
`;
}

export interface ExportOptions {
  /** 把圖片位置換成別的網址；列印時用來把本機相對路徑轉成 WebView 載得到的網址。 */
  mapImageSrc?: (src: string) => string;
}

/**
 * 處理核心輸出的 HTML 片段：公式轉 MathML、Mermaid 轉 SVG、[toc] 轉目錄。
 * 回傳處理完的容器元素（尚未接到頁面上）。
 */
export async function prepareExportBody(
  coreHtml: string,
  options: ExportOptions = {},
): Promise<HTMLElement> {
  const root = document.createElement("div");
  // 來源是 Rust 核心的輸出，文件裡的原始 HTML 已在核心經過白名單消毒
  root.innerHTML = coreHtml;

  for (const el of root.querySelectorAll<HTMLElement>("[data-math-style]")) {
    const display = el.dataset.mathStyle === "display";
    const holder = document.createElement(display ? "div" : "span");
    holder.className = display ? "math-display" : "math-inline";
    holder.innerHTML = renderMathML((el.textContent ?? "").trim(), display);
    el.replaceWith(holder);
  }

  for (const code of root.querySelectorAll<HTMLElement>("pre > code.language-mermaid")) {
    const figure = document.createElement("div");
    figure.className = "diagram";
    const result = await renderDiagram((code.textContent ?? "").trim(), false);
    if ("svg" in result) {
      figure.innerHTML = result.svg;
    } else {
      figure.classList.add("diagram-error");
      figure.textContent = `圖表語法有誤：${result.error}`;
    }
    code.parentElement!.replaceWith(figure);
  }

  const headings = [...root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")];
  for (const p of root.querySelectorAll("p")) {
    if (!/^\[toc\]$/i.test((p.textContent ?? "").trim())) continue;
    const nav = document.createElement("nav");
    nav.className = "toc";
    const top = Math.min(6, ...headings.map((h) => Number(h.tagName[1])));
    for (const heading of headings) {
      // comrak 把錨點放在標題裡的 <a id="…">
      const id = heading.id || heading.querySelector("a[id]")?.id;
      const link = document.createElement("a");
      link.textContent = heading.textContent?.trim() ?? "";
      if (id) link.href = `#${id}`;
      link.style.paddingLeft = `${(Number(heading.tagName[1]) - top) * 1.5}em`;
      nav.append(link);
    }
    p.replaceWith(nav);
  }

  if (options.mapImageSrc) {
    for (const img of root.querySelectorAll("img")) {
      const src = img.getAttribute("src");
      if (src) img.setAttribute("src", options.mapImageSrc(src));
    }
  }
  for (const el of root.querySelectorAll("[data-sourcepos]")) {
    el.removeAttribute("data-sourcepos");
  }
  return root;
}

/** 匯出檔名與標題：取第一個標題，沒有就用檔名。 */
export function exportTitle(body: HTMLElement, fallback: string): string {
  return body.querySelector("h1,h2,h3")?.textContent?.trim() || fallback;
}

/**
 * 把內容放進列印專用的區域。畫面上看不到它；列印時樣式表會隱藏應用程式介面、
 * 只印這一塊。等圖片載入完才回傳，避免印出空白圖框。
 */
export async function stagePrint(body: HTMLElement): Promise<void> {
  let root = document.getElementById("print-root");
  if (!root) {
    root = document.createElement("div");
    root.id = "print-root";
    const style = document.createElement("style");
    style.id = "print-style";
    // 把匯出樣式的 body 選擇器換成列印區域
    style.textContent = `@media print {\n${EXPORT_CSS.replace(/\bbody\b/g, "#print-root").replace(/:root \{[^}]*\}/, "")}\n}`;
    document.head.append(style);
    document.body.append(root);
  }
  // 列印區域在應用程式的頁面裡：拿掉 id 與 name，避免和介面元素的 id 相同
  for (const el of body.querySelectorAll("[id], [name]")) {
    el.removeAttribute("id");
    el.removeAttribute("name");
  }
  root.replaceChildren(...body.childNodes);
  await Promise.all(
    [...root.querySelectorAll("img")].map((img) =>
      img.complete
        ? null
        : Promise.race([
            new Promise((resolve) => {
              img.addEventListener("load", resolve, { once: true });
              img.addEventListener("error", resolve, { once: true });
            }),
            new Promise((resolve) => setTimeout(resolve, 5000)),
          ]),
    ),
  );
}
