// @vitest-environment jsdom
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import { ensureSyntaxTree } from "@codemirror/language";
import { EditorSelection, EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";

import { markdownExtensions } from "../src/markdown-ext";
import { htmlToMarkdown, pastesAsPlainText } from "../src/paste";

describe("htmlToMarkdown", () => {
  it("標題、粗斜體、連結、清單", () => {
    const html =
      '<h2>標題</h2><p>這是<strong>粗體</strong>、<em>斜體</em>與<a href="https://example.com">連結</a>。</p><ul><li>甲</li><li>乙</li></ul>';
    expect(htmlToMarkdown(html)).toBe(
      "## 標題\n\n這是**粗體**、*斜體*與[連結](https://example.com)。\n\n- 甲\n- 乙",
    );
  });

  it("表格、刪除線、任務清單（GFM）", () => {
    const html =
      "<table><thead><tr><th>名稱</th><th>數量</th></tr></thead><tbody><tr><td>蘋果</td><td>3</td></tr></tbody></table><p><del>作廢</del></p>";
    const out = htmlToMarkdown(html)!;
    expect(out).toContain("| 名稱 | 數量 |");
    expect(out).toContain("| --- | --- |");
    expect(out).toContain("| 蘋果 | 3 |");
    expect(out).toContain("~~作廢~~");
  });

  it("巢狀與有序清單", () => {
    const html = "<ol><li>一<ul><li>子項</li></ul></li><li>二</li></ol><ol start=\"5\"><li>五</li></ol>";
    expect(htmlToMarkdown(html)).toBe("1. 一\n   - 子項\n2. 二\n\n5. 五");
  });

  it("程式碼區塊保留語言", () => {
    const html = '<pre><code class="language-rust">fn main() {\n    println!("hi");\n}</code></pre>';
    expect(htmlToMarkdown(html)).toBe('```rust\nfn main() {\n    println!("hi");\n}\n```');
  });

  it("圖片", () => {
    expect(htmlToMarkdown('<p><img src="https://example.com/a.png" alt="示意圖"></p>')).toBe(
      "![示意圖](https://example.com/a.png)",
    );
  });

  it("Google 文件：外層的假粗體不算，span 上的樣式才算", () => {
    const html =
      '<meta charset="utf-8"><b style="font-weight:normal;" id="docs-internal-guid-1"><p><span style="font-weight:700;">重點</span><span style="font-weight:400;">一般文字</span><span style="font-style:italic;">斜體</span><a href="https://example.com"><span>連結</span></a></p></b>';
    expect(htmlToMarkdown(html)).toBe("**重點**一般文字*斜體*[連結](https://example.com)");
  });

  it("粗體前後的空白留在標記外面", () => {
    expect(htmlToMarkdown('<p>a<span style="font-weight:bold"> 粗體 </span>b <b>x</b></p>')).toBe(
      "a **粗體** b **x**",
    );
  });

  it("底線、上下標、螢光標記保留成 HTML 標籤", () => {
    expect(htmlToMarkdown("<p><u>底線</u> H<sub>2</sub>O <mark>重點</mark> <b>x</b></p>")).toBe(
      "<u>底線</u> H<sub>2</sub>O <mark>重點</mark> **x**",
    );
  });

  it("指令碼、樣式表、按鈕不會出現在結果裡", () => {
    const out = htmlToMarkdown(
      "<style>p{color:red}</style><script>alert(1)</script><p><b>內文</b><button>訂閱</button></p>",
    );
    expect(out).toBe("**內文**");
  });

  it("Windows 剪貼簿的片段標記", () => {
    const html =
      "<html><body><p>頁首不要</p><!--StartFragment--><p>要的 <b>內容</b></p><!--EndFragment--></body></html>";
    expect(htmlToMarkdown(html)).toBe("要的 **內容**");
  });

  it("只有樣式沒有結構的內容不轉換", () => {
    // 從程式編輯器複製的程式碼長這樣
    const code =
      '<div style="font-family: monospace"><div><span style="color:#00f">const</span> a = b * c * d;</div></div>';
    expect(htmlToMarkdown(code)).toBeNull();
    expect(htmlToMarkdown("<p>純文字</p>")).toBeNull();
    expect(htmlToMarkdown("")).toBeNull();
  });

  it("特殊字元會跳脫，不會意外變成格式", () => {
    expect(htmlToMarkdown("<p>2 * 3 * 4 與 <b>a_b_c</b></p>")).toBe("2 \\* 3 \\* 4 與 **a\\_b\\_c**");
  });
});

describe("pastesAsPlainText", () => {
  const at = (source: string) => {
    const cursor = source.indexOf("¦");
    const state = EditorState.create({
      doc: source.replace("¦", ""),
      selection: EditorSelection.cursor(cursor),
      extensions: [
        markdown({
          base: markdownLanguage,
          extensions: markdownExtensions({ inlineMath: true, highlight: false }),
        }),
      ],
    });
    ensureSyntaxTree(state, state.doc.length, 5000);
    return pastesAsPlainText(state);
  };

  it("程式碼、公式、front matter、HTML 區塊裡用純文字", () => {
    expect(at("```js\nlet a¦\n```")).toBe(true);
    expect(at("行內 `co¦de` 文字")).toBe(true);
    expect(at("$$\nx¦\n$$")).toBe(true);
    expect(at("公式 $a¦b$ 文字")).toBe(true);
    expect(at("---\ntitle: ¦\n---\n\n內文")).toBe(true);
    expect(at("<div>\n內¦容\n</div>")).toBe(true);
  });

  it("一般內文、清單、引用裡會轉換", () => {
    expect(at("一般¦文字")).toBe(false);
    expect(at("- 項目¦")).toBe(false);
    expect(at("> 引用¦")).toBe(false);
    expect(at("¦")).toBe(false);
  });
});
