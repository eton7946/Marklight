import { redo, selectAll, undo } from "@codemirror/commands";
import { openSearchPanel } from "@codemirror/search";
import { EditorView, type KeyBinding } from "@codemirror/view";
import { convertFileSrc } from "@tauri-apps/api/core";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { openUrl } from "@tauri-apps/plugin-opener";
import { ask, message, open, save } from "@tauri-apps/plugin-dialog";

import * as backend from "./backend";
import {
  type EditorMode,
  createEditorState,
  setDocumentContext,
  setEditorMode,
  setKeys,
  setSyntaxSettings,
  setViewModes,
} from "./editor";
import { selectedText, writeTextLater } from "./copy";
import {
  clipboardHtml,
  embedLocalImages,
  exportTitle,
  htmlDocument,
  ImageTooLargeError,
  prepareExportBody,
  renderPng,
  stagePrint,
} from "./export";
import { FileTree, baseName, isWithin, rebasePath } from "./file-tree";
import type { EditorState } from "@codemirror/state";
import { formatCommands, inlineMarks, setHeading } from "./format";
import { insertImages } from "./images";
import { type MenuItem, showContextMenu } from "./menu";
import { htmlToMarkdown, pastesAsPlainText } from "./paste";
import type { FloatingContent } from "./floating-tools";
import { type ActiveFormats, type InlineKind, activeFormats } from "./format-state";
import type { IconName } from "./icons";
import { effectiveKeys, findConflict, formatKey, keyFromEvent, withKey } from "./keys";
import {
  classifyLink,
  dirname,
  isDocumentPath,
  isImagePath,
  joinPath,
  relativePath,
  resolveLocalPath,
} from "./paths";
import { type DocumentContext, linkTargetAt } from "./live-preview";
import { renderMath, replaceMathElements } from "./math";
import { addRecent, describeRecent, removeRecent } from "./recent";
import { clampTocDepth } from "./editor-options";
import { SETTINGS_KEY, loadSettings, saveSettings } from "./settings";
import {
  cacheTheme,
  cachedTheme,
  customThemeId,
  customThemeName,
  isBuiltinTheme,
  themeBase,
} from "./themes";
import { SearchPanel } from "./search-panel";
import { activeCell, formatCell, insertTable } from "./table-widget";
import { type Tool, type ToolGroup, type Toolbar, createToolGroup, createToolbar } from "./toolbar";
import { countWords, readingMinutes } from "./word-count";
import { stepZoom, zoomLabel } from "./zoom";
import type { Heading, LineEnding } from "./backend";

/** 可以透過 Pandoc 匯出的格式。 */
const PANDOC_FORMATS: { format: backend.PandocFormat; label: string; extension: string }[] = [
  { format: "docx", label: "Word（.docx）", extension: "docx" },
  { format: "odt", label: "OpenDocument（.odt）", extension: "odt" },
  { format: "rtf", label: "RTF", extension: "rtf" },
  { format: "epub", label: "EPUB", extension: "epub" },
  { format: "latex", label: "LaTeX（.tex）", extension: "tex" },
];


const MD_FILTER = [{ name: "Markdown", extensions: ["md", "markdown", "txt"] }];

const $ = <T extends HTMLElement>(id: string) =>
  document.getElementById(id) as T;

const els = {
  workspace: $("workspace"),
  sidebar: $("sidebar"),
  files: $("files"),
  outline: $("outline"),
  editor: $("editor"),
  preview: $("preview"),
  message: $("status-message"),
  count: $("status-count"),
  selection: $("status-selection"),
  zoom: $("status-zoom"),
  search: $("search"),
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

/** 編輯器每載入一份文件就加一。非同步的動作做完後，用它判斷眼前是不是還是同一份。 */
let documentId = 0;

const appWindow = getCurrentWindow();

let mode: EditorMode = "live";
/** 上方的工具列。編輯器比它先建立，所以在那之前是 null。 */
let toolbar: Toolbar | null = null;
/** 快捷鍵改過幾次。浮出的按鈕用它判斷提示文字要不要重建。 */
let toolVersion = 0;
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
    openFile: (path) => void openWithConfirm(path),
    renderForClipboard: async (markdown) =>
      clipboardHtml((await backend.analyze(markdown, settings.syntax)).html),
    savePastedImage: async (file, name) => {
      const dir = await imageFolder();
      if (!dir) return null;
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        return imageReference(await backend.saveImage(dir, name, bytes));
      } catch (err) {
        await message(String(err), { title: "無法儲存圖片", kind: "error" });
        return null;
      }
    },
  };
}

function createState(text: string) {
  return createEditorState({
    text,
    mode,
    context: editorContext(),
    syntax: settings.syntax,
    view: viewModes(),
    onChange: onTextChanged,
    onSelectionChange: () => {
      showSelectionCount();
      toolbar?.update();
    },
    keys: keyBindings(),
  });
}

// ---- 指令與快捷鍵 --------------------------------------------------------

interface AppCommand {
  id: string;
  label: string;
  defaultKey: string;
  run: KeyBinding["run"];
}

/** 所有可以自訂快捷鍵的指令。函式宣告會提升，所以可以在定義之前引用。 */
function appCommands(): AppCommand[] {
  const act = (fn: () => unknown) => () => (void fn(), true);
  return [
    { id: "new", label: "新增文件", defaultKey: "Mod-n", run: act(newFile) },
    { id: "newWindow", label: "新增視窗", defaultKey: "Mod-Shift-n", run: act(() => openNewWindow()) },
    { id: "open", label: "開啟檔案", defaultKey: "Mod-o", run: act(openFile) },
    { id: "openFolder", label: "開啟資料夾", defaultKey: "Mod-Shift-o", run: act(openFolder) },
    { id: "save", label: "儲存", defaultKey: "Mod-s", run: act(saveFile) },
    { id: "saveAs", label: "另存新檔", defaultKey: "Mod-Shift-s", run: act(saveFileAs) },
    { id: "toggleMode", label: "切換原始碼模式", defaultKey: "Mod-/", run: act(toggleMode) },
    { id: "toggleSidebar", label: "顯示或隱藏側欄", defaultKey: "Mod-Shift-l", run: act(() => togglePane("sidebar")) },
    { id: "togglePreview", label: "顯示或隱藏預覽", defaultKey: "Mod-Shift-p", run: act(() => togglePane("preview")) },
    { id: "focusMode", label: "專注模式", defaultKey: "F8", run: act(() => toggleView("focusMode")) },
    { id: "typewriterMode", label: "打字機模式", defaultKey: "F9", run: act(() => toggleView("typewriterMode")) },
    { id: "searchFiles", label: "在資料夾中搜尋", defaultKey: "Mod-Shift-f", run: act(focusSearch) },
    { id: "toggleToolbar", label: "收合或展開工具列", defaultKey: "Mod-F1", run: act(() => setToolbarOpen(!settings.toolbarOpen)) },
    { id: "zoomIn", label: "放大", defaultKey: "Mod-Shift-=", run: act(() => setZoom(stepZoom(settings.zoom, 1))) },
    { id: "zoomOut", label: "縮小", defaultKey: "Mod-Shift--", run: act(() => setZoom(stepZoom(settings.zoom, -1))) },
    { id: "zoomReset", label: "實際大小", defaultKey: "Mod-Shift-9", run: act(() => setZoom(1)) },
    { id: "exportHtml", label: "匯出 HTML", defaultKey: "", run: act(exportHtml) },
    { id: "exportPdf", label: "匯出 PDF", defaultKey: "", run: act(exportPdf) },
    { id: "exportImage", label: "匯出圖片（PNG）", defaultKey: "", run: act(exportImage) },
    ...PANDOC_FORMATS.map(({ format, label }) => ({
      id: `export-${format}`,
      label: `匯出 ${label}`,
      defaultKey: "",
      run: act(() => exportWithPandoc(format)),
    })),
    { id: "copyHtmlSource", label: "複製成 HTML 原始碼", defaultKey: "", run: act(copyHtmlSource) },
    ...formatCommands,
  ];
}

const isMac = /Mac|iPhone|iPad/.test(navigator.platform);

/** 依目前的設定組出按鍵對應；沒有設定按鍵的指令不綁定。 */
function keyBindings(): KeyBinding[] {
  const commands = appCommands();
  const keys = effectiveKeys(commands, settings.keys);
  return commands
    .filter((c) => keys.get(c.id))
    .map((c) => ({ key: keys.get(c.id)!, run: c.run }));
}

