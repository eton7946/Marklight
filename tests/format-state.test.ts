import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState, type StateCommand } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { onBlankLine, selectionWantsBar } from "../src/floating-tools";
import { formatCommands, isWrapped, wrapsItself } from "../src/format";
import { activeFormats } from "../src/format-state";
import { markdownExtensions } from "../src/markdown-ext";

/** 用 `«` `»` 標出選取範圍，或用 `‸` 標出游標。 */
function stateOf(source: string): EditorState {
  let anchor = source.indexOf("‸");
  let head = anchor;
  let doc = source.replace("‸", "");
  if (anchor < 0) {
    anchor = source.indexOf("«");
    doc = source.replace("«", "");
    head = doc.indexOf("»");
    doc = doc.replace("»", "");
  }
  const state = EditorState.create({
    doc,
    selection: EditorSelection.range(anchor, head),
    extensions: [
      markdown({
        base: markdownLanguage,
        extensions: markdownExtensions({ inlineMath: true, highlight: true }),
      }),
    ],
  });
  ensureSyntaxTree(state, doc.length, 5000);
  return state;
}

/** 目前套用的格式，只列出有的。 */
const active = (source: string) =>
  Object.entries(activeFormats(stateOf(source)))
    .filter(([, value]) => value)
    .map(([key, value]) => (key === "heading" ? `h${value}` : key))
    .sort();

function run(id: string, source: string): string {
  let state = stateOf(source);
  const command = formatCommands.find((c) => c.id === id)!.run as StateCommand;
  command({ state, dispatch: (tr) => (state = tr.state) });
  const { from, to } = state.selection.main;
  const text = state.doc.toString();
  return from === to
    ? `${text.slice(0, from)}‸${text.slice(from)}`
    : `${text.slice(0, from)}«${text.slice(from, to)}»${text.slice(to)}`;
}

describe("activeFormats", () => {
  it("游標在格式裡面", () => {
    expect(active("a **粗‸體** b")).toEqual(["bold"]);
    expect(active("a *斜‸體* b")).toEqual(["italic"]);
    expect(active("a ***都‸有*** b")).toEqual(["bold", "italic"]);
    expect(active("a ~~刪‸除~~ b")).toEqual(["strikethrough"]);
    expect(active("a `co‸de` b")).toEqual(["inlineCode"]);
    expect(active("a <u>底‸線</u> b")).toEqual(["underline"]);
    expect(active("a **粗 *又‸斜* 體** b")).toEqual(["bold", "italic"]);
  });

  it("停在標記外緣不算，選取整段（含或不含標記）都算", () => {
    expect(active("a ‸**粗體** b")).toEqual([]);
    expect(active("a **粗體**‸ b")).toEqual([]);
    expect(active("a **«粗體»** b")).toEqual(["bold"]);
    expect(active("a «**粗體**» b")).toEqual(["bold"]);
    expect(active("«a **粗體»** b")).toEqual([]);
  });

  it("標題與清單", () => {
    expect(active("### 標‸題")).toEqual(["h3"]);
    expect(active("####### 不‸是")).toEqual([]);
    expect(active("- 項‸目")).toEqual(["bullet"]);
    expect(active("  2. 項‸目")).toEqual(["ordered"]);
    expect(active("- [x] 項‸目")).toEqual(["task"]);
    expect(active("> 引‸用")).toEqual(["quote"]);
  });

  it("程式碼區塊與 front matter 裡一律不算", () => {
    expect(active("```\n# 註‸解\n```")).toEqual([]);
    expect(active("```\n- **a‸b**\n```")).toEqual([]);
    expect(active("---\n- a‸: 1\n---\n\n內文")).toEqual([]);
    expect(active("```\ncode\n```\n# 後‸面")).toEqual(["h1"]);
  });
});

describe("切換行內格式", () => {
  it("游標停在格式中間：拿掉整段的標記", () => {
    expect(run("bold", "a **粗‸體** b")).toBe("a 粗‸體 b");
    expect(run("inlineCode", "a `co‸de` b")).toBe("a co‸de b");
    expect(run("underline", "a <u>底‸線</u> b")).toBe("a 底‸線 b");
    expect(run("bold", "a **一二«三»四** b")).toBe("a 一二«三»四 b");
    expect(run("italic", "a ***都‸有*** b")).toBe("a **都‸有** b");
    expect(run("bold", "a ***都‸有*** b")).toBe("a *都‸有* b");
  });

  it("游標在內容的最後面：跳到標記外，不動文字", () => {
    expect(run("bold", "a **粗體‸** b")).toBe("a **粗體**‸ b");
    expect(run("underline", "<u>底線‸</u>")).toBe("<u>底線</u>‸");
  });

  it("粗體不會被當成斜體", () => {
    expect(run("italic", "**«粗體»**")).toBe("***«粗體»***");
    expect(run("italic", "«**粗體**»")).toBe("*«**粗體**»*");
    expect(isWrapped("**", "**", "*")).toBe(false);
    expect(isWrapped("***", "***", "*")).toBe(true);
    expect(isWrapped("a*", "*b", "*")).toBe(true);
    expect(wrapsItself("**a**", "*")).toBe(false);
    expect(wrapsItself("*a*", "*")).toBe(true);
    expect(wrapsItself("*", "*")).toBe(false);
  });

  it("沒有格式時照舊加上標記", () => {
    expect(run("bold", "a «字» b")).toBe("a **«字»** b");
    expect(run("bold", "a ‸ b")).toBe("a **‸** b");
    expect(run("bold", "a **‸** b")).toBe("a ‸ b");
  });
});

describe("浮出按鈕的時機", () => {
  it("選取到文字才出現，程式碼與公式區塊裡不出現", () => {
    expect(selectionWantsBar(stateOf("一段«文字»"))).toBe(true);
    expect(selectionWantsBar(stateOf("一段文字‸"))).toBe(false);
    expect(selectionWantsBar(stateOf("一段«  »文字"))).toBe(false);
    expect(selectionWantsBar(stateOf("```\nlet «a»\n```"))).toBe(false);
    expect(selectionWantsBar(stateOf("$$\n«a»\n$$"))).toBe(false);
  });

  it("空白行才有「＋」", () => {
    expect(onBlankLine(stateOf("‸"))).toBe(true);
    expect(onBlankLine(stateOf("段落\n\n‸"))).toBe(true);
    expect(onBlankLine(stateOf("段落‸"))).toBe(false);
    expect(onBlankLine(stateOf("- ‸"))).toBe(false);
    expect(onBlankLine(stateOf("```\n‸\n```"))).toBe(false);
    expect(onBlankLine(stateOf("```\ncode\n```\n‸"))).toBe(true);
    expect(onBlankLine(stateOf("```\ncode\n```\n\n‸\n\n段落"))).toBe(true);
  });
});
