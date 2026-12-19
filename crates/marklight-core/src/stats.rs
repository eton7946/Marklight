use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WordCount {
    /// 中日韓文字每字算一個詞，其他語言以空白與標點分隔
    pub words: usize,
    /// 不含空白的字元數
    pub characters: usize,
    pub lines: usize,
}

fn is_cjk(c: char) -> bool {
    matches!(c as u32,
        0x3040..=0x30ff      // 平假名、片假名
        | 0x3400..=0x4dbf    // 擴充 A
        | 0x4e00..=0x9fff    // 基本漢字
        | 0xac00..=0xd7af    // 韓文音節
        | 0xf900..=0xfaff    // 相容漢字
        | 0x20000..=0x2ffff  // 擴充 B 以後
    )
}

/// 對原始文字做統計（包含 Markdown 標記符號裡的文字，不含純符號）。
pub fn word_count(text: &str) -> WordCount {
    let mut words = 0;
    let mut in_word = false;
    let mut characters = 0;

    for c in text.chars() {
        if !c.is_whitespace() {
            characters += 1;
        }
        if is_cjk(c) {
            words += 1;
            in_word = false;
        } else if c.is_alphanumeric() || (in_word && matches!(c, '\'' | '’' | '-')) {
            if !in_word {
                words += 1;
                in_word = true;
            }
        } else {
            in_word = false;
        }
    }

    WordCount {
        words,
        characters,
        lines: if text.is_empty() {
            0
        } else {
            text.lines().count()
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn english() {
        let wc = word_count("Hello, world! It's well-known.");
        assert_eq!(wc.words, 4);
        assert_eq!(wc.lines, 1);
    }

    #[test]
    fn chinese_and_mixed() {
        let wc = word_count("我用 Rust 寫編輯器\n第二行");
        assert_eq!(wc.words, 2 + 1 + 4 + 3);
        assert_eq!(wc.lines, 2);
        assert_eq!(wc.characters, 13);
    }

    #[test]
    fn empty() {
        assert_eq!(word_count(""), WordCount::default());
    }
}
