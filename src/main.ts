import { EditorView } from "@codemirror/view";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ask, message, open, save } from "@tauri-apps/plugin-dialog";

import * as backend from "./backend";
import {
  type EditorMode,
  createEditorState,
  setDocumentContext,
  setEditorMode,
  setSyntaxSettings,
} from "./editor";
import type { DocumentContext } from "./live-preview";
import { renderMath } from "./math";
import { loadSettings, saveSettings } from "./settings";
import { insertTable } from "./table-widget";
import type { Heading, LineEnding } from "./backend";

const MD_FILTER = [{ name: "Markdown", extensions: ["md", "markdown", "txt"] }];

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;

const els = {
  workspace: $("workspace"),
  outline: $("outline"),
  editor: $("editor"),
  preview: $("preview"),
  message: $("status-message"),
  count: $("status-count"),
  eol: $("status-eol"),
  mode: $("status-mode"),
};

/** 目前文件的狀態。`savedText` 用來判斷是否有未儲存的修改。 */
const doc = {
  path: null as string | null,
  lineEnding: "lf" as LineEnding,
  bom: false,
  savedText: "",
};

const appWindow = getCurrentWindow();

let mode: EditorMode = "live";
const settings = loadSettings();

const view = new EditorView({
  parent: els.editor,
  state: createState(""),
});

function editorContext(): DocumentContext {
  return {
    path: doc.path,
    toAssetUrl: convertFileSrc,
    openExternal: (url) =>
      void openUrl(url).catch((err) =>
        message(String(err), { title: "無法開啟連結", kind: "error" }),
      ),
  };
}

function createState(text: string) {
  return createEditorState({
    text,
    mode,
    context: editorContext(),
    syntax: settings.syntax,
    onChange: onTextChanged,
    appKeymap: [
      { key: "Mod-s", run: () => (void saveFile(), true) },
      { key: "Mod-Shift-s", run: () => (void saveFileAs(), true) },
      { key: "Mod-o", run: () => (void openFile(), true) },
      { key: "Mod-n", run: () => (void newFile(), true) },
      { key: "Mod-/", run: () => (toggleMode(), true) },
      { key: "Mod-Shift-l", run: () => (togglePane("outline"), true) },
      { key: "Mod-Shift-p", run: () => (togglePane("preview"), true) },
    ],
  });
}

function toggleMode() {
  mode = mode === "live" ? "source" : "live";
  setEditorMode(view, mode);
  els.mode.textContent = mode === "live" ? "即時渲染" : "原始碼";
}

const currentText = () => view.state.doc.toString();
const isDirty = () => currentText() !== doc.savedText;

function fileName(path: string | null): string {
  return path ? path.split(/[\\/]/).pop()! : "未命名";
}

function updateTitle() {
  const title = `${isDirty() ? "● " : ""}${fileName(doc.path)} — Marklight`;
  document.title = title;
  void appWindow.setTitle(title);
}

function setStatus(text: string) {
  els.message.textContent = text;
}

// ---- 預覽、大綱、字數 ----------------------------------------------------

let analyzeTimer: number | undefined;
let analyzeSeq = 0;

function onTextChanged() {
  updateTitle();
  window.clearTimeout(analyzeTimer);
  analyzeTimer = window.setTimeout(refreshAnalysis, 150);
}

async function refreshAnalysis() {
  const seq = ++analyzeSeq;
  const result = await backend.analyze(currentText(), settings.syntax);
  if (seq !== analyzeSeq) return; // 已有更新的請求，丟棄舊結果

  // HTML 由 Rust 核心產生，原始 HTML 與危險連結已在核心跳脫。
  els.preview.innerHTML = result.html;
  for (const el of els.preview.querySelectorAll<HTMLElement>("[data-math-style]")) {
    el.innerHTML = renderMath(
      (el.textContent ?? "").trim(),
      el.dataset.mathStyle === "display",
    );
  }
  renderOutline(result.outline);
  const { words, characters, lines } = result.wordCount;
  els.count.textContent = `${words} 字詞 · ${characters} 字元 · ${lines} 行`;
  els.eol.textContent = doc.lineEnding.toUpperCase() + (doc.bom ? " · BOM" : "");
}

function renderOutline(headings: Heading[]) {
  els.outline.replaceChildren(
    ...headings.map((h) => {
      const item = document.createElement("button");
      item.className = `outline-item level-${h.level}`;
      item.textContent = h.text || "（空白標題）";
      item.addEventListener("click", () => goToLine(h.line));
      return item;
    }),
  );
}

