import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { buildDecorations } from "../src/live-preview";

/** 用 `|` 標出游標位置建立狀態；沒有 `|` 時游標放在文件結尾之外的新行。 */
function stateOf(source: string): EditorState {
  let cursor = source.indexOf("|");
  let doc = source;
  if (cursor >= 0) {
    doc = source.slice(0, cursor) + source.slice(cursor + 1);
  } else {
    doc = source + "\n\n";
    cursor = doc.length;
  }
  const state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(cursor),
    extensions: [markdown({ base: markdownLanguage })],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state;
}

interface Summary {
  hidden: string[];
  widgets: string[];
  marks: Record<string, string[]>;
  lines: Record<number, string>;
}

function summarize(source: string): Summary {
  const state = stateOf(source);
  const result: Summary = { hidden: [], widgets: [], marks: {}, lines: {} };
  const iter = buildDecorations(state).iter();
  for (; iter.value; iter.next()) {
    const spec = iter.value.spec as { class?: string; widget?: object };
    const text = state.sliceDoc(iter.from, iter.to);
    if (iter.from === iter.to && spec.class) {
      const n = state.doc.lineAt(iter.from).number;
      result.lines[n] = [result.lines[n], spec.class].filter(Boolean).join(" ");
    } else if (spec.widget) {
      result.widgets.push(`${spec.widget.constructor.name}:${text}`);
    } else if (spec.class) {
      (result.marks[spec.class] ??= []).push(text);
    } else {
      result.hidden.push(text);
    }
  }
  return result;
}

describe("行內樣式", () => {
  it("游標在外面時隱藏標記", () => {
    const s = summarize("這是**粗體**、*斜體*、~~刪除~~和`code`");
    expect(s.hidden).toEqual(["**", "**", "*", "*", "~~", "~~", "`", "`"]);
    expect(s.marks["ml-strong"]).toEqual(["**粗體**"]);
    expect(s.marks["ml-em"]).toEqual(["*斜體*"]);
    expect(s.marks["ml-strike"]).toEqual(["~~刪除~~"]);
    expect(s.marks["ml-code"]).toEqual(["`code`"]);
  });

  it("游標在元素內時顯示標記，但樣式保留", () => {
    const s = summarize("前 **粗|體** 後 *斜體*");
    expect(s.hidden).toEqual(["*", "*"]);
    expect(s.marks["ml-strong"]).toEqual(["**粗體**"]);
  });

  it("游標貼在元素邊界也算在元素內", () => {
    expect(summarize("**粗體**| 後").hidden).toEqual([]);
    expect(summarize("前 |**粗體**").hidden).toEqual([]);
  });

  it("巢狀樣式各自判斷", () => {
    const s = summarize("***又粗又斜*** 文字");
    expect(s.hidden.join("")).toBe("******");
  });
});

describe("標題", () => {
  it("不在該行時隱藏 # 與空白", () => {
    const s = summarize("## 標題\n\n內文");
    expect(s.hidden).toEqual(["## "]);
    expect(s.lines[1]).toBe("ml-heading ml-h2");
  });

  it("游標在該行時顯示 #", () => {
    const s = summarize("## 標|題\n\n內文");
    expect(s.hidden).toEqual([]);
    expect(s.lines[1]).toBe("ml-heading ml-h2");
  });

  it("結尾的 # 也會隱藏", () => {
    expect(summarize("# 標題 #\n\n內文").hidden).toEqual(["# ", "#"]);
  });

  it("Setext 標題只套樣式", () => {
    const s = summarize("標題\n===\n\n內文");
    expect(s.lines[1]).toBe("ml-heading ml-h1");
    expect(s.hidden).toEqual([]);
  });

  it("程式碼區塊裡的 # 不是標題", () => {
    const s = summarize("```\n# 不是標題\n```");
    expect(s.lines[2]).toBe("ml-codeblock");
    expect(s.hidden).toEqual([]);
  });
});

