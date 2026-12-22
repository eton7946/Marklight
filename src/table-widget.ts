// 表格的圖形化編輯：把 Markdown 表格換成真正的 <table>，儲存格可以直接輸入。
// 每次修改都透過 table-model 改寫整段表格原始碼，文件本體仍是 Markdown。

import { language, syntaxTree } from "@codemirror/language";
import type { EditorState } from "@codemirror/state";
import {
  EditorView,
  type KeyBinding,
  WidgetType,
  runScopeHandlers,
} from "@codemirror/view";

import type { MarkdownParser } from "@lezer/markdown";

import { isWrapped, wrapsItself } from "./format";
import { renderInline } from "./inline-render";
import {
  type Align,
  type TableModel,
  deleteColumn,
  deleteRow,
  emptyTable,
  insertColumn,
  insertRow,
  parseTable,
  serializeTable,
  setAlign,
  setCell,
  splitRow,
} from "./table-model";

export interface TableRange {
  /** 表格第一行的行首（含引用或縮排前綴）。 */
  from: number;
  to: number;
}

/** 找出包含 `pos` 的表格範圍。 */
export function tableAt(state: EditorState, pos: number): TableRange | null {
  for (const side of [1, -1] as const) {
    for (
      let node: { name: string; from: number; to: number; parent: unknown } | null =
        syntaxTree(state).resolveInner(pos, side);
      node;
      node = node.parent as typeof node
    ) {
      if (node.name === "Table") {
        return { from: state.doc.lineAt(node.from).from, to: node.to };
      }
    }
  }
  return null;
}

function wrapperAt(view: EditorView, from: number): HTMLElement | null {
  for (const el of view.contentDOM.querySelectorAll<HTMLElement>(".ml-table-wrap")) {
    if (view.posAtDOM(el) === from) return el;
  }
  return null;
}

const cellSelector = (row: number, column: number) =>
  `[data-row="${row}"][data-col="${column}"]`;

function placeCaretAtEnd(cell: HTMLElement) {
  cell.focus();
  const selection = cell.ownerDocument.getSelection();
  if (!selection) return;
  const range = cell.ownerDocument.createRange();
  range.selectNodeContents(cell);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

/** 把輸入焦點移到指定表格的儲存格。表格剛建立時 DOM 可能還沒更新，所以等下一個畫格。 */
export function focusCell(
  view: EditorView,
  tableFrom: number,
  row: number,
  column: number,
) {
  const attempt = () => {
    const cell = wrapperAt(view, tableFrom)?.querySelector<HTMLElement>(
      cellSelector(row, column),
    );
    if (cell) placeCaretAtEnd(cell);
    return Boolean(cell);
  };
  if (!attempt()) requestAnimationFrame(attempt);
}

/** 正在編輯的儲存格；焦點不在表格裡時是 null。 */
export const activeCell = (): HTMLElement | null =>
  document.activeElement?.closest<HTMLElement>(".ml-table-grid th, .ml-table-grid td") ?? null;

/** 選取儲存格裡第 `from` 到第 `to` 個字。 */
function selectInCell(cell: HTMLElement, from: number, to: number) {
  const range = document.createRange();
  range.selectNodeContents(cell);
  range.collapse(true);
  // 編輯中的儲存格是純文字，但瀏覽器可能把它切成好幾個文字節點
  const walker = document.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  let passed = 0;
  let started = false;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const { length } = node as Text;
    if (!started && from <= passed + length) {
      range.setStart(node, from - passed);
      started = true;
    }
    if (to <= passed + length) {
      range.setEnd(node, to - passed);
      break;
    }
    passed += length;
  }
  const selection = document.getSelection();
  selection?.removeAllRanges();
  selection?.addRange(range);
}