function goToLine(lineNumber: number) {
  const line = view.state.doc.line(
    Math.min(Math.max(lineNumber, 1), view.state.doc.lines),
  );
  view.dispatch({
    selection: { anchor: line.from },
    effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: 24 }),
  });
  view.focus();
}

function togglePane(pane: "preview" | "outline") {
  els.workspace.classList.toggle(`hide-${pane}`);
}

// ---- 檔案操作 ------------------------------------------------------------

/** 有未儲存的修改時先詢問；回傳 false 表示使用者取消。 */
async function confirmDiscard(): Promise<boolean> {
  if (!isDirty()) return true;
  return ask(`「${fileName(doc.path)}」有尚未儲存的修改，確定要放棄嗎？`, {
    title: "Marklight",
    kind: "warning",
    okLabel: "放棄修改",
    cancelLabel: "取消",
  });
}

function loadIntoEditor(
  text: string,
  path: string | null,
  lineEnding: LineEnding,
  bom: boolean,
) {
  Object.assign(doc, { path, lineEnding, bom, savedText: text });
  view.setState(createState(text));
  updateTitle();
  void refreshAnalysis();
  view.focus();
}

async function newFile() {
  if (!(await confirmDiscard())) return;
  loadIntoEditor("", null, "lf", false);
  setStatus("");
}

async function openPath(path: string) {
  try {
    const opened = await backend.openDocument(path);
    loadIntoEditor(opened.text, opened.path, opened.lineEnding, opened.bom);
    setStatus("");
  } catch (err) {
    await message(String(err), { title: "無法開啟檔案", kind: "error" });
  }
}

async function openFile() {
  if (!(await confirmDiscard())) return;
  const path = await open({ multiple: false, filters: MD_FILTER });
  if (typeof path === "string") await openPath(path);
}

async function writeTo(path: string): Promise<boolean> {
  const text = currentText();
  try {
    await backend.saveDocument(path, {
      text,
      lineEnding: doc.lineEnding,
      bom: doc.bom,
    });
  } catch (err) {
    await message(String(err), { title: "無法儲存檔案", kind: "error" });
    return false;
  }
  if (doc.path !== path) {
    doc.path = path;
    setDocumentContext(view, editorContext());
  }
  doc.savedText = text;
  updateTitle();
  setStatus(`已儲存 ${new Date().toLocaleTimeString()}`);
  return true;
}

async function saveFileAs(): Promise<boolean> {
  const path = await save({
    filters: MD_FILTER,
    defaultPath: doc.path ?? "未命名.md",
  });
  return path ? writeTo(path) : false;
}

async function saveFile(): Promise<boolean> {
  return doc.path ? writeTo(doc.path) : saveFileAs();
}

// ---- 偏好設定 ------------------------------------------------------------

const settingsDialog = $<HTMLDialogElement>("settings");
const syntaxBoxes = settingsDialog.querySelectorAll<HTMLInputElement>(
  "input[data-syntax]",
);

function openSettings() {
  for (const box of syntaxBoxes) {
    box.checked = settings.syntax[box.dataset.syntax as keyof typeof settings.syntax];
  }
  settingsDialog.showModal();
}

settingsDialog.addEventListener("change", (event) => {
  const box = event.target as HTMLInputElement;
  const key = box.dataset.syntax as keyof typeof settings.syntax | undefined;
  if (!key) return;
  settings.syntax[key] = box.checked;
  saveSettings(settings);
  setSyntaxSettings(view, settings.syntax);
  void refreshAnalysis();
});

settingsDialog.addEventListener("close", () => view.focus());

// ---- 事件繫結 ------------------------------------------------------------

const actions: Record<string, () => unknown> = {
  new: newFile,
  open: openFile,
  save: saveFile,
  saveAs: saveFileAs,
  togglePreview: () => togglePane("preview"),
  toggleMode,
  toggleOutline: () => togglePane("outline"),
  insertTable: () => {
    if (mode !== "live") toggleMode();
    insertTable(view);
  },
  settings: openSettings,
};

document.getElementById("toolbar")!.addEventListener("click", (event) => {
  const action = (event.target as HTMLElement).closest("button")?.dataset.action;
  if (action) void actions[action]?.();
});

void appWindow.onCloseRequested(async (event) => {
  if (!(await confirmDiscard())) event.preventDefault();
});

updateTitle();
void refreshAnalysis();
void backend.startupFile().then((path) => {
  if (path) void openPath(path);
});
view.focus();
