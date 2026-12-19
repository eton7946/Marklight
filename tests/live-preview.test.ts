import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { buildBlockDecorations } from "../src/block-preview";
import { markdownExtensions } from "../src/markdown-ext";

import {
  buildDecorations,
  documentContext,
  headingPosition,
  linkTargetAt,
} from "../src/live-preview";

const syntax = markdownExtensions({ inlineMath: true, highlight: true });

const context = documentContext.of({
  path: "/home/eton/notes/a.md",
  toAssetUrl: (path) => `asset://${path}`,
  openExternal: () => {},
});

/** 用 `|` 標出游標位置建立狀態；沒有 `|` 時游標放在文件結尾之外的新行。 */
function stateOf(source: string, saved = true, mark = "|"): EditorState {
  let cursor = source.indexOf(mark);
  let doc = source;
  if (cursor >= 0) {
    doc = source.slice(0, cursor) + source.slice(cursor + mark.length);
  } else {
    doc = source + "\n\n";
    cursor = doc.length;
  }
  const state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(cursor),
    extensions: [
      markdown({ base: markdownLanguage, extensions: syntax }),
      saved ? context : [],
    ],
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

function summarize(source: string, saved = true, mark = "|"): Summary {
  const state = stateOf(source, saved, mark);
  const result: Summary = { hidden: [], widgets: [], marks: {}, lines: {} };
  const iter = buildDecorations(state).iter();
  for (; iter.value; iter.next()) {
    const spec = iter.value.spec as { class?: string; widget?: object };
    const text = state.sliceDoc(iter.from, iter.to);
    if (iter.from === iter.to && spec.class) {
      const n = state.doc.lineAt(iter.from).number;
      result.lines[n] = [result.lines[n], spec.class].filter(Boolean).join(" ");
    } else if (spec.widget) {
      const widget = spec.widget as { src?: string };
      result.widgets.push(
        `${spec.widget.constructor.name}:${widget.src ?? text}`,
      );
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
    expect(s.widgets).toEqual(["ImageWidget:https://example.com/a.png"]);
  });

  it("編輯圖片語法時原始碼與圖片並存", () => {
    const s = summarize("![說|明](https://example.com/a.png)");
    expect(s.widgets).toEqual(["ImageWidget:https://example.com/a.png"]);
    expect(s.hidden).toEqual([]);
  });

  it("本機圖片以文件所在資料夾解析", () => {
    expect(summarize("![圖](./img/a.png)").widgets).toEqual([
      "ImageWidget:asset:///home/eton/notes/img/a.png",
    ]);
    expect(summarize("![圖](/tmp/b%20c.png)").widgets).toEqual([
      "ImageWidget:asset:///tmp/b c.png",
    ]);
  });

  it("文件未存檔時，相對路徑的圖片維持原始碼", () => {
    expect(summarize("![圖](./img/a.png)", false).widgets).toEqual([]);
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

  it("程式碼區塊：游標離開後圍欄收合，語言名稱留作標籤", () => {
    const idle = summarize("```js\nlet a = 1;\n```");
    expect(idle.lines[1]).toBe("ml-codeblock ml-fence ml-fence-lang");
    expect(idle.hidden).toEqual(["```"]);
    expect(idle.lines[2]).toBe("ml-codeblock");
    expect(idle.lines[3]).toBe("ml-codeblock ml-fence ml-fence-collapsed");

    const noLang = summarize("```\ncode\n```");
    expect(noLang.lines[1]).toBe("ml-codeblock ml-fence ml-fence-collapsed");
    expect(noLang.hidden).toEqual([]);
  });

  it("程式碼區塊：游標在區塊內時顯示圍欄", () => {
    const active = summarize("```js\nlet a| = 1;\n```");
    expect(active.lines[1]).toBe("ml-codeblock ml-fence");
    expect(active.lines[3]).toBe("ml-codeblock ml-fence");
    expect(active.hidden).toEqual([]);
  });

  it("巢狀清單的縮排空白套上固定寬度", () => {
    const s = summarize("- 甲\n  - 乙\n    - 丙\n  接續文字\n\n1. 丁\n   1. 戊");
    expect(s.marks["ml-indent"]).toEqual(["  ", "    ", "  ", "   "]);
  });

  it("清單裡程式碼區塊的縮排不動", () => {
    const s = summarize("- 甲\n\n  ```\n  code\n  ```\n\n  文字");
    expect(s.marks["ml-indent"]).toEqual(["  "]);
  });

  it("程式碼區塊內不套行內樣式", () => {
    const s = summarize("```\n**不是粗體** [x](y)\n```");
    expect(s.marks).toEqual({});
    expect(s.hidden).toEqual([]);
  });
});

describe("公式、螢光標記、表格", () => {
  it("行內公式換成排版後的元件，游標進入時顯示原始碼", () => {
    expect(summarize("質能 $E=mc^2$ 公式").widgets).toEqual(["InlineMathWidget:$E=mc^2$"]);
    const active = summarize("質能 $E=|mc^2$ 公式");
    expect(active.widgets).toEqual([]);
    expect(active.marks["ml-math-source"]).toEqual(["$E=mc^2$"]);
  });

  it("螢光標記", () => {
    const s = summarize("這是==重點==喔");
    expect(s.marks["ml-mark"]).toEqual(["==重點=="]);
    expect(s.hidden).toEqual(["==", "=="]);
  });

  /** 區塊層級的裝飾：回傳「種類:涵蓋的原始碼」。表格本身有 `|`，所以游標改用 `¦` 標示。 */
  const blocks = (source: string) => {
    const state = stateOf(source, true, "¦");
    const found: string[] = [];
    const iter = buildBlockDecorations(state).iter();
    for (; iter.value; iter.next()) {
      const spec = iter.value.spec as { widget?: { preview?: boolean }; class?: string };
      if (spec.widget) {
        const kind = spec.widget.constructor.name + (spec.widget.preview ? "(預覽)" : "");
        found.push(`${kind}:${state.sliceDoc(iter.from, iter.to)}`);
      } else if (spec.class) {
        found.push(`${spec.class}@${state.doc.lineAt(iter.from).number}`);
      }
    }
    return found;
  };

  it("公式區塊整塊換成元件", () => {
    expect(blocks("前\n\n$$\nx^2\n$$\n\n後")).toEqual(["MathBlockWidget:$$\nx^2\n$$"]);
  });

  it("游標在公式區塊內時顯示原始碼，下方附預覽", () => {
    expect(blocks("$$\nx^¦2\n$$\n\n後")).toEqual([
      "ml-math-source@1",
      "ml-math-source@2",
      "ml-math-source@3",
      "MathBlockWidget(預覽):",
    ]);
  });

  it("表格整塊換成可編輯的元件，引用前綴一併涵蓋", () => {
    expect(blocks("| a | b |\n|---|---|\n| 1 | 2 |\n\n後")).toEqual([
      "TableWidget:| a | b |\n|---|---|\n| 1 | 2 |",
    ]);
    expect(blocks("> | a |\n> |---|\n> | 1 |")).toEqual([
      "TableWidget:> | a |\n> |---|\n> | 1 |",
    ]);
  });

  it("行內裝飾不進入表格與公式區塊", () => {
    const s = summarize("| **a** |\n|---|\n| `1` |\n\n$$\n**x**\n$$", true, "¦");
    expect(s.marks).toEqual({});
    expect(s.hidden).toEqual([]);
  });

  it("程式碼區塊裡的表格語法不處理", () => {
    expect(blocks("```\n| a |\n|---|\n```")).toEqual([]);
  });
});

describe("連結目標", () => {
  const target = (source: string) => {
    const state = stateOf(source);
    return linkTargetAt(state, state.selection.main.head);
  };

  it("行內連結", () => {
    expect(target("看[官|網](https://example.com)")).toBe("https://example.com");
    expect(target("看[官網](https://exa|mple.com)")).toBe("https://example.com");
  });

  it("參照式連結會找到定義", () => {
    const refs = "\n\n[site]: https://example.com\n[官網]: https://example.org";
    expect(target("看[官|網][Site]" + refs)).toBe("https://example.com");
    expect(target("看[官|網]這裡" + refs)).toBe("https://example.org");
    expect(target("看[沒|有][missing]" + refs)).toBeNull();
  });

  it("自動連結與裸網址", () => {
    expect(target("<https://exa|mple.com>")).toBe("https://example.com");
    expect(target("看 https://exa|mple.org 這")).toBe("https://example.org");
  });

  it("不在連結上", () => {
    expect(target("一般|文字 [連結](u)")).toBeNull();
    expect(target("![圖|片](https://x/y.png)")).toBeNull();
  });

  it("錨點對應到標題位置", () => {
    const state = stateOf("# 開頭\n\n## 安裝與 **設定**！\n\n```\n# 安裝\n```\n\nSetext 標題\n---");
    expect(headingPosition(state, "安裝與-設定")).toBe(6);
    expect(headingPosition(state, "setext-標題")).toBe(state.doc.line(9).from);
    expect(headingPosition(state, "安裝")).toBeNull();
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
    for (const src of ["", "#", "**", "[", "![](", "```", "> ", "- [", "$$", "| a |\n|-"]) {
      expect(() => summarize(src)).not.toThrow();
    }
  });
});
