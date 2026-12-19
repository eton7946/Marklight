// 即時渲染：文件本體仍是 Markdown 純文字，只用 CodeMirror 的裝飾
// 把語法標記藏起來並套上樣式。游標所在的元素（行內）或所在的行（區塊）
// 會顯示原始語法，方便直接修改。
//
// 因為從不改寫文件內容，開檔後直接存檔的結果與原檔完全相同。

import { syntaxTree } from "@codemirror/language";
import { type EditorState, Facet, type Range } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  EditorView,
  ViewPlugin,
  type ViewUpdate,
  WidgetType,
} from "@codemirror/view";
import type { SyntaxNode } from "@lezer/common";

import { renderMath, texOf } from "./math";
import { classifyLink, resolveLocalPath, slugify } from "./paths";

/** 編輯器需要的外部資訊與能力，由應用程式注入，測試時可以換成假的。 */
export interface DocumentContext {
  /** 目前文件的絕對路徑；未存檔時為 null。 */
  path: string | null;
  /** 把本機絕對路徑轉成 WebView 能載入的網址。 */
  toAssetUrl: (absolutePath: string) => string;
  /** 用系統預設程式開啟對外連結。 */
  openExternal: (url: string) => void;
}

export const documentContext = Facet.define<DocumentContext, DocumentContext>({
  combine: (values) =>
    values[0] ?? { path: null, toAssetUrl: (p) => p, openExternal: () => {} },
});

const hide = Decoration.replace({});
const indentMark = Decoration.mark({ class: "ml-indent" });
const linkMark = Decoration.mark({
  class: "ml-link",
  attributes: { title: "按住 Ctrl 點擊開啟連結" },
});

