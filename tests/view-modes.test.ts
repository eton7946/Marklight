import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { buildFocusDecorations, focusedBlock } from "../src/view-modes";

/** 用 `¦` 標出游標，回傳專注區塊涵蓋的文字。 */
function focusOf(source: string): string {
  const cursor = source.indexOf("¦");
  const state = EditorState.create({
    doc: source.replace("¦", ""),
    selection: EditorSelection.cursor(cursor),
    extensions: [markdown({ base: markdownLanguage })],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  const { from, to } = focusedBlock(state);
  return state.sliceDoc(from, to);
}

describe("專注模式的區塊範圍", () => {
  const doc = "# 標題\n\n第一段\n接續行\n\n- 甲\n- 乙\n  - 丙\n\n```js\nlet a\n```\n\n結尾";

  it("段落含接續行", () => {
    expect(focusOf(doc.replace("接續行", "接¦續行"))).toBe("第一段\n接續行");
  });

  it("整個清單算一個區塊", () => {
    expect(focusOf(doc.replace("丙", "¦丙"))).toBe("- 甲\n- 乙\n  - 丙");
  });

  it("程式碼區塊含圍欄", () => {
    expect(focusOf(doc.replace("let a", "let¦ a"))).toBe("```js\nlet a\n```");
  });

  it("標題、文件開頭與結尾", () => {
    expect(focusOf("¦" + doc)).toBe("# 標題");
    expect(focusOf(doc + "¦")).toBe("結尾");
  });

  it("游標在段落之間的空行，只算那一行", () => {
    expect(focusOf("甲\n¦\n乙")).toBe("");
    expect(focusOf("甲\n\n¦\n\n乙")).toBe("");
  });

  it("空文件", () => {
    expect(focusOf("¦")).toBe("");
  });

  it("每一行各有一個標記", () => {
    const state = EditorState.create({
      doc: "甲\n\n- a\n- b\n- c\n\n乙",
      selection: EditorSelection.cursor(5),
      extensions: [markdown({ base: markdownLanguage })],
    });
    ensureSyntaxTree(state, state.doc.length, 5000);
    const lines: number[] = [];
    for (const iter = buildFocusDecorations(state).iter(); iter.value; iter.next()) {
      lines.push(state.doc.lineAt(iter.from).number);
    }
    expect(lines).toEqual([3, 4, 5]);
  });
});
