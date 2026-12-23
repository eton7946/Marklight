use std::borrow::Cow;

use comrak::nodes::{AstNode, Node, NodeValue};
use comrak::{format_html, parse_document, Arena, Options};
use serde::{Deserialize, Serialize};

/// 可在偏好設定開關的擴充語法，預設值對照 Typora 文件：
/// 行內公式、螢光標記、提示區塊預設關閉，其餘預設開啟。
/// 上下標沒有開關：編輯區一律會顯示，這裡跟著開啟，預覽與匯出才會一致。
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
            subscript: true,
            superscript: true,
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

/// 上標或下標的標記字元；不是這兩種節點時回傳 None。
fn script_marker(value: &NodeValue) -> Option<char> {
    match value {
        NodeValue::Superscript => Some('^'),
        NodeValue::Subscript => Some('~'),
        _ => None,
    }
}

/// 節點裡的文字有沒有空白或換行。
fn contains_space(node: Node<'_>) -> bool {
    node.descendants()
        .any(|child| match &child.data.borrow().value {
            NodeValue::Text(text) => text.contains(char::is_whitespace),
            NodeValue::Code(code) => code.literal.contains(char::is_whitespace),
            NodeValue::SoftBreak | NodeValue::LineBreak => true,
            _ => false,
        })
}

/// 中間有空白的「上下標」：`3~5 和 6~8`、`2^10 and 3^5` 這種只是剛好出現兩個符號，
/// 不是真的要上下標。編輯區也是遇到空白就不算。
fn accidental_scripts<'a>(root: Node<'a>) -> Vec<(Node<'a>, char)> {
    root.descendants()
        .filter_map(|node| {
            let marker = script_marker(&node.data.borrow().value)?;
            contains_space(node).then_some((node, marker))
        })
        .collect()
}

/// 替誤認成上下標的 `~`、`^` 加上反斜線，給不能改語法樹的外部工具（Pandoc）用。
pub(crate) fn escape_accidental_scripts(markdown: &str) -> Cow<'_, str> {
    let arena = Arena::new();
    let root = parse_document(&arena, markdown, &comrak_options(&SyntaxOptions::default()));
    let line_starts: Vec<usize> = std::iter::once(0)
        .chain(markdown.match_indices('\n').map(|(at, _)| at + 1))
        .collect();
    let mut marks: Vec<usize> = Vec::new();
    for (node, marker) in accidental_scripts(root) {
        let pos = node.data.borrow().sourcepos;
        for at in [pos.start, pos.end] {
            // 行與欄都從 1 起算，欄以位元組計。確認那裡真的是標記才動手，寧可漏掉也不要改錯地方
            let offset = at
                .line
                .checked_sub(1)
                .and_then(|line| line_starts.get(line))
                .zip(at.column.checked_sub(1))
                .map(|(start, column)| start + column);
            if let Some(offset) = offset {
                if markdown.as_bytes().get(offset) == Some(&(marker as u8)) {
                    marks.push(offset);
                }
            }
        }
    }
    if marks.is_empty() {
        return Cow::Borrowed(markdown);
    }
    marks.sort_unstable();
    marks.dedup();
    let mut out = String::with_capacity(markdown.len() + marks.len());
    let mut last = 0;
    for at in marks {
        out.push_str(&markdown[last..at]);
        out.push('\\');
        last = at;
    }
    out.push_str(&markdown[last..]);
    Cow::Owned(out)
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

    for (node, marker) in accidental_scripts(root) {
        let text =
            || -> &AstNode { arena.alloc(NodeValue::Text(marker.to_string().into()).into()) };
        node.insert_before(text());
        for child in node.children().collect::<Vec<_>>() {
            node.insert_before(child);
        }
        node.insert_before(text());
        node.detach();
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
        let md = "==hi== $a+b$";
        let off = html(md);
        assert!(!off.contains("<mark"));
        assert!(!off.contains("data-math-style"));
        assert!(off.contains("$a+b$"));

        let on = render_html(
            md,
            &SyntaxOptions {
                highlight: true,
                inline_math: true,
                ..Default::default()
            },
        );
        assert!(on.contains("<mark"));
        assert!(on.contains("data-math-style=\"inline\""));
    }

    /// 去掉位置屬性，方便比對。
    fn plain(md: &str) -> String {
        let out = html(md);
        let pattern = regex::Regex::new(r#" data-sourcepos="[^"]*""#).unwrap();
        pattern.replace_all(&out, "").trim().to_owned()
    }

    #[test]
    fn subscript_and_superscript_match_the_editor() {
        assert_eq!(
            plain("H~2~O 與 x^2^，~~刪除~~"),
            "<p>H<sub>2</sub>O 與 x<sup>2</sup>，<del>刪除</del></p>"
        );
        // 中間有空白或換行：只是一般的符號
        assert_eq!(plain("3~5 和 6~8"), "<p>3~5 和 6~8</p>");
        assert_eq!(plain("2^10 and 3^5"), "<p>2^10 and 3^5</p>");
        assert_eq!(plain("a~b\nc~d"), "<p>a~b\nc~d</p>");
        // 裡面的其他格式要留著
        assert_eq!(
            plain("3~5 **和** 6~8"),
            "<p>3~5 <strong>和</strong> 6~8</p>"
        );
        assert_eq!(plain("`3~5 和 6~8`"), "<p><code>3~5 和 6~8</code></p>");
    }

    #[test]
    fn escapes_accidental_scripts_for_external_tools() {
        let same = |md: &str| assert_eq!(escape_accidental_scripts(md), md);
        same("H~2~O x^2^ ~~刪除~~");
        same("```\n3~5 和 6~8\n```\n");
        same("已經處理過 3\\~5 和 6\\~8");
        assert_eq!(escape_accidental_scripts("3~5 和 6~8"), "3\\~5 和 6\\~8");
        // front matter、清單、表格、CRLF 裡的位置也要對
        assert_eq!(
            escape_accidental_scripts(
                "---\r\ntitle: a~b c~d\r\n---\r\n\r\n# 標題 2^1 和 3^1\r\n\r\n- 項目 3~5 和 6~8\r\n\r\n| 甲 | 乙 |\r\n| --- | --- |\r\n| 中 | 1~2 或 3~4 |\r\n"
            ),
            "---\r\ntitle: a~b c~d\r\n---\r\n\r\n# 標題 2\\^1 和 3\\^1\r\n\r\n- 項目 3\\~5 和 6\\~8\r\n\r\n| 甲 | 乙 |\r\n| --- | --- |\r\n| 中 | 1\\~2 或 3\\~4 |\r\n"
        );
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
