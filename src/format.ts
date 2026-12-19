// 格式化指令：粗體、斜體等行內樣式的切換，以及標題層級設定。
// 快捷鍵對照 Typora 文件的 Shortcut Keys 頁。

import {
  type ChangeSpec,
  EditorSelection,
  type StateCommand,
} from "@codemirror/state";

/**
 * 用一對標記包住選取範圍；已經包住就拿掉。沒有選取時插入一對標記並把游標放中間。
 * 前後標記相同時（`**`）只給一個；不同時（`<u>` 與 `</u>`）兩個都給。
 */
export function toggleWrap(open: string, close = open): StateCommand {
  return ({ state, dispatch }) => {
    const tr = state.changeByRange((range) => {
      const { from, to } = range;
      const before = state.sliceDoc(from - open.length, from);
      const after = state.sliceDoc(to, to + close.length);
      const inner = state.sliceDoc(from, to);

      // 標記在選取範圍外側：**|文字|**
      if (before === open && after === close) {
        return {
          changes: [
            { from: from - open.length, to: from },
            { from: to, to: to + close.length },
          ],
          range: EditorSelection.range(from - open.length, to - open.length),
        };
      }
      // 標記在選取範圍內側：|**文字**|
      if (
        inner.length >= open.length + close.length &&
        inner.startsWith(open) &&
        inner.endsWith(close)
      ) {
        return {
          changes: [
            { from, to: from + open.length },
            { from: to - close.length, to },
          ],
          range: EditorSelection.range(from, to - open.length - close.length),
        };
      }
      return {
        changes: [
          { from, insert: open },
          { from: to, insert: close },
        ],
        range: EditorSelection.range(from + open.length, to + open.length),
      };
    });
    dispatch(state.update(tr, { scrollIntoView: true, userEvent: "input" }));
    return true;
  };
}

/** 把選取到的每一行設成指定層級的標題；0 代表還原成一般段落。 */
export function setHeading(level: number): StateCommand {
  return ({ state, dispatch }) => {
    const changes: ChangeSpec[] = [];
    const seen = new Set<number>();
    for (const range of state.selection.ranges) {
      const last = state.doc.lineAt(range.to).number;
      for (let n = state.doc.lineAt(range.from).number; n <= last; n++) {
        if (seen.has(n)) continue;
        seen.add(n);
        const line = state.doc.line(n);
        const existing = /^(#{1,6})(?:[ \t]+|$)/.exec(line.text);
        const prefix = level > 0 ? "#".repeat(level) + " " : "";
        // 對同層級的標題再按一次，視為取消（與 Typora 行為一致）
        const insert = existing?.[1].length === level ? "" : prefix;
        const to = line.from + (existing ? existing[0].length : 0);
        if (state.sliceDoc(line.from, to) !== insert) {
          changes.push({ from: line.from, to, insert });
        }
      }
    }
    if (changes.length === 0) return false;
    dispatch(state.update({ changes, scrollIntoView: true, userEvent: "input" }));
    return true;
  };
}

/** 格式化指令與預設快捷鍵（對照 Typora）。實際按鍵可在偏好設定更改。 */
export const formatCommands: {
  id: string;
  label: string;
  defaultKey: string;
  run: StateCommand;
}[] = [
  { id: "bold", label: "粗體", defaultKey: "Mod-b", run: toggleWrap("**") },
  { id: "italic", label: "斜體", defaultKey: "Mod-i", run: toggleWrap("*") },
  { id: "inlineCode", label: "行內程式碼", defaultKey: "Mod-Shift-`", run: toggleWrap("`") },
  { id: "strikethrough", label: "刪除線", defaultKey: "Alt-Shift-5", run: toggleWrap("~~") },
  { id: "underline", label: "底線", defaultKey: "Mod-u", run: toggleWrap("<u>", "</u>") },
  ...[1, 2, 3, 4, 5, 6].map((level) => ({
    id: `heading${level}`,
    label: `標題 ${level}`,
    defaultKey: `Mod-${level}`,
    run: setHeading(level),
  })),
  { id: "paragraph", label: "還原成段落", defaultKey: "Mod-0", run: setHeading(0) },
];
