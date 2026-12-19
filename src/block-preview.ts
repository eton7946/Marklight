// 跨行的區塊元件：公式區塊與表格。
//
// 會改變行數的裝飾必須由狀態欄位提供（CodeMirror 的限制），所以和
// live-preview.ts 的行內裝飾分開。

import { syntaxTree } from "@codemirror/language";
import { type EditorState, type Range, StateField } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  WidgetType,
} from "@codemirror/view";

import { renderMath, texOf } from "./math";
import { TableWidget } from "./table-widget";

class MathBlockWidget extends WidgetType {
  constructor(
    readonly source: string,
    /** 編輯中的預覽：顯示在原始碼下方，點了不移動游標。 */
    readonly preview: boolean,
  ) {
    super();
  }

  eq(other: MathBlockWidget) {
    return other.source === this.source && other.preview === this.preview;
  }

  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = this.preview ? "ml-math-block ml-math-preview" : "ml-math-block";
    const { tex } = texOf(this.source);
    if (tex === "") {
      el.classList.add("ml-math-empty");
      el.textContent = "（空的公式）";
    } else {
      el.innerHTML = renderMath(tex, true);
    }
    if (!this.preview) {
      el.title = "點擊以編輯公式";
      el.addEventListener("mousedown", (event) => {
        event.preventDefault();
        const from = view.posAtDOM(el);
        const line = view.state.doc.lineAt(from);
        // 游標放到第一行內容上（多行寫法是 $$ 的下一行）
        const target =
          line.text.trim() === "$$" && line.number < view.state.doc.lines
            ? view.state.doc.line(line.number + 1).to
            : line.to;
        view.focus();
        view.dispatch({ selection: { anchor: target }, scrollIntoView: true });
      });
    }
    return el;
  }

  ignoreEvent() {
    return true;
  }
}

function selectionOnLines(state: EditorState, from: number, to: number) {
  const start = state.doc.lineAt(from).from;
  const end = state.doc.lineAt(to).to;
  return state.selection.ranges.some((r) => r.from <= end && r.to >= start);
}

export function buildBlockDecorations(state: EditorState): DecorationSet {
  const out: Range<Decoration>[] = [];
  syntaxTree(state).iterate({
    enter: (ref) => {
      if (ref.name === "Table") {
        const from = state.doc.lineAt(ref.from).from;
        out.push(
          Decoration.replace({
            widget: new TableWidget(state.sliceDoc(from, ref.to)),
            block: true,
          }).range(from, ref.to),
        );
        return false;
      }
      if (ref.name === "BlockMath") {
        const from = state.doc.lineAt(ref.from).from;
        const to = state.doc.lineAt(ref.to).to;
        const source = state.sliceDoc(ref.from, ref.to);
        if (selectionOnLines(state, ref.from, ref.to)) {
          for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++) {
            out.push(Decoration.line({ class: "ml-math-source" }).range(state.doc.line(n).from));
          }
          out.push(
            Decoration.widget({
              widget: new MathBlockWidget(source, true),
              block: true,
              side: 1,
            }).range(to),
          );
        } else {
          out.push(
            Decoration.replace({
              widget: new MathBlockWidget(source, false),
              block: true,
            }).range(from, to),
          );
        }
        return false;
      }
      // 這兩種區塊只會出現在容器層級，行內內容不用往下找
      return !/^(Paragraph|ATXHeading\d|SetextHeading\d|FencedCode|CodeBlock|HTMLBlock)$/.test(
        ref.name,
      );
    },
  });
  return Decoration.set(out, true);
}

export const blockPreview = StateField.define<DecorationSet>({
  create: buildBlockDecorations,
  update(value, tr) {
    if (
      tr.docChanged ||
      tr.selection ||
      syntaxTree(tr.state) !== syntaxTree(tr.startState)
    ) {
      return buildBlockDecorations(tr.state);
    }
    return value;
  },
  provide: (field) => EditorView.decorations.from(field),
});
