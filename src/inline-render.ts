// 把一小段行內 Markdown（表格儲存格的內容）渲染成 DOM。
// 只用 createElement 與 textContent 組出結果，不經過 innerHTML，內容不會被當成 HTML 執行。

import type { MarkdownParser } from "@lezer/markdown";

import { emojiFor } from "./emoji";
import { renderMath, texOf } from "./math";

interface InlineElement {
  type: number;
  from: number;
  to: number;
  children?: readonly InlineElement[];
}

const WRAPPERS: Record<string, string> = {
  StrongEmphasis: "strong",
  Emphasis: "em",
  Strikethrough: "del",
  Highlight: "mark",
  Subscript: "sub",
  Superscript: "sup",
};

/** 這些是語法標記本身，不顯示。 */
const MARKS = /Mark$/;

export function renderInline(text: string, parser: MarkdownParser): DocumentFragment {
  const nameOf = (el: InlineElement) => parser.nodeSet.types[el.type]?.name ?? "";
  const kids = (el: InlineElement) => el.children ?? [];

  const appendText = (parent: Node, value: string) => {
    // 儲存格裡的換行（原始碼寫成 <br>）顯示成真正的換行
    value.split("\n").forEach((part, index) => {
      if (index > 0) parent.appendChild(document.createElement("br"));
      if (part) parent.appendChild(document.createTextNode(part));
    });
  };

  /** 把 [from, to) 範圍內的子節點與其間的文字依序放進 parent。 */
  const fill = (parent: Node, elements: readonly InlineElement[], from: number, to: number) => {
    let pos = from;
    for (const el of elements) {
      if (el.from > pos) appendText(parent, text.slice(pos, el.from));
      render(parent, el);
      pos = Math.max(pos, el.to);
    }
    if (to > pos) appendText(parent, text.slice(pos, to));
  };

  const render = (parent: Node, el: InlineElement) => {
    const name = nameOf(el);
    const raw = text.slice(el.from, el.to);
    if (MARKS.test(name)) return;

    const wrapper = WRAPPERS[name];
    if (wrapper) {
      const node = document.createElement(wrapper);
      fill(node, kids(el), el.from, el.to);
      parent.appendChild(node);
      return;
    }

    switch (name) {
      case "InlineCode": {
        const marks = kids(el).filter((k) => nameOf(k) === "CodeMark");
        const code = document.createElement("code");
        code.textContent =
          marks.length >= 2 ? text.slice(marks[0].to, marks[marks.length - 1].from) : raw;
        parent.appendChild(code);
        return;
      }
      case "Link": {
        const marks = kids(el).filter((k) => nameOf(k) === "LinkMark");
        const url = kids(el).find((k) => nameOf(k) === "URL");
        if (marks.length < 2 || text[marks[0].from] !== "[") {
          appendText(parent, raw);
          return;
        }
        // 不設 href：儲存格裡的連結只顯示樣式，點了是進入編輯，不會讓頁面跳走
        const link = document.createElement("span");
        link.className = "ml-link";
        if (url) link.title = text.slice(url.from, url.to);
        const inner = kids(el).filter((k) => k.from >= marks[0].to && k.to <= marks[1].from);
        fill(link, inner, marks[0].to, marks[1].from);
        parent.appendChild(link);
        return;
      }
      case "InlineMath": {
        const { tex, display } = texOf(raw);
        const math = document.createElement("span");
        math.className = "ml-math";
        math.innerHTML = renderMath(tex, display);
        parent.appendChild(math);
        return;
      }
      case "Emoji": {
        appendText(parent, emojiFor(raw.slice(1, -1)) ?? raw);
        return;
      }
      case "Escape":
        appendText(parent, raw.slice(1));
        return;
      case "HardBreak":
        parent.appendChild(document.createElement("br"));
        return;
      case "FootnoteReference": {
        const sup = document.createElement("sup");
        sup.className = "ml-footnote";
        sup.textContent = raw.slice(2, -1);
        parent.appendChild(sup);
        return;
      }
      default:
        // 圖片、HTML 標籤、網址等：照原始文字顯示
        appendText(parent, raw);
    }
  };

  const fragment = document.createDocumentFragment();
  fill(fragment, parser.parseInline(text, 0) as unknown as InlineElement[], 0, text.length);
  return fragment;
}