/** 快捷鍵改變後：換上新的按鍵，工具列上的提示也要跟著更新。 */
function applyKeys() {
  setKeys(view, keyBindings());
  toolVersion++;
  toolbar?.render();
}

// 焦點不在編輯區（例如剛在檔案樹點了東西）時，存檔、開檔這些應用程式層級的快捷鍵
// 仍然要有作用。格式指令不算：那是對編輯區的選取範圍下的。
document.addEventListener("keydown", (event) => {
  const target = event.target as HTMLElement;
  if (
    event.defaultPrevented ||
    target.closest(".cm-editor, dialog, input, textarea, select, [contenteditable=true]")
  ) {
    return;
  }
  const key = keyFromEvent(event, isMac);
  if (!key) return;
  const formatIds = new Set(formatCommands.map((c) => c.id));
  const commands = appCommands();
  const keys = effectiveKeys(commands, settings.keys);
  const command = commands.find((c) => !formatIds.has(c.id) && keys.get(c.id) === key);
  if (command?.run?.(view)) event.preventDefault();
});

function viewModes() {
  return {
    focus: settings.focusMode,
    typewriter: settings.typewriterMode,
    smartPunctuation: settings.smartPunctuation,
    codeLineNumbers: settings.codeLineNumbers,
    tocDepth: settings.tocDepth,
    floating: settings.floatingTools ? { selectionBar, blankLine: blankLineButton } : null,
  };
}

function toggleView(key: "focusMode" | "typewriterMode") {
  settings[key] = !settings[key];
  saveSettings(settings);
  setViewModes(view, viewModes());
  toolbar?.update();
}

function toggleMode() {
  mode = mode === "live" ? "source" : "live";
  setEditorMode(view, mode);
  els.mode.textContent = mode === "live" ? "即時渲染" : "原始碼";
  toolbar?.update();
}

const currentText = () => view.state.doc.toString();
const isDirty = () => currentText() !== doc.savedText;

function fileName(path: string | null): string {
  return path ? path.split(/[\\/]/).pop()! : "未命名";
}

/** 上次回報給後端的文件路徑；undefined 代表還沒回報過。 */
let reportedPath: string | null | undefined;

function updateTitle() {
  const title = `${isDirty() ? "● " : ""}${fileName(doc.path)} — Marklight`;
  document.title = title;
  void appWindow.setTitle(title);
  // 讓其他視窗知道這份文件已經開在這裡
  if (doc.path !== reportedPath) {
    reportedPath = doc.path;
    void backend.setWindowDocument(doc.path).catch(() => {});
  }
}

/** 開一個新視窗；`path` 是要在裡面開啟的文件，沒給就是空白文件。 */
async function openNewWindow(path: string | null = null) {
  try {
    await backend.newWindow(path);
  } catch (err) {
    await message(String(err), { title: "無法開啟新視窗", kind: "error" });
  }
}

/** 這份文件如果已經開在別的視窗，就切過去（回傳 true），不在這裡再開一次。 */
async function switchToWindowShowing(path: string): Promise<boolean> {
  try {
    return await backend.focusDocument(path);
  } catch {
    return false;
  }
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
  scheduleSafetyNet();
}

// ---- 自動儲存與當機復原 --------------------------------------------------

const SAFETY_DELAY = 2000;
let safetyTimer: number | undefined;

/** 停止輸入一小段時間後：有開自動儲存就存檔；沒開或沒存成，就把未儲存的內容寫成草稿。 */
function scheduleSafetyNet() {
  window.clearTimeout(safetyTimer);
  safetyTimer = window.setTimeout(() => void runSafetyNet(), SAFETY_DELAY);
}

async function runSafetyNet() {
  if (!isDirty()) {
    await dropDraft();
    return;
  }
  if (settings.autoSave && doc.path) {
    const id = documentId;
    if (await writeTo(doc.path, { quiet: true })) {
      setStatus(`已自動儲存 ${new Date().toLocaleTimeString()}`);
      return;
    }
    // 等待期間換了文件：前一份的修改是使用者選擇放棄的，不必留草稿
    if (id !== documentId || !isDirty()) return;
  }
  try {
    await backend.writeDraft({
      path: doc.path,
      text: currentText(),
      lineEnding: doc.lineEnding,
      bom: doc.bom,
      savedAt: Date.now(),
    });
  } catch {
    // 草稿是額外的保險，寫不了不該打斷編輯
  }
}

/** 內容已存檔或已放棄時，草稿就不需要了。 */
async function dropDraft() {
  window.clearTimeout(safetyTimer);
  try {
    await backend.clearDraft();
  } catch {
    // 同上
  }
}

/** 啟動時檢查上次有沒有留下草稿；使用者同意就復原。回傳是否已復原。 */
async function offerRecovery(): Promise<boolean> {
  let draft: backend.Draft | null = null;
  try {
    draft = await backend.readDraft();
  } catch {
    return false;
  }
  if (!draft) return false;

  const when = draft.savedAt ? new Date(draft.savedAt).toLocaleString() : "上次";
  const restore = await ask(
    `「${fileName(draft.path)}」有尚未儲存的修改（${when}），可能是上次沒有正常關閉。要復原嗎？`,
    { title: "復原未儲存的內容", kind: "warning", okLabel: "復原", cancelLabel: "捨棄" },
  );
  if (!restore) {
    await dropDraft();
    return false;
  }
  // 以磁碟上的版本當「已儲存」的基準，復原的內容才會顯示成未儲存
  let onDisk = "";
  if (draft.path) {
    try {
      onDisk = (await backend.openDocument(draft.path)).text;
    } catch {
      // 原檔已經不在：復原的內容仍保留原路徑，存檔時會重新建立
    }
  }
  loadIntoEditor(draft.text, draft.path, draft.lineEnding, draft.bom);
  doc.savedText = onDisk;
  updateTitle();
  setStatus("已復原未儲存的內容");
  return true;
}

async function refreshAnalysis() {
  const seq = ++analyzeSeq;
  const previewVisible = !els.workspace.classList.contains("hide-preview");
  const result = await backend.analyze(currentText(), settings.syntax, previewVisible);
  if (seq !== analyzeSeq) return; // 已有更新的請求，丟棄舊結果

  // HTML 由 Rust 核心產生並已消毒。放進頁面前再拿掉 id 與 name：
  // 標題的錨點（例如「# settings」）可能和介面元素的 id 相同而互相干擾。
  const holder = document.createElement("template");
  holder.innerHTML = result.html;
  for (const el of holder.content.querySelectorAll("[id], [name]")) {
    el.removeAttribute("id");
    el.removeAttribute("name");
  }
  replaceMathElements(holder.content, renderMath);
  els.preview.replaceChildren(holder.content);
  renderOutline(result.outline);
  const { words, characters, lines } = result.wordCount;
  const minutes = readingMinutes(words);
  els.count.textContent =
    `${words} 字詞 · ${characters} 字元 · ${lines} 行` +
    (minutes > 0 ? ` · 約 ${minutes} 分鐘` : "");
  els.eol.textContent = doc.lineEnding.toUpperCase() + (doc.bom ? " · BOM" : "");
}