/** 在正在編輯的儲存格裡切換行內格式，作用在儲存格自己的選取範圍。沒有在編輯儲存格時回傳 false。 */
export function formatCell(open: string, close: string): boolean {
  const cell = activeCell();
  const selection = document.getSelection();
  if (!cell || !selection?.rangeCount) return false;
  const range = selection.getRangeAt(0);
  if (!cell.contains(range.startContainer) || !cell.contains(range.endContainer)) return false;
  const lead = document.createRange();
  lead.selectNodeContents(cell);
  lead.setEnd(range.startContainer, range.startOffset);
  const from = lead.toString().length;
  const inner = range.toString();
  const to = from + inner.length;
  const text = cell.textContent ?? "";

  // 透過 insertText 改內容：瀏覽器會送出 input 事件，走和打字一樣的路徑寫回文件
  const replace = (start: number, end: number, insert: string, selectFrom: number) => {
    selectInCell(cell, start, end);
    document.execCommand(insert === "" ? "delete" : "insertText", false, insert);
    selectInCell(cell, selectFrom, selectFrom + inner.length);
  };
  if (isWrapped(text.slice(0, from), text.slice(to), open, close)) {
    replace(from - open.length, to + close.length, inner, from - open.length);
  } else if (wrapsItself(inner, open, close)) {
    const bare = inner.slice(open.length, inner.length - close.length);
    selectInCell(cell, from, to);
    document.execCommand(bare === "" ? "delete" : "insertText", false, bare);
    selectInCell(cell, from, from + bare.length);
  } else {
    replace(from, to, open + inner + close, from + open.length);
  }
  return true;
}

/** 離開表格，把游標放回編輯器，在表格的上方或下方。 */
function leaveTable(view: EditorView, range: TableRange, direction: "up" | "down") {
  const { doc } = view.state;
  view.focus();
  if (direction === "down") {
    if (range.to >= doc.length) {
      view.dispatch({
        changes: { from: doc.length, insert: "\n" },
        selection: { anchor: doc.length + 1 },
        scrollIntoView: true,
      });
    } else {
      view.dispatch({ selection: { anchor: range.to + 1 }, scrollIntoView: true });
    }
  } else if (range.from === 0) {
    view.dispatch({
      changes: { from: 0, insert: "\n" },
      selection: { anchor: 0 },
      scrollIntoView: true,
    });
  } else {
    view.dispatch({ selection: { anchor: range.from - 1 }, scrollIntoView: true });
  }
}

/**
 * 儲存格的顯示內容。有焦點（正在編輯）時顯示原始的 Markdown 文字，
 * 沒有焦點時顯示渲染後的結果。原始文字一律記在 data-raw。
 */
function paintCell(view: EditorView, cell: HTMLElement, raw: string, editing: boolean) {
  cell.dataset.raw = raw;
  const parser = view.state.facet(language)?.parser as MarkdownParser | undefined;
  if (editing || !parser || typeof parser.parseInline !== "function") {
    cell.textContent = raw;
  } else {
    cell.replaceChildren(renderInline(raw, parser));
  }
}

const TOOLBAR: { action: string; label: string; title: string }[] = [
  { action: "row-below", label: "＋列", title: "在下方插入一列" },
  { action: "col-right", label: "＋欄", title: "在右邊插入一欄" },
  { action: "row-delete", label: "－列", title: "刪除這一列" },
  { action: "col-delete", label: "－欄", title: "刪除這一欄" },
  { action: "align-left", label: "靠左", title: "這一欄靠左對齊" },
  { action: "align-center", label: "置中", title: "這一欄置中對齊" },
  { action: "align-right", label: "靠右", title: "這一欄靠右對齊" },
  { action: "table-delete", label: "刪除表格", title: "刪除整個表格" },
];

/** 這些組合鍵即使焦點在儲存格裡，也交回編輯器處理（存檔、復原、切換模式等）。 */
const PASS_THROUGH = new Set(["s", "o", "n", "z", "y", "/"]);

export class TableWidget extends WidgetType {
  constructor(readonly source: string) {
    super();
  }

  eq(other: TableWidget) {
    return other.source === this.source;
  }

  get estimatedHeight() {
    return this.source.split("\n").length * 34;
  }

  ignoreEvent() {
    return true;
  }

  toDOM(view: EditorView): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "ml-table-wrap";
    wrap.dataset.row = "0";
    wrap.dataset.col = "0";

    const model = parseTable(this.source);
    if (!model) {
      wrap.textContent = this.source;
      return wrap;
    }

