// 即時渲染：文件本體仍是 Markdown 純文字，只用 CodeMirror 的裝飾
// 把語法標記藏起來並套上樣式。游標所在的元素（行內）或所在的行（區塊）
// 會顯示原始語法，方便直接修改。
//
// 因為從不改寫文件內容，開檔後直接存檔的結果與原檔完全相同。

import { syntaxTree } from "@codemirror/language";
import type { EditorState, Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

const hide = Decoration.replace({});

const inlineStyles: Record<string, { cls: string; mark: string }> = {
  StrongEmphasis: { cls: "ml-strong", mark: "EmphasisMark" },
  Emphasis: { cls: "ml-em", mark: "EmphasisMark" },
  Strikethrough: { cls: "ml-strike", mark: "StrikethroughMark" },
  InlineCode: { cls: "ml-code", mark: "CodeMark" },
  Subscript: { cls: "ml-sub", mark: "SubscriptMark" },
  Superscript: { cls: "ml-sup", mark: "SuperscriptMark" },
};

class BulletWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "ml-bullet";
    el.textContent = "•";
    return el;
  }
}

class RuleWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "ml-hr";
    return el;
  }
}

class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super();
  }
  eq(other: CheckboxWidget) {
    return other.checked === this.checked;
  }
  toDOM(view: EditorView) {
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "ml-task";
    box.checked = this.checked;
    box.addEventListener("mousedown", (event) => {
      event.preventDefault();
      // 點擊當下再查位置，避免文件改動後用到舊的偏移量
      const pos = view.posAtDOM(box);
      const marker = view.state.sliceDoc(pos, pos + 3);
      if (!/^\[[ xX]\]$/.test(marker)) return;
      view.dispatch({
        changes: {
          from: pos + 1,
          to: pos + 2,
          insert: marker[1] === " " ? "x" : " ",
        },
      });
    });
    return box;
  }
  ignoreEvent() {
    return false;
  }
}

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
  ) {
    super();
  }
  eq(other: ImageWidget) {
    return other.src === this.src && other.alt === this.alt;
  }
  toDOM() {
    const img = document.createElement("img");
    img.className = "ml-image";
    img.src = this.src;
    img.alt = this.alt;
    img.title = this.alt;
    return img;
  }
}

/** 選取範圍是否碰到 [from, to]（含邊界）。 */
function touches(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from);
}

/** 選取範圍是否落在 [from, to] 涵蓋的那些行上。 */
function onSameLines(state: EditorState, from: number, to: number): boolean {
  const start = state.doc.lineAt(from).from;
  const end = state.doc.lineAt(to).to;
  return touches(state, start, end);
}

/** 標記後面緊接的空白一起隱藏，例如 `# ` 或 `> `。 */
function withTrailingSpace(state: EditorState, to: number): number {
  return state.sliceDoc(to, to + 1) === " " ? to + 1 : to;
}

/**
 * 計算指定範圍內的裝飾。純函式，只依賴編輯器狀態，方便測試。
 */
export function buildDecorations(
  state: EditorState,
  ranges: readonly { from: number; to: number }[] = [
    { from: 0, to: state.doc.length },
  ],
): DecorationSet {
  const out: Range<Decoration>[] = [];
  const tree = syntaxTree(state);

  const lineClass = (from: number, to: number, cls: string) => {
    const last = state.doc.lineAt(to).number;
    for (let n = state.doc.lineAt(from).number; n <= last; n++) {
      out.push(Decoration.line({ class: cls }).range(state.doc.line(n).from));
    }
  };

  for (const range of ranges) {
    tree.iterate({
      from: range.from,
      to: range.to,
      enter: (ref) => {
        const { name, from, to } = ref;
        const node = ref.node;

        const inline = inlineStyles[name];
        if (inline) {
          out.push(Decoration.mark({ class: inline.cls }).range(from, to));
          if (!touches(state, from, to)) {
            for (const mark of node.getChildren(inline.mark)) {
              out.push(hide.range(mark.from, mark.to));
            }
          }
          return;
        }

        const heading = /^(?:ATX|Setext)Heading(\d)$/.exec(name);
        if (heading) {
          lineClass(from, to, `ml-heading ml-h${heading[1]}`);
          if (name.startsWith("ATX") && !onSameLines(state, from, to)) {
            for (const mark of node.getChildren("HeaderMark")) {
              // 開頭的 # 連同空白一起藏；結尾的 # 只藏標記本身
              const end =
                mark.from === from ? withTrailingSpace(state, mark.to) : mark.to;
              out.push(hide.range(mark.from, end));
            }
          }
          return;
        }

        switch (name) {
          case "Link":
            return decorateLink(state, node, out);

          case "Image":
            decorateImage(state, node, out);
            return false;

          case "Blockquote":
            lineClass(from, to, "ml-quote");
            return;

          case "QuoteMark":
            if (!onSameLines(state, from, to)) {
              out.push(hide.range(from, withTrailingSpace(state, to)));
            }
            return;

          case "FencedCode": {
            lineClass(from, to, "ml-codeblock");
            const active = onSameLines(state, from, to);
            for (const mark of node.getChildren("CodeMark")) {
              const line = state.doc.lineAt(mark.from);
              out.push(
                Decoration.line({
                  class: active ? "ml-fence" : "ml-fence ml-fence-idle",
                }).range(line.from),
              );
            }
            return;
          }

          case "Table":
            lineClass(from, to, "ml-table");
            return;

          case "HorizontalRule":
            if (!onSameLines(state, from, to)) {
              out.push(
                Decoration.replace({ widget: new RuleWidget() }).range(from, to),
              );
            }
            return;

          case "ListItem":
            decorateListItem(state, node, out);
            return;
        }
        return;
      },
    });
  }

  return Decoration.set(out, true);
}

