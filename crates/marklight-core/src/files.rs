use std::cmp::Ordering;
use std::fs;
use std::path::{Path, PathBuf};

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

/// 檢查使用者輸入的檔名或資料夾名稱。只接受單一層的名稱：
/// 不能帶路徑分隔符號，也不能是 `.`、`..` 或 Windows 不允許的字元，
/// 這樣新增與改名的結果一定留在原本的資料夾裡。
pub fn validate_name(name: &str) -> Result<&str, DocumentError> {
    let trimmed = name.trim();
    let invalid = trimmed.is_empty()
        || trimmed == "."
        || trimmed == ".."
        || trimmed.ends_with('.')
        || trimmed.chars().any(|c| {
            matches!(c, '/' | '\\' | '<' | '>' | ':' | '"' | '|' | '?' | '*') || c.is_control()
        });
    if invalid {
        Err(DocumentError::InvalidName(name.to_owned()))
    } else {
        Ok(trimmed)
    }
}

fn free_path(dir: &Path, name: &str) -> Result<PathBuf, DocumentError> {
    let path = dir.join(validate_name(name)?);
    // symlink_metadata：就算是指向不存在目標的連結，也算已經有東西
    if fs::symlink_metadata(&path).is_ok() {
        return Err(DocumentError::AlreadyExists(name.trim().to_owned()));
    }
    Ok(path)
}

/// 在 `dir` 裡建立空白文件。名稱沒有副檔名時補上 `.md`。
pub fn create_file(dir: impl AsRef<Path>, name: &str) -> Result<PathBuf, DocumentError> {
    let name = validate_name(name)?;
    let name = if Path::new(name).extension().is_some() {
        name.to_owned()
    } else {
        format!("{name}.md")
    };
    let path = free_path(dir.as_ref(), &name)?;
    // create_new：萬一同時有別的程式建立了同名檔案，也不會把它清空
    fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)?;
    Ok(path)
}

/// 在 `dir` 裡建立資料夾。
pub fn create_directory(dir: impl AsRef<Path>, name: &str) -> Result<PathBuf, DocumentError> {
    let path = free_path(dir.as_ref(), name)?;
    fs::create_dir(&path)?;
    Ok(path)
}

/// 重新命名檔案或資料夾，留在原本的資料夾。目標名稱已存在時失敗，不會覆蓋。
pub fn rename(path: impl AsRef<Path>, new_name: &str) -> Result<PathBuf, DocumentError> {
    let path = path.as_ref();
    let dir = path.parent().unwrap_or_else(|| Path::new(""));
    let new_name = validate_name(new_name)?;
    let target = dir.join(new_name);
    if target == path {
        return Ok(target);
    }
    // 只改大小寫（a.md → A.md）在不分大小寫的檔案系統上是同一個檔案，不算衝突
    let same_file = path
        .file_name()
        .is_some_and(|old| old.to_string_lossy().to_lowercase() == new_name.to_lowercase());
    if !same_file && fs::symlink_metadata(&target).is_ok() {
        return Err(DocumentError::AlreadyExists(new_name.to_owned()));
    }
    fs::rename(path, &target)?;
    Ok(target)
}

/// 把一段位元組寫成檔案（匯出圖片用），已經存在就覆蓋。寫入方式和存檔一樣不會留下寫到一半的檔案。
pub fn write_file(path: impl AsRef<Path>, bytes: &[u8]) -> Result<(), DocumentError> {
    crate::document::write_atomic(path.as_ref(), bytes)
}

/// 把檔案或資料夾搬進另一個資料夾，名稱不變。目的地已經有同名的項目時失敗，不會覆蓋。
/// 已經在那個資料夾裡就什麼都不做。
pub fn move_into(
    path: impl AsRef<Path>,
    target_dir: impl AsRef<Path>,
) -> Result<PathBuf, DocumentError> {
    let (path, target_dir) = (path.as_ref(), target_dir.as_ref());
    let name = path
        .file_name()
        .ok_or_else(|| DocumentError::InvalidName(path.to_string_lossy().into_owned()))?;
    if path.parent() == Some(target_dir) {
        return Ok(path.to_path_buf());
    }
    // 用實際路徑比較，繞過符號連結與 `..` 也騙不過
    let source = fs::canonicalize(path)?;
    let destination = fs::canonicalize(target_dir)?;
    if destination.starts_with(&source) {
        return Err(DocumentError::MoveIntoSelf);
    }
    if source.parent() == Some(destination.as_path()) {
        return Ok(path.to_path_buf());
    }
    let target = target_dir.join(name);
    if fs::symlink_metadata(&target).is_ok() {
        return Err(DocumentError::AlreadyExists(
            name.to_string_lossy().into_owned(),
        ));
    }
    fs::rename(path, &target)?;
    Ok(target)
}

