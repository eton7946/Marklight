import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { markdownExtensions } from "../src/markdown-ext";

/** 列出指定名稱的節點內容。 */
function nodes(
  source: string,
  name: string,
  settings = { inlineMath: true, highlight: true },
) {
  const state = EditorState.create({
    doc: source,
    extensions: [markdown({ base: markdownLanguage, extensions: markdownExtensions(settings) })],
  });
  const found: string[] = [];
  ensureSyntaxTree(state, state.doc.length, 5000)!.iterate({
    enter: (ref) => {
      if (ref.name === name) found.push(state.sliceDoc(ref.from, ref.to));
    },
  });
  return found;
}

describe("區塊公式", () => {
  it("多行", () => {
    expect(nodes("前\n\n$$\nE = mc^2\n\n\\sum x\n$$\n\n後", "BlockMath")).toEqual([
      "$$\nE = mc^2\n\n\\sum x\n$$",
    ]);
  });

  it("單行", () => {
    expect(nodes("$$ a + b $$\n\n後", "BlockMath")).toEqual(["$$ a + b $$"]);
  });

  it("可以直接接在段落後面", () => {
    expect(nodes("段落\n$$\nx\n$$", "BlockMath")).toEqual(["$$\nx\n$$"]);
  });

  it("沒有結尾時延伸到文件結束", () => {
    expect(nodes("$$\nx\ny", "BlockMath")).toEqual(["$$\nx\ny"]);
  });

  it("內容不當成 Markdown 解析", () => {
    const src = "$$\n# 不是標題 *不是斜體*\n$$";
    expect(nodes(src, "ATXHeading1")).toEqual([]);
    expect(nodes(src, "Emphasis")).toEqual([]);
  });

  it("程式碼區塊裡的 $$ 不算", () => {
    expect(nodes("```\n$$\nx\n$$\n```", "BlockMath")).toEqual([]);
  });

  it("清單或引用裡沒結尾的公式，不會吃掉外面的內容", () => {
    expect(nodes("> $$\n> x\n\n外面", "BlockMath")).toEqual(["$$\n> x"]);
    expect(nodes("- 項目\n\n  $$\n  x\n\n外面\n", "BlockMath")).toEqual(["$$\n  x\n"]);
  });

  it("不受行內公式設定影響", () => {
    expect(
      nodes("$$\nx\n$$", "BlockMath", { inlineMath: false, highlight: false }),
    ).toEqual(["$$\nx\n$$"]);
  });
});

describe("行內公式", () => {
  it("基本用法", () => {
    expect(nodes("質能 $E = mc^2$ 與 $a_1$", "InlineMath")).toEqual(["$E = mc^2$", "$a_1$"]);
  });

  it("金額不會被誤判", () => {
    expect(nodes("價格是 $5 和 $10 元", "InlineMath")).toEqual([]);
    expect(nodes("花了 $ 5 $ 元", "InlineMath")).toEqual([]);
  });

  it("跳脫的 $ 不算結尾", () => {
    expect(nodes("$a \\$ b$", "InlineMath")).toEqual(["$a \\$ b$"]);
    expect(nodes("\\$不是公式$", "InlineMath")).toEqual([]);
  });

  it("內容裡的 * 與 _ 不變成斜體", () => {
    expect(nodes("$a*b*c_d_e$", "Emphasis")).toEqual([]);
  });

  it("段落中的 $$…$$", () => {
    expect(nodes("文字 $$x^2$$ 文字", "InlineMath")).toEqual(["$$x^2$$"]);
  });

  it("行內程式碼裡的 $ 不算", () => {
    expect(nodes("`$x$`", "InlineMath")).toEqual([]);
  });

  it("設定關閉時不解析", () => {
    expect(nodes("$x$", "InlineMath", { inlineMath: false, highlight: true })).toEqual([]);
  });
});

describe("螢光標記", () => {
  it("基本用法，內部可再套樣式", () => {
    expect(nodes("這是==重點 **粗**==喔", "Highlight")).toEqual(["==重點 **粗**=="]);
    expect(nodes("這是==重點 **粗**==喔", "StrongEmphasis")).toEqual(["**粗**"]);
  });

  it("三個以上的等號與落單的不算", () => {
    expect(nodes("a === b", "Highlight")).toEqual([]);
    expect(nodes("a == b", "Highlight")).toEqual([]);
    expect(nodes("標題\n====", "Highlight")).toEqual([]);
  });

  it("設定關閉時不解析", () => {
    expect(nodes("==x==", "Highlight", { inlineMath: true, highlight: false })).toEqual([]);
  });
});

describe("註腳", () => {
  it("參照與定義", () => {
    const src = "內文[^1]與[^note-a]。\n\n[^1]: 第一個 說明\n[^note-a]: 第二個 說明";
    expect(nodes(src, "FootnoteReference")).toEqual(["[^1]", "[^note-a]"]);
    expect(nodes(src, "FootnoteLabel")).toEqual(["[^1]:", "[^note-a]:"]);
  });

  it("定義內容沒有空白時，解析器會歸成連結定義（由裝飾層另外處理）", () => {
    expect(nodes("[^1]: 說明", "FootnoteLabel")).toEqual([]);
    expect(nodes("[^1]: 說明", "LinkReference")).toEqual(["[^1]: 說明"]);
  });

  it("不會被當成連結", () => {
    expect(nodes("內文[^1]\n\n[^1]: x", "Link")).toEqual([]);
  });

  it("標籤不能有空白，也不能是空的", () => {
    expect(nodes("[^a b] [^]", "FootnoteReference")).toEqual([]);
  });

  it("程式碼裡的不算", () => {
    expect(nodes("`[^1]`\n\n```\n[^1]: x\n```", "FootnoteReference")).toEqual([]);
    expect(nodes("```\n[^1]: x\n```", "FootnoteLabel")).toEqual([]);
  });
});