const inlineStyles: Record<string, { cls: string; mark: string }> = {
  StrongEmphasis: { cls: "ml-strong", mark: "EmphasisMark" },
  Emphasis: { cls: "ml-em", mark: "EmphasisMark" },
  Strikethrough: { cls: "ml-strike", mark: "StrikethroughMark" },
  InlineCode: { cls: "ml-code", mark: "CodeMark" },
  Subscript: { cls: "ml-sub", mark: "SubscriptMark" },
  Superscript: { cls: "ml-sup", mark: "SuperscriptMark" },
  Highlight: { cls: "ml-mark", mark: "HighlightMark" },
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

class InlineMathWidget extends WidgetType {
  constructor(readonly source: string) {
    super();
  }
  eq(other: InlineMathWidget) {
    return other.source === this.source;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "ml-math";
    const { tex, display } = texOf(this.source);
    el.innerHTML = renderMath(tex, display);
    return el;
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
            const info = node.getChild("CodeInfo");
            for (const mark of node.getChildren("CodeMark")) {
              const line = state.doc.lineAt(mark.from);
              const opening = line.from === state.doc.lineAt(from).from;
              let cls = "ml-fence";
              if (!active) {
                if (opening && info) {
                  // 圍欄藏起來，語言名稱留作右上角的標籤
                  cls = "ml-fence ml-fence-lang";
                  out.push(hide.range(mark.from, info.from));
                } else {
                  cls = "ml-fence ml-fence-collapsed";
                }
              }
              out.push(Decoration.line({ class: cls }).range(line.from));
            }
            return;
          }

          case "BulletList":
          case "OrderedList":
            if (node.parent?.name !== "ListItem") {
              decorateListIndent(state, node, out);
            }
            return;

          // 表格與公式區塊由 block-preview.ts 整塊換成元件
          case "Table":
          case "BlockMath":
            return false;

          case "InlineMath":
            if (touches(state, from, to)) {
              out.push(Decoration.mark({ class: "ml-math-source" }).range(from, to));
            } else {
              out.push(
                Decoration.replace({
                  widget: new InlineMathWidget(state.sliceDoc(from, to)),
                }).range(from, to),
              );
            }
            return false;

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
    out.push(linkMark.range(textFrom, textTo));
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
  const raw = state.sliceDoc(url.from, url.to);
  let src: string;
  if (/^(https?:|data:image\/)/i.test(raw)) {
    src = raw;
  } else {
    const context = state.facet(documentContext);
    const local = resolveLocalPath(raw, context.path);
    // 文件還沒存檔時，相對路徑無從解析，維持顯示原始語法
    if (!local) return;
    src = context.toAssetUrl(local);
  }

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
 * 清單的縮排空白在比例字型下太窄，層級看不出來；
 * 給行首空白套上固定寬度的樣式。程式碼區塊內的縮排不動。
 */
function decorateListIndent(
  state: EditorState,
  list: SyntaxNode,
  out: Range<Decoration>[],
) {
  const tree = syntaxTree(state);
  const last = state.doc.lineAt(list.to).number;
  for (let n = state.doc.lineAt(list.from).number; n <= last; n++) {
    const line = state.doc.line(n);
    const indent = /^[ \t]+/.exec(line.text)?.[0].length ?? 0;
    if (indent === 0) continue;
    let inCode = false;
    for (
      let at: SyntaxNode | null = tree.resolveInner(line.from + indent, 1);
      at && at.from >= list.from;
      at = at.parent
    ) {
      if (at.name === "FencedCode" || at.name === "CodeBlock") inCode = true;
    }
    if (!inCode) out.push(indentMark.range(line.from, line.from + indent));
  }
}

/** 找出游標位置所在連結的目標網址；不在連結上則回傳 null。 */
export function linkTargetAt(state: EditorState, pos: number): string | null {
  const tree = syntaxTree(state);
  for (const side of [-1, 1] as const) {
    for (
      let node: SyntaxNode | null = tree.resolveInner(pos, side);
      node;
      node = node.parent
    ) {
      if (node.name === "URL") return state.sliceDoc(node.from, node.to);
      if (node.name === "Image") return null;
      if (node.name !== "Link" && node.name !== "Autolink") continue;

      const url = node.getChild("URL");
      if (url) return state.sliceDoc(url.from, url.to);

      // 參照式連結：到文件裡找對應的定義
      const marks = node.getChildren("LinkMark");
      const label =
        node.getChild("LinkLabel") ??
        (marks.length >= 2 ? { from: marks[0].from, to: marks[1].to } : null);
      if (!label) return null;
      const wanted = normalizeLabel(state.sliceDoc(label.from, label.to));
      let found: string | null = null;
      tree.iterate({
        enter: (ref) => {
          if (found !== null) return false;
          if (ref.name !== "LinkReference") return;
          const def = ref.node;
          const defLabel = def.getChild("LinkLabel");
          const defUrl = def.getChild("URL");
          if (
            defLabel &&
            defUrl &&
            normalizeLabel(state.sliceDoc(defLabel.from, defLabel.to)) === wanted
          ) {
            found = state.sliceDoc(defUrl.from, defUrl.to);
          }
          return false;
        },
      });
      return found;
    }
  }
  return null;
}

const normalizeLabel = (label: string) =>
  label.replace(/^\[|\]$/g, "").trim().replace(/\s+/g, " ").toLowerCase();

/** 找出錨點對應的標題位置。 */
export function headingPosition(state: EditorState, slug: string): number | null {
  let found: number | null = null;
  syntaxTree(state).iterate({
    enter: (ref) => {
      if (found !== null) return false;
      if (!/^(?:ATX|Setext)Heading\d$/.test(ref.name)) return;
      const line = state.doc.lineAt(ref.from).text;
      const text = line.replace(/^\s*#{1,6}\s*/, "").replace(/\s+#+\s*$/, "");
      if (slugify(text) === slug) found = ref.from;
      return false;
    },
  });
  return found;
}

/** 按住 Ctrl（macOS 為 ⌘）點擊連結：文內錨點跳到標題，對外連結交給系統開啟。 */
export const linkClick = EditorView.domEventHandlers({
  mousedown(event, view) {
    if (event.button !== 0 || !(event.ctrlKey || event.metaKey)) return false;
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (pos === null) return false;
    const url = linkTargetAt(view.state, pos);
    if (url === null) return false;

    const target = classifyLink(url);
    if (target.kind === "anchor") {
      const at = headingPosition(view.state, target.slug);
      if (at !== null) {
        view.dispatch({
          selection: { anchor: at },
          effects: EditorView.scrollIntoView(at, { y: "start", yMargin: 24 }),
        });
      }
    } else if (target.kind === "external") {
      view.state.facet(documentContext).openExternal(target.url);
    }
    event.preventDefault();
    return true;
  },
});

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
        update.state.facet(documentContext) !==
          update.startState.facet(documentContext) ||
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