/** 有選取文字時，在狀態列顯示選到的字數。 */
function showSelectionCount() {
  const { state } = view;
  let text = "";
  for (const range of state.selection.ranges) {
    if (!range.empty) text += state.sliceDoc(range.from, range.to) + "\n";
  }
  if (text === "") {
    els.selection.textContent = "";
    return;
  }
  const { words, characters } = countWords(text);
  els.selection.textContent = `已選取 ${words} 字詞 · ${characters} 字元`;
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

function togglePane(pane: "preview" | "sidebar") {
  const hidden = els.workspace.classList.toggle(`hide-${pane}`);
  // 預覽關著的時候沒有產生 HTML，打開時補一次
  if (pane === "preview" && !hidden) void refreshAnalysis();
  toolbar?.update();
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
  documentId++;
  Object.assign(doc, { path, lineEnding, bom, savedText: text });
  view.setState(createState(text));
  toolbar?.update();
  fileTree.setActive(path);
  updateTitle();
  void refreshAnalysis();
  view.focus();
}

async function newFile() {
  if (!(await confirmDiscard())) return;
  await dropDraft();
  loadIntoEditor("", null, "lf", false);
  setStatus("");
}

async function openPath(path: string) {
  // 同一份文件開在兩個視窗，兩邊各改各的會互相蓋掉
  if (path !== doc.path && (await switchToWindowShowing(path))) return;
  try {
    const opened = await backend.openDocument(path);
    await dropDraft();
    loadIntoEditor(opened.text, opened.path, opened.lineEnding, opened.bom);
    rememberFile(opened.path);
    setStatus("");
  } catch (err) {
    // 開不了的檔案（多半是被搬走或刪掉）不必留在最近開啟的清單裡
    settings.recentFiles = removeRecent(settings.recentFiles, path);
    saveSettings(settings);
    await message(String(err), { title: "無法開啟檔案", kind: "error" });
  }
}

/** 開啟另一份文件；目前文件有未儲存的修改時先詢問。 */
async function openWithConfirm(path: string) {
  if (path === doc.path && !isDirty()) return;
  // 先看是不是開在別的視窗：是的話切過去就好，不必問要不要放棄這裡的修改
  if (path !== doc.path && (await switchToWindowShowing(path))) return;
  if (await confirmDiscard()) await openPath(path);
}

async function openFile() {
  if (!(await confirmDiscard())) return;
  const path = await open({ multiple: false, filters: MD_FILTER });
  if (typeof path !== "string") return;
  await openPath(path);
  // 還沒開資料夾時，順便把檔案所在的資料夾顯示在檔案樹
  if (fileTree.rootPath === null && doc.path === path) {
    await showFolder(dirname(path), false);
  }
}

// ---- 圖片 ----------------------------------------------------------------

/** 圖片統一放在文件旁的這個資料夾。 */
const IMAGE_FOLDER = "assets";

/** 文件還沒存檔就不知道圖片該放哪裡，先請使用者存檔。 */
async function imageFolder(): Promise<string | null> {
  if (!doc.path && !(await saveFileAs())) {
    setStatus("要先儲存文件，才能插入圖片");
    return null;
  }
  return joinPath(dirname(doc.path!), IMAGE_FOLDER);
}

/** 圖片的絕對路徑 → 寫進 Markdown 的路徑（能相對就相對）。 */
function imageReference(absolute: string): string {
  const relative = doc.path ? relativePath(dirname(doc.path), absolute) : null;
  return relative ?? absolute.replace(/\\/g, "/");
}

/** 檔案被拖進視窗：文件就開啟，圖片就插入。 */
async function handleDroppedPaths(paths: string[], at?: number) {
  const docPath = paths.find(isDocumentPath);
  if (docPath) {
    await openWithConfirm(docPath);
    return;
  }
  const images = paths.filter(isImagePath);
  if (images.length === 0) return;
  const dir = await imageFolder();
  if (!dir) return;

  const base = dirname(doc.path!);
  const references: string[] = [];
  for (const image of images) {
    // 已經在文件資料夾底下的圖片直接引用，其他的複製一份過來
    const inside = relativePath(base, image);
    if (inside !== null && !inside.startsWith("..")) {
      references.push(inside);
      continue;
    }
    try {
      references.push(imageReference(await backend.importImage(image, dir)));
    } catch (err) {
      await message(`${image}\n${err}`, { title: "無法複製圖片", kind: "error" });
    }
  }
  insertImages(view, references, at);
  view.focus();
}

void getCurrentWebview().onDragDropEvent((event) => {
  if (event.payload.type !== "drop") return;
  // 座標是實體像素，換算成 CSS 像素後找出放開的位置
  const { x, y } = event.payload.position;
  const ratio = window.devicePixelRatio || 1;
  const at = view.posAtCoords({ x: x / ratio, y: y / ratio }) ?? undefined;
  void handleDroppedPaths(event.payload.paths, at);
});

// ---- 匯出 ----------------------------------------------------------------

/** 匯出時跟著偏好設定走的選項。 */
const exportOptions = () => ({
  codeLineNumbers: settings.codeLineNumbers,
  tocDepth: settings.tocDepth,
});

const exportName = () => fileName(doc.path).replace(/\.[^.]+$/, "");

async function exportHtml() {
  const { html } = await backend.analyze(currentText(), settings.syntax);
  const body = await prepareExportBody(html, exportOptions());
  const path = await save({
    filters: [{ name: "HTML", extensions: ["html"] }],
    defaultPath: doc.path ? doc.path.replace(/\.[^.\\/]+$/, ".html") : `${exportName()}.html`,
  });
  if (!path) return;
  let missing: string[] = [];
  if (settings.exportEmbedImages) {
    missing = await embedLocalImages(
      body,
      (src) => resolveLocalPath(src, doc.path),
      backend.imageDataUri,
    );
  }
  try {
    await backend.saveDocument(path, {
      text: htmlDocument(exportTitle(body, exportName()), body.innerHTML),
      lineEnding: "lf",
      bom: false,
    });
    setStatus(
      missing.length > 0
        ? `已匯出 ${fileName(path)}，有 ${missing.length} 張圖片沒有內嵌（找不到或太大）`
        : `已匯出 ${fileName(path)}`,
    );
  } catch (err) {
    await message(String(err), { title: "無法匯出", kind: "error" });
  }
}

/** 用使用者安裝的 Pandoc 匯出。沒有安裝時說明怎麼裝，不讓使用者先選了存檔位置才發現不能用。 */
async function exportWithPandoc(format: backend.PandocFormat) {
  const { label, extension } = PANDOC_FORMATS.find((f) => f.format === format)!;
  if ((await backend.pandocVersion()) === null) {
    await message(
      "這個格式要靠 Pandoc 轉換，但電腦上找不到它。\n\n" +
        "請到 https://pandoc.org/installing.html 下載安裝，裝好後重新啟動 Marklight 再試一次。",
      { title: "需要安裝 Pandoc", kind: "info" },
    );
    return;
  }
  const path = await save({
    filters: [{ name: label, extensions: [extension] }],
    defaultPath: doc.path
      ? doc.path.replace(/\.[^.\\/]+$/, `.${extension}`)
      : `${exportName()}.${extension}`,
  });
  if (!path) return;
  setStatus(`正在匯出 ${fileName(path)}…`);
  try {
    await backend.pandocExport(currentText(), format, path, doc.path);
    setStatus(`已匯出 ${fileName(path)}`);
  } catch (err) {
    setStatus("");
    await message(String(err), { title: "無法匯出", kind: "error" });
  }
}

/** 把選取的內容（沒有選取就是整份文件）轉成 HTML，以原始碼的形式放進剪貼簿。 */
async function copyHtmlSource() {
  const markdown = selectedText(view) || currentText();
  const html = backend.analyze(markdown, settings.syntax).then((result) => clipboardHtml(result.html));
  setStatus((await writeTextLater(html)) ? "已複製 HTML 原始碼" : "無法寫入剪貼簿");
}

/** 匯出 PDF：排好版後開啟系統列印對話框，在裡面選「另存為 PDF」。 */
/** 匯出成一張長圖（PNG）。 */
async function exportImage() {
  const path = await save({
    filters: [{ name: "PNG 圖片", extensions: ["png"] }],
    defaultPath: doc.path ? doc.path.replace(/\.[^.\\/]+$/, ".png") : `${exportName()}.png`,
  });
  if (!path) return;
  setStatus("正在產生圖片…");
  try {
    const { html } = await backend.analyze(currentText(), settings.syntax);
    const body = await prepareExportBody(html, exportOptions());
    // 圖片一律內嵌：畫進圖片的內容不能再去讀別的檔案
    const missing = await embedLocalImages(
      body,
      (src) => resolveLocalPath(src, doc.path),
      backend.imageDataUri,
    );
    const blob = await renderPng(body);
    await backend.writeBinary(path, new Uint8Array(await blob.arrayBuffer()));
    setStatus(
      missing.length > 0
        ? `已匯出 ${fileName(path)}，有 ${missing.length} 張圖片沒有畫進去（找不到或太大）`
        : `已匯出 ${fileName(path)}`,
    );
  } catch (err) {
    setStatus("");
    const reason =
      err instanceof ImageTooLargeError
        ? "文件太長，沒辦法畫成一張圖片。可以改用「匯出 PDF」。"
        : `沒辦法產生圖片：${err instanceof Error ? err.message : String(err)}`;
    await message(reason, { title: "無法匯出", kind: "error" });
  }
}

async function exportPdf() {
  const { html } = await backend.analyze(currentText(), settings.syntax);
  const body = await prepareExportBody(html, {
    ...exportOptions(),
    // 本機圖片的相對路徑要換成 WebView 載得到的網址
    mapImageSrc: (src) => {
      const local = resolveLocalPath(src, doc.path);
      return local ? convertFileSrc(local) : src;
    },
  });
  await stagePrint(body);
  try {
    await backend.printWindow();
  } catch (err) {
    await message(String(err), { title: "無法列印", kind: "error" });
  }
}

// ---- 側欄：檔案樹與大綱 --------------------------------------------------

const fileTree = new FileTree({
  container: els.files,
  listDirectory: backend.listDirectory,
  onOpen: (path) => void openWithConfirm(path),
  createFile: backend.createFile,
  createDirectory: backend.createDirectory,
  rename: backend.renamePath,
  openInNewWindow: (path) => void openNewWindow(path),
  move: backend.movePath,
  trash: backend.trashPath,
  confirmTrash: (entry) => {
    const affectsOpen = doc.path !== null && isWithin(doc.path, entry.path);
    const what = entry.isDir ? `資料夾「${entry.name}」和裡面所有的內容` : `「${entry.name}」`;
    const warning =
      affectsOpen && isDirty() ? "\n\n目前開啟的文件在裡面，尚未儲存的修改會一併消失。" : "";
    return ask(`要把${what}移到資源回收筒嗎？${warning}`, {
      title: "Marklight",
      kind: "warning",
      okLabel: "移到資源回收筒",
      cancelLabel: "取消",
    });
  },
  onRenamed: (oldPath, newPath) => {
    renameRecent(oldPath, newPath);
    // 目前開啟的文件（或它所在的資料夾）被改名：跟著換路徑，內容與未儲存狀態不變
    if (doc.path === null || !isWithin(doc.path, oldPath)) return;
    doc.path = rebasePath(doc.path, oldPath, newPath);
    setDocumentContext(view, editorContext());
    fileTree.setActive(doc.path);
    updateTitle();
    if (isDirty()) scheduleSafetyNet();
  },
  onTrashed: (path) => {
    forgetRecent(path);
    if (doc.path === null || !isWithin(doc.path, path)) return;
    // 目前開啟的文件被丟進回收筒：回到空白的新文件
    void dropDraft();
    loadIntoEditor("", null, "lf", false);
    setStatus(`已把 ${baseName(path)} 移到資源回收筒`);
  },
  onError: (text) => void message(text, { title: "檔案操作失敗", kind: "error" }),
});

// 切回視窗時重新讀取資料夾：別的程式可能新增或刪除了檔案
window.addEventListener("focus", () => {
  if (fileTree.rootPath !== null && !els.files.querySelector(".tree-input")) {
    void fileTree.refresh();
  }
});

// ---- 最近開啟 ------------------------------------------------------------

const RECENT_FILES = 10;
const RECENT_FOLDERS = 5;

function rememberFile(path: string) {
  settings.recentFiles = addRecent(settings.recentFiles, path, RECENT_FILES);
  saveSettings(settings);
}

function rememberFolder(path: string) {
  settings.recentFolders = addRecent(settings.recentFolders, path, RECENT_FOLDERS);
  saveSettings(settings);
}

function forgetRecent(path: string) {
  settings.recentFiles = settings.recentFiles.filter((item) => !isWithin(item, path));
  settings.recentFolders = settings.recentFolders.filter((item) => !isWithin(item, path));
  saveSettings(settings);
}

function renameRecent(oldPath: string, newPath: string) {
  settings.recentFiles = settings.recentFiles.map((item) => rebasePath(item, oldPath, newPath));
  settings.recentFolders = settings.recentFolders.map((item) => rebasePath(item, oldPath, newPath));
  saveSettings(settings);
}

/** 工具列「最近開啟」展開的清單。 */
function recentItems(): MenuItem[] {
  const section = (title: string, paths: string[], open: (path: string) => void): MenuItem[] =>
    paths.length === 0
      ? []
      : [
          { heading: true, label: title },
          ...paths.map((path): MenuItem => {
            const { name, location } = describeRecent(path);
            return {
              id: "recent",
              label: name,
              detail: location,
              run: () => open(path),
              action: {
                label: "×",
                title: "從清單移除",
                run: () => {
                  settings.recentFiles = removeRecent(settings.recentFiles, path);
                  settings.recentFolders = removeRecent(settings.recentFolders, path);
                  saveSettings(settings);
                },
              },
            };
          }),
        ];
  if (settings.recentFiles.length + settings.recentFolders.length === 0) {
    return [{ label: "還沒有開過檔案或資料夾", disabled: true }];
  }
  return [
    ...section("最近開啟的檔案", settings.recentFiles, (path) => void openWithConfirm(path)),
    ...section("最近開啟的資料夾", settings.recentFolders, (path) => void openRecentFolder(path)),
  ];
}

async function openRecentFolder(path: string) {
  if (await showFolder(path)) return;
  // 資料夾已經不在了：從清單拿掉並告知
  forgetRecent(path);
  await fileTree.setRoot(null);
  await message(`找不到資料夾：\n${path}`, { title: "無法開啟", kind: "error" });
}


type SidebarTab = "files" | "outline" | "search";

function showTab(tab: SidebarTab) {
  els.sidebar.dataset.tab = tab;
  for (const button of els.sidebar.querySelectorAll<HTMLElement>("[role=tab]")) {
    button.setAttribute("aria-selected", String(button.dataset.tab === tab));
  }
}

// ---- 跨檔案搜尋 ----------------------------------------------------------

const searchPanel = new SearchPanel({
  container: els.search,
  getRoot: () => fileTree.rootPath,
  search: backend.searchDirectory,
  onOpen: (path, match) => void openAt(path, match.line, match.column, match.length),
  onReplaceAll: replaceInFolder,
});

/**
 * 跨檔案取代。檔案會直接改寫、沒辦法復原，所以先試算會改到多少地方，問過才動手。
 */
async function replaceInFolder(
  query: string,
  replacement: string,
  options: backend.SearchOptions,
) {
  const root = fileTree.rootPath;
  if (root === null) return;
  // 取代讀的是磁碟上的內容；開著的文件有沒存的修改時，兩邊會對不上
  // （不管它在不在這個資料夾裡都擋：判斷錯了的代價是改掉使用者沒存的內容）
  if (doc.path !== null && isDirty()) {
    await message("目前的文件有尚未儲存的修改。請先儲存，再進行取代。", {
      title: "全部取代",
      kind: "info",
    });
    return;
  }
  try {
    const preview = await backend.replaceDirectory(root, query, replacement, options, true);
    if (preview.replacements === 0) {
      setStatus("找不到可以取代的內容");
      return;
    }
    const to = replacement === "" ? "刪除" : `換成「${replacement}」`;
    const ok = await ask(
      `要把 ${preview.files.length} 個檔案裡的 ${preview.replacements} 處「${query}」${to}嗎？\n\n` +
        "檔案會直接改寫，這個動作無法復原。",
      { title: "全部取代", kind: "warning", okLabel: "全部取代", cancelLabel: "取消" },
    );
    if (!ok) return;
    const done = await backend.replaceDirectory(root, query, replacement, options, false);
    // 開著的文件被改到了：重新讀進來（前面確認過它沒有未儲存的修改）
    if (doc.path !== null && done.files.includes(doc.path) && !isDirty()) {
      await openPath(doc.path);
    }
    setStatus(`已取代 ${done.files.length} 個檔案裡的 ${done.replacements} 處`);
    if (done.failed.length > 0) {
      await message(`有 ${done.failed.length} 個檔案無法寫入，維持原狀：\n\n${done.failed.join("\n")}`, {
        title: "全部取代",
        kind: "warning",
      });
    }
  } catch (err) {
    await message(String(err), { title: "無法取代", kind: "error" });
  }
}

function focusSearch() {
  els.workspace.classList.remove("hide-sidebar");
  showTab("search");
  searchPanel.focus();
}

/** 開啟檔案並選取指定的位置（搜尋結果用）。行號從 1 起算，欄位是該行內的字串索引。 */
async function openAt(path: string, line: number, column: number, length: number) {
  // 已經開著的檔案不重新載入：有未儲存的修改時，重載會把它們丟掉
  if (doc.path !== path) {
    if (!(await confirmDiscard())) return;
    await openPath(path);
    if (doc.path !== path) return; // 開啟失敗
  }
  const { doc: text } = view.state;
  const target = text.line(Math.min(Math.max(line, 1), text.lines));
  const from = Math.min(target.from + column, target.to);
  const to = Math.min(from + length, target.to);
  view.dispatch({
    selection: { anchor: from, head: to },
    effects: EditorView.scrollIntoView(from, { y: "center" }),
  });
  view.focus();
}

// ---- 縮放 ----------------------------------------------------------------

/** 用 WebView 原生的縮放，整個介面（含選單與側欄）一起放大縮小。 */
function setZoom(zoom: number) {
  settings.zoom = zoom;
  saveSettings(settings);
  els.zoom.textContent = zoom === 1 ? "" : zoomLabel(zoom);
  void getCurrentWebview()
    .setZoom(zoom)
    .catch((err) => setStatus(`無法縮放：${err}`));
}

async function showFolder(path: string, remember = true) {
  const ok = await fileTree.setRoot(path);
  searchPanel.refresh();
  fileTree.setActive(doc.path);
  if (ok && remember) {
    settings.folder = path;
    rememberFolder(path);
  }
  showTab("files");
  els.workspace.classList.remove("hide-sidebar");
  return ok;
}

async function openFolder() {
  const path = await open({ directory: true, multiple: false });
  if (typeof path === "string") await showFolder(path);
}

els.sidebar.querySelector(".tabs")!.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLElement>("button");
  if (button?.dataset.tab) {
    showTab(button.dataset.tab as SidebarTab);
    if (button.dataset.tab === "search") searchPanel.focus();
  }
  else if (button?.dataset.action === "refreshFiles") void fileTree.refresh();
});