/// 把檔案或資料夾移到系統的資源回收筒（可以從那裡救回來），不是直接刪除。
pub fn move_to_trash(path: impl AsRef<Path>) -> Result<(), DocumentError> {
    trash::delete(path.as_ref()).map_err(|e| DocumentError::Trash(e.to_string()))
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

    #[test]
    fn validates_names() {
        for good in ["筆記.md", "a b", " 前後空白會去掉 ", "v1.2.md", ".gitkeep"] {
            assert!(validate_name(good).is_ok(), "{good:?}");
        }
        assert_eq!(validate_name(" x ").unwrap(), "x");
        for bad in [
            "", "  ", ".", "..", "a/b", "a\\b", "../x", "C:x", "a?", "a*", "結尾.", "a\nb", "a|b",
        ] {
            assert!(
                matches!(validate_name(bad), Err(DocumentError::InvalidName(_))),
                "{bad:?}"
            );
        }
    }

    #[test]
    fn creates_files_and_directories() {
        let dir = tempfile::tempdir().unwrap();
        let file = create_file(dir.path(), "新文件").unwrap();
        assert_eq!(file, dir.path().join("新文件.md"));
        assert_eq!(fs::read(&file).unwrap(), b"");
        assert_eq!(
            create_file(dir.path(), "notes.txt").unwrap(),
            dir.path().join("notes.txt")
        );

        let folder = create_directory(dir.path(), "子資料夾").unwrap();
        assert!(folder.is_dir());

        // 已存在就失敗，原本的內容不受影響
        fs::write(&file, "內容").unwrap();
        assert!(matches!(
            create_file(dir.path(), "新文件"),
            Err(DocumentError::AlreadyExists(_))
        ));
        assert!(matches!(
            create_directory(dir.path(), "子資料夾"),
            Err(DocumentError::AlreadyExists(_))
        ));
        assert!(matches!(
            create_directory(dir.path(), "新文件.md"),
            Err(DocumentError::AlreadyExists(_))
        ));
        assert_eq!(fs::read_to_string(&file).unwrap(), "內容");
    }

    #[test]
    fn create_never_escapes_the_directory() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("inner");
        fs::create_dir(&dir).unwrap();
        assert!(create_file(&dir, "../outside").is_err());
        assert!(create_directory(&dir, "..").is_err());
        assert!(rename(dir.join("x"), "../moved").is_err());
        assert_eq!(fs::read_dir(root.path()).unwrap().count(), 1);
    }

    #[test]
    fn renames_without_overwriting() {
        let dir = tempfile::tempdir().unwrap();
        let a = dir.path().join("a.md");
        let b = dir.path().join("b.md");
        fs::write(&a, "A").unwrap();
        fs::write(&b, "B").unwrap();

        assert!(matches!(
            rename(&a, "b.md"),
            Err(DocumentError::AlreadyExists(_))
        ));
        assert_eq!(fs::read_to_string(&b).unwrap(), "B");

        let c = rename(&a, "c.md").unwrap();
        assert_eq!(c, dir.path().join("c.md"));
        assert!(!a.exists());
        assert_eq!(fs::read_to_string(&c).unwrap(), "A");

        // 名稱沒變：什麼都不做
        assert_eq!(rename(&c, "c.md").unwrap(), c);
        // 只改大小寫
        let upper = rename(&c, "C.md").unwrap();
        assert_eq!(fs::read_to_string(&upper).unwrap(), "A");

        // 資料夾連同內容一起改名
        let folder = dir.path().join("old");
        fs::create_dir(&folder).unwrap();
        fs::write(folder.join("x.md"), "X").unwrap();
        let renamed = rename(&folder, "new").unwrap();
        assert_eq!(fs::read_to_string(renamed.join("x.md")).unwrap(), "X");
    }

    #[test]
    fn rename_missing_source_is_an_error() {
        let dir = tempfile::tempdir().unwrap();
        assert!(rename(dir.path().join("nope.md"), "x.md").is_err());
    }

    #[test]
    fn moves_files_and_folders_into_another_folder() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("a/inner")).unwrap();
        fs::create_dir(root.join("b")).unwrap();
        fs::write(root.join("note.md"), "內容").unwrap();
        fs::write(root.join("a/inner/deep.md"), "深").unwrap();

        let moved = move_into(root.join("note.md"), root.join("b")).unwrap();
        assert_eq!(moved, root.join("b/note.md"));
        assert_eq!(fs::read_to_string(&moved).unwrap(), "內容");
        assert!(!root.join("note.md").exists());

        // 資料夾連同內容一起搬
        let moved = move_into(root.join("a"), root.join("b")).unwrap();
        assert_eq!(moved, root.join("b/a"));
        assert!(root.join("b/a/inner/deep.md").exists());

        // 搬回上層
        let moved = move_into(root.join("b/note.md"), root).unwrap();
        assert_eq!(moved, root.join("note.md"));
    }

    #[test]
    fn move_refuses_conflicts_and_cycles() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        fs::create_dir_all(root.join("a/inner")).unwrap();
        fs::create_dir(root.join("b")).unwrap();
        fs::write(root.join("note.md"), "外面").unwrap();
        fs::write(root.join("b/note.md"), "裡面").unwrap();

        // 同名：不覆蓋
        assert!(matches!(
            move_into(root.join("note.md"), root.join("b")),
            Err(DocumentError::AlreadyExists(name)) if name == "note.md"
        ));
        assert_eq!(fs::read_to_string(root.join("b/note.md")).unwrap(), "裡面");
        assert_eq!(fs::read_to_string(root.join("note.md")).unwrap(), "外面");

        // 搬進自己或自己底下
        for target in ["a", "a/inner", "a/inner/../inner"] {
            assert!(matches!(
                move_into(root.join("a"), root.join(target)),
                Err(DocumentError::MoveIntoSelf)
            ));
        }
        assert!(root.join("a/inner").is_dir());

        // 已經在那個資料夾：不動
        assert_eq!(
            move_into(root.join("note.md"), root).unwrap(),
            root.join("note.md")
        );
        assert_eq!(
            move_into(root.join("a/inner"), root.join("b/../a")).unwrap(),
            root.join("a/inner")
        );

        // 目的地不存在
        assert!(move_into(root.join("note.md"), root.join("nope")).is_err());
        assert!(root.join("note.md").exists());
    }
}
