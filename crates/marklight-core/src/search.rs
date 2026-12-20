//! 在資料夾裡跨檔案搜尋文字。

use std::fs;
use std::path::Path;

use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};

use crate::document::write_atomic;
use crate::files::is_document;
use crate::DocumentError;

/// 單一檔案超過這個大小就不搜尋：那多半不是手寫的文件。
const MAX_FILE_BYTES: u64 = 5 * 1024 * 1024;
/// 往下找的資料夾層數上限。
const MAX_DEPTH: usize = 24;
/// 預覽文字在符合處前後各保留的字數。
const CONTEXT_CHARS: usize = 40;

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct SearchOptions {
    pub case_sensitive: bool,
    /// 把查詢字串當成正規表示式。
    pub regex: bool,
    /// 整體最多回傳幾筆；到了就停，並在結果裡註明被截斷。
    pub max_matches: usize,
    /// 每個檔案最多回傳幾筆。
    pub max_per_file: usize,
}

impl Default for SearchOptions {
    fn default() -> Self {
        Self {
            case_sensitive: false,
            regex: false,
            max_matches: 500,
            max_per_file: 50,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Match {
    /// 行號，從 1 起算。
    pub line: usize,
    /// 符合處在該行的位置與長度，單位是 UTF-16 碼元（和介面端的字串索引一致）。
    pub column: usize,
    pub length: usize,
    /// 該行的預覽：符合處前後各留一小段，太長的部分截掉。
    pub preview: String,
    /// 符合處在預覽文字裡的位置與長度（UTF-16 碼元）。
    pub preview_start: usize,
    pub preview_length: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileMatches {
    pub path: String,
    pub name: String,
    pub matches: Vec<Match>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct SearchResults {
    pub files: Vec<FileMatches>,
    pub total: usize,
    /// 到達上限而提早停止：實際符合的可能更多。
    pub truncated: bool,
}

fn utf16_len(text: &str) -> usize {
    text.chars().map(char::len_utf16).sum()
}

fn build_pattern(query: &str, options: &SearchOptions) -> Result<Regex, DocumentError> {
    let source = if options.regex {
        query.to_owned()
    } else {
        regex::escape(query)
    };
    RegexBuilder::new(&source)
        .case_insensitive(!options.case_sensitive)
        // 一行一行比對，^ 與 $ 就是行首行尾，不需要多行模式
        .size_limit(1 << 20)
        .build()
        .map_err(|e| DocumentError::InvalidPattern(e.to_string()))
}

/// 以符合處為中心取一段預覽，回傳（預覽文字、符合處在預覽裡的起點與長度）。
fn preview(line: &str, start: usize, end: usize) -> (String, usize, usize) {
    let before: Vec<char> = line[..start].chars().collect();
    let after: Vec<char> = line[end..].chars().collect();
    let skip = before.len().saturating_sub(CONTEXT_CHARS);
    // 開頭被截掉時，連前面的空白一起去掉，預覽才不會以一串空格開始
    let head: String = before[skip..].iter().collect();
    let head = if skip > 0 {
        format!("…{}", head.trim_start())
    } else {
        head.trim_start().to_owned()
    };
    let tail: String = after.iter().take(CONTEXT_CHARS).collect();
    let tail = if after.len() > CONTEXT_CHARS {
        format!("{}…", tail.trim_end())
    } else {
        tail.trim_end().to_owned()
    };
    let matched = &line[start..end];
    let preview_start = utf16_len(&head);
    (
        format!("{head}{matched}{tail}"),
        preview_start,
        utf16_len(matched),
    )
}

fn search_text(text: &str, pattern: &Regex, limit: usize) -> Vec<Match> {
    let mut matches = Vec::new();
    for (index, line) in text.lines().enumerate() {
        for found in pattern.find_iter(line) {
            // 空字串的符合（例如 `a*`）沒有東西可以顯示，略過
            if found.is_empty() {
                continue;
            }
            let (preview, preview_start, preview_length) =
                preview(line, found.start(), found.end());
            matches.push(Match {
                line: index + 1,
                column: utf16_len(&line[..found.start()]),
                length: utf16_len(found.as_str()),
                preview,
                preview_start,
                preview_length,
            });
            if matches.len() >= limit {
                return matches;
            }
        }
    }
    matches
}

/// 依檔案樹的順序走過 `dir` 底下所有可以搜尋的文件，把（路徑、檔名、內容）交給 `visit`。
/// 隱藏項目、非文件、過大或非 UTF-8 的檔案略過。`visit` 回傳 false 就提早結束。
fn walk(dir: &Path, depth: usize, visit: &mut dyn FnMut(&Path, String, String) -> bool) -> bool {
    if depth > MAX_DEPTH {
        return true;
    }
    let Ok(read) = fs::read_dir(dir) else {
        return true; // 沒有權限讀的資料夾直接略過
    };
    let mut entries: Vec<_> = read.flatten().collect();
    entries.sort_by_key(|e| e.file_name());

    let mut subdirs = Vec::new();
    for entry in entries {
        let name = entry.file_name().to_string_lossy().into_owned();
        if name.starts_with('.') {
            continue;
        }
        let path = entry.path();
        // file_type 不跟著符號連結走：連到資料夾的連結不往下找，避免繞圈
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        if kind.is_dir() {
            subdirs.push(path);
            continue;
        }
        if !kind.is_file() || !is_document(&path) {
            continue;
        }
        if fs::metadata(&path).map_or(true, |m| m.len() > MAX_FILE_BYTES) {
            continue;
        }
        // 不是 UTF-8 的檔案略過
        let Ok(text) = fs::read_to_string(&path) else {
            continue;
        };
        if !visit(&path, name, text) {
            return false;
        }
    }
    // 先列完這一層的檔案，再進子資料夾：結果的順序和檔案樹一致
    subdirs.iter().all(|sub| walk(sub, depth + 1, visit))
}

/// 在 `root` 底下所有的文件裡搜尋 `query`。隱藏項目、非文件、過大或非 UTF-8 的檔案不搜尋。
pub fn search_directory(
    root: impl AsRef<Path>,
    query: &str,
    options: &SearchOptions,
) -> Result<SearchResults, DocumentError> {
    let mut results = SearchResults::default();
    if query.is_empty() || options.max_matches == 0 {
        return Ok(results);
    }
    let pattern = build_pattern(query, options)?;
    // 根資料夾讀不到要回報錯誤（和子資料夾讀不到只是略過不同）
    fs::read_dir(root.as_ref())?;
    walk(root.as_ref(), 0, &mut |path, name, text| {
        let remaining = options.max_matches - results.total;
        let limit = options.max_per_file.min(remaining);
        let matches = search_text(&text, &pattern, limit);
        if matches.is_empty() {
            return true;
        }
        results.total += matches.len();
        results.files.push(FileMatches {
            path: path.to_string_lossy().into_owned(),
            name,
            matches,
        });
        if results.total >= options.max_matches {
            results.truncated = true;
        }
        !results.truncated
    });
    Ok(results)
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct ReplaceSummary {
    /// 有內容被取代的檔案（完整路徑），依檔案樹的順序。
    pub files: Vec<String>,
    /// 取代的總處數。
    pub replacements: usize,
    /// 寫不進去的檔案與原因；這些檔案維持原狀。
    pub failed: Vec<String>,
}

/// 取代一行裡所有符合的地方，回傳（新的內容、取代了幾處）。
/// 和搜尋一樣略過空字串的符合。`expand` 為真時取代文字裡的 `$1`、`${name}` 會換成對應的群組。
fn replace_line(
    line: &str,
    pattern: &Regex,
    replacement: &str,
    expand: bool,
    out: &mut String,
) -> usize {
    let mut count = 0;
    let mut last = 0;
    for caps in pattern.captures_iter(line) {
        let found = caps.get(0).expect("第 0 組一定存在");
        if found.is_empty() {
            continue;
        }
        out.push_str(&line[last..found.start()]);
        if expand {
            caps.expand(replacement, out);
        } else {
            out.push_str(replacement);
        }
        last = found.end();
        count += 1;
    }
    out.push_str(&line[last..]);
    count
}

/// 取代整份內容。一行一行處理（和搜尋看到的結果一致），
/// 每一行原本的換行符號（LF 或 CRLF）與開頭的 BOM 原封不動。
fn replace_text(text: &str, pattern: &Regex, replacement: &str, expand: bool) -> (String, usize) {
    const BOM: char = '\u{feff}';
    let mut out = String::with_capacity(text.len());
    let body = match text.strip_prefix(BOM) {
        Some(rest) => {
            out.push(BOM);
            rest
        }
        None => text,
    };
    let mut count = 0;
    for chunk in body.split_inclusive('\n') {
        let line = chunk.strip_suffix('\n').unwrap_or(chunk);
        let line = line.strip_suffix('\r').unwrap_or(line);
        count += replace_line(line, pattern, replacement, expand, &mut out);
        out.push_str(&chunk[line.len()..]);
    }
    (out, count)
}

/// 把 `root` 底下所有文件裡符合 `query` 的地方換成 `replacement`。
///
/// 範圍和 [`search_directory`] 相同，但不受筆數上限限制。`dry_run` 為真時只計算、不寫檔，
/// 用來在真的動手前告訴使用者會改到多少地方。正規表示式模式下，取代文字可以用 `$1` 引用群組。
pub fn replace_directory(
    root: impl AsRef<Path>,
    query: &str,
    replacement: &str,
    options: &SearchOptions,
    dry_run: bool,
) -> Result<ReplaceSummary, DocumentError> {
    let mut summary = ReplaceSummary::default();
    if query.is_empty() {
        return Ok(summary);
    }
    let pattern = build_pattern(query, options)?;
    fs::read_dir(root.as_ref())?;
    walk(root.as_ref(), 0, &mut |path, name, text| {
        let (replaced, count) = replace_text(&text, &pattern, replacement, options.regex);
        // 取代後和原本一樣（例如換成同樣的字）就不必寫檔
        if count == 0 || replaced == text {
            return true;
        }
        if !dry_run {
            if let Err(err) = write_atomic(path, replaced.as_bytes()) {
                summary.failed.push(format!("{name}：{err}"));
                return true;
            }
        }
        summary.files.push(path.to_string_lossy().into_owned());
        summary.replacements += count;
        true
    });
    Ok(summary)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        let write = |name: &str, text: &str| {
            let path = dir.path().join(name);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, text).unwrap();
        };
        write(
            "a.md",
            "# 專案計畫\n\n這個計畫分成三個階段。\nPlan: ship the Editor.\n",
        );
        write("b.md", "沒有相關內容\n");
        write("sub/c.md", "    縮排的計畫，計畫再計畫\n");
        write("sub/deep/d.txt", "editor EDITOR Editor\n");
        write("image.png", "計畫");
        write(".hidden/e.md", "計畫");
        write(".secret.md", "計畫");
        write("binary.md", "");
        fs::write(dir.path().join("binary.md"), [0xff, 0xfe, 0x00, 0x01]).unwrap();
        dir
    }

    fn summary(results: &SearchResults) -> Vec<(String, Vec<(usize, usize)>)> {
        results
            .files
            .iter()
            .map(|f| {
                (
                    f.name.clone(),
                    f.matches.iter().map(|m| (m.line, m.column)).collect(),
                )
            })
            .collect()
    }

    #[test]
    fn finds_across_files_in_tree_order() {
        let dir = setup();
        let results = search_directory(dir.path(), "計畫", &SearchOptions::default()).unwrap();
        assert_eq!(
            summary(&results),
            vec![
                ("a.md".to_owned(), vec![(1, 4), (3, 2)]),
                ("c.md".to_owned(), vec![(1, 7), (1, 10), (1, 13)]),
            ]
        );
        assert_eq!(results.total, 5);
        assert!(!results.truncated);
        assert!(results.files[1].path.ends_with("c.md"));
    }

    #[test]
    fn case_sensitivity() {
        let dir = setup();
        let insensitive =
            search_directory(dir.path(), "editor", &SearchOptions::default()).unwrap();
        assert_eq!(insensitive.total, 4);
        let sensitive = search_directory(
            dir.path(),
            "Editor",
            &SearchOptions {
                case_sensitive: true,
                ..Default::default()
            },
        )
        .unwrap();
        assert_eq!(
            summary(&sensitive),
            vec![
                ("a.md".to_owned(), vec![(4, 15)]),
                ("d.txt".to_owned(), vec![(1, 14)])
            ]
        );
    }

    #[test]
    fn plain_queries_are_literal_and_regex_is_opt_in() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.md"), "a.b axb\n價格 (含稅) $5\n").unwrap();
        let literal = search_directory(dir.path(), "a.b", &SearchOptions::default()).unwrap();
        assert_eq!(literal.total, 1);
        let parens = search_directory(dir.path(), "(含稅) $5", &SearchOptions::default()).unwrap();
        assert_eq!(parens.total, 1);

        let regex = SearchOptions {
            regex: true,
            ..Default::default()
        };
        assert_eq!(
            search_directory(dir.path(), "a.b", &regex).unwrap().total,
            2
        );
        assert_eq!(
            search_directory(dir.path(), r"\$\d+", &regex)
                .unwrap()
                .total,
            1
        );
        assert!(matches!(
            search_directory(dir.path(), "(未關閉", &regex),
            Err(DocumentError::InvalidPattern(_))
        ));
        // 只會符合空字串的樣式不會產生一堆空結果
        assert_eq!(search_directory(dir.path(), "z*", &regex).unwrap().total, 0);
    }

    #[test]
    fn positions_are_utf16_and_previews_are_trimmed() {
        let dir = tempfile::tempdir().unwrap();
        let long = format!("{}🎉重點在這裡{}", "前".repeat(60), "後".repeat(60));
        fs::write(
            dir.path().join("a.md"),
            format!("    😀 emoji 之後的目標\n{long}\n"),
        )
        .unwrap();

        let results = search_directory(dir.path(), "目標", &SearchOptions::default()).unwrap();
        let m = &results.files[0].matches[0];
        // 4 個空白 + 😀（2 個碼元）+ " emoji 之後的"（10 個）
        assert_eq!((m.column, m.length), (16, 2));
        assert_eq!(m.preview, "😀 emoji 之後的目標");
        assert_eq!((m.preview_start, m.preview_length), (12, 2));

        let results = search_directory(dir.path(), "重點", &SearchOptions::default()).unwrap();
        let m = &results.files[0].matches[0];
        assert_eq!((m.line, m.column), (2, 62));
        assert!(m.preview.starts_with('…') && m.preview.ends_with('…'));
        assert_eq!(m.preview.chars().count(), 1 + 40 + 2 + 40 + 1);
        let units: Vec<u16> = m.preview.encode_utf16().collect();
        let hit = String::from_utf16(&units[m.preview_start..m.preview_start + m.preview_length])
            .unwrap();
        assert_eq!(hit, "重點");
    }

    #[test]
    fn limits_and_truncation() {
        let dir = tempfile::tempdir().unwrap();
        for name in ["a.md", "b.md", "c.md"] {
            fs::write(dir.path().join(name), "x x x x x x\n").unwrap();
        }
        let options = SearchOptions {
            max_matches: 8,
            max_per_file: 5,
            ..Default::default()
        };
        let results = search_directory(dir.path(), "x", &options).unwrap();
        assert_eq!(
            summary(&results)
                .iter()
                .map(|(_, m)| m.len())
                .collect::<Vec<_>>(),
            vec![5, 3]
        );
        assert_eq!(results.total, 8);
        assert!(results.truncated);
    }

    #[test]
    fn empty_query_and_missing_root() {
        let dir = setup();
        assert_eq!(
            search_directory(dir.path(), "", &SearchOptions::default())
                .unwrap()
                .total,
            0
        );
        assert!(search_directory(dir.path().join("nope"), "x", &SearchOptions::default()).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn does_not_follow_directory_symlinks() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("real")).unwrap();
        fs::write(dir.path().join("real/a.md"), "目標\n").unwrap();
        // 指回上層的連結：跟著走會無限繞圈
        std::os::unix::fs::symlink(dir.path(), dir.path().join("real/loop")).unwrap();
        let results = search_directory(dir.path(), "目標", &SearchOptions::default()).unwrap();
        assert_eq!(results.total, 1);
    }

    fn plain() -> SearchOptions {
        SearchOptions {
            case_sensitive: true,
            ..Default::default()
        }
    }

    #[test]
    fn replaces_across_files_like_search() {
        let dir = setup();
        let root = dir.path();
        let read = |name: &str| fs::read_to_string(root.join(name)).unwrap();

        // 先試算：數字正確、檔案沒動
        let preview = replace_directory(root, "計畫", "企劃", &plain(), true).unwrap();
        assert_eq!(preview.replacements, 5);
        assert_eq!(preview.files.len(), 2);
        assert!(read("a.md").contains("專案計畫"));

        let done = replace_directory(root, "計畫", "企劃", &plain(), false).unwrap();
        assert_eq!(done, preview);
        assert!(done.files[0].ends_with("a.md") && done.files[1].ends_with("c.md"));
        assert_eq!(
            read("a.md"),
            "# 專案企劃\n\n這個企劃分成三個階段。\nPlan: ship the Editor.\n"
        );
        assert_eq!(read("sub/c.md"), "    縮排的企劃，企劃再企劃\n");
        // 搜尋不會找的檔案，取代也不會碰
        assert_eq!(read("image.png"), "計畫");
        assert_eq!(read(".hidden/e.md"), "計畫");
        assert_eq!(read(".secret.md"), "計畫");
        assert_eq!(
            fs::read(root.join("binary.md")).unwrap(),
            [0xff, 0xfe, 0x00, 0x01]
        );
        // 沒有留下暫存檔
        assert!(!root.join(".a.md.marklight-tmp").exists());

        // 再做一次：沒有東西可以取代
        let again = replace_directory(root, "計畫", "企劃", &plain(), false).unwrap();
        assert_eq!(again, ReplaceSummary::default());
    }

    #[test]
    fn replace_keeps_line_endings_and_bom() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("win.md");
        // CRLF 與 LF 混用、開頭有 BOM、結尾沒有換行
        fs::write(&path, "\u{feff}貓 one\r\n\r\ntwo 貓\nthree 貓").unwrap();
        let done = replace_directory(dir.path(), "貓", "狗狗", &plain(), false).unwrap();
        assert_eq!(done.replacements, 3);
        assert_eq!(
            fs::read_to_string(&path).unwrap(),
            "\u{feff}狗狗 one\r\n\r\ntwo 狗狗\nthree 狗狗"
        );
    }

    #[test]
    fn replace_literal_and_regex_modes() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.md");
        let reset = || fs::write(&path, "價格 $1 (a.b) axb\nFoo foo\n").unwrap();
        let read = || fs::read_to_string(&path).unwrap();

        // 一般模式：查詢與取代文字都照字面
        reset();
        replace_directory(dir.path(), "a.b", "$0[x]", &plain(), false).unwrap();
        assert_eq!(read(), "價格 $1 ($0[x]) axb\nFoo foo\n");

        // 不分大小寫
        reset();
        let done =
            replace_directory(dir.path(), "foo", "bar", &SearchOptions::default(), false).unwrap();
        assert_eq!(done.replacements, 2);
        assert!(read().ends_with("bar bar\n"));

        // 正規表示式：可以引用群組
        reset();
        let regex = SearchOptions {
            regex: true,
            case_sensitive: true,
            ..Default::default()
        };
        replace_directory(dir.path(), r"a(.)b", "<$1>", &regex, false).unwrap();
        assert_eq!(read(), "價格 $1 (<.>) <x>\nFoo foo\n");

        // 行首行尾以行為單位；空字串的符合不算
        reset();
        let done = replace_directory(dir.path(), r"^[A-Z]*", "", &regex, false).unwrap();
        assert_eq!(done.replacements, 1);
        assert_eq!(read(), "價格 $1 (a.b) axb\noo foo\n");

        // 語法錯誤的正規表示式
        assert!(matches!(
            replace_directory(dir.path(), "(", "x", &regex, false),
            Err(DocumentError::InvalidPattern(_))
        ));
        // 空的查詢、不存在的資料夾
        assert_eq!(
            replace_directory(dir.path(), "", "x", &plain(), false).unwrap(),
            ReplaceSummary::default()
        );
        assert!(replace_directory(dir.path().join("nope"), "a", "x", &plain(), false).is_err());
    }

    #[cfg(unix)]
    #[test]
    fn replace_reports_files_it_cannot_write() {
        use std::os::unix::fs::PermissionsExt;
        let dir = tempfile::tempdir().unwrap();
        let locked = dir.path().join("locked");
        fs::create_dir(&locked).unwrap();
        fs::write(locked.join("a.md"), "貓").unwrap();
        fs::write(dir.path().join("b.md"), "貓").unwrap();
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o555)).unwrap();
        // 以 root 執行時權限擋不住，這個測試就沒有意義
        let enforced = fs::File::create(locked.join("probe")).is_err();
        let done = replace_directory(dir.path(), "貓", "狗", &plain(), false);
        fs::set_permissions(&locked, fs::Permissions::from_mode(0o755)).unwrap();
        if !enforced {
            return;
        }
        let done = done.unwrap();
        assert_eq!(done.replacements, 1);
        assert_eq!(done.failed.len(), 1);
        assert!(done.failed[0].starts_with("a.md："));
        assert_eq!(fs::read_to_string(locked.join("a.md")).unwrap(), "貓");
        assert_eq!(fs::read_to_string(dir.path().join("b.md")).unwrap(), "狗");
    }
}