/**
 * 把目前的內容寫到 `path`。寫檔期間使用者可以繼續操作，所以寫完後要先確認
 * 眼前還是同一份文件、同一個路徑，才更新文件的狀態。
 * 回傳 true 代表目前的文件已經存好。
 */
async function writeTo(path: string, options: { quiet?: boolean } = {}): Promise<boolean> {
  const id = documentId;
  const startPath = doc.path;
  const text = currentText();
  try {
    await backend.saveDocument(path, {
      text,
      lineEnding: doc.lineEnding,
      bom: doc.bom,
    });
  } catch (err) {
    // 自動儲存失敗只在狀態列提示，不跳對話框打斷輸入
    if (!options.quiet) await message(String(err), { title: "無法儲存檔案", kind: "error" });
    else if (id === documentId) setStatus(`自動儲存失敗：${err}`);
    return false;
  }
  // 已經換成別的文件：剛才存的是前一份，不能把它的路徑和內容記到現在這份上，
  // 否則下次存檔會用新文件的內容蓋掉前一份的檔案
  if (id !== documentId) return false;
  // 同一份文件，但等待期間改了名或另存到別處：剛才寫的是舊路徑，新路徑還沒有這些內容
  if (path === startPath && doc.path !== startPath) return false;
  if (doc.path !== path) {
    doc.path = path;
    rememberFile(path);
    setDocumentContext(view, editorContext());
    // 另存新檔可能在檔案樹裡多出一個檔案
    void fileTree.refresh().then(() => fileTree.setActive(path));
  }
  doc.savedText = text;
  updateTitle();
  setStatus(`已儲存 ${new Date().toLocaleTimeString()}`);
  // 存檔期間若又有新的輸入，草稿留著，由下一輪處理
  if (!isDirty()) await dropDraft();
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

const themeSelect = $<HTMLSelectElement>("setting-theme");
const cssInput = $<HTMLTextAreaElement>("setting-css");
const customThemes = $("setting-custom-themes");
// 順序：內建樣式 → 自訂主題 → 使用者的自訂 CSS，後面的蓋過前面的
const themeStyle = document.createElement("style");
themeStyle.id = "theme-css";
const userStyle = document.createElement("style");
userStyle.id = "user-css";
document.head.append(themeStyle, userStyle);

/** 目前套用的自訂主題內容；用內建主題、或自訂主題讀不到時是 null。 */
let customThemeCss: string | null = null;

function applyAppearance() {
  const root = document.documentElement;
  const custom = customThemeName(settings.theme);
  const base = custom !== null && customThemeCss !== null ? themeBase(customThemeCss) : null;
  // 自訂主題讀不到時退回跟隨系統
  const builtin = base ?? (isBuiltinTheme(settings.theme) ? settings.theme : "system");
  if (builtin === "system") delete root.dataset.theme;
  else root.dataset.theme = builtin;
  themeStyle.textContent = base === null ? "" : customThemeCss!;
  userStyle.textContent = settings.customCss;
}

/** 依設定載入自訂主題並套用。讀不到時顯示原因、外觀退回內建配色。 */
async function loadTheme() {
  const name = customThemeName(settings.theme);
  if (name === null) {
    customThemeCss = null;
    cacheTheme(null);
  } else {
    // 先用上次的內容，畫面不會先閃一下內建配色
    customThemeCss = cachedTheme(name);
    applyAppearance();
    let css: string | null = null;
    let failure: unknown;
    try {
      css = await backend.readTheme(name);
    } catch (err) {
      failure = err;
    }
    // 等待的期間使用者又換了主題：這次的結果不要了
    if (customThemeName(settings.theme) !== name) return;
    customThemeCss = css;
    cacheTheme(css === null ? null : name, css ?? "");
    if (css === null) setStatus(`無法載入主題「${name}」：${failure}`);
  }
  applyAppearance();
  // 圖表的配色跟著主題，請編輯器重畫
  view.dispatch({ selection: view.state.selection });
}

/** 重新列出主題資料夾裡的主題，放進下拉選單。 */
async function refreshThemeList() {
  let names: string[] = [];
  try {
    names = await backend.listThemes();
  } catch {
    // 列不出來就當作沒有自訂主題
  }
  const current = customThemeName(settings.theme);
  const options = names.map((name) => new Option(name, customThemeId(name)));
  // 設定裡選的主題檔不見了：仍然列出來，使用者才看得出原因
  if (current !== null && !names.includes(current)) {
    options.push(new Option(`${current}（找不到檔案）`, customThemeId(current)));
  }
  customThemes.replaceChildren(...options);
  customThemes.hidden = options.length === 0;
  themeSelect.value = settings.theme;
}

$("setting-open-themes").addEventListener("click", async () => {
  try {
    await backend.openThemesDir();
    await refreshThemeList();
  } catch (err) {
    await message(String(err), { title: "無法開啟主題資料夾", kind: "error" });
  }
});
$("setting-reload-themes").addEventListener("click", async () => {
  await refreshThemeList();
  // 目前用的主題檔可能剛被改過
  await loadTheme();
});

const autoSaveBox = $<HTMLInputElement>("setting-autosave");
const floatingBox = $<HTMLInputElement>("setting-floating-tools");
const smartBox = $<HTMLInputElement>("setting-smart-punctuation");
const lineNumberBox = $<HTMLInputElement>("setting-line-numbers");
const tocDepthSelect = $<HTMLSelectElement>("setting-toc-depth");
const embedBox = $<HTMLInputElement>("setting-embed-images");
const keyList = $("setting-keys");
/** 正在等使用者按下新按鍵的指令代號。 */
let capturing: string | null = null;

function renderKeyList(notice?: { id: string; text: string }) {
  const commands = appCommands();
  const keys = effectiveKeys(commands, settings.keys);
  keyList.replaceChildren(
    ...commands.map((command) => {
      const row = document.createElement("div");
      row.className = "key-row";
      row.dataset.id = command.id;

      const label = document.createElement("span");
      label.textContent = command.label;

      const key = document.createElement("button");
      key.type = "button";
      key.className = "key-button";
      key.dataset.keyAction = "capture";
      key.textContent =
        capturing === command.id
          ? "請按下組合鍵…（Esc 取消，Backspace 清除）"
          : formatKey(keys.get(command.id) ?? "", isMac);
      key.classList.toggle("capturing", capturing === command.id);

      const reset = document.createElement("button");
      reset.type = "button";
      reset.className = "key-reset";
      reset.dataset.keyAction = "reset";
      reset.textContent = "還原";
      reset.title = `還原成預設值：${formatKey(command.defaultKey, isMac)}`;
      reset.hidden = !(command.id in settings.keys);

      row.append(label, key, reset);
      if (notice?.id === command.id) {
        const warn = document.createElement("div");
        warn.className = "key-notice";
        warn.textContent = notice.text;
        row.append(warn);
      }
      return row;
    }),
  );
}

function applyKey(id: string, key: string) {
  settings.keys = withKey(appCommands(), settings.keys, id, key);
  saveSettings(settings);
  applyKeys();
}

keyList.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest<HTMLElement>("[data-key-action]");
  const id = button?.closest<HTMLElement>(".key-row")?.dataset.id;
  if (!button || !id) return;
  if (button.dataset.keyAction === "reset") {
    const command = appCommands().find((c) => c.id === id)!;
    const conflict = findConflict(appCommands(), settings.keys, id, command.defaultKey);
    if (conflict) {
      renderKeyList({ id, text: `預設的按鍵已被「${conflict.label}」使用` });
      return;
    }
    delete settings.keys[id];
    saveSettings(settings);
    applyKeys();
    capturing = null;
  } else {
    capturing = capturing === id ? null : id;
  }
  renderKeyList();
  keyList.querySelector<HTMLElement>(".capturing")?.focus();
});

