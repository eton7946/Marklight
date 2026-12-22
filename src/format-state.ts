// 游標或選取範圍目前套用了哪些格式：工具列用它決定哪些按鈕要亮起，
// 格式指令用它找出要拿掉的標記。

import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";

export type InlineKind = "bold" | "italic" | "strikethrough" | "inlineCode" | "underline";

export type LineKind = "quote" | "bullet" | "ordered" | "task";

/** 行首是不是引用或某種清單。 */
export const LINE_PATTERNS: Record<LineKind, RegExp> = {
  quote: /^\s*> ?/,
  bullet: /^\s*[-*+] (?!\[[ xX]\] )/,
  ordered: /^\s*\d+[.)] /,
  task: /^\s*[-*+] \[[ xX]\] /,
};

const HEADING = /^(#{1,6})(?:[ \t]+|$)/;

const NODES: Record<Exclude<InlineKind, "underline">, string> = {
  bold: "StrongEmphasis",
  italic: "Emphasis",
  strikethrough: "Strikethrough",
  inlineCode: "InlineCode",
};

/** 一段行內格式：整段（含標記）與標記裡面的內容範圍。 */
export interface InlineSpan {
  from: number;
  to: number;
  innerFrom: number;
  innerTo: number;
}

type Node = ReturnType<typeof syntaxTree>["topNode"];

/** 範圍在不在這一段裡面。只有游標時，停在標記外緣不算（在那裡打的字不會套用格式）。 */
const covers = (span: { from: number; to: number }, from: number, to: number) =>
  from === to ? span.from < from && span.to > to : span.from <= from && span.to >= to;

/** 完整涵蓋 `from`–`to` 的行內格式；沒有就回傳 null。 */
export function enclosingInline(
  state: EditorState,
  kind: InlineKind,
  from: number,
  to: number,
): InlineSpan | null {
  if (kind === "underline") {
    // 底線是 <u> 標籤，不是 Markdown 節點：在同一行裡找成對的標籤
    const line = state.doc.lineAt(from);
    if (to > line.to) return null;
    for (const match of line.text.matchAll(/<u>(.*?)<\/u>/gi)) {
      const start = line.from + match.index;
      const span = { from: start, to: start + match[0].length };
      if (covers(span, from, to)) {
        return { ...span, innerFrom: span.from + 3, innerTo: span.to - 4 };
      }
    }
    return null;
  }
  for (const side of [1, -1] as const) {
    for (let node: Node | null = syntaxTree(state).resolveInner(from, side); node; node = node.parent) {
      if (node.name !== NODES[kind] || !covers(node, from, to)) continue;
      const { firstChild, lastChild } = node;
      if (!firstChild?.name.endsWith("Mark") || !lastChild?.name.endsWith("Mark")) continue;
      return { from: node.from, to: node.to, innerFrom: firstChild.to, innerTo: lastChild.from };
    }
  }
  return null;
}

const LITERAL_BLOCK = /^(FencedCode|CodeBlock|BlockMath|FrontMatter|HTMLBlock|CommentBlock)$/;

/** 位置在不在程式碼區塊、公式區塊、front matter 這類內容要原樣保留的區塊裡。 */
export function inLiteralBlock(state: EditorState, pos: number): boolean {
  for (const side of [-1, 1] as const) {
    for (let node: Node | null = syntaxTree(state).resolveInner(pos, side); node; node = node.parent) {
      if (LITERAL_BLOCK.test(node.name) && node.from <= pos && node.to >= pos) {
        // 剛好在區塊的下一行行首時，node.to 可能等於 pos，但那一行已經不屬於它
        const line = state.doc.lineAt(pos);
        if (node.to > line.from || node.to === state.doc.length) return true;
      }
    }
  }
  return false;
}

export type ActiveFormats = Record<InlineKind | LineKind, boolean> & {
  /** 標題層級；一般段落是 0。 */
  heading: number;
};

export function activeFormats(state: EditorState): ActiveFormats {
  const { from, to, head } = state.selection.main;
  const { text } = state.doc.lineAt(head);
  const literal = inLiteralBlock(state, head);
  const inline = (kind: InlineKind) => !literal && enclosingInline(state, kind, from, to) !== null;
  const line = (kind: LineKind) => !literal && LINE_PATTERNS[kind].test(text);
  return {
    heading: literal ? 0 : (HEADING.exec(text)?.[1].length ?? 0),
    bold: inline("bold"),
    italic: inline("italic"),
    strikethrough: inline("strikethrough"),
    inlineCode: inline("inlineCode"),
    underline: inline("underline"),
    quote: line("quote"),
    bullet: line("bullet"),
    ordered: line("ordered"),
    task: line("task"),
  };
}
