import { EditorView } from "@codemirror/view";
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
  setSyntaxSettings,
  setViewModes,
} from "./editor";
import { exportTitle, htmlDocument, prepareExportBody, stagePrint } from "./export";
import { FileTree } from "./file-tree";
import { insertImages } from "./images";
import {
  dirname,
  isDocumentPath,
  isImagePath,
  joinPath,
  relativePath,
  resolveLocalPath,
} from "./paths";
import type { DocumentContext } from "./live-preview";
import { renderMath } from "./math";
import { type Theme, loadSettings, saveSettings } from "./settings";
import { insertTable } from "./table-widget";
import type { Heading, LineEnding } from "./backend";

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
    openFile: (path) => void openWithConfirm(path),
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
    appKeymap: [
      { key: "Mod-s", run: () => (void saveFile(), true) },
      { key: "Mod-Shift-s", run: () => (void saveFileAs(), true) },
      { key: "Mod-o", run: () => (void openFile(), true) },
      { key: "Mod-Shift-o", run: () => (void openFolder(), true) },
      { key: "F8", run: () => (toggleView("focusMode"), true) },
      { key: "F9", run: () => (toggleView("typewriterMode"), true) },
      { key: "Mod-n", run: () => (void newFile(), true) },
      { key: "Mod-/", run: () => (toggleMode(), true) },
      { key: "Mod-Shift-l", run: () => (togglePane("sidebar"), true) },
      { key: "Mod-Shift-p", run: () => (togglePane("preview"), true) },
    ],
  });
}

function viewModes() {
  return { focus: settings.focusMode, typewriter: settings.typewriterMode };
}

function syncViewButtons() {
  for (const [action, on] of [
    ["toggleFocus", settings.focusMode],
    ["toggleTypewriter", settings.typewriterMode],
  ] as const) {
    document
      .querySelector(`[data-action="${action}"]`)
      ?.setAttribute("aria-pressed", String(on));
  }
}

function toggleView(key: "focusMode" | "typewriterMode") {
  settings[key] = !settings[key];
  saveSettings(settings);
  setViewModes(view, viewModes());
  syncViewButtons();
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

function togglePane(pane: "preview" | "sidebar") {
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
  fileTree.setActive(path);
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

/** 開啟另一份文件；目前文件有未儲存的修改時先詢問。 */
async function openWithConfirm(path: string) {
  if (path === doc.path && !isDirty()) return;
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

const exportName = () => fileName(doc.path).replace(/\.[^.]+$/, "");

async function exportHtml() {
  const { html } = await backend.analyze(currentText(), settings.syntax);
  const body = await prepareExportBody(html);
  const path = await save({
    filters: [{ name: "HTML", extensions: ["html"] }],
    defaultPath: doc.path ? doc.path.replace(/\.[^.\\/]+$/, ".html") : `${exportName()}.html`,
  });
  if (!path) return;
  try {
    await backend.saveDocument(path, {
      text: htmlDocument(exportTitle(body, exportName()), body.innerHTML),
      lineEnding: "lf",
      bom: false,
    });
    setStatus(`已匯出 ${fileName(path)}`);
  } catch (err) {
    await message(String(err), { title: "無法匯出", kind: "error" });
  }
}

/** 匯出 PDF：排好版後開啟系統列印對話框，在裡面選「另存為 PDF」。 */
async function exportPdf() {
  const { html } = await backend.analyze(currentText(), settings.syntax);
  const body = await prepareExportBody(html, {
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
});

function showTab(tab: "files" | "outline") {
  els.sidebar.dataset.tab = tab;
  for (const button of els.sidebar.querySelectorAll<HTMLElement>("[role=tab]")) {
    button.setAttribute("aria-selected", String(button.dataset.tab === tab));
  }
}

async function showFolder(path: string, remember = true) {
  const ok = await fileTree.setRoot(path);
  fileTree.setActive(doc.path);
  if (ok && remember) {
    settings.folder = path;
    saveSettings(settings);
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
  if (button?.dataset.tab) showTab(button.dataset.tab as "files" | "outline");
  else if (button?.dataset.action === "refreshFiles") void fileTree.refresh();
});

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
    // 另存新檔可能在檔案樹裡多出一個檔案
    void fileTree.refresh().then(() => fileTree.setActive(path));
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

const themeSelect = $<HTMLSelectElement>("setting-theme");
const cssInput = $<HTMLTextAreaElement>("setting-css");
const userStyle = document.createElement("style");
userStyle.id = "user-css";
document.head.append(userStyle);

function applyAppearance() {
  const root = document.documentElement;
  if (settings.theme === "system") delete root.dataset.theme;
  else root.dataset.theme = settings.theme;
  userStyle.textContent = settings.customCss;
}

function openSettings() {
  for (const box of syntaxBoxes) {
    box.checked = settings.syntax[box.dataset.syntax as keyof typeof settings.syntax];
  }
  themeSelect.value = settings.theme;
  cssInput.value = settings.customCss;
  settingsDialog.showModal();
}

settingsDialog.addEventListener("change", (event) => {
  const target = event.target as HTMLElement;
  if (target === themeSelect) {
    settings.theme = themeSelect.value as Theme;
    applyAppearance();
    // 圖表的配色跟著主題，請編輯器重畫
    view.dispatch({ selection: view.state.selection });
  } else if (target === cssInput) {
    settings.customCss = cssInput.value;
    applyAppearance();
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

// ---- 事件繫結 ------------------------------------------------------------

const actions: Record<string, () => unknown> = {
  new: newFile,
  open: openFile,
  openFolder,
  save: saveFile,
  saveAs: saveFileAs,
  togglePreview: () => togglePane("preview"),
  toggleMode,
  toggleSidebar: () => togglePane("sidebar"),
  toggleFocus: () => toggleView("focusMode"),
  toggleTypewriter: () => toggleView("typewriterMode"),
  insertTable: () => {
    if (mode !== "live") toggleMode();
    insertTable(view);
  },
  settings: openSettings,
  exportHtml,
  exportPdf,
};

document.getElementById("toolbar")!.addEventListener("click", (event) => {
  const button = (event.target as HTMLElement).closest("button");
  const action = button?.dataset.action;
  if (!action) return;
  // 選了下拉選單裡的項目就把選單收起來
  button.closest("details")?.removeAttribute("open");
  void actions[action]?.();
});

void appWindow.onCloseRequested(async (event) => {
  if (!(await confirmDiscard())) event.preventDefault();
});

applyAppearance();
syncViewButtons();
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
  const path = await backend.startupFile();
  if (path) await openPath(path);
})();
view.focus();
