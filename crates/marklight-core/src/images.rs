use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use crate::DocumentError;

/// 可以插入文件的圖片副檔名。
pub const IMAGE_EXTENSIONS: [&str; 9] = [
    "png", "jpg", "jpeg", "gif", "webp", "svg", "bmp", "avif", "ico",
];

pub fn is_image(path: &Path) -> bool {
    path.extension()
        .and_then(|ext| ext.to_str())
        .is_some_and(|ext| IMAGE_EXTENSIONS.iter().any(|i| ext.eq_ignore_ascii_case(i)))
}

/// 把使用者或外部來源給的檔名整理成可以安全建立的檔名：
/// 去掉路徑、Windows 不允許的字元與結尾的點和空白。
pub fn sanitize_file_name(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or(name);
    let cleaned: String = base
        .chars()
        .map(|c| match c {
            '<' | '>' | ':' | '"' | '|' | '?' | '*' => '_',
            c if c.is_control() => '_',
            c => c,
        })
        .collect();
    let cleaned = cleaned.trim().trim_end_matches('.').trim_start_matches('.');
    if cleaned.is_empty() {
        "image".to_owned()
    } else {
        cleaned.to_owned()
    }
}

/// 在 `dir` 裡找一個還沒被用掉的檔名：`a.png`、`a-1.png`、`a-2.png`…
fn unique_path(dir: &Path, file_name: &str) -> PathBuf {
    let candidate = dir.join(file_name);
    if !candidate.exists() {
        return candidate;
    }
    let path = Path::new(file_name);
    let stem = path
        .file_stem()
        .map(|s| s.to_string_lossy())
        .unwrap_or_default();
    let ext = path
        .extension()
        .map(|e| format!(".{}", e.to_string_lossy()))
        .unwrap_or_default();
    (1u32..)
        .map(|n| dir.join(format!("{stem}-{n}{ext}")))
        .find(|p| !p.exists())
        .expect("總會找到沒用過的檔名")
}

/// 把圖片資料存進 `dir`（不存在就建立），檔名衝突時自動加編號，回傳實際存檔的路徑。
pub fn save_image(
    dir: impl AsRef<Path>,
    file_name: &str,
    bytes: &[u8],
) -> Result<PathBuf, DocumentError> {
    let dir = dir.as_ref();
    fs::create_dir_all(dir)?;
    let path = unique_path(dir, &sanitize_file_name(file_name));
    // create_new：就算剛好有人搶先建立同名檔案，也不會蓋掉它
    let mut file = fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)?;
    file.write_all(bytes)?;
    Ok(path)
}

/// 把別處的圖片複製進 `dir`。若 `dir` 裡已有同名且內容相同的檔案就直接沿用，
/// 重複拖入同一張圖不會產生一堆副本。
pub fn import_image(
    source: impl AsRef<Path>,
    dir: impl AsRef<Path>,
) -> Result<PathBuf, DocumentError> {
    let source = source.as_ref();
    let dir = dir.as_ref();
    let name = source
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "image".to_owned());
    let bytes = fs::read(source)?;
    let same_name = dir.join(sanitize_file_name(&name));
    if fs::read(&same_name).is_ok_and(|existing| existing == bytes) {
        return Ok(same_name);
    }
    save_image(dir, &name, &bytes)
}

/// 內嵌圖片的大小上限。超過的圖片不內嵌，匯出的 HTML 才不會大到打不開。
pub const MAX_EMBED_BYTES: u64 = 20 * 1024 * 1024;

fn mime_type(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    Some(match ext.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "svg" => "image/svg+xml",
        "bmp" => "image/bmp",
        "avif" => "image/avif",
        "ico" => "image/x-icon",
        _ => return None,
    })
}

fn base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let n = (u32::from(chunk[0]) << 16)
            | (u32::from(*chunk.get(1).unwrap_or(&0)) << 8)
            | u32::from(*chunk.get(2).unwrap_or(&0));
        out.push(TABLE[(n >> 18) as usize & 63] as char);
        out.push(TABLE[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            TABLE[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[n as usize & 63] as char
        } else {
            '='
        });
    }
    out
}