// 捕捉階段攔截，否則 Esc 會直接把對話框關掉
settingsDialog.addEventListener(
  "keydown",
  (event) => {
    if (!capturing) return;
    event.preventDefault();
    event.stopPropagation();
    const id = capturing;
    if (event.key === "Escape") {
      capturing = null;
      renderKeyList();
      return;
    }
    if (event.key === "Backspace" || event.key === "Delete") {
      capturing = null;
      applyKey(id, "");
      renderKeyList();
      return;
    }
    const key = keyFromEvent(event, isMac);
    if (!key) return; // 只按了修飾鍵，繼續等
    const conflict = findConflict(appCommands(), settings.keys, id, key);
    capturing = null;
    if (conflict) {
      renderKeyList({
        id,
        text: `${formatKey(key, isMac)} 已被「${conflict.label}」使用`,
      });
      return;
    }
    applyKey(id, key);
    renderKeyList();
  },
  true,
);

settingsDialog.addEventListener("cancel", (event) => {
  if (capturing) event.preventDefault();
});

function openSettings() {
  for (const box of syntaxBoxes) {
    box.checked = settings.syntax[box.dataset.syntax as keyof typeof settings.syntax];
  }
  themeSelect.value = settings.theme;
  void refreshThemeList();
  cssInput.value = settings.customCss;
  autoSaveBox.checked = settings.autoSave;
  floatingBox.checked = settings.floatingTools;
  smartBox.checked = settings.smartPunctuation;
  lineNumberBox.checked = settings.codeLineNumbers;
  tocDepthSelect.value = String(settings.tocDepth);
  embedBox.checked = settings.exportEmbedImages;
  capturing = null;
  renderKeyList();
  settingsDialog.showModal();
}

