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
    // 行首標記剛好插在游標位置時，游標要落在標記後面
    const changeSet = state.changes(changes);
    dispatch(
      state.update({
        changes: changeSet,
        selection: state.selection.map(changeSet, 1),
        scrollIntoView: true,
        userEvent: "input",
      }),
    );
    return true;
  };
}

/** 插入連結或圖片。有選取文字時當成連結文字（選到的是網址就當成網址），游標停在還沒填的那一格。 */
export function insertLink(image = false): StateCommand {
  const bang = image ? "!" : "";
  return ({ state, dispatch }) => {
    const tr = state.changeByRange((range) => {
      const selected = state.sliceDoc(range.from, range.to);
      const isUrl = /^(https?:\/\/|www\.)\S+$/i.test(selected.trim());
      const text = isUrl ? "" : selected;
      const url = isUrl ? selected.trim() : "";
      const insert = `${bang}[${text}](${url})`;
      // 文字和網址都還沒有：游標放在方括號裡；有文字：放在網址的位置
      const cursor =
        text === ""
          ? range.from + bang.length + 1
          : range.from + bang.length + 1 + text.length + 2;
      return {
        changes: { from: range.from, to: range.to, insert },
        range: EditorSelection.cursor(cursor),
      };
    });
    dispatch(state.update(tr, { scrollIntoView: true, userEvent: "input" }));
    return true;
  };
}

type LineKind = "quote" | "bullet" | "ordered" | "task";

const LIST_MARKER = /^(\s*)(?:[-*+] \[[ xX]\] |[-*+] |\d+[.)] )/;

/**
 * 切換選取各行的行首標記：引用、無序清單、有序清單、任務清單。
 * 每一行都已經是那一種就拿掉；否則全部改成那一種（原本是別種清單的會換掉標記）。
 */
export function toggleLinePrefix(kind: LineKind): StateCommand {
  return ({ state, dispatch }) => {
    const lines: { from: number; text: string }[] = [];
    const seen = new Set<number>();
    for (const range of state.selection.ranges) {
      const last = state.doc.lineAt(range.to).number;
      for (let n = state.doc.lineAt(range.from).number; n <= last; n++) {
        if (seen.has(n)) continue;
        seen.add(n);
        const line = state.doc.line(n);
        lines.push({ from: line.from, text: line.text });
      }
    }
    // 選了很多行時跳過空行，只選一行（哪怕是空的）就照做
    const targets = lines.length > 1 ? lines.filter((l) => l.text.trim() !== "") : lines;
    if (targets.length === 0) return false;

    const has: Record<LineKind, RegExp> = {
      quote: /^\s*> ?/,
      bullet: /^\s*[-*+] (?!\[[ xX]\] )/,
      ordered: /^\s*\d+[.)] /,
      task: /^\s*[-*+] \[[ xX]\] /,
    };
    const allHave = targets.every((l) => has[kind].test(l.text));

    const changes: ChangeSpec[] = [];
    targets.forEach((line, index) => {
      if (kind === "quote") {
        if (allHave) {
          const mark = has.quote.exec(line.text)![0];
          changes.push({ from: line.from, to: line.from + mark.length });
        } else {
          changes.push({ from: line.from, insert: "> " });
        }
        return;
      }
      const existing = LIST_MARKER.exec(line.text);
      const indent = existing ? existing[1] : (/^\s*/.exec(line.text)?.[0] ?? "");
      const from = line.from + indent.length;
      const to = line.from + (existing ? existing[0].length : indent.length);
      const marker = allHave
        ? ""
        : kind === "bullet"
          ? "- "
          : kind === "task"
            ? "- [ ] "
            : `${index + 1}. `;
      if (state.sliceDoc(from, to) !== marker) changes.push({ from, to, insert: marker });
    });
    if (changes.length === 0) return false;
    // 行首標記剛好插在游標位置時，游標要落在標記後面
    const changeSet = state.changes(changes);
    dispatch(
      state.update({
        changes: changeSet,
        selection: state.selection.map(changeSet, 1),
        scrollIntoView: true,
        userEvent: "input",
      }),
    );
    return true;
  };
}