/// 把圖片檔讀成 `data:` 網址，匯出單一檔案的 HTML 時用來內嵌圖片。
/// 只接受圖片副檔名；檔案太大或不是圖片時回傳錯誤，呼叫端就維持原本的路徑。
pub fn data_uri(path: impl AsRef<Path>) -> Result<String, DocumentError> {
    let path = path.as_ref();
    let mime = mime_type(path)
        .ok_or_else(|| DocumentError::InvalidName(path.to_string_lossy().into_owned()))?;
    let size = fs::metadata(path)?.len();
    if size > MAX_EMBED_BYTES {
        return Err(std::io::Error::other(format!("圖片太大（{size} 位元組），不內嵌")).into());
    }
    Ok(format!("data:{mime};base64,{}", base64(&fs::read(path)?)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sanitizes_names() {
        assert_eq!(sanitize_file_name("a.png"), "a.png");
        assert_eq!(sanitize_file_name("../../etc/passwd"), "passwd");
        assert_eq!(sanitize_file_name("C:\\Users\\x\\圖 片.png"), "圖 片.png");
        assert_eq!(sanitize_file_name("a<b>:c?.png"), "a_b__c_.png");
        assert_eq!(sanitize_file_name("  name.  "), "name");
        assert_eq!(sanitize_file_name(".."), "image");
        assert_eq!(sanitize_file_name(""), "image");
        assert_eq!(sanitize_file_name(".hidden.png"), "hidden.png");
    }

    #[test]
    fn saves_with_unique_names_and_creates_dir() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("assets");
        let a = save_image(&dir, "shot.png", b"one").unwrap();
        let b = save_image(&dir, "shot.png", b"two").unwrap();
        let c = save_image(&dir, "shot.png", b"three").unwrap();
        assert_eq!(a, dir.join("shot.png"));
        assert_eq!(b, dir.join("shot-1.png"));
        assert_eq!(c, dir.join("shot-2.png"));
        assert_eq!(fs::read(&a).unwrap(), b"one");
        assert_eq!(fs::read(&b).unwrap(), b"two");
    }

    #[test]
    fn save_never_escapes_the_directory() {
        let root = tempfile::tempdir().unwrap();
        let dir = root.path().join("assets");
        let path = save_image(&dir, "../../evil.png", b"x").unwrap();
        assert_eq!(path, dir.join("evil.png"));
        assert!(!root.path().join("evil.png").exists());
    }

    #[test]
    fn import_copies_and_reuses_identical_files() {
        let root = tempfile::tempdir().unwrap();
        let source = root.path().join("照片.jpg");
        fs::write(&source, b"jpeg-data").unwrap();
        let dir = root.path().join("doc").join("assets");

        let first = import_image(&source, &dir).unwrap();
        assert_eq!(first, dir.join("照片.jpg"));
        // 同一張圖再匯入一次：沿用，不多存一份
        assert_eq!(import_image(&source, &dir).unwrap(), first);
        assert_eq!(fs::read_dir(&dir).unwrap().count(), 1);

        // 同名但內容不同：另存編號檔
        fs::write(&source, b"different").unwrap();
        assert_eq!(import_image(&source, &dir).unwrap(), dir.join("照片-1.jpg"));
        assert_eq!(fs::read(&first).unwrap(), b"jpeg-data");
    }

    #[test]
    fn import_missing_source_is_an_error() {
        let root = tempfile::tempdir().unwrap();
        assert!(import_image(root.path().join("nope.png"), root.path()).is_err());
    }

    #[test]
    fn image_extensions() {
        assert!(is_image(Path::new("a.PNG")));
        assert!(is_image(Path::new("b.webp")));
        assert!(!is_image(Path::new("c.md")));
    }

    #[test]
    fn base64_matches_known_vectors() {
        for (input, expected) in [
            ("", ""),
            ("f", "Zg=="),
            ("fo", "Zm8="),
            ("foo", "Zm9v"),
            ("foob", "Zm9vYg=="),
            ("fooba", "Zm9vYmE="),
            ("foobar", "Zm9vYmFy"),
        ] {
            assert_eq!(base64(input.as_bytes()), expected);
        }
        assert_eq!(base64(&[0xff, 0xfe, 0xfd]), "//79");
    }

    #[test]
    fn data_uri_for_images_only() {
        let dir = tempfile::tempdir().unwrap();
        let png = dir.path().join("a.PNG");
        fs::write(&png, b"foobar").unwrap();
        assert_eq!(data_uri(&png).unwrap(), "data:image/png;base64,Zm9vYmFy");

        let svg = dir.path().join("b.svg");
        fs::write(&svg, b"<svg/>").unwrap();
        assert!(data_uri(&svg)
            .unwrap()
            .starts_with("data:image/svg+xml;base64,"));

        // 不是圖片的檔案不能用這個管道讀出來
        let secret = dir.path().join("secret.txt");
        fs::write(&secret, b"password").unwrap();
        assert!(data_uri(&secret).is_err());
        assert!(data_uri(dir.path().join("id_rsa")).is_err());
        assert!(data_uri(dir.path().join("missing.png")).is_err());
    }
}
