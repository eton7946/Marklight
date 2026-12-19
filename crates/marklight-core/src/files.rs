use std::cmp::Ordering;
use std::fs;
use std::path::Path;

use serde::{Deserialize, Serialize};

use crate::DocumentError;

/// 檔案樹會列出的副檔名。
const DOCUMENT_EXTENSIONS: [&str; 4] = ["md", "markdown", "mdown", "txt"];

/// 檔案樹中的一個項目。
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub name: String,
    pub path: String,
    pub is_dir: bool,
}

pub fn is_document(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| {
            DOCUMENT_EXTENSIONS
                .iter()
                .any(|d| ext.eq_ignore_ascii_case(d))
        })
}

/// 自然排序：數字段依數值比較，其餘不分大小寫，讓「第2章」排在「第10章」前面。
fn natural_cmp(a: &str, b: &str) -> Ordering {
    let mut a = a.chars().peekable();
    let mut b = b.chars().peekable();
    loop {
        match (a.peek().copied(), b.peek().copied()) {
            (None, None) => return Ordering::Equal,
            (None, Some(_)) => return Ordering::Less,
            (Some(_), None) => return Ordering::Greater,
            (Some(x), Some(y)) if x.is_ascii_digit() && y.is_ascii_digit() => {
                let take = |it: &mut std::iter::Peekable<std::str::Chars>| {
                    let mut digits = String::new();
                    while let Some(c) = it.peek().copied().filter(char::is_ascii_digit) {
                        digits.push(c);
                        it.next();
                    }
                    digits
                };
                let (da, db) = (take(&mut a), take(&mut b));
                let (ta, tb) = (da.trim_start_matches('0'), db.trim_start_matches('0'));
                let order = ta.len().cmp(&tb.len()).then_with(|| ta.cmp(tb));
                if order != Ordering::Equal {
                    return order;
                }
            }
            (Some(x), Some(y)) => {
                let order = x.to_lowercase().cmp(y.to_lowercase());
                if order != Ordering::Equal {
                    return order;
                }
                a.next();
                b.next();
            }
        }
    }
}

/// 列出資料夾裡的子資料夾與文件。隱藏項目（以 `.` 開頭）不列；
/// 資料夾排前面，同類依自然順序排列。只列一層，子資料夾展開時再呼叫。
pub fn list_directory(path: impl AsRef<Path>) -> Result<Vec<Entry>, DocumentError> {
    let mut entries = Vec::new();
    for item in fs::read_dir(path)? {
        let item = item?;
        let name = item.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let path = item.path();
        // 跟著符號連結走；壞掉的連結直接略過
        let Ok(meta) = fs::metadata(&path) else {
            continue;
        };
        let is_dir = meta.is_dir();
        if is_dir || is_document(&path) {
            entries.push(Entry {
                name,
                path: path.to_string_lossy().into_owned(),
                is_dir,
            });
        }
    }
    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| natural_cmp(&a.name, &b.name))
            .then_with(|| a.name.cmp(&b.name))
    });
    Ok(entries)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn lists_folders_first_in_natural_order() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["第10章.md", "第2章.md", "b.MD", "A.markdown", "notes.txt"] {
            fs::write(dir.path().join(name), "").unwrap();
        }
        for name in ["image.png", ".hidden.md", "script.rs"] {
            fs::write(dir.path().join(name), "").unwrap();
        }
        fs::create_dir(dir.path().join("zeta")).unwrap();
        fs::create_dir(dir.path().join("Alpha")).unwrap();
        fs::create_dir(dir.path().join(".git")).unwrap();

        let got = list_directory(dir.path()).unwrap();
        let names: Vec<_> = got.iter().map(|e| e.name.as_str()).collect();
        assert_eq!(
            names,
            [
                "Alpha",
                "zeta",
                "A.markdown",
                "b.MD",
                "notes.txt",
                "第2章.md",
                "第10章.md"
            ]
        );
        assert!(got[0].is_dir && !got[2].is_dir);
        assert_eq!(got[2].path, dir.path().join("A.markdown").to_string_lossy());
    }

    #[test]
    fn natural_order_details() {
        let mut names = vec!["a10", "a2", "A1", "a02", "b", "a"];
        names.sort_by(|a, b| natural_cmp(a, b).then_with(|| a.cmp(b)));
        assert_eq!(names, ["a", "A1", "a02", "a2", "a10", "b"]);
    }

    #[test]
    fn missing_directory_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        assert!(list_directory(dir.path().join("nope")).is_err());
    }

    #[test]
    fn document_extensions() {
        assert!(is_document(Path::new("a.md")));
        assert!(is_document(Path::new("a.MarkDown")));
        assert!(!is_document(Path::new("a.png")));
        assert!(!is_document(Path::new("md")));
    }
}
