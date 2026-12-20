// Markdown 解析器的擴充語法：公式與螢光標記。
// 預設值對照 Typora 文件：區塊公式一律開啟，行內公式與螢光標記要在偏好設定開啟。

import { Facet } from "@codemirror/state";
import { tags as t } from "@lezer/highlight";
import type { MarkdownConfig } from "@lezer/markdown";

const DOLLAR = 36;
const EQUALS = 61;
const BACKSLASH = 92;
const BRACKET_OPEN = 91;
const CARET = 94;

/**
 * YAML front matter：文件最開頭、用 `---` 包起來的中繼資料。
 * 只在第一行成立；內容不當成 Markdown 解析，否則會被看成分隔線或標題。
 */
export const frontMatter: MarkdownConfig = {
  defineNodes: [
    { name: "FrontMatter", block: true },
    { name: "FrontMatterMark", style: t.processingInstruction },
  ],
  parseBlock: [
    {
      name: "FrontMatter",
      before: "HorizontalRule",
      parse(cx, line) {
        if (cx.lineStart !== 0 || !/^---\s*$/.test(line.text)) return false;

        // 先確認後面真的有結尾的 ---，再開始吃行；否則文件開頭單純的分隔線
        // 會被誤判。解析器沒有公開「往後看多行」的介面，這裡直接讀輸入內容
        // （input 是內部欄位），只看前 64 KB，front matter 不會比這更長。
        const input = (cx as unknown as { input?: { length: number; read(from: number, to: number): string } }).input;
        if (!input) return false;
        const head = input.read(0, Math.min(input.length, 65536));
        if (!/^---[ \t]*\n(?:.*\n)*?(?:---|\.\.\.)[ \t]*(?:\n|$)/.test(head)) return false;

        const marks = [cx.elt("FrontMatterMark", 0, 3)];
        let to = line.text.length;
        while (cx.nextLine()) {
          to = cx.lineStart + line.text.length;
          if (/^(---|\.\.\.)\s*$/.test(line.text)) {
            marks.push(cx.elt("FrontMatterMark", cx.lineStart, cx.lineStart + 3));
            cx.nextLine();
            break;
          }
        }
        cx.addElement(cx.elt("FrontMatter", 0, to, marks));
        return true;
      },
    },
  ],
};

/**
 * 區塊公式：
 *
 *     $$
 *     E = mc^2
 *     $$
 *
 * 也接受寫在同一行的 `$$ E = mc^2 $$`。
 */
export const blockMath: MarkdownConfig = {
  defineNodes: [
    { name: "BlockMath", block: true },
    { name: "BlockMathMark", style: t.processingInstruction },
  ],
  parseBlock: [
    {
      name: "BlockMath",
      before: "FencedCode",
      endLeaf: (_cx, line) => line.text.startsWith("$$", line.pos),
      parse(cx, line) {
        if (line.next !== DOLLAR || !line.text.startsWith("$$", line.pos)) {
          return false;
        }
        const from = cx.lineStart + line.pos;
        const rest = line.text.slice(line.pos + 2);
        const open = cx.elt("BlockMathMark", from, from + 2);

        // 單行寫法
        const single = /^(.*\S.*)\$\$\s*$/.exec(rest);
        if (single) {
          const closeFrom = from + 2 + single[1].length;
          const to = closeFrom + 2;
          cx.nextLine();
          cx.addElement(
            cx.elt("BlockMath", from, to, [
              open,
              cx.elt("BlockMathMark", closeFrom, to),
            ]),
          );
          return true;
        }
        // 開頭行除了 $$ 之外不能有其他內容
        if (rest.trim() !== "") return false;

        const marks = [open];
        let to = cx.lineStart + line.text.length;
        // line.depth 是解析器內部欄位（型別宣告沒列出）：小於 cx.depth 代表
        // 這一行已經離開目前的清單或引用，公式區塊必須在此結束。
        const stillInside = () =>
          (line as unknown as { depth: number }).depth >= cx.depth;
        while (cx.nextLine() && stillInside()) {
          to = cx.lineStart + line.text.length;
          if (/^\$\$\s*$/.test(line.text.slice(line.pos))) {
            const closeFrom = cx.lineStart + line.pos;
            marks.push(cx.elt("BlockMathMark", closeFrom, closeFrom + 2));
            cx.nextLine();
            break;
          }
        }
        cx.addElement(cx.elt("BlockMath", from, to, marks));
        return true;
      },
    },
  ],
};

