import { EditorSelection, EditorState } from "@codemirror/state";
import type { StateCommand } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import {
  insertBlock,
  insertLink,
  setHeading,
  shiftHeading,
  toggleLinePrefix,
  toggleWrap,
} from "../src/format";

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

describe("insertLink", () => {
  it("沒有選取：游標在文字的位置", () => {
    expect(run(insertLink(), "看|這裡")).toBe("看[|]()這裡");
  });

  it("選了文字：游標在網址的位置", () => {
    expect(run(insertLink(), "看[官網]這裡")).toBe("看[官網](|)這裡");
  });

  it("選到的是網址：當成網址，游標在文字的位置", () => {
    expect(run(insertLink(), "看 [https://example.com/a] 這")).toBe("看 [|](https://example.com/a) 這");
  });

  it("圖片", () => {
    expect(run(insertLink(true), "圖|")).toBe("圖![|]()");
    expect(run(insertLink(true), "[說明]")).toBe("![說明](|)");
  });
});

describe("toggleLinePrefix", () => {
  it("引用：加上、拿掉", () => {
    expect(run(toggleLinePrefix("quote"), "文|字")).toBe("> 文|字");
    expect(run(toggleLinePrefix("quote"), "> 文|字")).toBe("文|字");
    expect(run(toggleLinePrefix("quote"), "[甲\n乙]")).toBe("> [甲\n> 乙]");
    expect(run(toggleLinePrefix("quote"), "[> 甲\n乙]")).toBe("> [> 甲\n> 乙]");
  });

  it("無序清單：加上、拿掉、保留縮排", () => {
    expect(run(toggleLinePrefix("bullet"), "項|目")).toBe("- 項|目");
    expect(run(toggleLinePrefix("bullet"), "- 項|目")).toBe("項|目");
    expect(run(toggleLinePrefix("bullet"), "  巢|狀")).toBe("  - 巢|狀");
    expect(run(toggleLinePrefix("bullet"), "* 項|目")).toBe("項|目");
  });

  it("有序清單依序編號，多行時跳過空行", () => {
    expect(run(toggleLinePrefix("ordered"), "[甲\n\n乙\n丙]")).toBe("1. [甲\n\n2. 乙\n3. 丙]");
    expect(run(toggleLinePrefix("ordered"), "[1. 甲\n2. 乙]")).toBe("[甲\n乙]");
  });

  it("不同種類的清單互換，不會疊兩層標記", () => {
    expect(run(toggleLinePrefix("ordered"), "[- 甲\n- 乙]")).toBe("[1. 甲\n2. 乙]");
    expect(run(toggleLinePrefix("task"), "[1. 甲\n- 乙]")).toBe("[- [ ] 甲\n- [ ] 乙]");
    expect(run(toggleLinePrefix("bullet"), "- [x] 完|成")).toBe("- 完|成");
    expect(run(toggleLinePrefix("task"), "- [x] 完|成")).toBe("完|成");
  });

  it("空行上也能開始一個清單", () => {
    expect(run(toggleLinePrefix("task"), "|")).toBe("- [ ] |");
  });
});

describe("insertBlock", () => {
  const code = insertBlock("```", "```");

  it("空行：插入空的區塊，游標在裡面", () => {
    expect(run(code, "|")).toBe("```\n|\n```");
  });

  it("游標在有內容的行：在下面開新區塊，原文不動", () => {
    expect(run(code, "文|字\n下一行")).toBe("文字\n\n```\n|\n```\n下一行");
  });

  it("有選取：整行包起來，游標在開頭標記後面", () => {
    expect(run(code, "前\nlet [a = 1;\nlet b] = 2;\n後")).toBe(
      "前\n```|\nlet a = 1;\nlet b = 2;\n```\n後",
    );
  });

  it("公式區塊", () => {
    expect(run(insertBlock("$$", "$$"), "|")).toBe("$$\n|\n$$");
  });
});

describe("shiftHeading", () => {
  it("放大：層級數字變小，段落變成 H6，H1 不變", () => {
    expect(run(shiftHeading(1), "### 標|題")).toBe("## 標|題");
    expect(run(shiftHeading(1), "段|落")).toBe("###### 段|落");
    expect(run(shiftHeading(1), "# 標|題")).toBe("# 標|題");
  });

  it("縮小：H6 再縮小變回段落，段落不變", () => {
    expect(run(shiftHeading(-1), "## 標|題")).toBe("### 標|題");
    expect(run(shiftHeading(-1), "###### 標|題")).toBe("標|題");
    expect(run(shiftHeading(-1), "段|落")).toBe("段|落");
  });
});
