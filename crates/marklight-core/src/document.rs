use std::fs;
use std::io::Write;
use std::path::Path;

use serde::{Deserialize, Serialize};

const BOM: &str = "\u{feff}";

#[derive(Debug, thiserror::Error)]
pub enum DocumentError {
    #[error("無法讀寫檔案：{0}")]
    Io(#[from] std::io::Error),
    #[error("檔案不是有效的 UTF-8 文字")]
    NotUtf8,
    #[error("名稱不能使用：{0}")]
    InvalidName(String),
    #[error("不能把資料夾搬進它自己裡面")]
    MoveIntoSelf,
    #[error("已經有同名的項目：{0}")]
    AlreadyExists(String),
    #[error("搜尋的正規表示式有誤：{0}")]
    InvalidPattern(String),
    #[error("找不到 Pandoc。請先安裝（https://pandoc.org/installing.html），並確認在命令列可以執行 pandoc")]
    PandocMissing,
    #[error("Pandoc 轉換失敗：{0}")]
    Pandoc(String),
    #[error("無法移到資源回收筒：{0}")]
    Trash(String),
}

/// 檔案原本使用的換行符號。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum LineEnding {
    #[default]
    Lf,
    Crlf,
}

impl LineEnding {
    /// 以檔案中較多的換行符號為準；沒有換行時用 LF。
    pub fn detect(raw: &str) -> Self {
        let crlf = raw.matches("\r\n").count();
        let lf = raw.matches('\n').count() - crlf;
        if crlf > lf {
            LineEnding::Crlf
        } else {
            LineEnding::Lf
        }
    }
}

/// 一份開啟中的 Markdown 文件。
///
/// `text` 一律使用 LF 換行、不含 BOM，編輯器只需處理這種形式；
/// 存檔時再依 `line_ending` 與 `bom` 還原，避免改動使用者原本的檔案格式。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct Document {
    pub text: String,
    pub line_ending: LineEnding,
    pub bom: bool,
}

impl Document {
    pub fn from_bytes(bytes: &[u8]) -> Result<Self, DocumentError> {
        let raw = std::str::from_utf8(bytes).map_err(|_| DocumentError::NotUtf8)?;
        let (bom, raw) = match raw.strip_prefix(BOM) {
            Some(rest) => (true, rest),
            None => (false, raw),
        };
        let line_ending = LineEnding::detect(raw);
        Ok(Self {
            text: raw.replace("\r\n", "\n"),
            line_ending,
            bom,
        })
    }

    pub fn to_bytes(&self) -> Vec<u8> {
        // 先正規化成 LF，避免文字裡殘留的 CRLF 被轉成 CRCRLF。
        let normalized = self.text.replace("\r\n", "\n");
        let body = match self.line_ending {
            LineEnding::Lf => normalized,
            LineEnding::Crlf => normalized.replace('\n', "\r\n"),
        };
        let mut out = Vec::with_capacity(body.len() + 3);
        if self.bom {
            out.extend_from_slice(BOM.as_bytes());
        }
        out.extend_from_slice(body.as_bytes());
        out
    }

    pub fn load(path: impl AsRef<Path>) -> Result<Self, DocumentError> {
        Self::from_bytes(&fs::read(path)?)
    }

    /// 先寫到同資料夾的暫存檔再改名，寫到一半當機也不會弄壞原檔。
    pub fn save(&self, path: impl AsRef<Path>) -> Result<(), DocumentError> {
        write_atomic(path.as_ref(), &self.to_bytes())
    }
}

/// 把內容寫進 `path`：先寫到同資料夾的暫存檔再改名，寫到一半當機也不會弄壞原檔。
pub(crate) fn write_atomic(path: &Path, bytes: &[u8]) -> Result<(), DocumentError> {
    let dir = path.parent().filter(|p| !p.as_os_str().is_empty());
    let file_name = path
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let tmp_name = format!(".{file_name}.marklight-tmp");
    let tmp = match dir {
        Some(d) => d.join(&tmp_name),
        None => tmp_name.into(),
    };

    let result = (|| {
        // 上次留下的暫存檔先清掉，再以「一定要新建」的方式開啟：
        // 這個位置如果被放了符號連結，不會順著連結去改寫別的檔案
        let _ = fs::remove_file(&tmp);
        let mut f = fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
        if let Ok(meta) = fs::metadata(path) {
            let _ = fs::set_permissions(&tmp, meta.permissions());
        }
        fs::rename(&tmp, path)
    })();

    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    Ok(result?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn roundtrip_lf() {
        let src = "# 標題\n\n內文\n";
        let doc = Document::from_bytes(src.as_bytes()).unwrap();
        assert_eq!(doc.line_ending, LineEnding::Lf);
        assert!(!doc.bom);
        assert_eq!(doc.to_bytes(), src.as_bytes());
    }

    #[test]
    fn roundtrip_crlf_with_bom() {
        let src = "\u{feff}# Title\r\n\r\nBody\r\n";
        let doc = Document::from_bytes(src.as_bytes()).unwrap();
        assert_eq!(doc.line_ending, LineEnding::Crlf);
        assert!(doc.bom);
        assert_eq!(doc.text, "# Title\n\nBody\n");
        assert_eq!(doc.to_bytes(), src.as_bytes());
    }

    #[test]
    fn no_trailing_newline_is_preserved() {
        let src = "a\r\nb";
        let doc = Document::from_bytes(src.as_bytes()).unwrap();
        assert_eq!(doc.to_bytes(), src.as_bytes());
    }

    #[test]
    fn rejects_non_utf8() {
        assert!(matches!(
            Document::from_bytes(&[0xff, 0xfe, 0x00]),
            Err(DocumentError::NotUtf8)
        ));
    }

    #[test]
    fn save_and_load() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("note.md");
        let doc = Document {
            text: "一\n二\n".into(),
            line_ending: LineEnding::Crlf,
            bom: false,
        };
        doc.save(&path).unwrap();
        assert_eq!(fs::read(&path).unwrap(), "一\r\n二\r\n".as_bytes());
        assert_eq!(Document::load(&path).unwrap(), doc);
        // 不留下暫存檔
        assert_eq!(fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn save_overwrites_existing() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("note.md");
        fs::write(&path, "old").unwrap();
        Document {
            text: "new".into(),
            ..Default::default()
        }
        .save(&path)
        .unwrap();
        assert_eq!(fs::read_to_string(&path).unwrap(), "new");
    }

    #[cfg(unix)]
    #[test]
    fn save_does_not_write_through_a_planted_symlink() {
        let dir = tempfile::tempdir().unwrap();
        let victim = dir.path().join("victim.txt");
        fs::write(&victim, "別動我").unwrap();
        let path = dir.path().join("a.md");
        fs::write(&path, "舊").unwrap();
        std::os::unix::fs::symlink(&victim, dir.path().join(".a.md.marklight-tmp")).unwrap();

        let doc = Document {
            text: "新".into(),
            ..Default::default()
        };
        doc.save(&path).unwrap();
        assert_eq!(fs::read_to_string(&victim).unwrap(), "別動我");
        assert_eq!(fs::read_to_string(&path).unwrap(), "新");
        assert!(!fs::symlink_metadata(&path)
            .unwrap()
            .file_type()
            .is_symlink());
    }
}
