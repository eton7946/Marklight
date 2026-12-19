//! Tauri 外殼：只負責把介面的呼叫轉給 `marklight-core`。

use std::path::PathBuf;

use marklight_core::{Document, Entry, Heading, SyntaxOptions, WordCount};
use serde::Serialize;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct OpenedDocument {
    path: String,
    #[serde(flatten)]
    document: Document,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Analysis {
    html: String,
    outline: Vec<Heading>,
    word_count: WordCount,
}

#[tauri::command]
async fn open_document(path: PathBuf) -> Result<OpenedDocument, String> {
    let document = Document::load(&path).map_err(|e| e.to_string())?;
    Ok(OpenedDocument {
        path: path.to_string_lossy().into_owned(),
        document,
    })
}

#[tauri::command]
async fn save_document(path: PathBuf, document: Document) -> Result<(), String> {
    document.save(&path).map_err(|e| e.to_string())
}

/// 列出資料夾的一層內容，供檔案樹使用。
#[tauri::command]
async fn list_directory(path: PathBuf) -> Result<Vec<Entry>, String> {
    marklight_core::list_directory(&path).map_err(|e| e.to_string())
}

/// 一次回傳預覽 HTML、大綱與字數，減少介面與核心之間的往返。
#[tauri::command]
async fn analyze(text: String, syntax: Option<SyntaxOptions>) -> Analysis {
    let syntax = syntax.unwrap_or_default();
    Analysis {
        html: marklight_core::render_html(&text, &syntax),
        outline: marklight_core::outline(&text),
        word_count: marklight_core::word_count(&text),
    }
}

/// 啟動時由命令列帶入的檔案路徑（例如在檔案總管對 .md 選「開啟檔案」）。
#[tauri::command]
fn startup_file() -> Option<String> {
    std::env::args_os()
        .skip(1)
        .map(PathBuf::from)
        .find(|p| p.is_file())
        .map(|p| p.to_string_lossy().into_owned())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            open_document,
            save_document,
            list_directory,
            analyze,
            startup_file
        ])
        .run(tauri::generate_context!())
        .expect("Marklight 啟動失敗");
}
