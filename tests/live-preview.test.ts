import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { beforeAll, describe, expect, it } from "vitest";

import { buildBlockDecorations } from "../src/block-preview";
import { loadEmoji } from "../src/emoji";
import { markdownExtensions, syntaxFacet } from "../src/markdown-ext";

import {
  buildDecorations,
  documentContext,
  footnoteDefinition,
  headingPosition,
  linkTargetAt,
} from "../src/live-preview";

const allSyntax = {
  inlineMath: true,
  highlight: true,
  alerts: true,
  mathCode: true,
  mathBrackets: true,
};
const syntax = markdownExtensions(allSyntax);

const context = documentContext.of({
  path: "/home/eton/notes/a.md",
  toAssetUrl: (path) => `asset://${path}`,
  openExternal: () => {},
  openFile: () => {},
  savePastedImage: async () => null,
  renderForClipboard: async () => "",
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
      syntaxFacet.of(allSyntax),
      saved ? context : [],
    ],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return state;
}

interface Summary {
  /** 只有行內樣式（懸掛縮排）的行：行號 → style。 */
  styles: Record<number, string>;
  hidden: string[];
  widgets: string[];
  marks: Record<string, string[]>;
  lines: Record<number, string>;
}

function summarize(source: string, saved = true, mark = "|"): Summary {
  const state = stateOf(source, saved, mark);
  const result: Summary = { styles: {}, hidden: [], widgets: [], marks: {}, lines: {} };
  const iter = buildDecorations(state).iter();
  for (; iter.value; iter.next()) {
    const spec = iter.value.spec as { class?: string; widget?: object };
    const text = state.sliceDoc(iter.from, iter.to);
    const attrs = (spec as { attributes?: { style?: string } }).attributes;
    if (iter.from === iter.to && !spec.widget && !spec.class && attrs?.style) {
      result.styles[state.doc.lineAt(iter.from).number] = attrs.style;
    } else if (iter.from === iter.to && spec.class) {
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

  it("方括號裡的一般文字不是連結；有定義的捷徑參照才是", () => {
    expect(summarize("這是 [待辦] 事項").marks["ml-link"]).toBeUndefined();
    const s = summarize("看[官網]這裡\n\n[官網]: https://example.com");
    expect(s.marks["ml-link"]).toEqual(["官網"]);
    expect(s.hidden).toEqual([]);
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
    expect(s.widgets).toEqual(["BulletWidget:- ", "BulletWidget:* "]);
    expect(s.marks["ml-list-mark ml-list-ordered"]).toEqual(["1. "]);
  });

  it("任務清單換成核取方塊", () => {
    const s = summarize("- [ ] 待辦\n- [x] 完成");
    expect(s.widgets).toEqual(["CheckboxWidget:[ ] ", "CheckboxWidget:[x] "]);
    expect(s.hidden).toEqual(["- ", "- "]);
    expect(s.lines[2]).toBe("ml-task-line ml-task-done");
  });

  it("任務清單：游標所在行顯示原始語法", () => {
    const s = summarize("- [ ] 待|辦\n- [x] 完成");
    expect(s.widgets).toEqual(["CheckboxWidget:[x] "]);
    expect(s.marks["ml-list-mark ml-list-bullet"]).toEqual(["- "]);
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

  it("懸掛縮排：換行後對齊標記後面的文字", () => {
    const hang = (rem: number, em: number) =>
      `padding-left: calc(${rem}rem + ${em}em); text-indent: calc(-1 * (${rem}rem + ${em}em));`;
    const s = summarize("- 甲\n  - 乙\n  接續文字\n\n1. 丙\n   接續\n- [ ] 丁\n\n段落");
    expect(s.styles).toEqual({
      1: hang(0, 1.5),
      2: hang(1.5, 1.5),
      3: hang(1.5, 0),
      5: hang(0, 2.25),
      6: hang(2.25, 0),
      7: hang(0, 1.5),
    });
  });

  it("引用裡的清單、清單裡的程式碼區塊不加懸掛縮排", () => {
    expect(summarize("> - 甲\n> - 乙\n\n後").styles).toEqual({});
    expect(summarize("- 甲\n\n  ```\n  code\n  ```\n").styles).toEqual({ 1: expect.any(String) });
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

  it("Mermaid 圖表：游標在外面時整塊換成圖，在裡面時顯示原始碼加預覽", () => {
    const src = "```mermaid\ngraph TD\n  A --> B\n```";
    expect(blocks(src + "\n\n後")).toEqual(["DiagramWidget:" + src]);
    expect(blocks("```mermaid\ngraph TD¦\n  A --> B\n```")).toEqual([
      "DiagramWidget(預覽):",
    ]);
    // 換成圖的時候，行內規則不再處理這個區塊
    expect(summarize(src + "\n\n後").lines).toEqual({});
    expect(summarize("```mermaid\ngraph TD|\n```").lines[1]).toBe("ml-codeblock ml-fence");
  });

  it("```math 區塊與 \\[…\\] 區塊都換成公式元件", () => {
    const fenced = "```math\nx^2\n```";
    expect(blocks(fenced + "\n\n後")).toEqual(["MathBlockWidget:" + fenced]);
    expect(summarize(fenced + "\n\n後").lines).toEqual({});
    expect(blocks("```math\nx^¦2\n```")).toEqual(["MathBlockWidget(預覽):"]);

    const bracket = "\\[\nx^2\n\\]";
    expect(blocks(bracket + "\n\n後")).toEqual(["MathBlockWidget:" + bracket]);
  });

  it("各種寫法取出的 TeX 內容一致", () => {
    const tex = (source: string) => {
      const state = stateOf(source + "\n\n後", true, "¦");
      const widget = buildBlockDecorations(state).iter().value!.spec.widget as { tex: string };
      return widget.tex;
    };
    expect(tex("$$\na + b\n$$")).toBe("a + b");
    expect(tex("$$ a + b $$")).toBe("a + b");
    expect(tex("\\[\na + b\n\\]")).toBe("a + b");
    expect(tex("```math\na + b\n```")).toBe("a + b");
  });

  it("行內的各種公式寫法", () => {
    expect(summarize("一 $`a`$ 二 \\(b\\) 三 $c$ 四").widgets).toEqual([
      "InlineMathWidget:$`a`$",
      "InlineMathWidget:\\(b\\)",
      "InlineMathWidget:$c$",
    ]);
  });

  it("其他語言的程式碼區塊不受影響", () => {
    expect(blocks("```js\nlet a\n```")).toEqual([]);
  });

  it("[toc] 換成目錄，游標在該行時顯示原始碼", () => {
    const src = "[TOC]\n\n# 甲 **粗**\n\n## 乙 `code`\n\n```\n# 不是標題\n```";
    const state = stateOf(src, true, "¦");
    const iter = buildBlockDecorations(state).iter();
    const widget = iter.value!.spec.widget as { entries: unknown[] };
    expect(state.sliceDoc(iter.from, iter.to)).toBe("[TOC]");
    expect(widget.entries).toEqual([
      { level: 1, text: "甲 粗" },
      { level: 2, text: "乙 code" },
    ]);
    expect(blocks("[toc]¦\n\n# 甲")).toEqual([]);
    expect(blocks("文字 [toc] 文字\n\n# 甲")).toEqual([]);
  });

  it("整塊的 HTML 換成渲染結果，游標在裡面時顯示原始碼加預覽", () => {
    const src = '<div align="center">\n  <b>置中</b>\n</div>';
    expect(blocks(src + "\n\n後")).toEqual(["HtmlBlockWidget:" + src]);
    expect(blocks('<div align="center">\n  <b>置¦中</b>\n</div>')).toEqual([
      "ml-html-source@1",
      "ml-html-source@2",
      "ml-html-source@3",
      "HtmlBlockWidget(預覽):",
    ]);
    // 換成渲染結果的區塊，行內規則不再處理
    expect(summarize(src + "\n\n後", true, "¦").marks).toEqual({});
  });

  it("front matter 與註解區塊裡的東西不會被當成表格或公式", () => {
    expect(blocks("---\na: |\n  | x |\n  |---|\n---\n\n<!--\n$$\nx\n$$\n-->")).toEqual([]);
  });

  it("程式碼區塊裡的表格語法不處理", () => {
    expect(blocks("```\n| a |\n|---|\n```")).toEqual([]);
  });
});

describe("註腳與提示區塊", () => {
  it("註腳參照換成上標，定義的標籤套樣式", () => {
    const s = summarize("內文[^1]。\n\n[^1]: 說明文字");
    expect(s.widgets).toEqual(["FootnoteWidget:[^1]"]);
    expect(s.marks["ml-footnote-label"]).toEqual(["[^1]:"]);
    // 內容含空白時走另一條解析路徑，結果要一樣
    expect(
      summarize("內文[^1]。\n\n[^1]: 說明 文字").marks["ml-footnote-label"],
    ).toEqual(["[^1]:"]);
  });

  it("游標碰到註腳參照時顯示原始碼", () => {
    expect(summarize("內文[^1|]。\n\n[^1]: 說明").widgets).toEqual([]);
  });

  it("同一個標籤重複定義時以第一個為準，文件改變後索引跟著更新", () => {
    const state = stateOf("x[^a]\n\n[^a]: 第一個\n[^a]: 第二個");
    expect(footnoteDefinition(state, "a")?.text).toBe("第一個");
    const next = state.update({ changes: { from: 7, to: 17, insert: "" } }).state;
    expect(footnoteDefinition(next, "a")?.text).toBe("第二個");
  });

  it("找得到註腳定義的內容", () => {
    const state = stateOf("內文[^a]\n\n[^b]: 乙\n[^a]: 甲的說明 ");
    expect(footnoteDefinition(state, "a")).toEqual({ from: 16, text: "甲的說明" });
    expect(footnoteDefinition(state, "c")).toBeNull();
  });

  it("提示區塊：標記換成標籤並套顏色", () => {
    const s = summarize("> [!WARNING]\n> 小心\n\n後");
    expect(s.lines[1]).toBe("ml-quote ml-alert ml-alert-warning");
    expect(s.lines[2]).toBe("ml-quote ml-alert ml-alert-warning");
    expect(s.widgets).toEqual(["AlertLabelWidget:[!WARNING]"]);
  });

  it("提示區塊：游標在標記行時顯示原始碼", () => {
    const s = summarize("> [!NOTE]|\n> 內容");
    expect(s.widgets).toEqual([]);
    expect(s.lines[1]).toBe("ml-quote ml-alert ml-alert-note");
  });

  it("不認得的種類或標記後有文字，就是一般引用", () => {
    expect(summarize("> [!FOO]\n> x\n\n後").lines[1]).toBe("ml-quote");
    expect(summarize("> [!NOTE] 同一行有字\n\n後").lines[1]).toBe("ml-quote");
  });

  it("設定關閉時是一般引用", () => {
    const state = EditorState.create({
      doc: "> [!NOTE]\n> x\n\n",
      selection: EditorSelection.cursor(15),
      extensions: [markdown({ base: markdownLanguage })],
    });
    ensureSyntaxTree(state, state.doc.length, 5000);
    const classes: string[] = [];
    for (const iter = buildDecorations(state).iter(); iter.value; iter.next()) {
      if (iter.value.spec.class) classes.push(iter.value.spec.class);
    }
    expect(classes).toEqual(["ml-quote", "ml-quote"]);
  });
});

describe("emoji 短代碼", () => {
  beforeAll(() => loadEmoji());

  it("換成 emoji，游標碰到時顯示短代碼", () => {
    expect(summarize("開心 :tada: 一下").widgets).toEqual(["EmojiWidget::tada:"]);
    expect(summarize("開心 :tad|a: 一下").widgets).toEqual([]);
  });

  it("不認得的名稱與程式碼裡的維持原樣", () => {
    expect(summarize("這個 :not_a_real_emoji: 不換").widgets).toEqual([]);
    expect(summarize("`:tada:` 不換").widgets).toEqual([]);
  });
});

describe("行內 HTML", () => {
  it("成對的排版標籤：樣式套在文字上，標籤藏起來", () => {
    const s = summarize("這是<u>底線</u>與 H<sub>2</sub>O，按 <kbd>Ctrl</kbd>");
    expect(s.marks["ml-html-u"]).toEqual(["底線"]);
    expect(s.marks["ml-sub"]).toEqual(["2"]);
    expect(s.marks["ml-html-kbd"]).toEqual(["Ctrl"]);
    expect(s.hidden).toEqual(["<u>", "</u>", "<sub>", "</sub>", "<kbd>", "</kbd>"]);
  });

  it("游標在範圍內時顯示標籤（淡化），樣式保留", () => {
    const s = summarize("這是<u>底|線</u>文字");
    expect(s.hidden).toEqual([]);
    expect(s.marks["ml-html-u"]).toEqual(["底線"]);
    expect(s.marks["ml-html-tag"]).toEqual(["<u>", "</u>"]);
  });

  it("標籤裡的 Markdown 照常渲染", () => {
    const s = summarize("<u>底線加**粗體**</u> 後");
    expect(s.marks["ml-html-u"]).toEqual(["底線加**粗體**"]);
    expect(s.marks["ml-strong"]).toEqual(["**粗體**"]);
  });

  it("同名的巢狀標籤正確配對", () => {
    const s = summarize("<span>外<span>內</span>外</span> 後");
    expect(s.marks["ml-html-span"]).toEqual(["外<span>內</span>外", "內"]);
  });

  it("style 屬性經過過濾後套用", () => {
    const state = stateOf('<span style="color: red; position: fixed">紅字</span> 後');
    const styles: string[] = [];
    for (const iter = buildDecorations(state).iter(); iter.value; iter.next()) {
      const attrs = (iter.value.spec as { attributes?: { style?: string } }).attributes;
      if (attrs?.style) styles.push(attrs.style);
    }
    expect(styles).toEqual(["color: red"]);
  });

  it("沒有結束標籤、不認得的標籤、落單的結束標籤：只淡化，不隱藏", () => {
    const s = summarize("<u>沒關 <custom-tag>x</custom-tag> </b> 後");
    expect(s.hidden).toEqual([]);
    expect(s.marks["ml-html-tag"]).toEqual(["<u>", "<custom-tag>", "</custom-tag>", "</b>"]);
  });

  it("<br> 換成換行，<img> 換成圖片並帶尺寸", () => {
    const s = summarize('第一行<br>第二行 <img src="img/a.png" width="200" alt="圖"> 後');
    expect(s.widgets).toEqual(["BreakWidget:<br>", "ImageWidget:asset:///home/eton/notes/img/a.png"]);
    const state = stateOf('<img src="https://x/y.png" width="50%" height="10em;position:fixed"> 後');
    const widget = buildDecorations(state).iter().value!.spec.widget as {
      width: string | null;
      height: string | null;
    };
    expect(widget.width).toBe("50%");
    expect(widget.height).toBeNull();
  });

  it("註解淡化顯示", () => {
    expect(summarize("文字 <!-- 註解 --> 文字").marks["ml-comment"]).toEqual(["<!-- 註解 -->"]);
    expect(summarize("<!--\n整塊註解\n-->\n\n後").lines[2]).toBe("ml-comment");
  });

  it("程式碼裡的標籤不處理", () => {
    const s = summarize("`<u>x</u>`\n\n```\n<u>x</u>\n```");
    expect(s.marks["ml-html-u"]).toBeUndefined();
    expect(s.hidden).toEqual(["`", "`"]);
  });
});

describe("front matter", () => {
  it("整塊套樣式，內容不渲染", () => {
    const s = summarize("---\ntitle: **不是粗體**\n---\n\n# 標題");
    expect(s.lines[1]).toBe("ml-frontmatter ml-frontmatter-mark");
    expect(s.lines[2]).toBe("ml-frontmatter");
    expect(s.lines[3]).toBe("ml-frontmatter ml-frontmatter-mark");
    expect(s.marks["ml-strong"]).toBeUndefined();
    expect(s.lines[5]).toBe("ml-heading ml-h1");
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
