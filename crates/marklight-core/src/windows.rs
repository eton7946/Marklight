//! 多視窗：記住每個視窗開著哪份文件，同一份文件不會在兩個視窗各開一次。

use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

/// 主視窗的名稱（設定檔裡定義的那一個）。
pub const MAIN: &str = "main";
/// 其他視窗的名稱是這個字首加流水號。
const PREFIX: &str = "w-";

/// 視窗名稱是不是我們自己取的格式。名稱會拿來當資料夾名稱，所以只接受這兩種。
pub fn is_valid_label(label: &str) -> bool {
    label == MAIN
        || label
            .strip_prefix(PREFIX)
            .is_some_and(|n| !n.is_empty() && n.len() <= 9 && n.bytes().all(|b| b.is_ascii_digit()))
}

/// 兩個路徑是不是同一個檔案。檔案存在時比實際路徑（大小寫、符號連結、`..` 都算進去），
/// 不存在時退回字面比較。
pub fn same_file(a: &Path, b: &Path) -> bool {
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => a == b,
    }
}

#[derive(Debug, Default)]
pub struct WindowDocs {
    /// 視窗 → 它開著的文件。
    open: HashMap<String, PathBuf>,
    /// 視窗 → 建立時指定、等它啟動後來領的文件。
    pending: HashMap<String, PathBuf>,
}

impl WindowDocs {
    /// 視窗回報它現在開著哪份文件；None 代表未命名的新文件。
    pub fn set_document(&mut self, label: &str, path: Option<PathBuf>) {
        match path {
            Some(path) => self.open.insert(label.to_owned(), path),
            None => self.open.remove(label),
        };
    }

    /// 除了 `except` 以外，哪個視窗開著（或正要開）這份文件。
    pub fn window_showing(&self, path: &Path, except: Option<&str>) -> Option<String> {
        let mut labels: Vec<&String> = self
            .open
            .iter()
            .chain(self.pending.iter())
            .filter(|(label, open)| Some(label.as_str()) != except && same_file(open, path))
            .map(|(label, _)| label)
            .collect();
        labels.sort();
        labels.first().map(|label| (*label).clone())
    }

    /// 新視窗的名稱：沒被 `taken`（現有的視窗、留有草稿的名稱）用掉的最小流水號。
    pub fn next_label(&self, taken: &[String]) -> String {
        (1u32..)
            .map(|n| format!("{PREFIX}{n}"))
            .find(|label| {
                !taken.contains(label)
                    && !self.open.contains_key(label)
                    && !self.pending.contains_key(label)
            })
            .expect("流水號用不完")
    }

    /// 新視窗啟動後要開的文件。
    pub fn set_pending(&mut self, label: &str, path: PathBuf) {
        self.pending.insert(label.to_owned(), path);
    }

    /// 視窗來領它啟動時要開的文件；只給一次。
    pub fn take_pending(&mut self, label: &str) -> Option<PathBuf> {
        self.pending.remove(label)
    }

    /// 視窗關掉了。
    pub fn remove(&mut self, label: &str) {
        self.open.remove(label);
        self.pending.remove(label);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn labels() {
        for ok in ["main", "w-1", "w-42"] {
            assert!(is_valid_label(ok), "{ok}");
        }
        for bad in [
            "",
            "w-",
            "w-1a",
            "w-../x",
            "other",
            "w-1/..",
            "W-1",
            "w-1234567890",
        ] {
            assert!(!is_valid_label(bad), "{bad}");
        }
    }

    #[test]
    fn finds_the_window_showing_a_document() {
        let mut docs = WindowDocs::default();
        docs.set_document("main", Some("/notes/a.md".into()));
        docs.set_document("w-1", Some("/notes/b.md".into()));

        assert_eq!(
            docs.window_showing(Path::new("/notes/b.md"), None)
                .as_deref(),
            Some("w-1")
        );
        // 自己開著的不算
        assert_eq!(
            docs.window_showing(Path::new("/notes/b.md"), Some("w-1")),
            None
        );
        assert_eq!(docs.window_showing(Path::new("/notes/c.md"), None), None);

        // 換了文件、變成未命名、關掉視窗
        docs.set_document("w-1", Some("/notes/c.md".into()));
        assert_eq!(docs.window_showing(Path::new("/notes/b.md"), None), None);
        docs.set_document("main", None);
        assert_eq!(docs.window_showing(Path::new("/notes/a.md"), None), None);
        docs.remove("w-1");
        assert_eq!(docs.window_showing(Path::new("/notes/c.md"), None), None);
    }

    #[test]
    fn pending_documents_count_as_open_and_are_taken_once() {
        let mut docs = WindowDocs::default();
        docs.set_pending("w-1", "/notes/a.md".into());
        // 視窗還在啟動，但同一份文件不該再開第二個視窗
        assert_eq!(
            docs.window_showing(Path::new("/notes/a.md"), None)
                .as_deref(),
            Some("w-1")
        );
        assert_eq!(docs.take_pending("w-1"), Some(PathBuf::from("/notes/a.md")));
        assert_eq!(docs.take_pending("w-1"), None);
        assert_eq!(docs.take_pending("main"), None);
    }

    #[test]
    fn next_label_skips_used_names() {
        let mut docs = WindowDocs::default();
        assert_eq!(docs.next_label(&[]), "w-1");
        docs.set_document("w-1", Some("/a.md".into()));
        docs.set_pending("w-2", "/b.md".into());
        assert_eq!(docs.next_label(&[]), "w-3");
        // 開著未命名文件的視窗、留有草稿的名稱由呼叫端告知
        assert_eq!(docs.next_label(&["w-3".into(), "w-5".into()]), "w-4");
        docs.remove("w-1");
        assert_eq!(docs.next_label(&[]), "w-1");
    }

    #[test]
    fn same_file_sees_through_different_spellings() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("sub")).unwrap();
        let file = dir.path().join("a.md");
        fs::write(&file, "").unwrap();
        assert!(same_file(&file, &dir.path().join("sub/../a.md")));
        assert!(!same_file(&file, &dir.path().join("b.md")));
        // 不存在的檔案：字面相同才算
        assert!(same_file(Path::new("/nope/x.md"), Path::new("/nope/x.md")));
        assert!(!same_file(
            Path::new("/nope/x.md"),
            Path::new("/nope/./x.md")
        ));
    }
}