describe("連結與圖片", () => {
  it("隱藏網址，只留文字", () => {
    const s = summarize('看[官網](https://example.com "標題")這裡');
    expect(s.hidden).toEqual(["[", '](https://example.com "標題")']);
    expect(s.marks["ml-link"]).toEqual(["官網"]);
  });

  it("游標在連結內時顯示完整語法", () => {
    const s = summarize("看[官|網](https://example.com)這裡");
    expect(s.hidden).toEqual([]);
    expect(s.marks["ml-link"]).toEqual(["官網"]);
  });

  it("參照式連結隱藏標籤", () => {
    const s = summarize("看[官網][site]這裡\n\n[site]: https://example.com");
    expect(s.hidden).toEqual(["[", "][site]"]);
  });

  it("裸網址與角括號網址維持原樣", () => {
    const s = summarize("<https://example.com> 和 https://example.org");
    expect(s.hidden).toEqual([]);
  });

  it("網路圖片換成圖片元件", () => {
    const s = summarize("![說明](https://example.com/a.png)");
    expect(s.widgets).toEqual(["ImageWidget:![說明](https://example.com/a.png)"]);
  });

  it("編輯圖片語法時原始碼與圖片並存", () => {
    const s = summarize("![說|明](https://example.com/a.png)");
    expect(s.widgets).toEqual(["ImageWidget:"]);
    expect(s.hidden).toEqual([]);
  });

  it("本機圖片暫時維持原始碼", () => {
    expect(summarize("![圖](./a.png)").widgets).toEqual([]);
  });
});

describe("區塊", () => {
  it("引用：隱藏 > 並套行樣式", () => {
    const s = summarize("> 第一行\n> 第二行\n\n內文");
    expect(s.hidden).toEqual(["> ", "> "]);
    expect(s.lines[1]).toBe("ml-quote");
    expect(s.lines[2]).toBe("ml-quote");
  });

  it("引用：游標所在行顯示 >", () => {
    expect(summarize("> 第一行\n> 第|二行").hidden).toEqual(["> "]);
  });

  it("無序清單換成圓點，有序清單保留數字", () => {
    const s = summarize("- 甲\n* 乙\n\n1. 丙");
    expect(s.widgets).toEqual(["BulletWidget:-", "BulletWidget:*"]);
    expect(s.marks["ml-list-mark"]).toEqual(["1."]);
  });

  it("任務清單換成核取方塊", () => {
    const s = summarize("- [ ] 待辦\n- [x] 完成");
    expect(s.widgets).toEqual(["CheckboxWidget:[ ]", "CheckboxWidget:[x]"]);
    expect(s.hidden).toEqual(["- ", "- "]);
    expect(s.lines[2]).toBe("ml-task-line ml-task-done");
  });

  it("任務清單：游標所在行顯示原始語法", () => {
    const s = summarize("- [ ] 待|辦\n- [x] 完成");
    expect(s.widgets).toEqual(["CheckboxWidget:[x]"]);
  });

  it("分隔線", () => {
    expect(summarize("上\n\n---\n\n下").widgets).toEqual(["RuleWidget:---"]);
    expect(summarize("上\n\n---|\n\n下").widgets).toEqual([]);
  });

  it("程式碼區塊：圍欄行在游標離開後淡化", () => {
    const idle = summarize("```js\nlet a = 1;\n```");
    expect(idle.lines[1]).toBe("ml-codeblock ml-fence ml-fence-idle");
    expect(idle.lines[2]).toBe("ml-codeblock");
    expect(idle.lines[3]).toBe("ml-codeblock ml-fence ml-fence-idle");

    const active = summarize("```js\nlet a| = 1;\n```");
    expect(active.lines[1]).toBe("ml-codeblock ml-fence");
  });

  it("程式碼區塊內不套行內樣式", () => {
    const s = summarize("```\n**不是粗體** [x](y)\n```");
    expect(s.marks).toEqual({});
    expect(s.hidden).toEqual([]);
  });

  it("表格行使用等寬字", () => {
    const s = summarize("| a | b |\n|---|---|\n| 1 | 2 |");
    expect([s.lines[1], s.lines[2], s.lines[3]]).toEqual([
      "ml-table",
      "ml-table",
      "ml-table",
    ]);
  });
});

describe("穩健性", () => {
  it("隱藏範圍彼此不重疊", () => {
    const state = stateOf(
      "# **粗** [連 *結*](u)\n\n> - [ ] `a` ~~b~~\n> - c\n\n1. ![i](https://x/y.png) **d**",
    );
    const iter = buildDecorations(state).iter();
    let lastEnd = -1;
    for (; iter.value; iter.next()) {
      if (iter.value.spec.class || iter.from === iter.to) continue;
      expect(iter.from).toBeGreaterThanOrEqual(lastEnd);
      lastEnd = iter.to;
    }
  });

  it("空文件與未完成的語法不會出錯", () => {
    for (const src of ["", "#", "**", "[", "![](", "```", "> ", "- [", "|"]) {
      expect(() => summarize(src)).not.toThrow();
    }
  });
});
