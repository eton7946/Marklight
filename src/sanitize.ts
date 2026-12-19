// 原始 HTML 的消毒。文件裡的 HTML 可能來自別人給的檔案，顯示前一律經過白名單：
// 指令碼、事件處理器、表單、<style> 全部拿掉；iframe 只留 https 來源並加上沙箱。

import DOMPurify from "dompurify";

/** 行內 style 允許的屬性。排除 position 這類能蓋住介面的，也排除會發出網路請求的。 */
const SAFE_STYLE_PROPERTIES = new Set([
  "color",
  "background-color",
  "font-size",
  "font-weight",
  "font-style",
  "font-family",
  "font-variant",
  "text-decoration",
  "text-decoration-line",
  "text-decoration-color",
  "text-decoration-style",
  "text-align",
  "text-indent",
  "text-transform",
  "letter-spacing",
  "word-spacing",
  "line-height",
  "vertical-align",
  "white-space",
  "opacity",
  "width",
  "height",
  "max-width",
  "max-height",
  "min-width",
  "min-height",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "padding",
  "padding-top",
  "padding-right",
  "padding-bottom",
  "padding-left",
  "border",
  "border-top",
  "border-right",
  "border-bottom",
  "border-left",
  "border-color",
  "border-style",
  "border-width",
  "border-radius",
  "border-collapse",
  "display",
  "float",
  "clear",
  "zoom",
  "page-break-before",
  "page-break-after",
  "page-break-inside",
  "break-before",
  "break-after",
  "break-inside",
]);

/** `display` 只放行不會讓內容脫離文件流的值。 */
const SAFE_DISPLAY = /^(inline|block|inline-block|none|flex|inline-flex|grid|table|table-cell|table-row|list-item)$/;

/**
 * 過濾行內樣式，只留白名單裡的屬性。值裡出現 url()、expression、反斜線跳脫
 * 或 HTML 字元的宣告整條丟掉。
 */
export function sanitizeStyle(style: string): string {
  const kept: string[] = [];
  for (const declaration of style.split(";")) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const property = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim();
    if (!SAFE_STYLE_PROPERTIES.has(property) || value === "") continue;
    if (/url\s*\(|expression|javascript:|[\\<>{}]|@import|!\s*important/i.test(value)) continue;
    if (property === "display" && !SAFE_DISPLAY.test(value.toLowerCase())) continue;
    kept.push(`${property}: ${value}`);
  }
  return kept.join("; ");
}

const FORBIDDEN_TAGS = [
  "style",
  "script",
  "form",
  "input",
  "textarea",
  "select",
  "option",
  "button",
  "object",
  "embed",
  "applet",
  "link",
  "meta",
  "base",
  "frame",
  "frameset",
  "dialog",
  "template",
  "slot",
  "portal",
];

/** iframe 的沙箱權限：可以執行自己的指令碼與播放影片，但不能動到上層頁面或跳出視窗導向。 */
const IFRAME_SANDBOX = "allow-scripts allow-same-origin allow-popups allow-presentation";

let configured = false;

function configure() {
  if (configured) return;
  configured = true;

  DOMPurify.addHook("uponSanitizeAttribute", (_node, data) => {
    if (data.attrName === "style") {
      data.attrValue = sanitizeStyle(data.attrValue);
      if (data.attrValue === "") data.keepAttr = false;
    }
    // id 與 name 可能蓋掉頁面上既有的全域變數（DOM clobbering），一律不留
    if (data.attrName === "id" || data.attrName === "name") data.keepAttr = false;
  });

  DOMPurify.addHook("afterSanitizeAttributes", (node) => {
    if (!("tagName" in node)) return;
    const el = node as Element;
    const tag = el.tagName.toLowerCase();

    if (tag === "iframe") {
      const src = el.getAttribute("src") ?? "";
      if (!/^https:\/\//i.test(src)) {
        el.remove();
        return;
      }
      el.setAttribute("sandbox", IFRAME_SANDBOX);
      el.setAttribute("referrerpolicy", "no-referrer");
      el.setAttribute("loading", "lazy");
      el.removeAttribute("srcdoc");
    }
    if (tag === "a" && el.hasAttribute("href")) {
      el.setAttribute("rel", "noopener noreferrer");
      el.removeAttribute("target");
    }
    // 影音不自動播放，避免一打開文件就出聲
    if (tag === "video" || tag === "audio") {
      el.removeAttribute("autoplay");
      el.setAttribute("controls", "");
      el.setAttribute("preload", "metadata");
    }
  });
}

