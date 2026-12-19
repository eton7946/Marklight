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

import { cachedDiagram, renderDiagram } from "./diagram";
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

class DiagramWidget extends WidgetType {
  constructor(
    readonly code: string,
    readonly preview: boolean,
  ) {
    super();
  }

  eq(other: DiagramWidget) {
    return other.code === this.code && other.preview === this.preview;
  }

  toDOM(view: EditorView) {
    const el = document.createElement("div");
    el.className = this.preview ? "ml-diagram ml-diagram-preview" : "ml-diagram";

    const show = (result: { svg: string } | { error: string }) => {
      if ("svg" in result) {
        el.innerHTML = result.svg;
      } else {
        el.classList.add("ml-diagram-error");
        el.textContent = `圖表語法有誤：${result.error}`;
      }
    };

    if (this.code.trim() === "") {
      el.classList.add("ml-diagram-empty");
      el.textContent = "（空的圖表）";
    } else {
      const ready = cachedDiagram(this.code);
      if (ready) {
        show(ready);
      } else {
        el.textContent = "圖表繪製中…";
        void renderDiagram(this.code).then((result) => {
          if (!el.isConnected) return;
          show(result);
          // 高度變了，請編輯器重新量測版面
          view.requestMeasure();
        });
      }
    }

    if (!this.preview) {
      el.title = "點擊以編輯圖表";
      el.addEventListener("mousedown", (event) => {
        event.preventDefault();
        const from = view.posAtDOM(el);
        const first = view.state.doc.lineAt(from);
        const target =
          first.number < view.state.doc.lines
            ? view.state.doc.line(first.number + 1).to
            : first.to;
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

export interface TocEntry {
  level: number;
  text: string;
}

/** 文件中第 `index` 個標題的位置（點目錄項目時才查，目錄本身不必記位置）。 */
function headingPositionByIndex(state: EditorState, index: number): number | null {
  let seen = 0;
  let found: number | null = null;
  syntaxTree(state).iterate({
    enter: (ref) => {
      if (found !== null) return false;
      if (/^(?:ATX|Setext)Heading\d$/.test(ref.name)) {
        if (seen++ === index) found = ref.from;
        return false;
      }
      return /^(Document|Blockquote|BulletList|OrderedList|ListItem)$/.test(ref.name);
    },
  });
  return found;
}

class TocWidget extends WidgetType {
  constructor(readonly entries: TocEntry[]) {
    super();
  }

  // 只比標題的層級與文字。位置不比：在目錄上方打字會讓每個標題的位置都位移，
  // 若因此重建整個目錄，長文件裡每按一個鍵都要重畫上千個項目。
  eq(other: TocWidget) {
    return (
      other.entries.length === this.entries.length &&
      other.entries.every(
        (e, i) => e.level === this.entries[i].level && e.text === this.entries[i].text,
      )
    );
  }

  toDOM(view: EditorView) {
    const nav = document.createElement("nav");
    nav.className = "ml-toc";
    if (this.entries.length === 0) {
      nav.classList.add("ml-toc-empty");
      nav.textContent = "（文件還沒有標題）";
      return nav;
    }
    const top = Math.min(...this.entries.map((e) => e.level));
    this.entries.forEach((entry, index) => {
      const item = document.createElement("a");
      item.className = "ml-toc-item";
      item.style.paddingLeft = `${(entry.level - top) * 1.5}em`;
      item.textContent = entry.text || "（空白標題）";
      item.addEventListener("mousedown", (event) => {
        event.preventDefault();
        const at = headingPositionByIndex(view.state, index);
        if (at === null) return;
        view.focus();
        view.dispatch({
          selection: { anchor: at },
          effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 24 }),
        });
      });
      nav.append(item);
    });
    return nav;
  }

  ignoreEvent() {
    return true;
  }
}

/** 圍欄程式碼區塊若標成 mermaid，回傳圖表原始碼；否則回傳 null。 */
export function mermaidSource(
  state: EditorState,
  node: { from: number; to: number; getChild(name: string): { from: number; to: number } | null },
): string | null {
  const info = node.getChild("CodeInfo");
  if (!info || state.sliceDoc(info.from, info.to).trim().toLowerCase() !== "mermaid") {
    return null;
  }
  const first = state.doc.lineAt(node.from);
  const last = state.doc.lineAt(node.to);
  const closed = last.number > first.number && /^\s*(`{3,}|~{3,})\s*$/.test(last.text);
  const bodyTo = closed ? last.from - 1 : node.to;
  return first.to + 1 <= bodyTo ? state.sliceDoc(first.to + 1, bodyTo) : "";
}

/** 標題的純文字：去掉 # 與常見的行內標記。 */
function headingText(line: string): string {
  return line
    .replace(/^\s*#{1,6}\s*/, "")
    .replace(/\s+#+\s*$/, "")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__|~~|==|\*|_|`)/g, "")
    .trim();
}

function selectionOnLines(state: EditorState, from: number, to: number) {
  const start = state.doc.lineAt(from).from;
  const end = state.doc.lineAt(to).to;
  return state.selection.ranges.some((r) => r.from <= end && r.to >= start);
}

export function buildBlockDecorations(state: EditorState): DecorationSet {
  const out: Range<Decoration>[] = [];
  const tocs: { from: number; to: number }[] = [];
  const headings: TocEntry[] = [];

  /** 游標在區塊內：原始碼照常顯示，下方附預覽；否則整塊換成元件。 */
  const sourceOrWidget = (
    nodeFrom: number,
    nodeTo: number,
    sourceClass: string | null,
    make: (preview: boolean) => WidgetType,
  ) => {
    const from = state.doc.lineAt(nodeFrom).from;
    const to = state.doc.lineAt(nodeTo).to;
    if (selectionOnLines(state, nodeFrom, nodeTo)) {
      if (sourceClass) {
        const last = state.doc.lineAt(to).number;
        for (let n = state.doc.lineAt(from).number; n <= last; n++) {
          out.push(Decoration.line({ class: sourceClass }).range(state.doc.line(n).from));
        }
      }
      out.push(
        Decoration.widget({ widget: make(true), block: true, side: 1 }).range(to),
      );
    } else {
      out.push(
        Decoration.replace({ widget: make(false), block: true }).range(from, to),
      );
    }
  };

  syntaxTree(state).iterate({
    enter: (ref) => {
      const { name, from, to } = ref;
      if (name === "Table") {
        const lineFrom = state.doc.lineAt(from).from;
        out.push(
          Decoration.replace({
            widget: new TableWidget(state.sliceDoc(lineFrom, to)),
            block: true,
          }).range(lineFrom, to),
        );
        return false;
      }
      if (name === "BlockMath") {
        const source = state.sliceDoc(from, to);
        sourceOrWidget(from, to, "ml-math-source", (p) => new MathBlockWidget(source, p));
        return false;
      }
      if (name === "FencedCode") {
        const code = mermaidSource(state, ref.node);
        if (code !== null) {
          sourceOrWidget(from, to, null, (p) => new DiagramWidget(code, p));
        }
        return false;
      }
      const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(name);
      if (heading) {
        headings.push({
          level: Number(heading[1]),
          text: headingText(state.doc.lineAt(from).text),
        });
        return false;
      }
      if (name === "Paragraph") {
        if (to - from <= 8 && /^\[toc\]$/i.test(state.sliceDoc(from, to).trim())) {
          tocs.push({ from, to });
        }
        return false;
      }
      // 其餘的葉節點區塊不用往下找
      return !/^(CodeBlock|HTMLBlock)$/.test(name);
    },
  });

  // 目錄要等所有標題都收集完才能建立
  for (const toc of tocs) {
    if (selectionOnLines(state, toc.from, toc.to)) continue;
    out.push(
      Decoration.replace({ widget: new TocWidget(headings), block: true }).range(
        state.doc.lineAt(toc.from).from,
        state.doc.lineAt(toc.to).to,
      ),
    );
  }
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