    const toolbar = document.createElement("div");
    toolbar.className = "ml-table-toolbar";
    toolbar.contentEditable = "false";
    for (const item of TOOLBAR) {
      const button = document.createElement("button");
      button.type = "button";
      button.textContent = item.label;
      button.title = item.title;
      button.dataset.action = item.action;
      toolbar.append(button);
    }
    // mousedown 時就處理並阻止預設行為，儲存格才不會失去焦點
    toolbar.addEventListener("mousedown", (event) => {
      event.preventDefault();
      const action = (event.target as HTMLElement).closest("button")?.dataset.action;
      if (action) this.runAction(view, wrap, action);
    });

    const table = document.createElement("table");
    table.className = "ml-table-grid";
    const rows = [model.header, ...model.rows];
    rows.forEach((cells, row) => {
      const tr = table.insertRow();
      cells.forEach((text, column) => {
        const cell = document.createElement(row === 0 ? "th" : "td");
        cell.contentEditable = "true";
        cell.spellcheck = false;
        cell.dataset.row = String(row);
        cell.dataset.col = String(column);
        cell.style.textAlign = model.aligns[column] ?? "";
        paintCell(view, cell, text, false);
        tr.append(cell);
      });
    });

    table.addEventListener("focusin", (event) => {
      const cell = (event.target as HTMLElement).closest<HTMLElement>("th,td");
      if (!cell) return;
      wrap.dataset.row = cell.dataset.row;
      wrap.dataset.col = cell.dataset.col;
      // 進入編輯：換成原始的 Markdown 文字
      paintCell(view, cell, cell.dataset.raw ?? "", true);
    });
    table.addEventListener("focusout", (event) => {
      const cell = (event.target as HTMLElement).closest<HTMLElement>("th,td");
      if (cell) paintCell(view, cell, cell.dataset.raw ?? "", false);
    });
    table.addEventListener("input", (event) => {
      const cell = (event.target as HTMLElement).closest<HTMLElement>("th,td");
      if (cell) this.commitCell(view, wrap, cell);
    });
    table.addEventListener("keydown", (event) => this.onKeyDown(view, wrap, event));
    // 只貼上純文字，避免把外部的 HTML 帶進儲存格
    table.addEventListener("paste", (event) => {
      event.preventDefault();
      const text = event.clipboardData?.getData("text/plain") ?? "";
      document.execCommand("insertText", false, text.replace(/\r?\n/g, " "));
    });

