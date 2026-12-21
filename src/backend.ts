// 與 Rust 核心溝通的唯一入口，型別對應 src-tauri/src/lib.rs。
import { invoke } from "@tauri-apps/api/core";

export type LineEnding = "lf" | "crlf";

export interface DocumentData {
  text: string;
  lineEnding: LineEnding;
  bom: boolean;
}

export interface OpenedDocument extends DocumentData {
  path: string;
}

export interface Heading {
  level: number;
  text: string;
  line: number;
}

export interface Analysis {
  html: string;
  outline: Heading[];
  wordCount: { words: number; characters: number; lines: number };
}

export const openDocument = (path: string) =>
  invoke<OpenedDocument>("open_document", { path });

export const saveDocument = (path: string, document: DocumentData) =>
  invoke<void>("save_document", { path, document });

/** 對應 Rust 端的 SyntaxOptions；沒給的欄位用核心的預設值。 */
export interface SyntaxOptions {
  inlineMath?: boolean;
  highlight?: boolean;
  alerts?: boolean;
  mathCode?: boolean;
}

/** `preview` 為 false 時核心不產生 HTML，只回大綱與字數。 */
export const analyze = (text: string, syntax: SyntaxOptions = {}, preview = true) =>
  invoke<Analysis>("analyze", { text, syntax, preview });

export const startupFile = () => invoke<string | null>("startup_file");

/** 開一個新視窗；有指定文件而且別的視窗已經開著它，會改成把那個視窗叫到前面。 */
export const newWindow = (path: string | null) => invoke<void>("new_window", { path });
/** 告訴後端這個視窗現在開著哪份文件（未命名是 null）。 */
export const setWindowDocument = (path: string | null) =>
  invoke<void>("set_window_document", { path });
/** 別的視窗已經開著這份文件時，把它叫到前面並回傳 true。 */
export const focusDocument = (path: string) => invoke<boolean>("focus_document", { path });
/** 重新開啟上次沒有正常關閉、留有草稿的其他視窗；回傳開了幾個。 */
export const recoverWindows = () => invoke<number>("recover_windows");

export interface Entry {
  name: string;
  path: string;
  isDir: boolean;
}

export const listDirectory = (path: string) =>
  invoke<Entry[]>("list_directory", { path });

/** 存下貼上的圖片，回傳實際存檔的絕對路徑。圖片資料以原始位元組傳送。 */
export const saveImage = (dir: string, name: string, bytes: Uint8Array) =>
  invoke<string>("save_image", bytes, {
    headers: {
      "x-marklight-dir": encodeURIComponent(dir),
      "x-marklight-name": encodeURIComponent(name),
    },
  });

/** 把匯出的檔案（圖片）寫到指定的路徑，已經存在就覆蓋。 */
export const writeBinary = (path: string, bytes: Uint8Array) =>
  invoke<void>("write_binary", bytes, {
    headers: { "x-marklight-path": encodeURIComponent(path) },
  });

/** 主題資料夾裡自訂主題的名稱。 */
export const listThemes = () => invoke<string[]>("list_themes");
export const readTheme = (name: string) => invoke<string>("read_theme", { name });
/** 用檔案管理員開啟主題資料夾（沒有就建立），回傳它的路徑。 */
export const openThemesDir = () => invoke<string>("open_themes_dir");

/** 把別處的圖片複製到 `dir`，回傳複本的絕對路徑。 */
export const importImage = (source: string, dir: string) =>
  invoke<string>("import_image", { source, dir });

export const printWindow = () => invoke<void>("print_window");

/** 當機復原用的草稿。 */
export interface Draft extends DocumentData {
  path: string | null;
  /** 寫入時間（Unix 毫秒）。 */
  savedAt: number;
}

export const writeDraft = (draft: Draft) => invoke<void>("write_draft", { draft });
export const readDraft = () => invoke<Draft | null>("read_draft");
export const clearDraft = () => invoke<void>("clear_draft");

export const createFile = (dir: string, name: string) =>
  invoke<string>("create_file", { dir, name });
export const createDirectory = (dir: string, name: string) =>
  invoke<string>("create_directory", { dir, name });
export const renamePath = (path: string, newName: string) =>
  invoke<string>("rename_path", { path, newName });
/** 移到資源回收筒。 */
export const trashPath = (path: string) => invoke<void>("trash_path", { path });

/** 把本機圖片讀成 data: 網址（匯出時內嵌用）。 */
export const imageDataUri = (path: string) => invoke<string>("image_data_uri", { path });

export interface SearchOptions {
  caseSensitive?: boolean;
  regex?: boolean;
}

export interface SearchMatch {
  line: number;
  /** 以下位置的單位都是 UTF-16 碼元，和 JavaScript 的字串索引一致。 */
  column: number;
  length: number;
  preview: string;
  previewStart: number;
  previewLength: number;
}

export interface SearchResults {
  files: { path: string; name: string; matches: SearchMatch[] }[];
  total: number;
  truncated: boolean;
}

export interface ReplaceSummary {
  /** 有內容被取代的檔案（完整路徑）。 */
  files: string[];
  replacements: number;
  /** 寫不進去的檔案與原因。 */
  failed: string[];
}

/** 跨檔案取代；`dryRun` 為真時只計算會改到多少地方，不寫檔。 */
export const replaceDirectory = (
  root: string,
  query: string,
  replacement: string,
  options: SearchOptions,
  dryRun: boolean,
) => invoke<ReplaceSummary>("replace_directory", { root, query, replacement, options, dryRun });

/** 把檔案或資料夾搬進另一個資料夾，回傳新的路徑。 */
export const movePath = (path: string, dir: string) => invoke<string>("move_path", { path, dir });

export const searchDirectory = (root: string, query: string, options: SearchOptions) =>
  invoke<SearchResults>("search_directory", { root, query, options });

export type PandocFormat = "docx" | "odt" | "rtf" | "epub" | "latex";

/** 使用者安裝的 Pandoc 版本；沒有安裝時是 null。 */
export const pandocVersion = () => invoke<string | null>("pandoc_version");

export const pandocExport = (
  markdown: string,
  format: PandocFormat,
  output: string,
  documentPath: string | null,
) => invoke<void>("pandoc_export", { markdown, format, output, documentPath });
