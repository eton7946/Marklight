//! 透過使用者自己安裝的 [Pandoc](https://pandoc.org) 匯出成 Word 等格式。
//!
//! Marklight 不內含 Pandoc；找不到時回報 [`DocumentError::PandocMissing`]，
//! 由介面提示使用者安裝。

use std::io::Write;
use std::path::Path;
use std::process::{Command, Stdio};

use serde::{Deserialize, Serialize};

use crate::DocumentError;

/// 交給 Pandoc 的輸入格式：GFM 加上公式、註腳、front matter、emoji 短代碼與上下標，
/// 和編輯器認得的語法對齊。
const INPUT_FORMAT: &str =
    "gfm+tex_math_dollars+footnotes+yaml_metadata_block+emoji+superscript+subscript";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Format {
    Docx,
    Odt,
    Rtf,
    Epub,
    Latex,
}

impl Format {
    /// Pandoc 的輸出格式名稱。
    fn writer(self) -> &'static str {
        match self {
            Format::Docx => "docx",
            Format::Odt => "odt",
            Format::Rtf => "rtf",
            Format::Epub => "epub",
            Format::Latex => "latex",
        }
    }

    pub fn extension(self) -> &'static str {
        match self {
            Format::Latex => "tex",
            other => other.writer(),
        }
    }
}

