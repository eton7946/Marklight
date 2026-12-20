// 自動完成：Emoji 短代碼，以及程式碼區塊的語言名稱。

import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import { syntaxTree } from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import type { EditorState } from "@codemirror/state";

import { loadEmoji, searchEmoji } from "./emoji";

const CODE_LIKE =
  /^(FencedCode|CodeBlock|InlineCode|BlockMath|InlineMath|FrontMatter|HTMLBlock|CommentBlock|URL|Link)$/;

function ancestors(state: EditorState, pos: number): string[] {
  const names: string[] = [];
  for (
    let node: { name: string; parent: unknown } | null = syntaxTree(state).resolveInner(pos, -1);
    node;
    node = node.parent as typeof node
  ) {
    names.push(node.name);
  }
  return names;
}

/** 輸入 `:sm` 這樣的開頭時，列出符合的 emoji 短代碼。 */
export async function emojiCompletion(
  context: CompletionContext,
): Promise<CompletionResult | null> {
  const match = context.matchBefore(/:[a-z0-9_+-]{2,}$/i);
  if (!match) return null;
  // 冒號前面是英數字或另一個冒號：那是時間（12:30）、網址（http://）之類的，不是短代碼
  const before = context.state.sliceDoc(Math.max(0, match.from - 1), match.from);
  if (/[A-Za-z0-9:]/.test(before)) return null;
  if (ancestors(context.state, context.pos).some((name) => CODE_LIKE.test(name))) return null;

  await loadEmoji();
  if (context.aborted) return null;
  const found = searchEmoji(match.text.slice(1));
  if (found.length === 0) return null;
  return {
    from: match.from,
    filter: false,
    options: found.map(({ name, emoji }) => ({
      label: `:${name}:`,
      detail: emoji,
      type: "text",
    })),
  };
}

/** 可以填在 ``` 後面的語言名稱：語法上色認得的語言，加上圖表。 */
export const languageNames: string[] = [
  ...new Set([
    ...languages.flatMap((lang) => [lang.name.toLowerCase(), ...lang.alias]),
    "mermaid",
    "text",
  ]),
]
  .filter((name) => /^[a-z0-9+#.-]+$/.test(name))
  .sort();

/** 在程式碼區塊的開頭圍欄後面輸入語言名稱時，列出可用的語言。 */
export function languageCompletion(context: CompletionContext): CompletionResult | null {
  const line = context.state.doc.lineAt(context.pos);
  if (context.pos !== line.to) return null;
  const match = /^(\s*(?:`{3,}|~{3,}))([a-z0-9+#.-]*)$/i.exec(line.text);
  if (!match) return null;
  // 只按了三個反引號、還沒開始打語言名稱時不主動跳出，除非使用者明確要求（Ctrl+Space）
  if (match[2] === "" && !context.explicit) return null;

  // 結尾的圍欄不算：所在的程式碼區塊要從這一行開始
  let node: { name: string; from: number; parent: unknown } | null = syntaxTree(
    context.state,
  ).resolveInner(context.pos, -1);
  while (node && node.name !== "FencedCode") node = node.parent as typeof node;
  if (node && context.state.doc.lineAt(node.from).number !== line.number) return null;

  return {
    from: line.from + match[1].length,
    options: languageNames.map((name) => ({ label: name, type: "keyword" })),
    validFor: /^[a-z0-9+#.-]*$/i,
  };
}
