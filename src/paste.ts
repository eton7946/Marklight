// 貼上網頁或文書軟體的內容時，把 HTML 轉成 Markdown。

import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import TurndownService from "turndown";
// @ts-expect-error 這個套件沒有型別宣告
import { gfm } from "turndown-plugin-gfm";

/** 有這些標籤才值得轉換；只有 <span>、<div> 的多半是從編輯器複製的純文字或程式碼。 */
const STRUCTURAL =
  /<(a|b|strong|i|em|u|s|del|strike|h[1-6]|ul|ol|li|table|img|blockquote|pre|code|hr|sup|sub|mark)\b/i;

let service: TurndownService | undefined;

function turndown(): TurndownService {
  if (service) return service;
  service = new TurndownService({
    headingStyle: "atx",
    hr: "---",
    bulletListMarker: "-",
    codeBlockStyle: "fenced",
    emDelimiter: "*",
    strongDelimiter: "**",
  });
  service.use(gfm);
  service.remove(["style", "script", "meta", "title", "head", "noscript", "template", "button"]);

  const weight = (node: HTMLElement) => node.style?.fontWeight ?? "";
  const isBoldWeight = (value: string) => value === "bold" || Number(value) >= 600;

  // Google 文件把整段內容包在 <b style="font-weight:normal"> 裡，那不是粗體
  service.addRule("notReallyBold", {
    filter: (node) =>
      (node.nodeName === "B" || node.nodeName === "STRONG") &&
      /^(normal|[1-4]00)$/.test(weight(node as HTMLElement)),
    replacement: (content) => content,
  });
  // Google 文件與 Word 的粗體、斜體、刪除線常常寫在 <span style> 上
  service.addRule("styledSpan", {
    filter: (node) => {
      if (node.nodeName !== "SPAN") return false;
      const style = (node as HTMLElement).style;
      return (
        isBoldWeight(style.fontWeight) ||
        style.fontStyle === "italic" ||
        /line-through/.test(style.textDecoration + style.textDecorationLine)
      );
    },
    replacement: (content, node) => {
      const style = (node as HTMLElement).style;
      const text = content.trim();
      if (text === "") return content;
      let out = text;
      if (/line-through/.test(style.textDecoration + style.textDecorationLine)) out = `~~${out}~~`;
      if (style.fontStyle === "italic") out = `*${out}*`;
      if (isBoldWeight(style.fontWeight)) out = `**${out}**`;
      // 前後的空白留在標記外面，否則 `** 粗體**` 不會被當成粗體
      return content.replace(text, out);
    },
  });
  // 外掛的刪除線只用一個 ~，改成 GFM 標準的兩個
  service.addRule("strikethrough", {
    filter: ["del", "s", "strike" as keyof HTMLElementTagNameMap],
    replacement: (content) => (content.trim() ? `~~${content}~~` : content),
  });
  // 預設的清單項目在符號後面放三個空白，改成一個，接續行跟著縮兩格（有序清單三格）
  service.addRule("listItem", {
    filter: "li",
    replacement: (content, node, options) => {
      const parent = node.parentNode as HTMLElement | null;
      let prefix = `${options.bulletListMarker} `;
      if (parent?.nodeName === "OL") {
        const start = Number(parent.getAttribute("start") ?? 1);
        const index = Array.prototype.indexOf.call(parent.children, node);
        prefix = `${start + index}. `;
      }
      const body = content
        .replace(/^\n+/, "")
        .replace(/\n+$/, "\n")
        .replace(/\n/gm, `\n${" ".repeat(prefix.length)}`);
      return prefix + body.trimEnd() + (node.nextSibling ? "\n" : "");
    },
  });
  service.addRule("underline", {
    filter: ["u", "ins"],
    replacement: (content) => (content.trim() ? `<u>${content}</u>` : content),
  });
  service.addRule("mark", {
    filter: ["mark"],
    replacement: (content) => (content.trim() ? `<mark>${content}</mark>` : content),
  });
  service.addRule("subSup", {
    filter: ["sub", "sup"],
    replacement: (content, node) => {
      const tag = node.nodeName.toLowerCase();
      return content.trim() ? `<${tag}>${content}</${tag}>` : content;
    },
  });
  return service;
}

/**
 * 把剪貼簿裡的 HTML 轉成 Markdown。內容沒有任何結構（只是包了樣式的文字）
 * 或轉換失敗時回傳 null，呼叫端就照一般的純文字貼上。
 */
export function htmlToMarkdown(html: string): string | null {
  // Windows 的剪貼簿會在片段前後加上這兩個註解
  const fragment = /<!--StartFragment-->([\s\S]*)<!--EndFragment-->/.exec(html)?.[1] ?? html;
  if (!STRUCTURAL.test(fragment)) return null;
  try {
    const markdown = turndown()
      .turndown(fragment)
      .replace(/\u00a0/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
    return markdown === "" ? null : markdown;
  } catch {
    return null;
  }
}

/** 游標在程式碼、公式、front matter、HTML 區塊裡時，貼上的東西一律當純文字。 */
export function pastesAsPlainText(state: EditorState): boolean {
  const { head } = state.selection.main;
  for (const side of [-1, 1] as const) {
    for (
      let node: { name: string; parent: unknown } | null = syntaxTree(state).resolveInner(head, side);
      node;
      node = node.parent as typeof node
    ) {
      if (
        /^(FencedCode|CodeBlock|InlineCode|BlockMath|InlineMath|FrontMatter|HTMLBlock|CommentBlock)$/.test(
          node.name,
        )
      ) {
        return true;
      }
    }
  }
  return false;
}

/** 剪貼簿的來源是程式編輯器（VS Code 等）：那是程式碼，不要轉換。 */
function fromCodeEditor(data: DataTransfer): boolean {
  return data.types.some((type) => /vscode|code-editor/i.test(type));
}

/** 下一次貼上是否強制用純文字（Ctrl+Shift+V）。 */
let forcePlain = false;

export const htmlPaste = [
  EditorView.domEventHandlers({
    keydown(event) {
      forcePlain =
        (event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "v";
      return false;
    },
    paste(event, view) {
      const plain = forcePlain;
      forcePlain = false;
      const data = event.clipboardData;
      if (!data || plain) return false;
      // 有圖片檔時交給圖片貼上處理
      if (Array.from(data.files).some((file) => file.type.startsWith("image/"))) return false;
      const html = data.getData("text/html");
      if (!html || fromCodeEditor(data) || pastesAsPlainText(view.state)) return false;

      const markdown = htmlToMarkdown(html);
      // 轉出來和純文字一樣（沒有任何格式）就不必介入
      if (markdown === null || markdown === data.getData("text/plain").trim()) return false;

      event.preventDefault();
      view.dispatch(view.state.replaceSelection(markdown), {
        scrollIntoView: true,
        userEvent: "input.paste",
      });
      return true;
    },
  }),
];