/**
 * 行內公式 `$x^2$`。為了不把「$5 和 $10」這類金額誤判成公式，採用 Pandoc 的規則：
 * 開頭的 `$` 後面不能是空白，結尾的 `$` 前面不能是空白、後面不能接數字。
 */
export const inlineMath: MarkdownConfig = {
  defineNodes: [
    { name: "InlineMath" },
    { name: "InlineMathMark", style: t.processingInstruction },
  ],
  parseInline: [
    {
      name: "InlineMath",
      before: "Emphasis",
      parse(cx, next, pos) {
        if (next !== DOLLAR || cx.char(pos - 1) === DOLLAR) return -1;
        const size = cx.char(pos + 1) === DOLLAR ? 2 : 1;
        const start = pos + size;
        if (start >= cx.end || /\s/.test(cx.slice(start, start + 1))) return -1;

        for (let i = start; i < cx.end; i++) {
          const ch = cx.char(i);
          if (ch === BACKSLASH) {
            i++;
            continue;
          }
          if (ch !== DOLLAR) continue;
          if (size === 2 && cx.char(i + 1) !== DOLLAR) continue;
          if (i === start || /\s/.test(cx.slice(i - 1, i))) continue;
          const end = i + size;
          if (size === 1 && /\d/.test(cx.slice(end, end + 1))) continue;
          return cx.addElement(
            cx.elt("InlineMath", pos, end, [
              cx.elt("InlineMathMark", pos, start),
              cx.elt("InlineMathMark", i, end),
            ]),
          );
        }
        return -1;
      },
    },
  ],
};

/**
 * GitLab / GitHub 風格的行內公式：`` $`x^2`$ ``。
 * （同一個設定也讓 ```` ```math ```` 區塊顯示成公式，那部分不需要改解析規則。）
 */
export const codeMath: MarkdownConfig = {
  defineNodes: [
    { name: "InlineMath" },
    { name: "InlineMathMark", style: t.processingInstruction },
  ],
  parseInline: [
    {
      name: "CodeMath",
      before: "InlineCode",
      parse(cx, next, pos) {
        if (next !== DOLLAR || cx.char(pos + 1) !== 96 /* ` */) return -1;
        const start = pos + 2;
        for (let i = start; i < cx.end - 1; i++) {
          if (cx.char(i) === 96 && cx.char(i + 1) === DOLLAR) {
            if (i === start) return -1;
            return cx.addElement(
              cx.elt("InlineMath", pos, i + 2, [
                cx.elt("InlineMathMark", pos, start),
                cx.elt("InlineMathMark", i, i + 2),
              ]),
            );
          }
        }
        return -1;
      },
    },
  ],
};

/**
 * LaTeX 風格的分隔符號：行內 `\(…\)`、獨立顯示 `\[…\]`。
 * `\[` 與 `\]` 各自獨佔一行時是區塊公式，其餘情況是段落裡的行內元素。
 * 要排在跳脫規則之前，否則 `\(` 會先被當成跳脫的括號。
 */
