// @vitest-environment jsdom
import { markdownLanguage } from "@codemirror/lang-markdown";
import type { MarkdownParser } from "@lezer/markdown";
import { beforeAll, describe, expect, it } from "vitest";

import { emojiFor, loadEmoji, searchEmoji } from "../src/emoji";
import { renderInline } from "../src/inline-render";
import { markdownExtensions } from "../src/markdown-ext";

const parser = (markdownLanguage.parser as MarkdownParser).configure(
  markdownExtensions({ inlineMath: true, highlight: true }),
);

function html(text: string): string {
  const holder = document.createElement("div");
  holder.append(renderInline(text, parser));
  return holder.innerHTML;
}

beforeAll(() => loadEmoji());

describe("renderInline", () => {
  it("粗體、斜體、刪除線、螢光、行內程式碼", () => {
    expect(html("**粗** *斜* ~~刪~~ ==亮== `code`")).toBe(
      "<strong>粗</strong> <em>斜</em> <del>刪</del> <mark>亮</mark> <code>code</code>",
    );
  });

  it("巢狀樣式", () => {
    expect(html("**粗 *又斜* 體**")).toBe("<strong>粗 <em>又斜</em> 體</strong>");
  });

  it("連結只顯示文字與樣式，不帶 href", () => {
    expect(html("看[**官**網](https://example.com)")).toBe(
      '看<span class="ml-link" title="https://example.com"><strong>官</strong>網</span>',
    );
  });

  it("跳脫字元、換行、emoji", () => {
    expect(html("a \\* b\n第二行 :tada:")).toBe("a * b<br>第二行 🎉");
    expect(html(":not_an_emoji_name:")).toBe(":not_an_emoji_name:");
  });

  it("公式排版", () => {
    expect(html("$x^2$")).toContain('class="katex"');
  });

  it("HTML 內容一律當文字，不會變成元素", () => {
    const out = html('<img src=x onerror="alert(1)"> <b>x</b> <script>alert(1)</script>');
    expect(out).not.toContain("<img");
    expect(out).not.toContain("<script");
    expect(out).not.toContain("<b>");
    expect(out).toContain("&lt;img");
  });

  it("圖片語法與沒有對應語法的文字照原樣", () => {
    expect(html("![圖](a.png) 與 2 * 3")).toBe("![圖](a.png) 與 2 * 3");
    expect(html("")).toBe("");
    expect(html("# 不是標題")).toBe("# 不是標題");
  });
});

describe("emoji 對照表", () => {
  it("查詢與搜尋", () => {
    expect(emojiFor("smile")).toBe("😄");
    expect(emojiFor("SMILE")).toBe("😄");
    expect(emojiFor("no_such_emoji")).toBeNull();
    const found = searchEmoji("smi").map((e) => e.name);
    expect(found[0]).toBe("smile");
    expect(found).toContain("smiley");
    expect(searchEmoji("zzzzzz")).toEqual([]);
  });
});