function decorateLink(
  state: EditorState,
  node: SyntaxNode,
  out: Range<Decoration>[],
) {
  const marks = node.getChildren("LinkMark");
  // [文字](網址) 或 [文字][標籤]；<網址> 與裸網址維持原樣
  if (marks.length < 2 || state.sliceDoc(marks[0].from, marks[0].to) !== "[") {
    return;
  }
  const textFrom = marks[0].to;
  const textTo = marks[1].from;
  if (textTo > textFrom) {
    out.push(Decoration.mark({ class: "ml-link" }).range(textFrom, textTo));
  }
  // 只有 [文字] 沒有目標的捷徑參照，保留方括號以免看起來像一般文字
  if (marks[1].to === node.to || touches(state, node.from, node.to)) return;
  out.push(hide.range(marks[0].from, marks[0].to));
  out.push(hide.range(marks[1].from, node.to));
}

function decorateImage(
  state: EditorState,
  node: SyntaxNode,
  out: Range<Decoration>[],
) {
  const url = node.getChild("URL");
  if (!url) return;
  const src = state.sliceDoc(url.from, url.to);
  // 本機圖片要等階段 5 接上檔案協定；目前只顯示網路圖片
  if (!/^(https?:|data:image\/)/i.test(src)) return;

  const marks = node.getChildren("LinkMark");
  const alt =
    marks.length >= 2 ? state.sliceDoc(marks[0].to, marks[1].from) : "";
  const widget = new ImageWidget(src, alt);
  if (touches(state, node.from, node.to)) {
    // 編輯中：原始碼照常顯示，圖片跟在後面
    out.push(Decoration.widget({ widget, side: 1 }).range(node.to));
  } else {
    out.push(Decoration.replace({ widget }).range(node.from, node.to));
  }
}

function decorateListItem(
  state: EditorState,
  node: SyntaxNode,
  out: Range<Decoration>[],
) {
  const mark = node.getChild("ListMark");
  if (!mark) return;
  const active = onSameLines(state, mark.from, mark.to);
  const marker = node.getChild("Task")?.getChild("TaskMarker");

  if (marker) {
    const checked = /x/i.test(state.sliceDoc(marker.from, marker.to));
    out.push(
      Decoration.line({
        class: checked ? "ml-task-line ml-task-done" : "ml-task-line",
      }).range(state.doc.lineAt(mark.from).from),
    );
    if (!active) {
      out.push(hide.range(mark.from, marker.from));
      out.push(
        Decoration.replace({ widget: new CheckboxWidget(checked) }).range(
          marker.from,
          marker.to,
        ),
      );
    }
    return;
  }

  const isBullet = /^[-*+]$/.test(state.sliceDoc(mark.from, mark.to));
  if (isBullet && !active) {
    out.push(
      Decoration.replace({ widget: new BulletWidget() }).range(
        mark.from,
        mark.to,
      ),
    );
  } else {
    out.push(Decoration.mark({ class: "ml-list-mark" }).range(mark.from, mark.to));
  }
}

/**
 * 即時渲染外掛。
 *
 * 輸入法組字期間不重算裝飾：在組字中的文字周圍增減裝飾會讓瀏覽器中斷組字，
 * 造成吃字或游標亂跳。組字結束後再一次補算。
 */
export const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    stale = false;

    constructor(view: EditorView) {
      this.decorations = buildDecorations(view.state, view.visibleRanges);
    }

    update(update: ViewUpdate) {
      const changed =
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        syntaxTree(update.state) !== syntaxTree(update.startState);

      if (update.view.composing) {
        this.decorations = this.decorations.map(update.changes);
        this.stale ||= changed;
        return;
      }
      if (changed || this.stale) {
        this.stale = false;
        this.decorations = buildDecorations(
          update.state,
          update.view.visibleRanges,
        );
      }
    }
  },
  {
    decorations: (plugin) => plugin.decorations,
    eventHandlers: {
      compositionend(_event, view) {
        // 組字結束不一定會帶來新的交易，主動觸發一次更新來補算
        setTimeout(() => view.dispatch({}), 0);
      },
    },
  },
);
