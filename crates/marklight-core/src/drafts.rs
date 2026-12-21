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

/// 主視窗以外的視窗，草稿放在這個子資料夾底下、各自以視窗名稱為名的資料夾裡。
const WINDOWS_DIR: &str = "drafts";

/// 某個視窗放草稿的資料夾。主視窗沿用原本的位置；名稱不是我們取的格式時回傳 None。
pub fn window_dir(base: impl AsRef<Path>, label: &str) -> Option<PathBuf> {
    if !crate::windows::is_valid_label(label) {
        return None;
    }
    let base = base.as_ref();
    Some(if label == crate::windows::MAIN {
        base.to_path_buf()
    } else {
        base.join(WINDOWS_DIR).join(label)
    })
}

/// 留有草稿的其他視窗（上次沒有正常關閉），依名稱排序。主視窗不在此列。
pub fn orphaned_windows(base: impl AsRef<Path>) -> Vec<String> {
    let Ok(read) = fs::read_dir(base.as_ref().join(WINDOWS_DIR)) else {
        return Vec::new();
    };
    let mut labels: Vec<String> = read
        .flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|label| {
            label != crate::windows::MAIN
                && window_dir(base.as_ref(), label).is_some_and(|dir| read_draft(dir).is_some())
        })
        .collect();
    labels.sort();
    labels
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

    #[test]
    fn each_window_has_its_own_draft() {
        let base = tempfile::tempdir().unwrap();
        let main = window_dir(base.path(), "main").unwrap();
        let second = window_dir(base.path(), "w-1").unwrap();
        assert_eq!(main, base.path());
        assert_ne!(main, second);
        assert!(window_dir(base.path(), "../evil").is_none());

        let mut other = sample();
        other.text = "第二個視窗".into();
        write_draft(&main, &sample()).unwrap();
        write_draft(&second, &other).unwrap();
        assert_eq!(read_draft(&main).unwrap(), sample());
        assert_eq!(read_draft(&second).unwrap(), other);

        // 清掉其中一個不影響另一個
        clear_draft(&second).unwrap();
        assert!(read_draft(&second).is_none());
        assert_eq!(read_draft(&main).unwrap(), sample());
    }

    #[test]
    fn lists_windows_with_leftover_drafts() {
        let base = tempfile::tempdir().unwrap();
        assert!(orphaned_windows(base.path()).is_empty());
        write_draft(base.path(), &sample()).unwrap(); // 主視窗的不算
        for label in ["w-2", "w-10", "w-1"] {
            write_draft(window_dir(base.path(), label).unwrap(), &sample()).unwrap();
        }
        // 不是我們取的名稱、空資料夾、壞掉的草稿都略過
        fs::create_dir_all(base.path().join("drafts/stranger")).unwrap();
        fs::write(base.path().join("drafts/stranger/draft.json"), "{}").unwrap();
        fs::create_dir_all(base.path().join("drafts/w-7")).unwrap();
        fs::create_dir_all(base.path().join("drafts/w-8")).unwrap();
        fs::write(base.path().join("drafts/w-8/draft.json"), "壞掉").unwrap();

        assert_eq!(orphaned_windows(base.path()), ["w-1", "w-10", "w-2"]);
        clear_draft(window_dir(base.path(), "w-10").unwrap()).unwrap();
        assert_eq!(orphaned_windows(base.path()), ["w-1", "w-2"]);
    }
}
