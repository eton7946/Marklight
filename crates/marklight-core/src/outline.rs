use comrak::nodes::NodeValue;
use comrak::{parse_document, Arena};
use serde::{Deserialize, Serialize};

use crate::render::{comrak_options, SyntaxOptions};

/// 大綱中的一個標題。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Heading {
    /// 1 到 6
    pub level: u8,
    /// 去掉行內格式後的純文字
    pub text: String,
    /// 在原始碼中的行號，從 1 起算
    pub line: usize,
}

/// 依出現順序列出文件中的所有標題。程式碼區塊裡的 `#` 不會被誤判。
pub fn outline(markdown: &str) -> Vec<Heading> {
    let arena = Arena::new();
    let options = comrak_options(&SyntaxOptions::default());
    let root = parse_document(&arena, markdown, &options);

    let mut headings = Vec::new();
    for node in root.descendants() {
        let data = node.data.borrow();
        if let NodeValue::Heading(h) = &data.value {
            let mut text = String::new();
            for child in node.descendants().skip(1) {
                match &child.data.borrow().value {
                    NodeValue::Text(t) => text.push_str(t),
                    NodeValue::Code(c) => text.push_str(&c.literal),
                    NodeValue::Math(m) => text.push_str(&m.literal),
                    NodeValue::SoftBreak | NodeValue::LineBreak => text.push(' '),
                    _ => {}
                }
            }
            headings.push(Heading {
                level: h.level,
                text: text.trim().to_owned(),
                line: data.sourcepos.start.line,
            });
        }
    }
    headings
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collects_headings_in_order() {
        let md = "# 一\n\ntext\n\n## 二 `code` **粗**\n\n```\n# not heading\n```\n\nSetext\n===\n";
        let got = outline(md);
        assert_eq!(
            got,
            vec![
                Heading {
                    level: 1,
                    text: "一".into(),
                    line: 1
                },
                Heading {
                    level: 2,
                    text: "二 code 粗".into(),
                    line: 5
                },
                Heading {
                    level: 1,
                    text: "Setext".into(),
                    line: 11
                },
            ]
        );
    }

    #[test]
    fn empty_document() {
        assert!(outline("").is_empty());
    }
}
