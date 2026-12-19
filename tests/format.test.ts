import { EditorSelection, EditorState } from "@codemirror/state";
import type { StateCommand } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { setHeading, toggleWrap } from "../src/format";

/** 用 `[` `]` 標出選取範圍（只有 `|` 表示游標），執行指令後用同樣記法回傳結果。 */
function run(command: StateCommand, source: string): string {
  let doc = source;
  let anchor: number;
  let head: number;
  if (source.includes("|")) {
    anchor = head = source.indexOf("|");
    doc = source.replace("|", "");
  } else {
    anchor = source.indexOf("[");
    doc = source.replace("[", "");
    head = doc.indexOf("]");
    doc = doc.replace("]", "");
  }
  let state = EditorState.create({
    doc,
    selection: EditorSelection.range(anchor, head),
  });
  command({ state, dispatch: (tr) => (state = tr.state) });
  const { from, to } = state.selection.main;
  const text = state.doc.toString();
  return from === to
    ? `${text.slice(0, from)}|${text.slice(from)}`
    : `${text.slice(0, from)}[${text.slice(from, to)}]${text.slice(to)}`;
}

describe("toggleWrap", () => {
  const bold = toggleWrap("**");

  it("包住選取文字", () => {
    expect(run(bold, "這是[重點]喔")).toBe("這是**[重點]**喔");
  });

  it("再按一次取消", () => {
    expect(run(bold, "這是**[重點]**喔")).toBe("這是[重點]喔");
  });

  it("選取範圍含標記時也能取消", () => {
    expect(run(bold, "這是[**重點**]喔")).toBe("這是[重點]喔");
  });

  it("沒有選取時插入一對標記，游標在中間", () => {
    expect(run(bold, "文字|")).toBe("文字**|**");
  });

  it("在空的標記中間再按一次會移除", () => {
    expect(run(bold, "文字**|**")).toBe("文字|");
  });
});

describe("toggleWrap：前後標記不同（底線）", () => {
  const underline = toggleWrap("<u>", "</u>");

  it("包住、取消、空選取", () => {
    expect(run(underline, "這是[重點]喔")).toBe("這是<u>[重點]</u>喔");
    expect(run(underline, "這是<u>[重點]</u>喔")).toBe("這是[重點]喔");
    expect(run(underline, "這是[<u>重點</u>]喔")).toBe("這是[重點]喔");
    expect(run(underline, "文字|")).toBe("文字<u>|</u>");
  });
});

describe("setHeading", () => {
  it("一般段落變標題", () => {
    expect(run(setHeading(2), "標|題")).toBe("## 標|題");
  });

  it("改變層級", () => {
    expect(run(setHeading(1), "### 標|題")).toBe("# 標|題");
  });

  it("同層級再按一次還原成段落", () => {
    expect(run(setHeading(2), "## 標|題")).toBe("標|題");
  });

  it("0 還原成段落", () => {
    expect(run(setHeading(0), "#### 標|題")).toBe("標|題");
  });

  it("多行選取逐行套用", () => {
    expect(run(setHeading(3), "[甲\n## 乙]")).toBe("### [甲\n### 乙]");
  });

  it("#hashtag 不是標題", () => {
    expect(run(setHeading(1), "#標籤|")).toBe("# #標籤|");
  });
});
