// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import {
  clipboardHtml,
  embedLocalImages,
  highlightCodeBlocks,
  htmlDocument,
  imageScale,
  numberCodeLines,
  prepareExportBody,
} from "../src/export";

function holder(html: string): HTMLElement {
  const el = document.createElement("div");
  el.innerHTML = html;
  return el;
}

describe("highlightCodeBlocks", () => {
  it("依語言上色，文字內容不變", async () => {
    const source = 'const answer = 42; // 註解\nlet s = "字串";';
    const root = holder('<pre><code class="language-js"></code></pre>');
    root.querySelector("code")!.textContent = source;
    await highlightCodeBlocks(root);
    const code = root.querySelector("code")!;
    expect(code.textContent).toBe(source);
    expect(code.querySelector(".tok-keyword")?.textContent).toBe("const");
    expect(code.querySelector(".tok-number")?.textContent).toBe("42");
    expect(code.querySelector(".tok-comment")?.textContent).toBe("// 註解");
    expect(code.querySelector(".tok-string")?.textContent).toBe('"字串"');
  });

  it("程式碼裡的 HTML 字元維持是文字", async () => {
    const root = holder('<pre><code class="language-js"></code></pre>');
    root.querySelector("code")!.textContent = 'const s = "<img src=x onerror=alert(1)>";';
    await highlightCodeBlocks(root);
    expect(root.querySelector("img")).toBeNull();
    expect(root.innerHTML).toContain("&lt;img");
  });

  it("不認得的語言、沒標語言、圖表與公式區塊都不動", async () => {
    const html =
      '<pre><code class="language-nosuchlang">x = 1</code></pre>' +
      "<pre><code>plain</code></pre>" +
      '<pre><code class="language-mermaid">graph TD</code></pre>' +
      '<pre><code class="language-math" data-math-style="display">x^2</code></pre>';
    const root = holder(html);
    await highlightCodeBlocks(root);
    expect(root.innerHTML).toBe(html);
  });
});

describe("embedLocalImages", () => {
  const resolve = (src: string) => (/^(https?:|data:)/.test(src) ? null : `/doc/${src}`);

  it("本機圖片換成 data: 網址，網路圖片不動，同一張只讀一次", async () => {
    const body = holder(
      '<img src="a.png"><img src="https://example.com/b.png"><img src="a.png"><img src="data:image/png;base64,AA">',
    );
    const read: string[] = [];
    const failed = await embedLocalImages(body, resolve, async (path) => {
      read.push(path);
      return "data:image/png;base64,Zm9v";
    });
    expect(failed).toEqual([]);
    expect(read).toEqual(["/doc/a.png"]);
    expect([...body.querySelectorAll("img")].map((img) => img.getAttribute("src"))).toEqual([
      "data:image/png;base64,Zm9v",
      "https://example.com/b.png",
      "data:image/png;base64,Zm9v",
      "data:image/png;base64,AA",
    ]);
  });

  it("讀不到的圖片維持原路徑，並回報", async () => {
    const body = holder('<img src="missing.png"><img src="ok.png"><img src="missing.png">');
    const failed = await embedLocalImages(body, resolve, async (path) => {
      if (path.includes("missing")) throw new Error("找不到");
      return "data:image/png;base64,Zm9v";
    });
    expect(failed).toEqual(["missing.png"]);
    expect(body.querySelector("img")!.getAttribute("src")).toBe("missing.png");
  });
});

describe("htmlDocument", () => {
  it("標題裡的特殊字元會跳脫", () => {
    const html = htmlDocument('</title><script>alert("x")</script>', "<p>內文</p>");
    expect(html).toContain("<title>&lt;/title&gt;&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;</title>");
    expect(html).not.toContain("<script>");
    expect(html.startsWith("<!doctype html>")).toBe(true);
  });
});

