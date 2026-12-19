// @vitest-environment jsdom
import { describe, expect, it } from "vitest";

import {
  inlineTagStyle,
  parseTag,
  safeDimension,
  sanitizeHtml,
  sanitizeStyle,
} from "../src/sanitize";

describe("sanitizeHtml：擋掉會執行或會偽裝介面的東西", () => {
  const blocked: [string, string][] = [
    ["指令碼", "<script>alert(1)</script><p>x</p>"],
    ["事件處理器", '<img src="a.png" onerror="alert(1)"><div onclick="x()">y</div>'],
    ["javascript: 連結", '<a href="javascript:alert(1)">x</a>'],
    ["大小寫與空白混淆的 javascript:", '<a href=" JaVaScRiPt:alert(1)">x</a>'],
    ["data: 連結", '<a href="data:text/html,<script>alert(1)</script>">x</a>'],
    ["style 區塊", "<style>body{display:none}</style><p>x</p>"],
    ["表單", '<form action="https://evil.example"><input name="p"><button>送出</button></form>'],
    ["object 與 embed", '<object data="x.swf"></object><embed src="x.swf">'],
    ["meta 重新導向", '<meta http-equiv="refresh" content="0;url=https://evil.example">'],
    ["base", '<base href="https://evil.example/">'],
    ["svg 裡的指令碼", '<svg><script>alert(1)</script><a xlink:href="javascript:alert(1)"><text>x</text></a></svg>'],
    ["iframe srcdoc", '<iframe srcdoc="<script>alert(1)</script>"></iframe>'],
    ["非 https 的 iframe", '<iframe src="http://example.com"></iframe><iframe src="javascript:alert(1)"></iframe>'],
    ["樣式裡的 url()", '<div style="background: url(https://evil.example/t.gif)">x</div>'],
    ["蓋住介面的定位", '<div style="position: fixed; top: 0; left: 0; z-index: 9999">假的對話框</div>'],
  ];

  for (const [label, html] of blocked) {
    it(label, () => {
      const out = sanitizeHtml(html).toLowerCase();
      for (const bad of [
        "<script",
        "onerror",
        "onclick",
        "javascript:",
        "data:text/html",
        "<style",
        "<form",
        "<input",
        "<button",
        "<object",
        "<embed",
        "<meta",
        "<base",
        "srcdoc",
        "url(",
        "position",
        "z-index",
        "http://example.com",
      ]) {
        expect(out).not.toContain(bad);
      }
    });
  }

  it("id 與 name 不保留，避免蓋掉頁面上的全域變數", () => {
    const out = sanitizeHtml('<div id="settings" name="doc">x</div><a name="top">y</a>');
    expect(out).not.toMatch(/\bid=|\bname=/);
  });
});

describe("sanitizeHtml：保留常用的排版", () => {
  it("底線、上下標、換行、鍵盤鍵", () => {
    const html = "<u>底線</u> H<sub>2</sub>O x<sup>2</sup><br><kbd>Ctrl</kbd> <mark>重點</mark>";
    expect(sanitizeHtml(html)).toBe(html);
  });

  it("安全的行內樣式留著，危險的宣告拿掉", () => {
    expect(sanitizeHtml('<span style="color: red; position: absolute; font-size: 20px">x</span>')).toBe(
      '<span style="color: red; font-size: 20px">x</span>',
    );
  });

  it("圖片保留尺寸", () => {
    expect(sanitizeHtml('<img src="a.png" width="200" alt="圖">')).toBe(
      '<img src="a.png" width="200" alt="圖">',
    );
  });

  it("details、表格、分頁符號", () => {
    const html =
      '<details><summary>展開</summary>內容</details><table><tbody><tr><td>1</td></tr></tbody></table><div style="page-break-after: always"></div>';
    expect(sanitizeHtml(html)).toBe(html);
  });

  it("連結加上 noopener，不另開視窗", () => {
    expect(sanitizeHtml('<a href="https://example.com" target="_blank">x</a>')).toBe(
      '<a href="https://example.com" rel="noopener noreferrer">x</a>',
    );
  });

  it("https 的 iframe 留著，強制加上沙箱", () => {
    const out = sanitizeHtml(
      '<iframe src="https://www.youtube.com/embed/abc" width="560" height="315" sandbox="allow-top-navigation" allowfullscreen></iframe>',
    );
    expect(out).toContain('src="https://www.youtube.com/embed/abc"');
    expect(out).toContain('sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"');
    expect(out).not.toContain("allow-top-navigation");
    expect(out).toContain('referrerpolicy="no-referrer"');
  });

  it("影片不自動播放，一定有控制列", () => {
    const out = sanitizeHtml('<video src="a.mp4" autoplay loop></video>');
    expect(out).not.toContain("autoplay");
    expect(out).toContain("controls");
    expect(out).toContain("loop");
  });
});

describe("sanitizeStyle", () => {
  it("只留白名單裡的屬性", () => {
    expect(sanitizeStyle("color: #f00; behavior: url(x.htc); FONT-WEIGHT: bold")).toBe(
      "color: #f00; font-weight: bold",
    );
  });

  it("值裡有可疑內容的宣告整條丟掉", () => {
    for (const style of [
      "color: expression(alert(1))",
      "width: 10px !important",
      "color: red\\3b position: fixed",
      "background-color: url(x)",
      "color: </style><script>",
      "display: contents",
      "display: fixed",
    ]) {
      expect(sanitizeStyle(style)).toBe("");
    }
  });

  it("空字串與沒有冒號的片段", () => {
    expect(sanitizeStyle("")).toBe("");
    expect(sanitizeStyle("color; ; :red")).toBe("");
  });
});

describe("parseTag", () => {
  it("開始、結束、自我結束", () => {
    expect(parseTag("<u>")).toEqual({ name: "u", closing: false, selfClosing: false, attributes: {} });
    expect(parseTag("</SPAN>")).toMatchObject({ name: "span", closing: true });
    expect(parseTag("<br/>")).toMatchObject({ name: "br", selfClosing: true });
    expect(parseTag("<br />")).toMatchObject({ name: "br", selfClosing: true });
  });

  it("各種引號寫法的屬性", () => {
    expect(parseTag(`<img src="a b.png" alt='圖' width=200 hidden>`)?.attributes).toEqual({
      src: "a b.png",
      alt: "圖",
      width: "200",
      hidden: "",
    });
  });

  it("不是標籤", () => {
    for (const source of ["<>", "< u>", "<u", "a < b > c", "<!-- x -->", "<1>"]) {
      expect(parseTag(source)).toBeNull();
    }
  });
});

describe("行內標籤的樣式與尺寸", () => {
  it("style 屬性與舊式的 font 標籤", () => {
    expect(inlineTagStyle(parseTag('<span style="color:red;position:fixed">')!)).toBe("color: red");
    expect(inlineTagStyle(parseTag('<font color="#00f" face="serif">')!)).toBe(
      "color: #00f; font-family: serif",
    );
    expect(inlineTagStyle(parseTag('<font color="red;position:fixed">')!)).toBe("color: red");
    expect(inlineTagStyle(parseTag("<u>")!)).toBe("");
  });

  it("尺寸只接受數字、px、百分比", () => {
    expect(safeDimension("200")).toBe("200px");
    expect(safeDimension("50%")).toBe("50%");
    expect(safeDimension("12.5px")).toBe("12.5px");
    expect(safeDimension("calc(100% - 1px)")).toBeNull();
    expect(safeDimension("10em;position:fixed")).toBeNull();
    expect(safeDimension(undefined)).toBeNull();
  });
});