settingsDialog.addEventListener("change", (event) => {
  const target = event.target as HTMLElement;
  if (target === themeSelect) {
    settings.theme = themeSelect.value;
    void loadTheme();
  } else if (target === cssInput) {
    settings.customCss = cssInput.value;
    applyAppearance();
  } else if ([floatingBox, smartBox, lineNumberBox, tocDepthSelect].includes(target as never)) {
    settings.floatingTools = floatingBox.checked;
    settings.smartPunctuation = smartBox.checked;
    settings.codeLineNumbers = lineNumberBox.checked;
    settings.tocDepth = clampTocDepth(Number(tocDepthSelect.value));
    setViewModes(view, viewModes());
  } else if (target === embedBox) {
    settings.exportEmbedImages = embedBox.checked;
  } else if (target === autoSaveBox) {
    settings.autoSave = autoSaveBox.checked;
    if (settings.autoSave) scheduleSafetyNet();
  } else {
    const box = target as HTMLInputElement;
    const key = box.dataset.syntax as keyof typeof settings.syntax | undefined;
    if (!key) return;
    settings.syntax[key] = box.checked;
    setSyntaxSettings(view, settings.syntax);
    void refreshAnalysis();
  }
  saveSettings(settings);
});

settingsDialog.addEventListener("close", () => view.focus());

// 別的視窗改了偏好設定（或最近開啟的清單）：這個視窗跟著更新。
// 不這樣做的話，這裡下次存設定時會用舊的內容把那邊的修改蓋掉。
window.addEventListener("storage", (event) => {
  if (event.key !== SETTINGS_KEY) return;
  const incoming = loadSettings();
  // 這幾項是各個視窗自己的狀態，不跟著別的視窗變
  const { folder, focusMode, typewriterMode, zoom, toolbarOpen } = settings;
  Object.assign(settings, incoming, { folder, focusMode, typewriterMode, zoom, toolbarOpen });
  void loadTheme();
  setSyntaxSettings(view, settings.syntax);
  setViewModes(view, viewModes());
  applyKeys();
  void refreshAnalysis();
});

// ---- 事件繫結 ------------------------------------------------------------

// ---- 工具列、浮出的按鈕與右鍵選單 ----------------------------------------------------

/** 剪貼簿的內容貼進編輯區。`plain` 為 true 時不轉換格式。 */
async function pasteFromClipboard(plain: boolean) {
  const cell = activeCell();
  if (!cell) view.focus();
  try {
    let text: string | null = null;
    if (!plain && !cell && !pastesAsPlainText(view.state) && navigator.clipboard.read) {
      for (const item of await navigator.clipboard.read()) {
        if (item.types.includes("text/html")) {
          text = htmlToMarkdown(await (await item.getType("text/html")).text());
        }
        if (text === null && item.types.includes("text/plain")) {
          text = await (await item.getType("text/plain")).text();
        }
      }
    }
    text ??= await navigator.clipboard.readText();
    if (text && cell) {
      // 儲存格只能有一行純文字
      document.execCommand("insertText", false, text.replace(/\r?\n/g, " "));
    } else if (text) {
      view.dispatch(view.state.replaceSelection(text), {
        scrollIntoView: true,
        userEvent: "input.paste",
      });
    }
  } catch {
    setStatus(`無法讀取剪貼簿，請改用 ${formatKey(plain ? "Mod-Shift-v" : "Mod-v", isMac)}`);
  }
}

function insertHorizontalRule() {
  const line = view.state.doc.lineAt(view.state.selection.main.head);
  const blank = line.text.trim() === "";
  const insert = blank ? "---\n" : "\n\n---\n";
  view.dispatch({
    changes: { from: blank ? line.from : line.to, to: line.to, insert },
    selection: { anchor: (blank ? line.from : line.to) + insert.length },
    scrollIntoView: true,
    userEvent: "input",
  });
}

function insertTableHere() {
  if (mode !== "live") toggleMode();
  insertTable(view);
}

/** 把指令表裡的指令變成選單項目；快捷鍵提示用目前生效的按鍵。 */
function commandItems(ids: string[], checks: Record<string, boolean> = {}): MenuItem[] {
  const commands = appCommands();
  const keys = effectiveKeys(commands, settings.keys);
  return ids.map((id): MenuItem => {
    if (id === "-") return { separator: true };
    const command = commands.find((c) => c.id === id)!;
    const key = keys.get(id) ?? "";
    return {
      id,
      label: command.label,
      hint: key ? formatKey(key, isMac) : "",
      checked: id in checks ? checks[id] : undefined,
      run: () => {
        view.focus();
        command.run?.(view);
      },
    };
  });
}

/** 編輯器內建、不在指令表裡的操作（復原、尋找等）。按鍵是固定的。 */
function builtin(id: string, label: string, key: string, run: () => unknown): MenuItem {
  return {
    id,
    label,
    hint: key ? formatKey(key, isMac) : "",
    run: () => {
      view.focus();
      void run();
    },
  };
}

const clipboardItems = (): MenuItem[] => [
  builtin("cut", "剪下", "Mod-x", () => document.execCommand("cut")),
  builtin("copy", "複製", "Mod-c", () => document.execCommand("copy")),
  builtin("paste", "貼上", "Mod-v", () => pasteFromClipboard(false)),
  builtin("pastePlain", "貼上純文字", "Mod-Shift-v", () => pasteFromClipboard(true)),
];