describe("clipboardHtml", () => {
  it("拿掉編輯器專用的屬性與標題錨點，保留格式", () => {
    const html = clipboardHtml(
      '<h1 id="標題" data-sourcepos="1:1-1:8">標題<a href="#標題" aria-label="x" class="anchor"></a></h1>\n' +
        '<p data-sourcepos="3:1-3:9"><strong data-sourcepos="3:1-3:7">粗</strong> <a href="https://example.com">連結</a></p>\n',
    );
    expect(html).toBe('<h1>標題</h1>\n<p><strong>粗</strong> <a href="https://example.com">連結</a></p>');
  });

  it("公式換回 TeX 原文", () => {
    const html = clipboardHtml(
      '<p>質能 <span data-math-style="inline">x^2</span></p>' +
        '<div data-math-style="display">\nE=mc^2\n</div>' +
        '<pre><code class="language-math" data-math-style="display">a+b\n</code></pre>',
    );
    expect(html).toBe("<p>質能 $x^2$</p><p>$$E=mc^2$$</p><p>$$a+b$$</p>");
  });

  it("TeX 裡的角括號不會變成標籤", () => {
    const html = clipboardHtml('<span data-math-style="inline">a &lt; b</span>');
    expect(html).toBe("$a &lt; b$");
  });
});

describe("imageScale", () => {
  it("平常用 2 倍，文件很長時降低，放不下就放棄", () => {
    expect(imageScale(884, 3000)).toBe(2);
    expect(imageScale(884, 8000)).toBe(2);
    expect(imageScale(884, 9000)).toBe(1.5);
    expect(imageScale(884, 12000)).toBe(1);
    expect(imageScale(884, 16000)).toBe(1);
    expect(imageScale(884, 16001)).toBeNull();
  });

  it("面積也有上限", () => {
    expect(imageScale(5000, 5000)).toBe(1.5);
    expect(imageScale(8000, 8000)).toBe(1);
    expect(imageScale(9000, 9000)).toBeNull();
  });
});

describe("numberCodeLines", () => {
  it("每一行包起來並編號，文字內容不變", () => {
    const root = holder("<pre><code></code></pre>");
    const source = "one\n\nthree\n";
    root.querySelector("code")!.textContent = source;
    numberCodeLines(root);
    const lines = [...root.querySelectorAll<HTMLElement>(".line")];
    expect(lines.map((l) => l.dataset.line)).toEqual(["1", "2", "3"]);
    expect(lines.map((l) => l.textContent)).toEqual(["one\n", "\n", "three\n"]);
    expect(root.querySelector("code")!.textContent).toBe(source);
    expect(root.querySelector("pre")!.classList.contains("numbered")).toBe(true);
  });

  it("跨行的上色片段在換行處切開，各行保有顏色", () => {
    const root = holder(
      '<pre><code><span class="tok-comment">/* a\n   b */</span> x\n<span class="tok-keyword">let</span></code></pre>',
    );
    numberCodeLines(root);
    const lines = [...root.querySelectorAll(".line")];
    expect(lines.map((l) => l.innerHTML)).toEqual([
      '<span class="tok-comment">/* a</span>\n',
      '<span class="tok-comment">   b */</span> x\n',
      '<span class="tok-keyword">let</span>',
    ]);
  });

  it("公式區塊不編號", () => {
    const root = holder('<pre><code data-math-style="display">a+b</code></pre>');
    numberCodeLines(root);
    expect(root.querySelector(".line")).toBeNull();
  });
});

describe("prepareExportBody 的選項", () => {
  const html =
    '<p>[toc]</p><h1 id="a">一</h1><h2 id="b">二</h2><h3 id="c">三</h3><pre><code>x\ny\n</code></pre>';

  it("目錄只列到指定的層級", async () => {
    const all = await prepareExportBody(html);
    expect([...all.querySelectorAll(".toc a")].map((a) => a.textContent)).toEqual(["一", "二", "三"]);
    expect(all.querySelector(".line")).toBeNull();
    const two = await prepareExportBody(html, { tocDepth: 2 });
    expect([...two.querySelectorAll(".toc a")].map((a) => a.textContent)).toEqual(["一", "二"]);
    // 標題本身還在，只是不列進目錄
    expect(two.querySelector("h3")?.textContent).toBe("三");
  });

  it("程式碼行號", async () => {
    const body = await prepareExportBody(html, { codeLineNumbers: true });
    expect([...body.querySelectorAll<HTMLElement>(".line")].map((l) => l.dataset.line)).toEqual(["1", "2"]);
  });
});
