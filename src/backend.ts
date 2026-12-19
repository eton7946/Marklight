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
