use comrak::nodes::NodeValue;
use comrak::{format_html, parse_document, Arena, Options};
use serde::{Deserialize, Serialize};

/// 可在偏好設定開關的擴充語法，預設值對照 Typora 文件：
/// 行內公式、上下標、螢光標記、提示區塊預設關閉，其餘預設開啟。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SyntaxOptions {
    pub inline_math: bool,
    /// GitLab / GitHub 風格的公式：```` ```math ```` 區塊與 `` $`x`$ ``
    pub math_code: bool,
    pub subscript: bool,
    pub superscript: bool,
    pub highlight: bool,
    pub alerts: bool,
    pub emoji: bool,
    pub smart_punctuation: bool,
}

impl Default for SyntaxOptions {
    fn default() -> Self {
        Self {
            inline_math: false,
            math_code: false,
            subscript: false,
            superscript: false,
            highlight: false,
            alerts: false,
            emoji: true,
            smart_punctuation: false,
        }
    }
}

pub(crate) fn comrak_options(syntax: &SyntaxOptions) -> Options<'static> {
    let mut o = Options::default();

    // GFM
    o.extension.strikethrough = true;
    o.extension.table = true;
    o.extension.autolink = true;
    o.extension.tasklist = true;
    // Typora 文件列出的擴充
    o.extension.footnotes = true;
    o.extension.front_matter_delimiter = Some("---".to_owned());
    o.extension.header_id_prefix = Some(String::new());
    o.extension.cjk_friendly_emphasis = true;
    // 區塊公式一律開啟；comrak 的區塊公式依賴 math_dollars，
    // 行內公式關閉時由 render_html 把 `$…$` 還原成一般文字。
    o.extension.math_dollars = true;
    o.extension.math_dollars_block = true;
    o.extension.math_code = syntax.math_code;
    o.extension.subscript = syntax.subscript;
    o.extension.superscript = syntax.superscript;
    o.extension.highlight = syntax.highlight;
    o.extension.alerts = syntax.alerts;
    o.extension.shortcodes = syntax.emoji;

    o.parse.smart = syntax.smart_punctuation;

    // 原始 HTML 照原樣輸出，render_html 最後會整份過一次白名單消毒。
    o.render.r#unsafe = true;
    o.render.escape = false;
    o.render.sourcepos = true;
    o.render.tasklist_classes = true;

    o
}

/// 把 Markdown 轉成 HTML 片段。
///
/// 輸出帶有 `data-sourcepos`，介面可以用它把預覽位置對回原始碼行號。
pub fn render_html(markdown: &str, syntax: &SyntaxOptions) -> String {
    let options = comrak_options(syntax);
    let arena = Arena::new();
    let root = parse_document(&arena, markdown, &options);

    if !syntax.inline_math {
        for node in root.descendants() {
            let mut data = node.data.borrow_mut();
            let literal = match &data.value {
                NodeValue::Math(m) if m.dollar_math && !m.display_math => m.literal.clone(),
                _ => continue,
            };
            data.value = NodeValue::Text(format!("${literal}$").into());
        }
    }

    let mut out = String::new();
    format_html(root, &options, &mut out).expect("寫入 String 不會失敗");
    crate::sanitize::sanitize_html(&out)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn html(md: &str) -> String {
        render_html(md, &SyntaxOptions::default())
    }

    #[test]
    fn gfm_basics() {
        let out = html("| a | b |\n|---|---|\n| 1 | 2 |\n\n- [x] done\n- [ ] todo\n\n~~gone~~");
        assert!(out.contains("<table"));
        assert!(out.contains("type=\"checkbox\""));
        assert!(out.contains("checked"));
        assert!(out.contains("<del"));
    }

    #[test]
    fn raw_html_is_sanitized() {
        let out = html(
            "<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n\
             這是<u>底線</u>與<span style=\"color: red; position: fixed\">紅字</span>\n\n\
             <img src=\"a.png\" width=\"200\" onerror=\"alert(1)\">\n\n\
             <div style=\"page-break-after: always\"></div>\n",
        );
        assert!(!out.contains("<script"));
        assert!(!out.contains("alert(1)"));
        assert!(!out.contains("javascript:"));
        assert!(!out.contains("onerror"));
        assert!(!out.contains("position"));
        assert!(out.contains("<u>底線</u>"));
        assert!(out.contains("<span style=\"color: red\">紅字</span>"));
        assert!(out.contains("width=\"200\""));
        assert!(out.contains("page-break-after: always"));
    }

    #[test]
    fn front_matter_is_hidden() {
        let out = html("---\ntitle: T\n---\n\n# H\n");
        assert!(!out.contains("title: T"));
        assert!(out.contains("<h1"));
    }

    #[test]
    fn optional_syntax_follows_settings() {
        let md = "==hi== H~2~O x^2^ $a+b$";
        let off = html(md);
        assert!(!off.contains("<mark"));
        assert!(!off.contains("<sub"));
        assert!(!off.contains("data-math-style"));
        assert!(off.contains("$a+b$"));

        let on = render_html(
            md,
            &SyntaxOptions {
                highlight: true,
                subscript: true,
                superscript: true,
                inline_math: true,
                ..Default::default()
            },
        );
        assert!(on.contains("<mark"));
        assert!(on.contains("<sub"));
        assert!(on.contains("<sup"));
        assert!(on.contains("data-math-style=\"inline\""));
    }

    #[test]
    fn code_style_math_follows_setting() {
        let md = "```math\nx^2\n```\n\n行內 $`a+b`$ 結束\n";
        let off = html(md);
        assert!(!off.contains("data-math-style"));
        assert!(off.contains("language-math"));

        let on = render_html(
            md,
            &SyntaxOptions {
                math_code: true,
                ..Default::default()
            },
        );
        assert!(on.contains("data-math-style=\"display\""));
        assert!(on.contains("data-math-style=\"inline\""));
        assert!(on.contains("x^2") && on.contains("a+b"));
    }

    #[test]
    fn math_block_and_footnote() {
        let out = html("$$\nE=mc^2\n$$\n\ntext[^1]\n\n[^1]: note\n");
        assert!(out.contains("data-math-style=\"display\""));
        assert!(out.contains("footnote"));
    }

    #[test]
    fn cjk_emphasis() {
        let out = html("這是**重點**。還有**「引號」**的情況");
        assert_eq!(out.matches("<strong").count(), 2);
    }
}
