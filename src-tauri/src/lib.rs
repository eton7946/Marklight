//! Tauri 外殼：只負責把介面的呼叫轉給 `marklight-core`。

use std::path::PathBuf;

use marklight_core::{Document, Draft, Entry, Heading, SyntaxOptions, WordCount};
use serde::Serialize;
use tauri::Manager;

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

/// 跨檔案搜尋。資料夾大的時候要讀很多檔案，放到背景執行緒，不卡住介面。
#[tauri::command]
async fn search_directory(
    root: PathBuf,
    query: String,
    options: Option<marklight_core::search::SearchOptions>,
) -> Result<marklight_core::search::SearchResults, String> {
    tauri::async_runtime::spawn_blocking(move || {
        marklight_core::search::search_directory(&root, &query, &options.unwrap_or_default())
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 跨檔案取代。`dry_run` 為真時只計算會改到多少地方，不寫檔。
#[tauri::command]
async fn replace_directory(
    root: PathBuf,
    query: String,
    replacement: String,
    options: Option<marklight_core::search::SearchOptions>,
    dry_run: bool,
) -> Result<marklight_core::search::ReplaceSummary, String> {
    tauri::async_runtime::spawn_blocking(move || {
        marklight_core::search::replace_directory(
            &root,
            &query,
            &replacement,
            &options.unwrap_or_default(),
            dry_run,
        )
        .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

fn path_string(result: Result<PathBuf, marklight_core::DocumentError>) -> Result<String, String> {
    result
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn create_file(dir: PathBuf, name: String) -> Result<String, String> {
    path_string(marklight_core::files::create_file(&dir, &name))
}

#[tauri::command]
async fn create_directory(dir: PathBuf, name: String) -> Result<String, String> {
    path_string(marklight_core::files::create_directory(&dir, &name))
}

#[tauri::command]
async fn rename_path(path: PathBuf, new_name: String) -> Result<String, String> {
    path_string(marklight_core::files::rename(&path, &new_name))
}

/// 把檔案或資料夾搬進另一個資料夾。
#[tauri::command]
async fn move_path(path: PathBuf, dir: PathBuf) -> Result<String, String> {
    path_string(marklight_core::files::move_into(&path, &dir))
}

/// 移到資源回收筒，不是直接刪除。
#[tauri::command]
async fn trash_path(path: PathBuf) -> Result<(), String> {
    marklight_core::files::move_to_trash(&path).map_err(|e| e.to_string())
}

/// 存下貼上的圖片。圖片資料走原始位元組傳輸（不經 JSON），
/// 目的資料夾與檔名放在標頭裡，值經過 URL 編碼以容納中文。
#[tauri::command]
fn save_image(request: tauri::ipc::Request<'_>) -> Result<String, String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("圖片資料格式不正確".into());
    };
    let header = |name: &str| -> Result<String, String> {
        let value = request
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| format!("缺少標頭 {name}"))?;
        Ok(percent_decode(value))
    };
    let dir = header("x-marklight-dir")?;
    let name = header("x-marklight-name")?;
    marklight_core::images::save_image(dir, &name, bytes)
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| e.to_string())
}

/// 把匯出的圖片寫到使用者在存檔對話框選的位置。資料走原始位元組傳輸，路徑放在標頭裡。
#[tauri::command]
fn write_binary(request: tauri::ipc::Request<'_>) -> Result<(), String> {
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err("資料格式不正確".into());
    };
    let path = request
        .headers()
        .get("x-marklight-path")
        .and_then(|v| v.to_str().ok())
        .map(percent_decode)
        .ok_or("缺少標頭 x-marklight-path")?;
    marklight_core::files::write_file(path, bytes).map_err(|e| e.to_string())
}

/// 自訂主題放在應用程式資料夾底下的 themes。
fn themes_dir(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    Ok(app
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?
        .join("themes"))
}

#[tauri::command]
async fn list_themes(app: tauri::AppHandle) -> Result<Vec<String>, String> {
    Ok(marklight_core::themes::list_themes(themes_dir(&app)?))
}

#[tauri::command]
async fn read_theme(app: tauri::AppHandle, name: String) -> Result<String, String> {
    marklight_core::themes::read_theme(themes_dir(&app)?, &name).map_err(|e| e.to_string())
}

/// 用系統的檔案管理員開啟主題資料夾；還沒有的話先建立（並放一份範例）。
#[tauri::command]
async fn open_themes_dir(app: tauri::AppHandle) -> Result<String, String> {
    use tauri_plugin_opener::OpenerExt;
    let dir = themes_dir(&app)?;
    marklight_core::themes::ensure_dir(&dir).map_err(|e| e.to_string())?;
    let shown = dir.to_string_lossy().into_owned();
    app.opener()
        .open_path(shown.clone(), None::<&str>)
        .map_err(|e| e.to_string())?;
    Ok(shown)
}

/// 解開 `%E5%9C%96` 這種 URL 編碼；格式不對的部分原樣保留。
fn percent_decode(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = (bytes[i] == b'%')
            .then(|| text.get(i + 1..i + 3))
            .flatten()
            .and_then(|h| u8::from_str_radix(h, 16).ok());
        match hex {
            Some(byte) => {
                out.push(byte);
                i += 3;
            }
            None => {
                out.push(bytes[i]);
                i += 1;
            }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// 把拖進來的圖片複製到文件旁的資料夾。
#[tauri::command]
async fn import_image(source: PathBuf, dir: PathBuf) -> Result<String, String> {
    marklight_core::images::import_image(&source, &dir)
        .map(|p| p.to_string_lossy().into_owned())
        .map_err(|e| e.to_string())
}

/// 把本機圖片讀成 data: 網址，匯出 HTML 時內嵌用。只接受圖片副檔名。
#[tauri::command]
async fn image_data_uri(path: PathBuf) -> Result<String, String> {
    marklight_core::images::data_uri(&path).map_err(|e| e.to_string())
}

/// 使用者安裝的 Pandoc 版本；沒有安裝時回傳 None。
#[tauri::command]
async fn pandoc_version() -> Option<String> {
    tauri::async_runtime::spawn_blocking(|| marklight_core::pandoc::version("pandoc"))
        .await
        .ok()
        .flatten()
}

/// 用 Pandoc 匯出成 Word 等格式。`document_path` 是目前文件的路徑，用來找相對路徑的圖片。
#[tauri::command]
async fn pandoc_export(
    markdown: String,
    format: marklight_core::pandoc::Format,
    output: PathBuf,
    document_path: Option<PathBuf>,
) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let resource_dir = document_path.as_deref().and_then(|p| p.parent());
        marklight_core::pandoc::export("pandoc", &markdown, format, &output, resource_dir)
            .map_err(|e| e.to_string())
    })
    .await
    .map_err(|e| e.to_string())?
}

/// 開啟系統的列印對話框（匯出 PDF 用）。
#[tauri::command]
fn print_window(window: tauri::WebviewWindow) -> Result<(), String> {
    window.print().map_err(|e| e.to_string())
}

/// 草稿放在應用程式自己的資料夾。
/// 每個視窗有自己的草稿：主視窗在應用程式資料夾，其他視窗在底下各自的子資料夾。
fn draft_dir(window: &tauri::WebviewWindow) -> Result<PathBuf, String> {
    let base = window
        .app_handle()
        .path()
        .app_data_dir()
        .map_err(|e| e.to_string())?;
    marklight_core::drafts::window_dir(base, window.label())
        .ok_or_else(|| format!("不認得的視窗：{}", window.label()))
}

#[tauri::command]
async fn write_draft(window: tauri::WebviewWindow, draft: Draft) -> Result<(), String> {
    marklight_core::drafts::write_draft(draft_dir(&window)?, &draft).map_err(|e| e.to_string())
}

#[tauri::command]
async fn read_draft(window: tauri::WebviewWindow) -> Result<Option<Draft>, String> {
    Ok(marklight_core::drafts::read_draft(draft_dir(&window)?))
}

#[tauri::command]
async fn clear_draft(window: tauri::WebviewWindow) -> Result<(), String> {
    let dir = draft_dir(&window)?;
    marklight_core::drafts::clear_draft(&dir).map_err(|e| e.to_string())?;
    // 其他視窗的草稿資料夾清空後順手拿掉（裡面還有東西時這一步會失敗，沒關係）
    if window.label() != marklight_core::windows::MAIN {
        let _ = std::fs::remove_dir(&dir);
    }
    Ok(())
}

// ---- 多視窗 ----

type WindowDocs = std::sync::Mutex<marklight_core::windows::WindowDocs>;

fn lock_docs<'a>(
    state: &'a tauri::State<'_, WindowDocs>,
) -> std::sync::MutexGuard<'a, marklight_core::windows::WindowDocs> {
    // 鎖中毒只代表別的執行緒在持有時出錯；這份對照表仍然可用
    state.lock().unwrap_or_else(|e| e.into_inner())
}

