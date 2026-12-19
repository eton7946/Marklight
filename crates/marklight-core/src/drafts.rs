//! 復原草稿：把尚未儲存的內容定期寫到應用程式資料夾，
//! 當機或被強制關閉後，下次啟動可以救回來。

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::{DocumentError, LineEnding};

const FILE_NAME: &str = "draft.json";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Draft {
    /// 文件的路徑；還沒存過檔的新文件為 None。
    pub path: Option<String>,
    pub text: String,
    #[serde(default)]
    pub line_ending: LineEnding,
    #[serde(default)]
    pub bom: bool,
    /// 寫入草稿的時間（Unix 毫秒），由介面提供，用來顯示給使用者看。
    #[serde(default)]
    pub saved_at: u64,
}

fn draft_path(dir: &Path) -> PathBuf {
    dir.join(FILE_NAME)
}

/// 寫入草稿。先寫暫存檔再改名，寫到一半當機也不會留下壞掉的草稿。
pub fn write_draft(dir: impl AsRef<Path>, draft: &Draft) -> Result<(), DocumentError> {
    let dir = dir.as_ref();
    fs::create_dir_all(dir)?;
    let json = serde_json::to_vec(draft).map_err(std::io::Error::other)?;
    let tmp = dir.join(format!("{FILE_NAME}.tmp"));
    let result = (|| {
        let mut file = fs::File::create(&tmp)?;
        file.write_all(&json)?;
        file.sync_all()?;
        fs::rename(&tmp, draft_path(dir))
    })();
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    Ok(result?)
}

/// 讀取草稿。沒有草稿、或草稿檔損壞無法解讀時回傳 None。
pub fn read_draft(dir: impl AsRef<Path>) -> Option<Draft> {
    let bytes = fs::read(draft_path(dir.as_ref())).ok()?;
    serde_json::from_slice(&bytes).ok()
}

/// 清掉草稿；本來就沒有也算成功。
pub fn clear_draft(dir: impl AsRef<Path>) -> Result<(), DocumentError> {
    match fs::remove_file(draft_path(dir.as_ref())) {
        Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.into()),
        _ => Ok(()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Draft {
        Draft {
            path: Some("C:\\notes\\筆記.md".into()),
            text: "# 標題\n\n未儲存的內容".into(),
            line_ending: LineEnding::Crlf,
            bom: true,
            saved_at: 1_766_000_000_000,
        }
    }

    #[test]
    fn roundtrip_and_overwrite() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("data"); // 資料夾不存在時會建立
        assert_eq!(read_draft(&dir), None);

        write_draft(&dir, &sample()).unwrap();
        assert_eq!(read_draft(&dir), Some(sample()));

        let newer = Draft {
            text: "新的".into(),
            path: None,
            ..sample()
        };
        write_draft(&dir, &newer).unwrap();
        assert_eq!(read_draft(&dir), Some(newer));
        // 只留下草稿本身，沒有殘留的暫存檔
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);
    }

    #[test]
    fn clear_is_idempotent() {
        let root = tempfile::tempdir().unwrap();
        clear_draft(root.path()).unwrap();
        write_draft(root.path(), &sample()).unwrap();
        clear_draft(root.path()).unwrap();
        assert_eq!(read_draft(root.path()), None);
        clear_draft(root.path()).unwrap();
    }

    #[test]
    fn corrupt_draft_is_ignored() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join(FILE_NAME), b"{ not json").unwrap();
        assert_eq!(read_draft(root.path()), None);
    }

    #[test]
    fn reads_drafts_missing_optional_fields() {
        let root = tempfile::tempdir().unwrap();
        fs::write(root.path().join(FILE_NAME), br#"{"path":null,"text":"x"}"#).unwrap();
        let draft = read_draft(root.path()).unwrap();
        assert_eq!(draft.text, "x");
        assert_eq!(draft.line_ending, LineEnding::Lf);
        assert!(!draft.bom);
    }
}
