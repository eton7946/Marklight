// 匯出：把核心產生的 HTML 補上公式、圖表、目錄，組成可獨立開啟的單一 HTML 檔，
// 或放進列印專用的區域交給系統列印（另存成 PDF）。

import { LanguageDescription } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { classHighlighter, highlightCode } from "@lezer/highlight";

import { renderDiagram } from "./diagram";
import { renderMathML, replaceMathElements } from "./math";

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
.tok-keyword, .tok-operatorKeyword, .tok-modifier { color: #cf222e; }
.tok-string, .tok-string2, .tok-regexp { color: #0a3069; }
.tok-number, .tok-bool, .tok-atom, .tok-literal { color: #0550ae; }
.tok-comment { color: #6e7781; font-style: italic; }
.tok-typeName, .tok-className, .tok-namespace { color: #953800; }
.tok-variableName.tok-definition, .tok-propertyName.tok-definition, .tok-macroName { color: #8250df; }
.tok-meta, .tok-labelName { color: #6e7781; }
.tok-heading { font-weight: 600; }
.tok-link, .tok-url { color: #2f6fde; }
.tok-invalid { color: #cf222e; }
li:has(> input[type="checkbox"]) { list-style: none; margin-left: -1.4em; }
pre.numbered .line { display: block; position: relative; padding-left: 3.4em; }
pre.numbered .line::before {
  content: attr(data-line); position: absolute; left: 0; width: 2.4em;
  text-align: right; color: #8b929c; user-select: none;
}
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

/**
 * 替程式碼區塊上色。語法解析器依語言動態載入；不認得的語言維持原樣。
 * 輸出只有帶類別名稱的 <span>，樣式在 EXPORT_CSS 裡。
 */
export async function highlightCodeBlocks(root: ParentNode): Promise<void> {
  for (const code of root.querySelectorAll<HTMLElement>('pre > code[class*="language-"]')) {
    const name = /language-([^\s]+)/.exec(code.className)?.[1] ?? "";
    if (name === "mermaid" || name === "math" || code.hasAttribute("data-math-style")) continue;
    const description = LanguageDescription.matchLanguageName(languages, name, true);
    if (!description) continue;
    try {
      const support = await description.load();
      const text = code.textContent ?? "";
      const out = document.createDocumentFragment();
      highlightCode(
        text,
        support.language.parser.parse(text),
        classHighlighter,
        (piece, classes) => {
          if (!classes) {
            out.append(piece);
            return;
          }
          const span = document.createElement("span");
          span.className = classes;
          span.textContent = piece;
          out.append(span);
        },
        () => out.append("\n"),
      );
      code.replaceChildren(out);
    } catch {
      // 語法定義載入失敗：這一塊不上色，其餘照常
    }
  }
}

export interface ExportOptions {
  /** 把圖片位置換成別的網址；列印時用來把本機相對路徑轉成 WebView 載得到的網址。 */
  mapImageSrc?: (src: string) => string;
  /** 程式碼區塊加上行號。 */
  codeLineNumbers?: boolean;
  /** `[toc]` 目錄顯示到第幾層標題；沒給就全部顯示。 */
  tocDepth?: number;
}

/**
 * 把程式碼區塊的內容一行一行包起來並標上行號（由樣式表顯示）。
 * 上色後的片段如果跨行（多行註解、字串），會在換行處切開，各行保有原本的顏色。
 */
export function numberCodeLines(root: ParentNode): void {
  for (const code of root.querySelectorAll<HTMLElement>("pre > code")) {
    if (code.hasAttribute("data-math-style")) continue;
    const lines: HTMLElement[] = [];
    const newLine = () => {
      const line = document.createElement("span");
      line.className = "line";
      line.dataset.line = String(lines.length + 1);
      lines.push(line);
      return line;
    };
    let line = newLine();
    for (const node of [...code.childNodes]) {
      const parts = (node.textContent ?? "").split("\n");
      parts.forEach((part, index) => {
        if (index > 0) {
          // 換行字元留在行尾：複製匯出的程式碼時才有換行
          line.append("\n");
          line = newLine();
        }
        if (part === "") return;
        if (node instanceof HTMLElement) {
          const piece = node.cloneNode(false) as HTMLElement;
          piece.textContent = part;
          line.append(piece);
        } else {
          line.append(part);
        }
      });
    }
    // 內容以換行結尾時，最後會多出一個空行，不算
    if (lines.length > 1 && lines[lines.length - 1].childNodes.length === 0) lines.pop();
    code.replaceChildren(...lines);
    code.parentElement!.classList.add("numbered");
  }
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

  replaceMathElements(root, renderMathML);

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

  const depth = options.tocDepth ?? 6;
  const headings = [...root.querySelectorAll<HTMLElement>("h1,h2,h3,h4,h5,h6")].filter(
    (h) => Number(h.tagName[1]) <= depth,
  );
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

  await highlightCodeBlocks(root);
  if (options.codeLineNumbers) numberCodeLines(root);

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
  await imagesSettled(root);
}

/** 等裡面的圖片都載入完（或失敗、或等太久）。 */
function imagesSettled(root: HTMLElement): Promise<unknown> {
  return Promise.all(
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

/**
 * 把本機圖片換成 data: 網址，匯出的 HTML 才能單獨帶著走。
 * `toDataUri` 讀不到（檔案不存在、太大、不是圖片）的圖片維持原本的路徑。
 * 回傳沒有內嵌成功的圖片路徑，讓呼叫端可以告知使用者。
 */
export async function embedLocalImages(
  body: HTMLElement,
  resolve: (src: string) => string | null,
  toDataUri: (absolutePath: string) => Promise<string>,
): Promise<string[]> {
  const failed: string[] = [];
  const cache = new Map<string, Promise<string | null>>();
  for (const img of body.querySelectorAll("img[src]")) {
    const src = img.getAttribute("src")!;
    const local = resolve(src);
    if (!local) continue;
    // 同一張圖出現多次只讀一次
    let job = cache.get(local);
    if (!job) {
      job = toDataUri(local).catch(() => null);
      cache.set(local, job);
    }
    const uri = await job;
    if (uri) img.setAttribute("src", uri);
    else if (!failed.includes(src)) failed.push(src);
  }
  return failed;
}

/**
 * 複製到剪貼簿用的 HTML：貼到 Word、郵件這類軟體時保留格式。
 * 公式換回 TeX 原文（那些軟體看不懂排版後的標記），並拿掉只有編輯器用得到的屬性。
 */
export function clipboardHtml(coreHtml: string): string {
  const root = document.createElement("div");
  // 來源是 Rust 核心的輸出，已經過白名單消毒
  root.innerHTML = coreHtml;
  for (const el of root.querySelectorAll<HTMLElement>("[data-math-style]")) {
    const display = el.dataset.mathStyle === "display";
    const tex = (el.textContent ?? "").trim();
    const target = el.parentElement?.tagName === "PRE" ? el.parentElement : el;
    if (display) {
      const block = document.createElement("p");
      block.textContent = `$$${tex}$$`;
      target.replaceWith(block);
    } else {
      target.replaceWith(`$${tex}$`);
    }
  }
  for (const el of root.querySelectorAll("*")) {
    for (const name of el.getAttributeNames()) {
      if (name === "id" || name.startsWith("data-") || name.startsWith("aria-")) {
        el.removeAttribute(name);
      }
    }
  }
  // 標題裡給錨點用的空連結，貼出去只會變成多餘的東西
  for (const anchor of root.querySelectorAll("a.anchor")) anchor.remove();
  return root.innerHTML.trim();
}

/** 匯出成圖片時的版面寬度（CSS 像素），和匯出 HTML 的內容寬度一致。 */
const IMAGE_WIDTH = 884;
/** 畫布的大小有上限，超過了瀏覽器會畫出空白。取各家 WebView 都撐得住的保守值。 */
const MAX_SIDE = 16000;
const MAX_AREA = 64_000_000;

/**
 * 依內容的大小決定輸出倍率：平常用 2 倍（高解析度螢幕上才清楚），
 * 文件很長時降到 1 倍；連 1 倍都放不下就回傳 null。
 */
export function imageScale(width: number, height: number): number | null {
  for (const scale of [2, 1.5, 1]) {
    const [w, h] = [width * scale, height * scale];
    if (w <= MAX_SIDE && h <= MAX_SIDE && w * h <= MAX_AREA) return scale;
  }
  return null;
}

export class ImageTooLargeError extends Error {}

/**
 * 把匯出的內容畫成一張 PNG。做法是把排好版的內容放進 SVG 再畫到畫布上，
 * 所以圖片必須先內嵌（embedLocalImages），外部網址的圖片可能畫不出來。
 */
export async function renderPng(body: HTMLElement): Promise<Blob> {
  // 嵌入的網頁與影音沒辦法畫進圖片，換成一行說明
  for (const el of body.querySelectorAll("iframe, video, audio")) {
    const note = document.createElement("p");
    note.textContent = `（嵌入的內容：${el.getAttribute("src") ?? ""}）`;
    el.replaceWith(note);
  }
  for (const el of body.querySelectorAll("[id], [name]")) {
    el.removeAttribute("id");
    el.removeAttribute("name");
  }
  // 放在畫面外排版；真正要畫的是裡面那一層，它自己沒有位移
  const holder = document.createElement("div");
  holder.style.cssText = "position:fixed;left:-100000px;top:0;pointer-events:none;";
  const style = document.createElement("style");
  style.textContent =
    EXPORT_CSS.replace(/\bbody\b/g, "#image-root").replace(/:root \{[^}]*\}/, "") +
    // 圖片不能捲動：太寬的程式碼改成折行，公式不要出現捲軸
    "\n#image-root pre { overflow: visible; white-space: pre-wrap; overflow-wrap: anywhere; }" +
    "\n#image-root .math-display { overflow: visible; }";
  const root = document.createElement("div");
  root.id = "image-root";
  root.style.cssText = `width:${IMAGE_WIDTH}px;max-width:none;margin:0;box-sizing:border-box;`;
  root.append(...body.childNodes);
  holder.append(style, root);
  document.body.append(holder);
  try {
    await imagesSettled(root);
    const scale = imageScale(root.offsetWidth, root.offsetHeight);
    if (scale === null) throw new ImageTooLargeError();
    const { toBlob } = await import("html-to-image");
    const blob = await toBlob(root, {
      pixelRatio: scale,
      backgroundColor: "#ffffff",
      // 匯出的內容只用系統字型，公式是 MathML；不必把介面的網頁字型塞進去
      skipFonts: true,
      // 載不到的圖片留白，不要讓整張圖失敗
      imagePlaceholder: "data:image/gif;base64,R0lGODlhAQABAAAAACH5BAEKAAEALAAAAAABAAEAAAICTAEAOw==",
    });
    if (!blob) throw new Error("畫不出圖片");
    return blob;
  } finally {
    holder.remove();
  }
}