/// 把某個視窗叫到最前面。
fn focus_window(app: &tauri::AppHandle, label: &str) -> bool {
    let Some(window) = app.get_webview_window(label) else {
        return false;
    };
    let _ = window.unminimize();
    let _ = window.show();
    window.set_focus().is_ok()
}

/// 建立一個和主視窗同樣大小的視窗。
fn build_window(app: &tauri::AppHandle, label: &str) -> Result<(), String> {
    tauri::WebviewWindowBuilder::new(app, label, tauri::WebviewUrl::App("index.html".into()))
        .title("Marklight")
        .inner_size(1100.0, 760.0)
        .min_inner_size(480.0, 320.0)
        .build()
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// 現有視窗與留有草稿的視窗名稱：新視窗不能和它們撞名。
fn taken_labels(app: &tauri::AppHandle) -> Vec<String> {
    let mut labels: Vec<String> = app.webview_windows().into_keys().collect();
    if let Ok(base) = app.path().app_data_dir() {
        labels.extend(marklight_core::drafts::orphaned_windows(base));
    }
    labels
}

/// 開一個新視窗。有指定文件而且別的視窗已經開著它，就改成把那個視窗叫到前面。
#[tauri::command]
async fn new_window(
    app: tauri::AppHandle,
    state: tauri::State<'_, WindowDocs>,
    path: Option<PathBuf>,
) -> Result<(), String> {
    let label = {
        let mut docs = lock_docs(&state);
        if let Some(path) = &path {
            if let Some(existing) = docs.window_showing(path, None) {
                drop(docs);
                focus_window(&app, &existing);
                return Ok(());
            }
        }
        let label = docs.next_label(&taken_labels(&app));
        if let Some(path) = path {
            docs.set_pending(&label, path);
        }
        label
    };
    build_window(&app, &label).inspect_err(|_| lock_docs(&state).remove(&label))
}

/// 視窗回報它現在開著哪份文件（未命名的新文件是 None）。
#[tauri::command]
async fn set_window_document(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, WindowDocs>,
    path: Option<PathBuf>,
) -> Result<(), String> {
    lock_docs(&state).set_document(window.label(), path);
    Ok(())
}

/// 別的視窗如果已經開著這份文件，把它叫到前面並回傳 true；呼叫的視窗就不必再開一次。
#[tauri::command]
async fn focus_document(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, WindowDocs>,
    path: PathBuf,
) -> Result<bool, String> {
    let existing = lock_docs(&state).window_showing(&path, Some(window.label()));
    Ok(existing.is_some_and(|label| focus_window(window.app_handle(), &label)))
}

/// 上次沒有正常關閉、留有草稿的其他視窗：重新開起來，讓它們各自詢問要不要復原。
/// 由主視窗在啟動時呼叫，回傳重新開啟的視窗數。
#[tauri::command]
async fn recover_windows(app: tauri::AppHandle) -> Result<usize, String> {
    let base = app.path().app_data_dir().map_err(|e| e.to_string())?;
    let open = app.webview_windows();
    let mut reopened = 0;
    for label in marklight_core::drafts::orphaned_windows(base) {
        if !open.contains_key(&label) && build_window(&app, &label).is_ok() {
            reopened += 1;
        }
    }
    Ok(reopened)
}

/// 一次回傳預覽 HTML、大綱與字數，減少介面與核心之間的往返。
/// 預覽窗格沒開時 `preview` 為 false，省下轉 HTML 與傳輸的成本。
#[tauri::command]
async fn analyze(text: String, syntax: Option<SyntaxOptions>, preview: Option<bool>) -> Analysis {
    let syntax = syntax.unwrap_or_default();
    Analysis {
        html: if preview.unwrap_or(true) {
            marklight_core::render_html(&text, &syntax)
        } else {
            String::new()
        },
        outline: marklight_core::outline(&text),
        word_count: marklight_core::word_count(&text),
    }
}

/// 啟動時由命令列帶入的檔案路徑（例如在檔案總管對 .md 選「開啟檔案」）。
#[tauri::command]
async fn startup_file(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, WindowDocs>,
) -> Result<Option<String>, String> {
    // 其他視窗：開它的時候指定的文件
    let path = if window.label() != marklight_core::windows::MAIN {
        lock_docs(&state).take_pending(window.label())
    } else {
        std::env::args_os()
            .skip(1)
            .map(PathBuf::from)
            .find(|p| p.is_file())
    };
    Ok(path.map(|p| p.to_string_lossy().into_owned()))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(WindowDocs::default())
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::Destroyed) {
                let state = window.state::<WindowDocs>();
                lock_docs(&state).remove(window.label());
            }
        })
        .invoke_handler(tauri::generate_handler![
            open_document,
            save_document,
            list_directory,
            search_directory,
            replace_directory,
            create_file,
            create_directory,
            rename_path,
            move_path,
            trash_path,
            save_image,
            write_binary,
            list_themes,
            read_theme,
            open_themes_dir,
            import_image,
            image_data_uri,
            print_window,
            pandoc_version,
            pandoc_export,
            write_draft,
            read_draft,
            clear_draft,
            new_window,
            set_window_document,
            focus_document,
            recover_windows,
            analyze,
            startup_file
        ])
        .run(tauri::generate_context!())
        .expect("Marklight 啟動失敗");
}
