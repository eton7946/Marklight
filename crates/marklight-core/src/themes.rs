//! 自訂主題：放在主題資料夾裡的 `.css` 檔，檔名（不含副檔名）就是主題名稱。

use std::fs;
use std::path::{Path, PathBuf};

use crate::DocumentError;

/// 主題檔的大小上限。手寫的樣式表不會到這麼大。
const MAX_THEME_BYTES: u64 = 1024 * 1024;

/// 第一次建立主題資料夾時放進去的範例，說明有哪些變數可以改。
pub const EXAMPLE_NAME: &str = "example";
const EXAMPLE_CSS: &str = r#"/* base: light */
/*
 * Marklight 主題範例。
 *
 * 把這個檔案複製一份、改個檔名（例如 my-theme.css），
 * 回到「偏好設定 → 外觀 → 主題」就會出現在清單裡。
 *
 * 第一行的 base 決定沒有改到的部分用哪一套內建配色：light、dark 或 sepia。
 */

:root {
  /* 背景與文字 */
  --bg: #fbfaf7;
  --bg-soft: #f1efe9;      /* 側欄、工具列 */
  --fg: #2b2a27;
  --fg-soft: #7a766d;      /* 次要文字 */
  --border: #e2dfd6;
  --accent: #b4552d;       /* 連結、焦點 */

  /* 程式碼與標記 */
  --code-bg: #efece4;
  --mark-bg: #ffe9a8;

  /* 程式碼上色 */
  --tok-keyword: #b4552d;
  --tok-string: #3f6b3a;
  --tok-number: #2a5d8f;
  --tok-comment: #8a867c;
  --tok-type: #8a5a00;
  --tok-function: #6b4fa0;

  /* 字型 */
  /* --font-ui: "Noto Serif TC", serif; */
  /* --font-mono: "Cascadia Code", monospace; */
}

/* 也可以直接寫樣式，例如把編輯區加寬： */
/* .ml-live .cm-content { max-width: 960px; } */
"#;

/// 主題名稱只能是單純的檔名：不能有路徑分隔、不能以點開頭。
fn theme_path(dir: &Path, name: &str) -> Result<PathBuf, DocumentError> {
    let invalid = name.is_empty()
        || name.starts_with('.')
        || name.contains(['/', '\\', ':', '\0'])
        || name.contains("..");
    if invalid {
        return Err(DocumentError::InvalidName(name.to_owned()));
    }
    Ok(dir.join(format!("{name}.css")))
}

/// 確保主題資料夾存在；第一次建立時放一份範例進去。
pub fn ensure_dir(dir: impl AsRef<Path>) -> Result<(), DocumentError> {
    let dir = dir.as_ref();
    if dir.is_dir() {
        return Ok(());
    }
    fs::create_dir_all(dir)?;
    fs::write(dir.join(format!("{EXAMPLE_NAME}.css")), EXAMPLE_CSS)?;
    Ok(())
}

/// 資料夾裡所有主題的名稱，依名稱排序。資料夾不存在時是空的。
pub fn list_themes(dir: impl AsRef<Path>) -> Vec<String> {
    let Ok(read) = fs::read_dir(dir.as_ref()) else {
        return Vec::new();
    };
    let mut names: Vec<String> = read
        .flatten()
        .filter(|entry| entry.metadata().is_ok_and(|m| m.is_file()))
        .filter_map(|entry| {
            let path = entry.path();
            let is_css = path
                .extension()
                .is_some_and(|ext| ext.eq_ignore_ascii_case("css"));
            let name = path.file_stem()?.to_str()?.to_owned();
            (is_css && theme_path(Path::new(""), &name).is_ok()).then_some(name)
        })
        .collect();
    names.sort_by_key(|name| name.to_lowercase());
    names
}

/// 讀取一個主題的 CSS。
pub fn read_theme(dir: impl AsRef<Path>, name: &str) -> Result<String, DocumentError> {
    let path = theme_path(dir.as_ref(), name)?;
    if fs::metadata(&path)?.len() > MAX_THEME_BYTES {
        return Err(DocumentError::InvalidName(format!(
            "{name}（主題檔超過 1 MB）"
        )));
    }
    let bytes = fs::read(&path)?;
    let text = String::from_utf8(bytes).map_err(|_| DocumentError::NotUtf8)?;
    Ok(text.trim_start_matches('\u{feff}').to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_folder_with_example_once() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("themes");
        assert!(list_themes(&dir).is_empty());

        ensure_dir(&dir).unwrap();
        assert_eq!(list_themes(&dir), ["example"]);
        assert!(read_theme(&dir, "example")
            .unwrap()
            .starts_with("/* base: light */"));

        // 使用者刪掉範例之後，不會每次又長回來
        fs::remove_file(dir.join("example.css")).unwrap();
        ensure_dir(&dir).unwrap();
        assert!(list_themes(&dir).is_empty());
    }

    #[test]
    fn lists_only_css_files_sorted() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["Zen.css", "夜.CSS", "apple.css", "notes.txt", ".hidden.css"] {
            fs::write(dir.path().join(name), "").unwrap();
        }
        fs::create_dir(dir.path().join("folder.css")).unwrap();
        assert_eq!(list_themes(dir.path()), ["apple", "Zen", "夜"]);
    }

    #[test]
    fn reads_theme_and_strips_bom() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("夜.css"), "\u{feff}:root { --bg: #000; }").unwrap();
        assert_eq!(
            read_theme(dir.path(), "夜").unwrap(),
            ":root { --bg: #000; }"
        );
        assert!(read_theme(dir.path(), "沒有這個").is_err());
    }

    #[test]
    fn theme_names_cannot_escape_the_folder() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("themes");
        fs::create_dir(&dir).unwrap();
        fs::write(root.path().join("secret.css"), "機密").unwrap();
        for name in [
            "../secret",
            "..\\secret",
            "/etc/passwd",
            "a/b",
            "",
            ".x",
            "C:x",
        ] {
            assert!(
                matches!(read_theme(&dir, name), Err(DocumentError::InvalidName(_))),
                "{name}"
            );
        }
    }

    #[test]
    fn refuses_oversized_and_non_utf8_themes() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(
            dir.path().join("big.css"),
            vec![b' '; (MAX_THEME_BYTES + 1) as usize],
        )
        .unwrap();
        assert!(read_theme(dir.path(), "big").is_err());
        fs::write(dir.path().join("bin.css"), [0xff, 0xfe]).unwrap();
        assert!(matches!(
            read_theme(dir.path(), "bin"),
            Err(DocumentError::NotUtf8)
        ));
    }
}
