//! 原始 HTML 的消毒。Markdown 文件裡的 HTML 可能來自別人給的檔案，
//! 輸出前一律經過白名單。規則與介面端的 `src/sanitize.ts` 對應，改一邊要記得改另一邊。

use std::borrow::Cow;
use std::collections::HashSet;
use std::sync::OnceLock;

use ammonia::Builder;

/// 行內 style 允許的屬性。排除 position 這類能蓋住介面的，也排除會發出網路請求的。
const SAFE_STYLE_PROPERTIES: [&str; 57] = [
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
    "list-style-type",
];

const SAFE_DISPLAY: [&str; 11] = [
    "inline",
    "block",
    "inline-block",
    "none",
    "flex",
    "inline-flex",
    "grid",
    "table",
    "table-cell",
    "table-row",
    "list-item",
];

/// 過濾行內樣式，只留白名單裡的屬性；值裡有可疑內容的宣告整條丟掉。
pub fn sanitize_style(style: &str) -> String {
    let mut kept = Vec::new();
    for declaration in style.split(';') {
        let Some((property, value)) = declaration.split_once(':') else {
            continue;
        };
        let property = property.trim().to_ascii_lowercase();
        let value = value.trim();
        if value.is_empty() || !SAFE_STYLE_PROPERTIES.contains(&property.as_str()) {
            continue;
        }
        let lower = value.to_ascii_lowercase();
        let compact: String = lower.split_whitespace().collect();
        let suspicious = compact.contains("url(")
            || lower.contains("expression")
            || lower.contains("javascript:")
            || lower.contains("@import")
            || compact.contains("!important")
            || value.contains(['\\', '<', '>', '{', '}']);
        if suspicious || (property == "display" && !SAFE_DISPLAY.contains(&lower.as_str())) {
            continue;
        }
        kept.push(format!("{property}: {value}"));
    }
    kept.join("; ")
}

fn filter_attribute<'a>(element: &str, attribute: &str, value: &'a str) -> Option<Cow<'a, str>> {
    let lower = value.trim().to_ascii_lowercase();
    match (element, attribute) {
        (_, "style") => {
            let cleaned = sanitize_style(value);
            (!cleaned.is_empty()).then_some(Cow::Owned(cleaned))
        }
        // iframe 只留 https 來源
        ("iframe", "src") => lower
            .starts_with("https://")
            .then_some(Cow::Borrowed(value)),
        // data: 只用在圖片，而且只能是圖片
        ("img", "src") if lower.starts_with("data:") => lower
            .starts_with("data:image/")
            .then_some(Cow::Borrowed(value)),
        (_, "src" | "href" | "poster") if lower.starts_with("data:") => None,
        // 核取方塊是任務清單用的，其他輸入欄位不留
        ("input", "type") => (lower == "checkbox").then_some(Cow::Borrowed(value)),
        _ => Some(Cow::Borrowed(value)),
    }
}

fn builder() -> &'static Builder<'static> {
    static BUILDER: OnceLock<Builder<'static>> = OnceLock::new();
    BUILDER.get_or_init(|| {
        let mut b = Builder::default();
        b.add_tags([
            "iframe",
            "video",
            "audio",
            "source",
            "input",
            "section",
            "nav",
            "u",
            "mark",
            "kbd",
            "ins",
            "font",
            "center",
            "details",
            "summary",
            "figure",
            "figcaption",
        ])
        .add_generic_attributes(["class", "id", "style", "align", "dir"])
        .add_generic_attribute_prefixes(["data-", "aria-"])
        .add_tag_attributes(
            "iframe",
            ["src", "width", "height", "allowfullscreen", "frameborder"],
        )
        .add_tag_attributes(
            "video",
            [
                "src", "controls", "loop", "muted", "poster", "width", "height", "preload",
            ],
        )
        .add_tag_attributes("audio", ["src", "controls", "loop", "muted", "preload"])
        .add_tag_attributes("source", ["src", "type"])
        .add_tag_attributes("input", ["type", "checked", "disabled"])
        .add_tag_attributes("font", ["color", "face", "size"])
        .add_tag_attributes("details", ["open"])
        .url_schemes(HashSet::from(["http", "https", "mailto", "data"]))
        .attribute_filter(filter_attribute);
        b
    })
}

