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
}

export const analyze = (text: string, syntax: SyntaxOptions = {}) =>
  invoke<Analysis>("analyze", { text, syntax });

export const startupFile = () => invoke<string | null>("startup_file");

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

/** 把別處的圖片複製到 `dir`，回傳複本的絕對路徑。 */
export const importImage = (source: string, dir: string) =>
  invoke<string>("import_image", { source, dir });

export const printWindow = () => invoke<void>("print_window");
