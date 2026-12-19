// 專注模式與打字機模式。
//
// 專注模式：只有游標所在的段落維持正常顯示，其餘淡化。
// 打字機模式：游標所在的行固定在視窗垂直中央。

import { syntaxTree } from "@codemirror/language";
import { EditorState, type Extension, type Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
} from "@codemirror/view";

const focused = Decoration.line({ class: "ml-focused" });

/** 游標所在的最外層區塊（段落、清單、引用、程式碼區塊…）涵蓋的行範圍。 */
export function focusedBlock(state: EditorState): { from: number; to: number } {
  const head = state.selection.main.head;
  const line = state.doc.lineAt(head);
  const top = syntaxTree(state).topNode;
  let block = top.childAfter(line.from);
  // 游標在區塊之間的空行：只標那一行
  if (!block || block.from > line.to) {
    const before = top.childBefore(head + 1);
    block = before && before.to >= line.from ? before : null;
  }
  if (!block) return { from: line.from, to: line.to };
  return {
    from: state.doc.lineAt(Math.min(block.from, line.from)).from,
    to: state.doc.lineAt(Math.max(block.to, line.from)).to,
  };
}

export function buildFocusDecorations(state: EditorState): DecorationSet {
  const { from, to } = focusedBlock(state);
  const out: Range<Decoration>[] = [];
  const last = state.doc.lineAt(to).number;
  for (let n = state.doc.lineAt(from).number; n <= last; n++) {
    out.push(focused.range(state.doc.line(n).from));
  }
  return Decoration.set(out);
}

const focusPlugin = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    constructor(view: EditorView) {
      this.decorations = buildFocusDecorations(view.state);
    }
    update(update: ViewUpdate) {
      if (
        update.docChanged ||
        update.selectionSet ||
        syntaxTree(update.state) !== syntaxTree(update.startState)
      ) {
        // 行層級的裝飾不影響組字中的文字，輸入法組字期間照常更新即可
        this.decorations = buildFocusDecorations(update.state);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

export const focusMode: Extension = [
  focusPlugin,
  EditorView.editorAttributes.of({ class: "ml-focus-mode" }),
];

/** 每次游標移動或內容改變，都把游標所在行捲到中央。 */
export const typewriterMode: Extension = [
  EditorState.transactionExtender.of((tr) =>
    tr.selection || tr.docChanged
      ? {
          effects: EditorView.scrollIntoView(tr.newSelection.main.head, {
            y: "center",
          }),
        }
      : null,
  ),
  EditorView.editorAttributes.of({ class: "ml-typewriter-mode" }),
];