/// 把轉好的 HTML 消毒：指令碼、事件處理器、表單、`<style>` 全部拿掉。
pub fn sanitize_html(html: &str) -> String {
    let cleaned = builder().clean(html).to_string();
    // 屬性過濾拿掉 src 之後會剩下空的 iframe，一併清掉
    cleaned.replace("<iframe></iframe>", "")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn removes_active_content() {
        let cases = [
            "<script>alert(1)</script><p>x</p>",
            r#"<img src="a.png" onerror="alert(1)"><div onclick="x()">y</div>"#,
            r#"<a href="javascript:alert(1)">x</a>"#,
            r#"<a href=" JaVaScRiPt:alert(1)">x</a>"#,
            r#"<a href="data:text/html,<script>alert(1)</script>">x</a>"#,
            "<style>body{display:none}</style><p>x</p>",
            r#"<form action="https://evil.example"><input name="p"><button>送出</button></form>"#,
            r#"<object data="x.swf"></object><embed src="x.swf">"#,
            r#"<meta http-equiv="refresh" content="0;url=https://evil.example">"#,
            r#"<base href="https://evil.example/">"#,
            r#"<iframe srcdoc="<script>alert(1)</script>"></iframe>"#,
            r#"<iframe src="http://example.com"></iframe><iframe src="javascript:alert(1)"></iframe>"#,
            r#"<div style="background: url(https://evil.example/t.gif)">x</div>"#,
            r#"<div style="position: fixed; top: 0; z-index: 9999">假的對話框</div>"#,
            r#"<input type="text" value="x"><input type="password">"#,
            r#"<img src="data:text/html,<script>alert(1)</script>">"#,
        ];
        let forbidden = [
            "<script",
            "onerror",
            "onclick",
            "javascript:",
            "data:text/html",
            "<style",
            "<form",
            "<button",
            "<object",
            "<embed",
            "<meta",
            "<base",
            "srcdoc",
            "<iframe",
            "url(",
            "position",
            "z-index",
            "type=\"text\"",
            "password",
        ];
        for case in cases {
            let out = sanitize_html(case).to_lowercase();
            for bad in forbidden {
                assert!(!out.contains(bad), "{case:?} → {out:?} 不該含有 {bad:?}");
            }
        }
    }

    #[test]
    fn keeps_formatting() {
        let html = "<u>底線</u> H<sub>2</sub>O x<sup>2</sup><br><kbd>Ctrl</kbd> <mark>重點</mark>";
        assert_eq!(sanitize_html(html), html);

        let out = sanitize_html(
            r#"<span style="color: red; position: absolute; font-size: 20px">x</span>"#,
        );
        assert_eq!(out, r#"<span style="color: red; font-size: 20px">x</span>"#);

        let details = "<details><summary>展開</summary>內容</details>";
        assert_eq!(sanitize_html(details), details);

        let page_break = r#"<div style="page-break-after: always"></div>"#;
        assert_eq!(sanitize_html(page_break), page_break);
    }

    #[test]
    fn keeps_what_the_renderer_emits() {
        // 任務清單的核取方塊、公式與原始碼位置的 data- 屬性、標題的 id、程式碼的語言類別
        for html in [
            r#"<input type="checkbox" checked="" disabled="">"#,
            r#"<span data-math-style="inline">x</span>"#,
            r#"<h2 id="清單" data-sourcepos="1:1-1:5">清單</h2>"#,
            r#"<pre><code class="language-rust">fn main() {}</code></pre>"#,
        ] {
            assert_eq!(sanitize_html(html), html);
        }
    }

    #[test]
    fn media_and_iframes() {
        let out = sanitize_html(
            r#"<iframe src="https://www.youtube.com/embed/abc" width="560" height="315"></iframe>"#,
        );
        assert!(out.contains(r#"src="https://www.youtube.com/embed/abc""#));
        assert!(out.contains(r#"width="560""#));

        let video = sanitize_html(r#"<video src="a.mp4" controls="" onplay="x()"></video>"#);
        assert!(video.contains(r#"src="a.mp4""#) && video.contains("controls"));
        assert!(!video.contains("onplay"));

        let image = sanitize_html(r#"<img src="data:image/png;base64,AAAA" width="20">"#);
        assert!(image.contains("data:image/png;base64,AAAA"));
    }

    #[test]
    fn style_filter_details() {
        assert_eq!(
            sanitize_style("color: #f00; behavior: url(x.htc); FONT-WEIGHT: bold"),
            "color: #f00; font-weight: bold"
        );
        for style in [
            "color: expression(alert(1))",
            "width: 10px !important",
            "width: 10px ! important",
            "color: red\\3b position: fixed",
            "background-color: url(x)",
            "background-color: u r l (x)",
            "color: </style><script>",
            "display: contents",
            "",
            "color; ; :red",
        ] {
            assert_eq!(sanitize_style(style), "", "{style:?}");
        }
    }
}
