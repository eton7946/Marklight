import { CompletionContext } from "@codemirror/autocomplete";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { emojiCompletion, languageCompletion, languageNames } from "../src/completions";
import { markdownExtensions } from "../src/markdown-ext";

/** 用 `¦` 標出游標位置。 */
function contextAt(source: string, explicit = false) {
  const pos = source.indexOf("¦");
  const state = EditorState.create({
    doc: source.replace("¦", ""),
    extensions: [
      markdown({
        base: markdownLanguage,
        extensions: markdownExtensions({ inlineMath: true, highlight: false }),
      }),
    ],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  return new CompletionContext(state, pos, explicit);
}

describe("emoji 自動完成", () => {
  const labels = async (source: string) =>
    (await emojiCompletion(contextAt(source)))?.options.map((o) => o.label) ?? null;

  it("輸入兩個字以上才出現，開頭符合的排前面", async () => {
    expect(await labels("今天 :s¦")).toBeNull();
    const found = (await labels("今天 :smi¦"))!;
    expect(found[0]).toBe(":smile:");
    expect(found).toContain(":smiley:");
  });

  it("中文後面直接接也可以", async () => {
    expect((await labels("開心:tad¦"))![0]).toBe(":tada:");
    expect((await emojiCompletion(contextAt("開心:tad¦")))!.from).toBe(2);
  });

  it("時間、網址、程式碼裡不出現", async () => {
    expect(await labels("12:30¦")).toBeNull();
    expect(await labels("http://exa¦")).toBeNull();
    expect(await labels("a:smi¦")).toBeNull();
    expect(await labels("`:smi¦`")).toBeNull();
    expect(await labels("```\n:smi¦\n```")).toBeNull();
    expect(await labels("$x :smi¦$")).toBeNull();
  });

  it("找不到就不顯示", async () => {
    expect(await labels(":zzzzzz¦")).toBeNull();
  });
});

describe("程式碼區塊語言的自動完成", () => {
  it("在開頭圍欄後面輸入時列出語言", () => {
    const result = languageCompletion(contextAt("```py¦"))!;
    expect(result.from).toBe(3);
    const names = result.options.map((o) => o.label);
    expect(names).toContain("python");
    expect(names).toContain("mermaid");
    expect(names).toContain("rust");
  });

  it("縮排與波浪號圍欄", () => {
    expect(languageCompletion(contextAt("- 項目\n\n  ~~~~js¦"))!.from).toBe(12);
  });

  it("剛打完三個反引號不主動跳出，手動要求才列", () => {
    expect(languageCompletion(contextAt("```¦"))).toBeNull();
    expect(languageCompletion(contextAt("```¦", true))).not.toBeNull();
  });

  it("結尾的圍欄、一般文字、游標不在行尾時不出現", () => {
    expect(languageCompletion(contextAt("```js\ncode\n```¦", true))).toBeNull();
    expect(languageCompletion(contextAt("一般文字 py¦"))).toBeNull();
    expect(languageCompletion(contextAt("```py¦thon"))).toBeNull();
  });

  it("語言清單不重複、都是小寫", () => {
    expect(new Set(languageNames).size).toBe(languageNames.length);
    expect(languageNames.every((name) => name === name.toLowerCase())).toBe(true);
    expect(languageNames.length).toBeGreaterThan(100);
  });
});