/** 把一段原始 HTML 消毒成可以安全放進頁面的 HTML。 */
export function sanitizeHtml(html: string): string {
  configure();
  return DOMPurify.sanitize(html, {
    FORBID_TAGS: FORBIDDEN_TAGS,
    FORBID_ATTR: ["srcdoc", "formaction", "ping", "action"],
    ADD_TAGS: ["iframe"],
    ADD_ATTR: ["allowfullscreen", "frameborder", "scrolling", "controls", "loop", "muted", "poster"],
    ALLOW_DATA_ATTR: false,
    ALLOW_UNKNOWN_PROTOCOLS: false,
  });
}

/** 行內標籤裡可以直接套樣式的那些；值是套在文字上的類別名稱。 */
export const INLINE_TAGS: Record<string, string> = {
  u: "ml-html-u",
  ins: "ml-html-u",
  s: "ml-strike",
  del: "ml-strike",
  strike: "ml-strike",
  b: "ml-strong",
  strong: "ml-strong",
  i: "ml-em",
  em: "ml-em",
  mark: "ml-mark",
  sub: "ml-sub",
  sup: "ml-sup",
  kbd: "ml-html-kbd",
  code: "ml-code",
  small: "ml-html-small",
  big: "ml-html-big",
  span: "ml-html-span",
  font: "ml-html-span",
  abbr: "ml-html-abbr",
  center: "ml-html-span",
};

export interface ParsedTag {
  name: string;
  closing: boolean;
  selfClosing: boolean;
  attributes: Record<string, string>;
}

/** 解析單一個 HTML 標籤（`<span style="…">`、`</u>`、`<br/>`）。不是合法標籤時回傳 null。 */
export function parseTag(source: string): ParsedTag | null {
  const match = /^<(\/?)([a-zA-Z][a-zA-Z0-9-]*)((?:\s+[^<>]*?)?)\s*(\/?)>$/.exec(source.trim());
  if (!match) return null;
  const attributes: Record<string, string> = {};
  const pattern = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+)))?/g;
  for (const attr of match[3].matchAll(pattern)) {
    attributes[attr[1].toLowerCase()] = attr[2] ?? attr[3] ?? attr[4] ?? "";
  }
  return {
    name: match[2].toLowerCase(),
    closing: match[1] === "/",
    selfClosing: match[4] === "/",
    attributes,
  };
}

/** 行內標籤要套在文字上的樣式（來自 style 屬性，以及 <font color> 這類舊式寫法）。 */
export function inlineTagStyle(tag: ParsedTag): string {
  const parts: string[] = [];
  if (tag.name === "font") {
    if (tag.attributes.color) parts.push(`color: ${tag.attributes.color}`);
    if (tag.attributes.face) parts.push(`font-family: ${tag.attributes.face}`);
  }
  if (tag.name === "center") parts.push("display: block", "text-align: center");
  if (tag.attributes.style) parts.push(tag.attributes.style);
  return sanitizeStyle(parts.join("; "));
}

/** 尺寸屬性只接受數字、px 與百分比。 */
export function safeDimension(value: string | undefined): string | null {
  if (!value) return null;
  const match = /^(\d+(?:\.\d+)?)(px|%)?$/.exec(value.trim());
  return match ? `${match[1]}${match[2] ?? "px"}` : null;
}