/** 選單關掉後把焦點還給編輯區；對話框開著、或正在編輯表格儲存格時不搶。 */
function focusEditor() {
  if (!document.querySelector("dialog[open]") && !activeCell()) view.focus();
}

/** 從工具列執行：把焦點留在編輯區（或正在編輯的儲存格），做完更新按鈕狀態。 */
function runTool(run: () => unknown) {
  if (!activeCell()) view.focus();
  void run();
  toolbar?.update();
}

let formatsState: EditorState | null = null;
let formats: ActiveFormats;
/** 目前套用的格式。同一個狀態只算一次，每個按鈕都會來問。 */
function currentFormats(): ActiveFormats {
  if (formatsState !== view.state) {
    formatsState = view.state;
    formats = activeFormats(view.state);
  }
  return formats;
}

const inCell = () => activeCell() !== null;

/** 把指令表裡的指令變成工具列按鈕；提示裡的快捷鍵是目前生效的按鍵。 */
function commandTool(id: string, icon: IconName | undefined, extra: Partial<Tool> = {}): Tool {
  const [item] = commandItems([id]);
  const command = appCommands().find((c) => c.id === id)!;
  return {
    id,
    icon,
    label: item.label!,
    hint: item.hint,
    run: () => runTool(() => command.run?.(view)),
    ...extra,
  };
}

function builtinTool(item: MenuItem, icon: IconName, run: () => unknown, extra: Partial<Tool> = {}): Tool {
  return { id: item.id!, icon, label: item.label!, hint: item.hint, run: () => runTool(run), ...extra };
}

const inlineTools = (): Tool[] =>
  (["bold", "italic", "underline", "strikethrough", "inlineCode"] as const).map((kind) => {
    const tool = commandTool(kind, kind, { pressed: () => !inCell() && currentFormats()[kind] });
    // 正在編輯表格儲存格時，作用在儲存格裡選取的文字
    const { run } = tool;
    return { ...tool, run: () => (inCell() ? formatCell(...inlineMarks[kind]) : run?.()) };
  });

/** 作用在整段的按鈕：表格儲存格裡放不了標題、清單或另一個區塊，所以在那裡停用。 */
const blockTool = (id: string, icon: IconName, extra: Partial<Tool> = {}) =>
  commandTool(id, icon, { disabled: inCell, ...extra });

const linkTool = (extra?: Partial<Tool>) => blockTool("link", "link", extra);
const imageTool = () => blockTool("image", "image", { text: "圖片" });
const tableTool = () =>
  builtinTool({ id: "insertTable", label: "插入表格", hint: formatKey("Mod-t", isMac) }, "insertTable", insertTableHere, {
    text: "表格",
    disabled: inCell,
  });

const styleName = (level: number) => (level === 0 ? "內文" : `標題 ${level}`);

/** 套用標題層級。已經是那一級就不動（快捷鍵再按一次則是取消，和 Typora 相同）。 */
function applyHeading(level: number) {
  if (currentFormats().heading !== level) setHeading(level)(view);
}

function styleItems(): MenuItem[] {
  const { heading } = currentFormats();
  const levels = [0, 1, 2, 3, 4, 5, 6];
  const items = commandItems(levels.map((level) => (level === 0 ? "paragraph" : `heading${level}`)));
  return [
    ...items.map((item, level) => ({
      ...item,
      label: styleName(level),
      checked: level === heading,
      className: `style-${level}`,
      run: () => runTool(() => applyHeading(level)),
    })),
    ...commandItems(["-", "headingUp", "headingDown"]),
  ];
}

/** 空白行的「＋」展開的內容。 */
function insertItems(): MenuItem[] {
  const icons: [string, IconName, string][] = [
    ["image", "image", "圖片"],
    ["codeBlock", "codeBlock", "程式碼"],
    ["mathBlock", "mathBlock", "公式"],
    ["bulletList", "bulletList", "無序清單"],
    ["orderedList", "orderedList", "有序清單"],
    ["taskList", "taskList", "任務清單"],
    ["quote", "quote", "引用"],
  ];
  const commands = commandItems(icons.map(([id]) => id)).map((item, index) => ({
    ...item,
    icon: icons[index][1],
    label: icons[index][2],
  }));
  const table = { ...builtin("insertTable", "表格", "Mod-t", insertTableHere), icon: "insertTable" as const };
  const rule = { ...builtin("horizontalRule", "分隔線", "", insertHorizontalRule), icon: "horizontalRule" as const };
  return [commands[0], table, ...commands.slice(1, 3), rule, ...commands.slice(3)];
}

const TOOL_GROUPS: Record<string, () => ToolGroup[]> = {
  file: () => [
    {
      tools: [
        commandTool("new", "new", { text: "新增文件" }),
        commandTool("newWindow", "newWindow", { text: "新增視窗" }),
        commandTool("open", "open", { text: "開啟檔案" }),
        commandTool("openFolder", "folder", { text: "開啟資料夾" }),
        {
          id: "recentMenu",
          label: "最近開啟的檔案與資料夾",
          icon: "recent",
          text: "最近開啟",
          menu: { items: recentItems, closed: focusEditor },
        },
      ],
    },
    { tools: [commandTool("saveAs", "saveAs", { text: "另存新檔" })] },
    {
      label: "匯出",
      tools: [
        commandTool("exportPdf", "pdf", { text: "PDF" }),
        commandTool("exportHtml", "html", { text: "HTML" }),
        commandTool("exportImage", "image", { text: "圖片" }),
        commandTool("export-docx", "word", { text: "Word", label: "匯出 Word（需要 Pandoc）" }),
        {
          id: "exportMenu",
          label: "匯出為其他格式（需要 Pandoc）",
          icon: "more",
          text: "其他格式",
          menu: {
            items: () =>
              commandItems(PANDOC_FORMATS.filter((f) => f.format !== "docx").map((f) => `export-${f.format}`)),
            closed: focusEditor,
          },
        },
      ],
    },
  ],
  home: () => [
    {
      tools: [
        {
          id: "style",
          label: "段落樣式",
          text: () => styleName(inCell() ? 0 : currentFormats().heading),
          className: "tool-select",
          disabled: inCell,
          menu: { items: styleItems, className: "style-menu", closed: focusEditor },
        },
      ],
    },
    { tools: [...inlineTools(), linkTool()] },
    {
      tools: [
        blockTool("bulletList", "bulletList", { pressed: () => !inCell() && currentFormats().bullet }),
        blockTool("orderedList", "orderedList", { pressed: () => !inCell() && currentFormats().ordered }),
        blockTool("taskList", "taskList", { pressed: () => !inCell() && currentFormats().task }),
        blockTool("quote", "quote", { pressed: () => !inCell() && currentFormats().quote }),
      ],
    },
    { tools: [imageTool(), tableTool(), blockTool("codeBlock", "codeBlock", { text: "程式碼" })] },
    {
      tools: [
        builtinTool(clipboardItems()[0], "cut", () => document.execCommand("cut")),
        builtinTool(clipboardItems()[1], "copy", () => document.execCommand("copy")),
        builtinTool(clipboardItems()[2], "paste", () => pasteFromClipboard(false)),
        {
          id: "clipboardMenu",
          label: "其他剪貼簿操作",
          menu: {
            items: () => [
              clipboardItems()[3],
              ...commandItems(["copyHtmlSource"]),
              { separator: true },
              builtin("selectAll", "全選", "Mod-a", () => selectAll(view)),
            ],
            closed: focusEditor,
          },
        },
      ],
    },
    {
      tools: [
        builtinTool({ id: "find", label: "尋找與取代", hint: formatKey("Mod-f", isMac) }, "find", () => openSearchPanel(view), {
          text: "尋找與取代",
        }),
        commandTool("searchFiles", "searchFiles", { text: "在資料夾中搜尋" }),
      ],
    },
  ],
  insert: () => [
    { tools: [linkTool({ text: "連結" }), imageTool(), tableTool()] },
    {
      tools: [
        blockTool("codeBlock", "codeBlock", { text: "程式碼區塊" }),
        blockTool("mathBlock", "mathBlock", { text: "公式區塊" }),
        builtinTool({ id: "horizontalRule", label: "插入分隔線" }, "horizontalRule", insertHorizontalRule, {
          text: "分隔線",
          disabled: inCell,
        }),
      ],
    },
  ],
  view: () => [
    {
      tools: [
        commandTool("toggleSidebar", "sidebar", {
          text: "側欄",
          pressed: () => !els.workspace.classList.contains("hide-sidebar"),
        }),
        commandTool("togglePreview", "preview", {
          text: "預覽",
          pressed: () => !els.workspace.classList.contains("hide-preview"),
        }),
      ],
    },
    {
      tools: [
        commandTool("toggleMode", "source", { text: "原始碼模式", pressed: () => mode === "source" }),
        commandTool("focusMode", "focusMode", { text: "專注模式", pressed: () => settings.focusMode }),
        commandTool("typewriterMode", "typewriterMode", {
          text: "打字機模式",
          pressed: () => settings.typewriterMode,
        }),
      ],
    },
    {
      tools: [
        commandTool("zoomOut", "zoomOut", { text: "縮小" }),
        commandTool("zoomReset", "zoomReset", { text: "實際大小" }),
        commandTool("zoomIn", "zoomIn", { text: "放大" }),
      ],
    },
  ],
};