/**
 * 插入區塊（程式碼區塊或公式區塊）。有選取時把選到的那幾行包起來，
 * 沒有選取時插入空的區塊並把游標放在裡面。
 */
export function insertBlock(open: string, close: string): StateCommand {
  return ({ state, dispatch }) => {
    const range = state.selection.main;
    const first = state.doc.lineAt(range.from);
    const last = state.doc.lineAt(range.to);

    if (range.empty && first.text.trim() !== "") {
      // 游標在有內容的行上：在下一行開新的區塊，不動原本的文字
      const insert = `\n\n${open}\n\n${close}`;
      dispatch(
        state.update({
          changes: { from: first.to, insert },
          selection: { anchor: first.to + 2 + open.length + 1 },
          scrollIntoView: true,
          userEvent: "input",
        }),
      );
      return true;
    }
    const body = range.empty ? "" : state.sliceDoc(first.from, last.to);
    const insert = `${open}\n${body}\n${close}`;
    dispatch(
      state.update({
        changes: { from: first.from, to: last.to, insert },
        // 空的區塊：游標在中間那一行；包住選取：游標在開頭標記後面，方便補語言名稱
        selection: { anchor: first.from + open.length + (range.empty ? 1 : 0) },
        scrollIntoView: true,
        userEvent: "input",
      }),
    );
    return true;
  };
}

/** 把選取各行的標題層級加一或減一；一般段落「加大」會變成最小的標題，H1 再加大不變。 */
export function shiftHeading(delta: 1 | -1): StateCommand {
  return ({ state, dispatch }) => {
    const changes: ChangeSpec[] = [];
    const seen = new Set<number>();
    for (const range of state.selection.ranges) {
      const lastLine = state.doc.lineAt(range.to).number;
      for (let n = state.doc.lineAt(range.from).number; n <= lastLine; n++) {
        if (seen.has(n)) continue;
        seen.add(n);
        const line = state.doc.line(n);
        const existing = /^(#{1,6})(?:[ \t]+|$)/.exec(line.text);
        const level = existing ? existing[1].length : 0;
        // delta 為 1 是「放大」：層級數字變小（H3 → H2）；段落放大變 H6
        const next = delta === 1 ? (level === 0 ? 6 : Math.max(1, level - 1)) : level === 0 ? 0 : level + 1;
        const target = next > 6 ? 0 : next;
        if (target === level) continue;
        const prefix = target > 0 ? "#".repeat(target) + " " : "";
        changes.push({
          from: line.from,
          to: line.from + (existing ? existing[0].length : 0),
          insert: prefix,
        });
      }
    }
    if (changes.length === 0) return false;
    // 行首標記剛好插在游標位置時，游標要落在標記後面
    const changeSet = state.changes(changes);
    dispatch(
      state.update({
        changes: changeSet,
        selection: state.selection.map(changeSet, 1),
        scrollIntoView: true,
        userEvent: "input",
      }),
    );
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
  { id: "headingUp", label: "標題放大一級", defaultKey: "Mod-=", run: shiftHeading(1) },
  { id: "headingDown", label: "標題縮小一級", defaultKey: "Mod--", run: shiftHeading(-1) },
  { id: "link", label: "插入連結", defaultKey: "Mod-k", run: insertLink() },
  { id: "image", label: "插入圖片", defaultKey: "Mod-Shift-i", run: insertLink(true) },
  { id: "quote", label: "引用", defaultKey: "Mod-Shift-q", run: toggleLinePrefix("quote") },
  { id: "orderedList", label: "有序清單", defaultKey: "Mod-Shift-[", run: toggleLinePrefix("ordered") },
  { id: "bulletList", label: "無序清單", defaultKey: "Mod-Shift-]", run: toggleLinePrefix("bullet") },
  { id: "taskList", label: "任務清單", defaultKey: "Mod-Shift-x", run: toggleLinePrefix("task") },
  { id: "codeBlock", label: "程式碼區塊", defaultKey: "Mod-Shift-k", run: insertBlock("```", "```") },
  { id: "mathBlock", label: "公式區塊", defaultKey: "Mod-Shift-m", run: insertBlock("$$", "$$") },
];
