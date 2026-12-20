// @vitest-environment jsdom
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { describe, expect, it } from "vitest";

import { clampTocDepth } from "../src/editor-options";
import { markdownExtensions } from "../src/markdown-ext";
import { inLiteralContext, smartPunctuation, smartReplacement } from "../src/smart-punctuation";

/** 依序打出 `keys`，回傳整行的結果。 */
function typeLine(keys: string, start = ""): string {
  let line = start;
  for (const key of keys) {
    const r = smartReplacement(line, key);
    line = r ? line.slice(0, line.length - r.deleteBefore) + r.insert : line + key;
  }
  return line;
}

describe("smartReplacement", () => {
  it("引號：依前面的字決定前引號或後引號", () => {
    expect(typeLine('"hello" she said')).toBe("“hello” she said");
    expect(typeLine("say 'hi' now")).toBe("say ‘hi’ now");
    expect(typeLine("don't")).toBe("don’t");
    expect(typeLine('("a")')).toBe("(“a”)");
    expect(typeLine('他說"好"')).toBe("他說”好”");
    expect(typeLine('他說 "好"')).toBe("他說 “好”");
    expect(typeLine(`"'nested'"`)).toBe("“‘nested’”");
  });

  it("減號：兩個變連接號，三個變破折號，更多就不再動", () => {
    expect(typeLine("pages 1--2")).toBe("pages 1–2");
    expect(typeLine("wait---what")).toBe("wait—what");
    expect(typeLine("a----b")).toBe("a—-b");
    expect(typeLine("well-known")).toBe("well-known");
  });

  it("行首的減號是 Markdown 語法，不轉換", () => {
    expect(typeLine("---")).toBe("---");
    expect(typeLine("- item")).toBe("- item");
    expect(typeLine("  --")).toBe("  --");
    expect(typeLine("> ---")).toBe("> ---");
    expect(typeLine("|--|--|")).toBe("|--|--|");
    expect(typeLine("| a | b--c |")).toBe("| a | b--c |");
    expect(typeLine('text <!-- "note" -->')).toBe('text <!-- "note" -->');
  });

  it("三個句點變刪節號", () => {
    expect(typeLine("wait...")).toBe("wait…");
    expect(typeLine("a..b")).toBe("a..b");
    expect(typeLine("wait....")).toBe("wait….");
  });

  it("反斜線後面、未關閉的行內程式碼裡不轉換", () => {
    expect(typeLine('\\"')).toBe('\\"');
    expect(typeLine('run `echo "hi"` then "ok"')).toBe('run `echo "hi"` then “ok”');
    expect(typeLine("use `a--b`")).toBe("use `a--b`");
  });

  it("其他字元不管", () => {
    expect(smartReplacement("abc", "x")).toBeNull();
    expect(smartReplacement("", ".")).toBeNull();
  });
});

function stateOf(doc: string): EditorState {
  const state = EditorState.create({
    doc,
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

describe("inLiteralContext", () => {
  const literal = (doc: string, marker = "‸") => {
    const pos = doc.indexOf(marker);
    return inLiteralContext(stateOf(doc.replace(marker, "")), pos);
  };

  it("程式碼、公式、HTML、網址、front matter 裡面要原樣", () => {
    expect(literal("行內 `co‸de` 結束")).toBe(true);
    expect(literal("```js\nlet a = ‸\n```")).toBe(true);
    expect(literal("```js\nlet a = ‸")).toBe(true);
    expect(literal("    indented ‸code")).toBe(true);
    expect(literal("公式 $x ‸+ y$ 結束")).toBe(true);
    expect(literal("$$\na ‸\n$$")).toBe(true);
    expect(literal('<div class=‸"a">')).toBe(true);
    expect(literal("[連結](https://ex‸ample.com)")).toBe(true);
    expect(literal("---\ntitle: ‸\n---\n\n內文")).toBe(true);
    expect(literal("| a | b |\n|--‸-|---|")).toBe(true);
  });

  it("一般內文、以及緊接在行內程式碼後面，可以轉換", () => {
    expect(literal("一般的文字‸")).toBe(false);
    expect(literal("`code`‸ 後面")).toBe(false);
    expect(literal("# 標題 ‸")).toBe(false);
    expect(literal("- 清單 ‸")).toBe(false);
    expect(literal("[連結文字‸](https://example.com)")).toBe(false);
    expect(literal("```js\ncode\n```\n\n後面的段落‸")).toBe(false);
  });
});

describe("輸入時轉換", () => {
  function typed(doc: string, text: string): string {
    const view = new EditorView({
      state: EditorState.create({
        doc,
        selection: { anchor: doc.length },
        extensions: [markdown({ base: markdownLanguage }), smartPunctuation],
      }),
      parent: document.body,
    });
    ensureSyntaxTree(view.state, doc.length, 5000);
    for (const ch of text) {
      const at = view.state.selection.main.head;
      const handled = view.state
        .facet(EditorView.inputHandler)
        .some((handler) => handler(view, at, at, ch, () => view.state.update({})));
      if (!handled) {
        view.dispatch({ changes: { from: at, insert: ch }, selection: { anchor: at + 1 } });
      }
    }
    const result = view.state.doc.toString();
    view.destroy();
    return result;
  }

  it("內文裡轉換，游標留在換好的字後面", () => {
    expect(typed("", '"a"--b...')).toBe("“a”–b…");
  });

  it("程式碼區塊裡不轉換", () => {
    expect(typed("```\n", 'x = "a"--')).toBe('```\nx = "a"--');
  });
});

describe("clampTocDepth", () => {
  it("整理成 1–6 的整數", () => {
    expect(clampTocDepth(3)).toBe(3);
    expect(clampTocDepth(0)).toBe(1);
    expect(clampTocDepth(99)).toBe(6);
    expect(clampTocDepth(2.6)).toBe(3);
    expect(clampTocDepth(Number.NaN)).toBe(6);
    expect(clampTocDepth("3")).toBe(6);
  });
});