function setToolbarOpen(open: boolean) {
  settings.toolbarOpen = open;
  saveSettings(settings);
  toolbar?.render();
}

toolbar = createToolbar({
  container: $("toolbar"),
  quick: () => [
    commandTool("save", "save"),
    builtinTool({ id: "undo", label: "復原", hint: formatKey("Mod-z", isMac) }, "undo", () => undo(view)),
    builtinTool(
      { id: "redo", label: "重做", hint: formatKey(isMac ? "Mod-Shift-z" : "Mod-y", isMac) },
      "redo",
      () => redo(view),
    ),
  ],
  tabs: [
    { id: "file", label: "檔案", groups: TOOL_GROUPS.file },
    { id: "home", label: "常用", groups: TOOL_GROUPS.home },
    { id: "insert", label: "插入", groups: TOOL_GROUPS.insert },
    { id: "view", label: "檢視", groups: TOOL_GROUPS.view },
  ],
  initialTab: "home",
  end: () => [{ id: "settings", label: "偏好設定", icon: "settings", run: openSettings }],
  isOpen: () => settings.toolbarOpen,
  setOpen: (open) => {
    if (open === settings.toolbarOpen) return;
    settings.toolbarOpen = open;
    saveSettings(settings);
  },
  foldHint: () => commandItems(["toggleToolbar"])[0].hint ?? "",
});

// 進出表格儲存格時編輯器的選取範圍不變，按鈕能不能用要另外更新
for (const type of ["focusin", "focusout"] as const) {
  els.editor.addEventListener(type, () => requestAnimationFrame(() => toolbar?.update()));
}

// 儲存格裡的格式快捷鍵：編輯器收不到，瀏覽器內建的 Ctrl+B 又會塞進 HTML，所以在這裡接手
els.editor.addEventListener(
  "keydown",
  (event) => {
    if (!inCell()) return;
    const key = keyFromEvent(event, isMac);
    const keys = effectiveKeys(appCommands(), settings.keys);
    const kind = (Object.keys(inlineMarks) as InlineKind[]).find((id) => key && keys.get(id) === key);
    if (!kind) return;
    event.preventDefault();
    event.stopPropagation();
    formatCell(...inlineMarks[kind]);
  },
  true,
);

/** 內容會變的一排浮出按鈕：狀態每次更新，快捷鍵改過之後整排重建。 */
function floatingGroup(tools: () => Tool[], role: string, label: string): FloatingContent {
  const dom = document.createElement("div");
  dom.setAttribute("role", role);
  dom.setAttribute("aria-label", label);
  dom.addEventListener("mousedown", (event) => event.preventDefault());
  let version = -1;
  let views: ReturnType<typeof createToolGroup>["tools"] = [];
  const update = () => {
    if (version !== toolVersion) {
      version = toolVersion;
      const group = createToolGroup({ tools: tools() });
      views = group.tools;
      dom.replaceChildren(...views.map((tool) => tool.dom));
      return;
    }
    views.forEach((tool) => tool.update());
  };
  update();
  return { dom, update };
}

function selectionBar(): FloatingContent {
  const heading = (level: number) =>
    commandTool(level === 0 ? "paragraph" : `heading${level}`, undefined, {
      label: styleName(level),
      text: level === 0 ? "內文" : `H${level}`,
      pressed: () => currentFormats().heading === level,
      run: () => runTool(() => applyHeading(level)),
    });
  return floatingGroup(
    () => [...[0, 1, 2, 3].map(heading), ...inlineTools(), linkTool()],
    "toolbar",
    "文字格式",
  );
}

function blankLineButton(): FloatingContent {
  return floatingGroup(
    () => [
      {
        id: "insertHere",
        label: "插入",
        icon: "plus",
        menu: { items: insertItems, className: "insert-menu", columns: 5, closed: focusEditor },
      },
    ],
    "group",
    "插入",
  );
}

// 右鍵選單。輸入欄位保留系統原生的選單；其餘地方不顯示 WebView 內建的（重新整理、檢查等）。
document.addEventListener("contextmenu", (event) => {
  const target = event.target as HTMLElement;
  if (target.closest("input, textarea")) return;
  // 檔案樹有自己的選單
  if (target.closest("#files")) return;
  event.preventDefault();

  const cell = target.closest<HTMLElement>(".ml-table-grid th, .ml-table-grid td");
  if (cell) {
    // 表格儲存格：只提供剪貼簿操作，作用在儲存格自己的文字上
    showContextMenu(event.clientX, event.clientY, [
      { id: "cut", label: "剪下", hint: formatKey("Mod-x", isMac), run: () => document.execCommand("cut") },
      { id: "copy", label: "複製", hint: formatKey("Mod-c", isMac), run: () => document.execCommand("copy") },
    ]);
    return;
  }
  if (!target.closest(".cm-content")) return;

  // 在選取範圍外按右鍵：先把游標移到那裡，指令才會作用在看到的位置
  const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
  const { main } = view.state.selection;
  if (pos !== null && (main.empty || pos < main.from || pos > main.to)) {
    view.dispatch({ selection: { anchor: pos } });
  }
  const url = pos === null ? null : linkTargetAt(view.state, pos);
  const linkItems: MenuItem[] = [];
  if (url) {
    const target = classifyLink(url);
    if (target.kind === "external") {
      linkItems.push({
        id: "openLink",
        label: "開啟連結",
        run: () => editorContext().openExternal(target.url),
      });
    } else if (target.kind === "file") {
      const path = resolveLocalPath(target.path, doc.path);
      if (path) linkItems.push({ id: "openLink", label: "開啟文件", run: () => void openWithConfirm(path) });
    }
    linkItems.push(
      {
        id: "copyLink",
        label: "複製連結網址",
        run: () => void navigator.clipboard.writeText(url).catch(() => setStatus("無法寫入剪貼簿")),
      },
      { separator: true },
    );
  }
  showContextMenu(event.clientX, event.clientY, [
    ...linkItems,
    ...clipboardItems(),
    { separator: true },
    ...commandItems(["bold", "italic", "link", "-", "quote", "bulletList", "taskList", "codeBlock"]),
    builtin("insertTable", "表格", "Mod-t", insertTableHere),
  ]);
});

void appWindow.onCloseRequested(async (event) => {
  if (!(await confirmDiscard())) {
    event.preventDefault();
    return;
  }
  // 正常關閉：內容已存檔或使用者選擇放棄，不必留草稿
  await dropDraft();
});

void loadTheme();
if (settings.zoom !== 1) setZoom(settings.zoom);
showTab("outline");
updateTitle();
void refreshAnalysis();
void (async () => {
  // 上次開的資料夾若已不存在（被搬走或刪掉），就忘掉它
  if (settings.folder && !(await fileTree.setRoot(settings.folder))) {
    settings.folder = null;
    saveSettings(settings);
    await fileTree.setRoot(null);
  } else if (!settings.folder) {
    await fileTree.setRoot(null);
  } else {
    showTab("files");
  }
  // 上次沒有正常關閉的其他視窗：重新開起來，各自詢問要不要復原
  if (appWindow.label === "main") void backend.recoverWindows().catch(() => {});
  const recovered = await offerRecovery();
  const path = await backend.startupFile();
  // 有復原草稿時以草稿為準，不讓啟動時帶入的檔案蓋掉它
  if (path && !recovered) await openPath(path);
})();
view.focus();