fn command(program: &Path) -> Command {
    #[cfg_attr(not(windows), allow(unused_mut))]
    let mut cmd = Command::new(program);
    // Windows：不要為了跑 Pandoc 跳出一個黑色的主控台視窗
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// Pandoc 的版本（例如 `pandoc 3.1.3`）；沒有安裝或無法執行時回傳 None。
pub fn version(program: impl AsRef<Path>) -> Option<String> {
    let output = command(program.as_ref())
        .arg("--version")
        .stdin(Stdio::null())
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    text.lines().next().map(|line| line.trim().to_owned())
}

/// 把 Markdown 轉成指定格式，寫到 `output`。
///
/// - `program`：Pandoc 執行檔，通常就是 `pandoc`（從 PATH 找）
/// - `resource_dir`：文件所在的資料夾，Pandoc 用它來找相對路徑的圖片
///
/// Markdown 內容從標準輸入送進去，參數都是固定的或檔案路徑，不經過命令殼層。
pub fn export(
    program: impl AsRef<Path>,
    markdown: &str,
    format: Format,
    output: impl AsRef<Path>,
    resource_dir: Option<&Path>,
) -> Result<(), DocumentError> {
    let markdown = crate::render::escape_accidental_scripts(markdown);
    let mut cmd = command(program.as_ref());
    cmd.arg("--from")
        .arg(INPUT_FORMAT)
        .arg("--to")
        .arg(format.writer())
        .arg("--standalone")
        .arg("--output")
        .arg(output.as_ref());
    if let Some(dir) = resource_dir {
        cmd.arg("--resource-path").arg(dir);
    }
    let mut child = cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .spawn()
        .map_err(|e| match e.kind() {
            std::io::ErrorKind::NotFound => DocumentError::PandocMissing,
            _ => DocumentError::Io(e),
        })?;

    // 寫完就關掉標準輸入，Pandoc 才知道內容結束了。
    // Pandoc 提早結束（例如參數有誤）時寫入會失敗，真正的原因在它的錯誤輸出裡，所以這裡不直接回報。
    if let Some(mut stdin) = child.stdin.take() {
        let _ = stdin.write_all(markdown.as_bytes());
    }
    let result = child.wait_with_output()?;
    if result.status.success() {
        return Ok(());
    }
    let message = String::from_utf8_lossy(&result.stderr).trim().to_owned();
    Err(DocumentError::Pandoc(if message.is_empty() {
        format!("結束代碼 {}", result.status.code().unwrap_or(-1))
    } else {
        message
    }))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    const SAMPLE: &str =
        "---\ntitle: 測試文件\n---\n\n# 標題\n\n這是 **粗體** 與 $x^2$，註腳[^1]。\n\n\
        - [ ] 待辦\n\n| a | b |\n|---|---|\n| 1 | 2 |\n\n$$\nE=mc^2\n$$\n\n[^1]: 註腳內容\n";

    /// 這些測試需要真正的 Pandoc；沒有安裝的環境直接略過。
    fn pandoc_available() -> bool {
        let found = version("pandoc").is_some();
        if !found {
            eprintln!("沒有安裝 Pandoc，略過這個測試");
        }
        found
    }

    #[test]
    fn missing_program_is_reported_clearly() {
        let dir = tempfile::tempdir().unwrap();
        assert_eq!(version("marklight-no-such-program"), None);
        let result = export(
            "marklight-no-such-program",
            SAMPLE,
            Format::Docx,
            dir.path().join("out.docx"),
            None,
        );
        assert!(matches!(result, Err(DocumentError::PandocMissing)));
    }

    #[test]
    fn format_names() {
        assert_eq!(Format::Docx.extension(), "docx");
        assert_eq!(Format::Latex.extension(), "tex");
        assert_eq!(serde_json::to_string(&Format::Epub).unwrap(), "\"epub\"");
        assert_eq!(
            serde_json::from_str::<Format>("\"odt\"").unwrap(),
            Format::Odt
        );
        assert!(serde_json::from_str::<Format>("\"exe\"").is_err());
    }

    #[test]
    fn reports_version() {
        if !pandoc_available() {
            return;
        }
        assert!(version("pandoc").unwrap().starts_with("pandoc "));
    }

    #[test]
    fn exports_each_format() {
        if !pandoc_available() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        for format in [Format::Docx, Format::Odt, Format::Epub] {
            let out = dir.path().join(format!("輸出 檔.{}", format.extension()));
            export("pandoc", SAMPLE, format, &out, Some(dir.path())).unwrap();
            // 這三種都是 zip 封裝，開頭是 PK
            assert_eq!(&fs::read(&out).unwrap()[..2], b"PK", "{format:?}");
        }

        let tex = dir.path().join("out.tex");
        export("pandoc", SAMPLE, Format::Latex, &tex, None).unwrap();
        let text = fs::read_to_string(&tex).unwrap();
        assert!(text.contains("\\section{標題}"));
        assert!(text.contains("E=mc^2"));
        assert!(text.contains("\\textbf{粗體}"));

        let rtf = dir.path().join("out.rtf");
        export("pandoc", SAMPLE, Format::Rtf, &rtf, None).unwrap();
        assert!(fs::read_to_string(&rtf).unwrap().starts_with("{\\rtf1"));
    }

    #[test]
    fn scripts_follow_the_editor() {
        if !pandoc_available() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("out.tex");
        let markdown = "H~2~O 與 x^2^\n\n範圍 3~5 和 6~8\n";
        export("pandoc", markdown, Format::Latex, &out, None).unwrap();
        let text = fs::read_to_string(&out).unwrap();
        assert!(text.contains("H\\textsubscript{2}O"));
        assert!(text.contains("x\\textsuperscript{2}"));
        // 範圍不是下標
        assert_eq!(text.matches("\\textsubscript{").count(), 1);
    }

    #[test]
    fn markdown_cannot_inject_arguments() {
        if !pandoc_available() {
            return;
        }
        // 內容從標準輸入進去，就算看起來像參數也只是文字
        let dir = tempfile::tempdir().unwrap();
        let out = dir.path().join("out.tex");
        let sneaky = dir.path().join("sneaky.txt");
        let markdown = format!("--output={}\n\n-o {}\n", sneaky.display(), sneaky.display());
        export("pandoc", &markdown, Format::Latex, &out, None).unwrap();
        assert!(out.exists());
        assert!(!sneaky.exists());
    }

    #[test]
    fn failure_carries_pandoc_message() {
        if !pandoc_available() {
            return;
        }
        let dir = tempfile::tempdir().unwrap();
        // 輸出到不存在的資料夾
        let out = dir.path().join("no-such-dir").join("out.docx");
        match export("pandoc", SAMPLE, Format::Docx, &out, None) {
            Err(DocumentError::Pandoc(message)) => assert!(!message.is_empty()),
            other => panic!("應該回報 Pandoc 的錯誤，實際是 {other:?}"),
        }
    }
}