export const bracketMath: MarkdownConfig = {
  defineNodes: [
    { name: "InlineMath" },
    { name: "InlineMathMark", style: t.processingInstruction },
    { name: "BlockMath", block: true },
    { name: "BlockMathMark", style: t.processingInstruction },
  ],
  parseBlock: [
    {
      name: "BracketBlockMath",
      before: "FencedCode",
      endLeaf: (_cx, line) => /^\\\[\s*$/.test(line.text.slice(line.pos)),
      parse(cx, line) {
        if (line.next !== BACKSLASH || !/^\\\[\s*$/.test(line.text.slice(line.pos))) {
          return false;
        }
        const from = cx.lineStart + line.pos;
        const marks = [cx.elt("BlockMathMark", from, from + 2)];
        let to = cx.lineStart + line.text.length;
        const stillInside = () =>
          (line as unknown as { depth: number }).depth >= cx.depth;
        while (cx.nextLine() && stillInside()) {
          to = cx.lineStart + line.text.length;
          if (/^\\\]\s*$/.test(line.text.slice(line.pos))) {
            const closeFrom = cx.lineStart + line.pos;
            marks.push(cx.elt("BlockMathMark", closeFrom, closeFrom + 2));
            cx.nextLine();
            break;
          }
        }
        cx.addElement(cx.elt("BlockMath", from, to, marks));
        return true;
      },
    },
  ],
  parseInline: [
    {
      name: "BracketMath",
      before: "Escape",
      parse(cx, next, pos) {
        if (next !== BACKSLASH) return -1;
        const open = cx.char(pos + 1);
        const close = open === 40 /* ( */ ? 41 : open === BRACKET_OPEN ? 93 : -1;
        if (close < 0) return -1;
        for (let i = pos + 2; i < cx.end - 1; i++) {
          if (cx.char(i) !== BACKSLASH) continue;
          if (cx.char(i + 1) === close) {
            if (cx.slice(pos + 2, i).trim() === "") return -1;
            return cx.addElement(
              cx.elt("InlineMath", pos, i + 2, [
                cx.elt("InlineMathMark", pos, pos + 2),
                cx.elt("InlineMathMark", i, i + 2),
              ]),
            );
          }
          // 公式裡的 \\、\alpha 等：跳過反斜線後面那個字元
          i++;
        }
        return -1;
      },
    },
  ],
};

const HighlightDelim = { resolve: "Highlight", mark: "HighlightMark" };

/** 螢光標記 `==文字==`。 */
export const highlight: MarkdownConfig = {
  defineNodes: [
    { name: "Highlight" },
    { name: "HighlightMark", style: t.processingInstruction },
  ],
  parseInline: [
    {
      name: "Highlight",
      after: "Emphasis",
      parse(cx, next, pos) {
        if (
          next !== EQUALS ||
          cx.char(pos + 1) !== EQUALS ||
          cx.char(pos + 2) === EQUALS ||
          cx.char(pos - 1) === EQUALS
        ) {
          return -1;
        }
        const before = cx.slice(pos - 1, pos);
        const after = cx.slice(pos + 2, pos + 3);
        return cx.addDelimiter(
          HighlightDelim,
          pos,
          pos + 2,
          !/\s|^$/.test(after),
          !/\s|^$/.test(before),
        );
      },
    },
  ],
};

/**
 * 註腳：內文裡的 `[^1]` 是參照，行首的 `[^1]:` 是定義。
 * 排在連結規則之前，否則 `[^1]` 會被當成參照式連結。
 */
export const footnote: MarkdownConfig = {
  defineNodes: [
    { name: "FootnoteReference" },
    { name: "FootnoteLabel", style: t.labelName },
  ],
  parseInline: [
    {
      name: "Footnote",
      before: "Link",
      parse(cx, next, pos) {
        if (next !== BRACKET_OPEN || cx.char(pos + 1) !== CARET) return -1;
        const match = /^\[\^([^\s\[\]]+)\]/.exec(cx.slice(pos, Math.min(cx.end, pos + 80)));
        if (!match) return -1;
        const end = pos + match[0].length;
        const atLineStart = pos === cx.offset || cx.slice(pos - 1, pos) === "\n";
        if (atLineStart && cx.char(end) === 58 /* : */) {
          return cx.addElement(cx.elt("FootnoteLabel", pos, end + 1));
        }
        return cx.addElement(cx.elt("FootnoteReference", pos, end));
      },
    },
  ],
};

export interface SyntaxSettings {
  inlineMath: boolean;
  highlight: boolean;
  /** GitHub 風格的提示區塊：`> [!NOTE]` */
  alerts: boolean;
  /** GitLab / GitHub 風格的公式：```` ```math ```` 區塊與 `` $`x`$ `` */
  mathCode: boolean;
  /** LaTeX 風格的分隔符號：`\(…\)` 與 `\[…\]` */
  mathBrackets: boolean;
}

/** 讓裝飾規則讀得到目前的語法設定（提示區塊是樣式層的判斷，不在解析器裡）。 */
export const syntaxFacet = Facet.define<SyntaxSettings, SyntaxSettings>({
  combine: (values) =>
    values[0] ?? {
      inlineMath: false,
      highlight: false,
      alerts: false,
      mathCode: false,
      mathBrackets: false,
    },
});

export function markdownExtensions(
  settings: Partial<Omit<SyntaxSettings, "alerts">>,
): MarkdownConfig[] {
  return [
    frontMatter,
    blockMath,
    footnote,
    ...(settings.mathBrackets ? [bracketMath] : []),
    ...(settings.mathCode ? [codeMath] : []),
    ...(settings.inlineMath ? [inlineMath] : []),
    ...(settings.highlight ? [highlight] : []),
  ];
}