    wrap.append(toolbar, table);
    return wrap;
  }

  /** 列數與欄數沒變時就地更新，保住正在輸入的儲存格與游標。 */
  updateDOM(dom: HTMLElement, view: EditorView): boolean {
    const model = parseTable(this.source);
    const table = dom.querySelector("table");
    if (!model || !table) return false;
    const rows = [model.header, ...model.rows];
    if (
      table.rows.length !== rows.length ||
      table.rows[0].cells.length !== model.header.length
    ) {
      return false;
    }
    rows.forEach((cells, row) => {
      cells.forEach((text, column) => {
        const cell = table.rows[row].cells[column];
        cell.style.textAlign = model.aligns[column] ?? "";
        const editing = cell === cell.ownerDocument.activeElement;
        if (editing) {
          // 這次更新就是使用者在這一格打字造成的：畫面上的文字才是對的，完全不動它。
          // 模型裡的文字會去掉前後空白，拿它覆蓋回來的話，剛打的空白會消失、游標會跳到開頭。
          if (dom.dataset.committing === "1") return;
          // 其他來源的變動（復原、重做）：換成新內容，游標放到最後
          if (cell.textContent !== text) {
            paintCell(view, cell, text, true);
            placeCaretAtEnd(cell);
          }
        } else if (cell.dataset.raw !== text) {
          paintCell(view, cell, text, false);
        }
      });
    });
    return true;
  }

  /** 以文件目前的內容為準取得表格，避免用到建立元件當下的舊資料。 */
  private current(view: EditorView, wrap: HTMLElement) {
    const range = tableAt(view.state, view.posAtDOM(wrap));
    if (!range) return null;
    const model = parseTable(view.state.sliceDoc(range.from, range.to));
    return model ? { range, model } : null;
  }

  private apply(view: EditorView, range: TableRange, model: TableModel) {
    view.dispatch({
      changes: { from: range.from, to: range.to, insert: serializeTable(model) },
      userEvent: "input",
    });
  }

  private commitCell(view: EditorView, wrap: HTMLElement, cell: HTMLElement) {
    const found = this.current(view, wrap);
    if (!found) return;
    const row = Number(cell.dataset.row);
    const column = Number(cell.dataset.col);
    const text = (cell.textContent ?? "").replace(/\u00a0/g, " ");
    cell.dataset.raw = text;
    // 標記這次文件變動來自正在輸入的儲存格，updateDOM 看到就不會去動它
    wrap.dataset.committing = "1";
    try {
      this.apply(view, found.range, setCell(found.model, row, column, text));
    } finally {
      delete wrap.dataset.committing;
    }
  }

  private onKeyDown(view: EditorView, wrap: HTMLElement, event: KeyboardEvent) {
    // 輸入法選字時的 Enter、方向鍵不能攔
    if (event.isComposing) return;
    const cell = (event.target as HTMLElement).closest<HTMLElement>("th,td");
    const found = this.current(view, wrap);
    if (!cell || !found) return;
    const { range, model } = found;
    const row = Number(cell.dataset.row);
    const column = Number(cell.dataset.col);
    const lastRow = model.rows.length;
    const lastColumn = model.header.length - 1;
    const mod = event.ctrlKey || event.metaKey;

    const go = (r: number, c: number) => {
      event.preventDefault();
      focusCell(view, range.from, r, c);
    };
    const appendRowAndGo = (c: number) => {
      event.preventDefault();
      this.apply(view, range, insertRow(model, lastRow));
      focusCell(view, range.from, lastRow + 1, c);
    };

    if (mod && PASS_THROUGH.has(event.key.toLowerCase())) {
      if (runScopeHandlers(view, event, "editor")) event.preventDefault();
      // 復原或重做可能改變列數而重建表格，原本的儲存格會消失；把焦點接回去
      if (!wrap.isConnected) {
        const table = tableAt(view.state, Math.min(range.from, view.state.doc.length));
        const now = table && parseTable(view.state.sliceDoc(table.from, table.to));
        if (table && now) {
          focusCell(
            view,
            table.from,
            Math.min(row, now.rows.length),
            Math.min(column, now.header.length - 1),
          );
        } else {
          view.focus();
        }
      }
      return;
    }
    if (mod && ["b", "i", "u"].includes(event.key.toLowerCase())) {
      // 擋掉瀏覽器內建的粗體、斜體，儲存格只放純文字
      event.preventDefault();
      return;
    }

    switch (event.key) {
      case "Tab":
        if (event.shiftKey) {
          if (column > 0) go(row, column - 1);
          else if (row > 0) go(row - 1, lastColumn);
          else event.preventDefault();
        } else if (column < lastColumn) go(row, column + 1);
        else if (row < lastRow) go(row + 1, 0);
        else appendRowAndGo(0);
        break;
      case "Enter":
        if (row < lastRow) go(row + 1, column);
        else appendRowAndGo(column);
        break;
      case "ArrowDown":
        if (row < lastRow) go(row + 1, column);
        else {
          event.preventDefault();
          leaveTable(view, range, "down");
        }
        break;
      case "ArrowUp":
        if (row > 0) go(row - 1, column);
        else {
          event.preventDefault();
          leaveTable(view, range, "up");
        }
        break;
      case "Escape":
        event.preventDefault();
        leaveTable(view, range, "down");
        break;
    }
  }

  private runAction(view: EditorView, wrap: HTMLElement, action: string) {
    const found = this.current(view, wrap);
    if (!found) return;
    const { range, model } = found;
    const row = Number(wrap.dataset.row);
    const column = Number(wrap.dataset.col);
    const refocus = (r: number, c: number) =>
      focusCell(view, range.from, Math.max(0, r), Math.max(0, c));

    switch (action) {
      case "row-below":
        this.apply(view, range, insertRow(model, row));
        return refocus(row + 1, column);
      case "col-right":
        this.apply(view, range, insertColumn(model, column));
        return refocus(row, column + 1);
      case "row-delete": {
        if (row === 0) return; // 表頭不能刪
        this.apply(view, range, deleteRow(model, row));
        return refocus(Math.min(row, model.rows.length - 1), column);
      }
      case "col-delete": {
        if (model.header.length <= 1) return;
        this.apply(view, range, deleteColumn(model, column));
        return refocus(row, Math.min(column, model.header.length - 2));
      }
      case "align-left":
      case "align-center":
      case "align-right": {
        const align = action.slice(6) as Exclude<Align, null>;
        // 再按一次同樣的對齊就取消
        const next = model.aligns[column] === align ? null : align;
        this.apply(view, range, setAlign(model, column, next));
        return refocus(row, column);
      }
      case "table-delete": {
        const to = Math.min(range.to + 1, view.state.doc.length);
        view.focus();
        view.dispatch({
          changes: { from: range.from, to },
          selection: { anchor: range.from },
          userEvent: "delete",
        });
      }
    }
  }
}

