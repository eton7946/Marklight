// 智慧標點：輸入時把直引號換成彎引號、連續的減號換成破折號、三個句點換成刪節號。
// 轉換發生在輸入的當下，文件裡存的就是轉換後的字元，匯出時不再另外處理。

import { syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";

export interface Replacement {
  /** 要連同游標前面幾個字元一起換掉。 */
  deleteBefore: number;
  insert: string;
}

/** 引號前面是這些（或行首）時當作前引號，否則是後引號。 */
const OPENS_AFTER = /[\s([{<“‘—–\-/「『（《]$/;

/**
 * 決定剛打的字元要不要轉換。`before` 是游標前面、同一行的文字。
 * 回傳 null 代表照原樣輸入。
 */
export function smartReplacement(before: string, typed: string): Replacement | null {
  // 反斜線後面是使用者刻意要原樣的字元
  if (before.endsWith("\\")) return null;
  // 還沒關閉的行內程式碼：反引號是奇數個
  if ((before.match(/`/g)?.length ?? 0) % 2 === 1) return null;

  // 還沒關閉的 HTML 註解：結尾的 --> 要是真的減號
  const comment = before.lastIndexOf("<!--");
  if (comment >= 0 && !before.includes("-->", comment)) return null;

  switch (typed) {
    case '"':
    case "'": {
      const opening = before === "" || OPENS_AFTER.test(before);
      const [open, close] = typed === '"' ? ["“", "”"] : ["‘", "’"];
      return { deleteBefore: 0, insert: opening ? open : close };
    }
    case "-": {
      // 表格的分隔列、HTML 註解的開頭都是真的減號
      if (/^\s*\|/.test(before) || before.endsWith("<!-")) return null;
      if (before.endsWith("–")) return { deleteBefore: 1, insert: "—" };
      if (!before.endsWith("-") || before.endsWith("--")) return null;
      // 前面要有內文：行首的 --- 是分隔線或 front matter，「- 」是清單
      const lead = before.slice(0, -1);
      if (!/[^\s\-|:>*+]/.test(lead)) return null;
      return { deleteBefore: 1, insert: "–" };
    }
    case ".":
      if (before.endsWith("..") && !before.endsWith("...")) {
        return { deleteBefore: 2, insert: "…" };
      }
      return null;
    default:
      return null;
  }
}

/** 這些語法節點裡的內容要原樣保留。 */
const LITERAL =
  /^(InlineCode|FencedCode|CodeBlock|CodeText|CodeInfo|InlineMath|BlockMath|FrontMatter|HTMLBlock|HTMLTag|Comment|CommentBlock|ProcessingInstruction|ProcessingInstructionBlock|URL|Autolink|LinkReference|TableDelimiter)$/;

/** 游標是不是在程式碼、公式、HTML、網址這類要原樣保留的地方。 */
export function inLiteralContext(state: EditorState, pos: number): boolean {
  for (const side of [-1, 1] as const) {
    for (
      let node: ReturnType<typeof syntaxTree>["topNode"] | null = syntaxTree(state).resolveInner(pos, side);
      node;
      node = node.parent
    ) {
      // 只碰到節點邊緣不算在裡面（例如緊接在行內程式碼後面打字）
      if (LITERAL.test(node.name) && node.from < pos && (node.to > pos || isOpenBlock(node.name))) {
        return true;
      }
    }
  }
  return false;
}

/** 這幾種區塊會一路延伸到結尾：游標在它的最後面也算在裡面。 */
const isOpenBlock = (name: string) =>
  /^(FencedCode|CodeBlock|CodeText|BlockMath|FrontMatter|HTMLBlock|CommentBlock)$/.test(name);

export const smartPunctuation = EditorView.inputHandler.of((view, from, to, text) => {
  if (text.length !== 1 || !`"'-.`.includes(text) || view.composing) return false;
  const { state } = view;
  // 一次只處理單一游標；多重選取照原樣輸入
  if (state.selection.ranges.length !== 1) return false;
  if (inLiteralContext(state, from)) return false;
  const line = state.doc.lineAt(from);
  const replacement = smartReplacement(state.sliceDoc(line.from, from), text);
  if (!replacement) return false;
  const start = from - replacement.deleteBefore;
  view.dispatch({
    changes: { from: start, to, insert: replacement.insert },
    selection: { anchor: start + replacement.insert.length },
    userEvent: "input.type",
    scrollIntoView: true,
  });
  return true;
});