// ---- 編輯器端的指令 --------------------------------------------------------

/** 在游標所在位置插入一個空白表格，並把焦點放進第一格。 */
export function insertTable(view: EditorView, columns = 3, rows = 2): boolean {
  const { state } = view;
  const line = state.doc.lineAt(state.selection.main.head);
  const text = serializeTable(emptyTable(columns, rows));
  const blank = line.text.trim() === "";
  const before = blank ? (line.number > 1 && state.doc.line(line.number - 1).text.trim() !== "" ? "\n" : "") : "\n\n";
  const from = blank ? line.from : line.to;
  const to = line.to;
  const tableFrom = from + before.length;
  view.dispatch({
    changes: { from, to, insert: `${before}${text}\n` },
    selection: { anchor: tableFrom },
    userEvent: "input",
  });
  focusCell(view, tableFrom, 0, 0);
  return true;
}

/** 輸入 `| 欄一 | 欄二 |` 後按 Enter，直接變成表格（與 Typora 相同）。 */
function createTableOnEnter(view: EditorView): boolean {
  const { state } = view;
  const range = state.selection.main;
  if (!range.empty) return false;
  const line = state.doc.lineAt(range.head);
  if (range.head !== line.to) return false;
  if (!/^\s*\|.*\|\s*$/.test(line.text) || tableAt(state, line.from)) return false;
  const inner = syntaxTree(state).resolveInner(line.from, 1);
  for (let node: typeof inner | null = inner; node; node = node.parent) {
    if (/Code|BlockMath|HTMLBlock/.test(node.name)) return false;
  }
  const header = splitRow(line.text);
  if (header.length === 0 || header.every((cell) => cell === "")) return false;

  const model = { ...emptyTable(header.length, 1), header };
  const text = serializeTable(model);
  const needsGap = line.number > 1 && state.doc.line(line.number - 1).text.trim() !== "";
  const prefix = needsGap ? "\n" : "";
  const tableFrom = line.from + prefix.length;
  view.dispatch({
    changes: { from: line.from, to: line.to, insert: prefix + text },
    selection: { anchor: tableFrom },
    userEvent: "input",
  });
  focusCell(view, tableFrom, 1, 0);
  return true;
}

/** 方向鍵走到表格邊緣時進入表格，而不是整個跳過去。 */
function enterTable(direction: "up" | "down") {
  return (view: EditorView): boolean => {
    const { state } = view;
    const range = state.selection.main;
    if (!range.empty) return false;
    const line = state.doc.lineAt(range.head);
    const moved = view.moveVertically(range, direction === "down").head;
    if (direction === "down") {
      if (moved <= line.to || line.number >= state.doc.lines) return false;
      const table = tableAt(state, state.doc.line(line.number + 1).from);
      if (!table) return false;
      focusCell(view, table.from, 0, 0);
    } else {
      if (moved >= line.from || line.number <= 1) return false;
      const previous = state.doc.line(line.number - 1);
      const table = tableAt(state, previous.to);
      if (!table) return false;
      const model = parseTable(state.sliceDoc(table.from, table.to));
      focusCell(view, table.from, model ? model.rows.length : 0, 0);
    }
    return true;
  };
}

export const tableKeymap: KeyBinding[] = [
  { key: "Enter", run: createTableOnEnter },
  { key: "ArrowDown", run: enterTable("down") },
  { key: "ArrowUp", run: enterTable("up") },
  { key: "Mod-t", run: (view) => insertTable(view) },
];
