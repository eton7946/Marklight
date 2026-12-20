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

import { emojiFor, emojiReady, loadEmoji } from "./emoji";
import { syntaxFacet } from "./markdown-ext";
import { displayOptions } from "./editor-options";
import { renderMath, texOf } from "./math";
import { classifyLink, resolveLocalPath, slugify } from "./paths";
import { INLINE_TAGS, inlineTagStyle, parseTag, safeDimension } from "./sanitize";

/** 編輯器需要的外部資訊與能力，由應用程式注入，測試時可以換成假的。 */
export interface DocumentContext {
  /** 目前文件的絕對路徑；未存檔時為 null。 */
  path: string | null;
  /** 把本機絕對路徑轉成 WebView 能載入的網址。 */
  toAssetUrl: (absolutePath: string) => string;
  /** 用系統預設程式開啟對外連結。 */
  openExternal: (url: string) => void;
  /** 在編輯器裡開啟另一份文件（絕對路徑）。 */
  openFile: (absolutePath: string) => void;
  /**
   * 把貼上的圖片存到文件旁，回傳要寫進 Markdown 的相對路徑；
   * 存不了（例如文件還沒存檔）時回傳 null。
   */
  savePastedImage: (file: File, suggestedName: string) => Promise<string | null>;
  /** 把一段 Markdown 轉成複製到剪貼簿用的 HTML。 */
  renderForClipboard: (markdown: string) => Promise<string>;
}

export const documentContext = Facet.define<DocumentContext, DocumentContext>({
  combine: (values) =>
    values[0] ?? {
      path: null,
      toAssetUrl: (p) => p,
      openExternal: () => {},
      openFile: () => {},
      savePastedImage: async () => null,
      renderForClipboard: async () => "",
    },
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
    // 外層固定寬度，後面的文字才有固定的起點（換行後的對齊要靠它）
    const wrap = document.createElement("span");
    wrap.className = "ml-task-box";
    const box = document.createElement("input");
    box.type = "checkbox";
    box.className = "ml-task";
    box.checked = this.checked;
    wrap.append(box);
    box.addEventListener("mousedown", (event) => {
      event.preventDefault();
      // 點擊當下再查位置，避免文件改動後用到舊的偏移量
      const pos = view.posAtDOM(wrap);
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
    return wrap;
  }
  ignoreEvent() {
    return false;
  }
}

class EmojiWidget extends WidgetType {
  constructor(
    readonly emoji: string,
    readonly code: string,
  ) {
    super();
  }
  eq(other: EmojiWidget) {
    return other.emoji === this.emoji;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "ml-emoji";
    el.textContent = this.emoji;
    el.title = this.code;
    return el;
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

const ALERTS: Record<string, string> = {
  note: "備註",
  tip: "提示",
  important: "重要",
  warning: "警告",
  caution: "注意",
};
const ALERT_MARKER = /^\[!(note|tip|important|warning|caution)\]\s*$/i;

class AlertLabelWidget extends WidgetType {
  constructor(readonly kind: string) {
    super();
  }
  eq(other: AlertLabelWidget) {
    return other.kind === this.kind;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "ml-alert-label";
    el.textContent = ALERTS[this.kind];
    return el;
  }
}

type FootnoteIndex = Map<string, { from: number; text: string }>;
const footnoteIndexes = new WeakMap<object, FootnoteIndex>();

/**
 * 文件裡所有註腳定義的索引。每個文件版本只掃一次：
 * 逐一為畫面上的每個註腳去掃整份文件，在大檔案裡會拖慢每一次按鍵。
 */
function footnoteIndex(state: EditorState): FootnoteIndex {
  let index = footnoteIndexes.get(state.doc);
  if (!index) {
    index = new Map();
    let from = 0;
    for (const line of state.doc.iterLines()) {
      if (line.startsWith("[^")) {
        const match = /^\[\^([^\s\[\]]+)\]:(.*)$/.exec(line);
        // 同一個標籤重複定義時，以第一個為準
        if (match && !index.has(match[1])) {
          index.set(match[1], { from, text: match[2].trim() });
        }
      }
      from += line.length + 1;
    }
    footnoteIndexes.set(state.doc, index);
  }
  return index;
}

/** 找出註腳定義的位置與內容。 */
export function footnoteDefinition(
  state: EditorState,
  label: string,
): { from: number; text: string } | null {
  return footnoteIndex(state).get(label) ?? null;
}

class FootnoteWidget extends WidgetType {
  constructor(
    readonly label: string,
    readonly text: string | null,
  ) {
    super();
  }
  eq(other: FootnoteWidget) {
    return other.label === this.label && other.text === this.text;
  }
  toDOM(view: EditorView) {
    const el = document.createElement("sup");
    el.className = "ml-footnote";
    el.textContent = this.label;
    el.title =
      this.text === null
        ? "找不到這個註腳的定義"
        : `${this.text}\n（按住 Ctrl 點擊跳到註腳）`;
    el.addEventListener("mousedown", (event) => {
      if (!(event.ctrlKey || event.metaKey)) return;
      const target = footnoteDefinition(view.state, this.label);
      if (!target) return;
      event.preventDefault();
      view.dispatch({
        selection: { anchor: target.from },
        effects: EditorView.scrollIntoView(target.from, { y: "center" }),
      });
    });
    return el;
  }
  ignoreEvent(event: Event) {
    return event instanceof MouseEvent && (event.ctrlKey || event.metaKey);
  }
}

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    /** 來自 <img width height> 的尺寸，已驗證過只含數字、px 或百分比。 */
    readonly width: string | null = null,
    readonly height: string | null = null,
  ) {
    super();
  }
  eq(other: ImageWidget) {
    return (
      other.src === this.src &&
      other.alt === this.alt &&
      other.width === this.width &&
      other.height === this.height
    );
  }
  toDOM() {
    const img = document.createElement("img");
    img.className = "ml-image";
    img.src = this.src;
    img.alt = this.alt;
    img.title = this.alt;
    if (this.width) img.style.width = this.width;
    if (this.height) img.style.height = this.height;
    return img;
  }
}

class BreakWidget extends WidgetType {
  eq() {
    return true;
  }
  toDOM() {
    const el = document.createElement("span");
    el.className = "ml-html-br";
    el.append(document.createElement("br"));
    return el;
  }
}

/** 圖片位置 → 可以載入的網址；本機路徑無法解析（文件還沒存檔）時回傳 null。 */
function imageUrl(state: EditorState, raw: string): string | null {
  if (/^(https?:|data:image\/)/i.test(raw)) return raw;
  const context = state.facet(documentContext);
  const local = resolveLocalPath(raw, context.path);
  return local ? context.toAssetUrl(local) : null;
}

/** 這個圍欄程式碼區塊是否會被整塊換成圖表或公式。判斷要和 block-preview.ts 一致。 */
function rendersAsWidget(state: EditorState, node: SyntaxNode): boolean {
  const info = node.getChild("CodeInfo");
  const language = info ? state.sliceDoc(info.from, info.to).trim().toLowerCase() : "";
  return language === "mermaid" || (language === "math" && state.facet(syntaxFacet).mathCode);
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

  const definedLabels = () => referenceLabels(state);
  /** 已經和開始標籤配對處理過的結束標籤位置。 */
  const handledTags = new Set<number>();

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
            return decorateLink(state, node, out, definedLabels);

          case "Image":
            decorateImage(state, node, out);
            return false;

          case "Blockquote": {
            const first = state.doc.lineAt(from);
            const marker = /^\s*>\s?(.*)$/.exec(first.text)?.[1] ?? "";
            const alert = state.facet(syntaxFacet).alerts
              ? ALERT_MARKER.exec(marker.trim())
              : null;
            if (!alert) {
              lineClass(from, to, "ml-quote");
              return;
            }
            const kind = alert[1].toLowerCase();
            lineClass(from, to, `ml-quote ml-alert ml-alert-${kind}`);
            if (!onSameLines(state, first.from, first.to)) {
              const start = first.to - marker.length;
              out.push(
                Decoration.replace({ widget: new AlertLabelWidget(kind) }).range(
                  start,
                  first.to,
                ),
              );
            }
            return;
          }

          case "FootnoteReference": {
            if (touches(state, from, to)) return false;
            const label = state.sliceDoc(from + 2, to - 1);
            const def = footnoteDefinition(state, label);
            out.push(
              Decoration.replace({
                widget: new FootnoteWidget(label, def ? def.text : null),
              }).range(from, to),
            );
            return false;
          }

          case "LinkReference": {
            // `[^1]: 說明` 若剛好符合連結定義的格式，解析器會歸成 LinkReference
            const label = node.getChild("LinkLabel");
            if (label && state.sliceDoc(label.from, label.from + 2) === "[^") {
              out.push(
                Decoration.mark({ class: "ml-footnote-label" }).range(
                  label.from,
                  Math.min(label.to + 1, to),
                ),
              );
            }
            return false;
          }

          case "FootnoteLabel":
            out.push(Decoration.mark({ class: "ml-footnote-label" }).range(from, to));
            return false;

          case "QuoteMark":
            if (!onSameLines(state, from, to)) {
              out.push(hide.range(from, withTrailingSpace(state, to)));
            }
            return;

          case "FencedCode": {
            const active = onSameLines(state, from, to);
            // 沒在編輯的 Mermaid 圖表與 ```math 公式由 block-preview.ts 整塊換掉
            if (!active && rendersAsWidget(state, node)) return false;
            lineClass(from, to, "ml-codeblock");
            if (state.facet(displayOptions).codeLineNumbers) numberCodeLines(state, node, out);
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

          case "FrontMatter": {
            lineClass(from, to, "ml-frontmatter");
            for (const mark of node.getChildren("FrontMatterMark")) {
              out.push(
                Decoration.line({ class: "ml-frontmatter-mark" }).range(
                  state.doc.lineAt(mark.from).from,
                ),
              );
            }
            return false;
          }

          // 整塊的 HTML 由 block-preview.ts 換成渲染結果
          case "HTMLBlock":
            return false;

          case "Comment":
            out.push(Decoration.mark({ class: "ml-comment" }).range(from, to));
            return false;

          case "CommentBlock":
            lineClass(from, to, "ml-comment");
            return false;

          case "HTMLTag":
            decorateHtmlTag(state, node, out, handledTags);
            return false;

          case "Emoji": {
            const code = state.sliceDoc(from, to);
            const emoji = emojiFor(code.slice(1, -1));
            if (emoji && !touches(state, from, to)) {
              out.push(
                Decoration.replace({ widget: new EmojiWidget(emoji, code) }).range(from, to),
              );
            }
            return false;
          }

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

const referenceLabelCache = new WeakMap<object, Set<string>>();

/** 文件裡有定義的參照標籤。每棵語法樹只收集一次，而且不往段落等葉節點裡面找。 */
function referenceLabels(state: EditorState): Set<string> {
  const tree = syntaxTree(state);
  let labels = referenceLabelCache.get(tree);
  if (!labels) {
    const found = new Set<string>();
    tree.iterate({
      enter: (ref) => {
        if (ref.name === "LinkReference") {
          const label = ref.node.getChild("LinkLabel");
          if (label) found.add(normalizeLabel(state.sliceDoc(label.from, label.to)));
          return false;
        }
        // 連結定義只會出現在文件、引用、清單這些容器底下
        return /^(Document|Blockquote|BulletList|OrderedList|ListItem)$/.test(ref.name);
      },
    });
    labels = found;
    referenceLabelCache.set(tree, labels);
  }
  return labels;
}

function decorateLink(
  state: EditorState,
  node: SyntaxNode,
  out: Range<Decoration>[],
  definedLabels: () => Set<string>,
) {
  const marks = node.getChildren("LinkMark");
  // [文字](網址) 或 [文字][標籤]；<網址> 與裸網址維持原樣
  if (marks.length < 2 || state.sliceDoc(marks[0].from, marks[0].to) !== "[") {
    return;
  }
  const textFrom = marks[0].to;
  const textTo = marks[1].from;
  // 只有 [文字] 而文件裡沒有對應定義：那只是方括號裡的一般文字，不是連結
  if (
    marks[1].to === node.to &&
    !definedLabels().has(normalizeLabel(state.sliceDoc(node.from, node.to)))
  ) {
    return;
  }
  if (textTo > textFrom) {
    out.push(linkMark.range(textFrom, textTo));
  }
  // 只有 [文字] 沒有目標的捷徑參照，保留方括號以免看起來像一般文字
  if (marks[1].to === node.to || touches(state, node.from, node.to)) return;
  out.push(hide.range(marks[0].from, marks[0].to));
  out.push(hide.range(marks[1].from, node.to));
}

const htmlTagMark = Decoration.mark({ class: "ml-html-tag" });

/**
 * 行內的 HTML 標籤。成對的排版標籤（<u>、<span style>…）把樣式套在中間的文字上，
 * 游標不在範圍內時把標籤藏起來；<br> 與 <img> 換成實際的效果；其餘的標籤淡化顯示。
 */
function decorateHtmlTag(
  state: EditorState,
  node: SyntaxNode,
  out: Range<Decoration>[],
  handled: Set<number>,
) {
  if (handled.has(node.from)) return;
  const dim = () => out.push(htmlTagMark.range(node.from, node.to));
  const tag = parseTag(state.sliceDoc(node.from, node.to));
  if (!tag || tag.closing) return dim();
  const active = touches(state, node.from, node.to);

  if (tag.name === "br") {
    if (active) return dim();
    out.push(Decoration.replace({ widget: new BreakWidget() }).range(node.from, node.to));
    return;
  }

  if (tag.name === "img") {
    const src = tag.attributes.src ? imageUrl(state, tag.attributes.src) : null;
    if (!src) return dim();
    const widget = new ImageWidget(
      src,
      tag.attributes.alt ?? "",
      safeDimension(tag.attributes.width),
      safeDimension(tag.attributes.height),
    );
    if (active) {
      dim();
      out.push(Decoration.widget({ widget, side: 1 }).range(node.to));
    } else {
      out.push(Decoration.replace({ widget }).range(node.from, node.to));
    }
    return;
  }

  const cls = INLINE_TAGS[tag.name];
  if (!cls || tag.selfClosing) return dim();

  // 在同一個段落裡往後找對應的結束標籤，同名的巢狀標籤要算層數
  let depth = 1;
  let close: SyntaxNode | null = null;
  for (let next = node.nextSibling; next; next = next.nextSibling) {
    if (next.name !== "HTMLTag") continue;
    const other = parseTag(state.sliceDoc(next.from, next.to));
    if (!other || other.name !== tag.name || other.selfClosing) continue;
    depth += other.closing ? -1 : 1;
    if (depth === 0) {
      close = next;
      break;
    }
  }
  if (!close) return dim();
  handled.add(close.from);

  if (close.from > node.to) {
    const style = inlineTagStyle(tag);
    out.push(
      Decoration.mark({ class: cls, attributes: style ? { style } : undefined }).range(
        node.to,
        close.from,
      ),
    );
  }
  if (touches(state, node.from, close.to)) {
    dim();
    out.push(htmlTagMark.range(close.from, close.to));
  } else {
    out.push(hide.range(node.from, node.to));
    out.push(hide.range(close.from, close.to));
  }
}

function decorateImage(
  state: EditorState,
  node: SyntaxNode,
  out: Range<Decoration>[],
) {
  const url = node.getChild("URL");
  if (!url) return;
  // 文件還沒存檔時，相對路徑無從解析，維持顯示原始語法
  const src = imageUrl(state, state.sliceDoc(url.from, url.to));
  if (!src) return;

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

/** 標記後面的那個空白一起算進標記的範圍，標記的顯示寬度才能固定。 */
function withMarkerSpace(state: EditorState, to: number): number {
  return state.sliceDoc(to, to + 1) === " " ? to + 1 : to;
}

const bulletMark = Decoration.mark({ class: "ml-list-mark ml-list-bullet" });
const orderedMark = Decoration.mark({ class: "ml-list-mark ml-list-ordered" });

function decorateListItem(
  state: EditorState,
  node: SyntaxNode,
  out: Range<Decoration>[],
) {
  const mark = node.getChild("ListMark");
  if (!mark) return;
  const active = onSameLines(state, mark.from, mark.to);
  const marker = node.getChild("Task")?.getChild("TaskMarker");
  const markEnd = withMarkerSpace(state, mark.to);

  if (marker) {
    const checked = /x/i.test(state.sliceDoc(marker.from, marker.to));
    out.push(
      Decoration.line({
        class: checked ? "ml-task-line ml-task-done" : "ml-task-line",
      }).range(state.doc.lineAt(mark.from).from),
    );
    if (active) {
      out.push(bulletMark.range(mark.from, Math.min(markEnd, marker.from)));
    } else {
      out.push(hide.range(mark.from, marker.from));
      out.push(
        Decoration.replace({ widget: new CheckboxWidget(checked) }).range(
          marker.from,
          withMarkerSpace(state, marker.to),
        ),
      );
    }
    return;
  }

  const isBullet = /^[-*+]$/.test(state.sliceDoc(mark.from, mark.to));
  if (isBullet && !active) {
    out.push(Decoration.replace({ widget: new BulletWidget() }).range(mark.from, markEnd));
  } else {
    out.push((isBullet ? bulletMark : orderedMark).range(mark.from, markEnd));
  }
}

/** 每個縮排空白的寬度（rem），要和樣式表裡 .ml-indent 的設定一致。 */
const INDENT_REM = 0.75;
/** 清單標記佔的固定寬度（em），要和樣式表裡的寬度一致。 */
const BULLET_EM = 1.5;
const ORDERED_EM = 2.25;

/**
 * 清單的版面：
 * - 行首的縮排空白在比例字型下太窄，套上固定寬度，層級才看得出來
 * - 每一行加上懸掛縮排，文字太長換行後會對齊標記後面的文字，而不是縮回行首
 * 程式碼區塊內的行不動；引用裡的清單不加懸掛縮排（引用自己有左邊的留白，兩者會打架）。
 */
function decorateListIndent(
  state: EditorState,
  list: SyntaxNode,
  out: Range<Decoration>[],
) {
  const tree = syntaxTree(state);
  let inQuote = false;
  for (let at = list.parent; at; at = at.parent) {
    if (at.name === "Blockquote") inQuote = true;
  }
  const last = state.doc.lineAt(list.to).number;
  for (let n = state.doc.lineAt(list.from).number; n <= last; n++) {
    const line = state.doc.line(n);
    const indent = /^[ \t]+/.exec(line.text)?.[0] ?? "";
    let inCode = false;
    for (
      let at: SyntaxNode | null = tree.resolveInner(line.from + indent.length, 1);
      at && at.from >= list.from;
      at = at.parent
    ) {
      if (at.name === "FencedCode" || at.name === "CodeBlock") inCode = true;
    }
    if (inCode) continue;
    if (indent) out.push(indentMark.range(line.from, line.from + indent.length));
    if (inQuote || indent.includes("\t")) continue;

    const rest = line.text.slice(indent.length);
    const marker = /^\d+[.)] /.test(rest) ? ORDERED_EM : /^[-*+] /.test(rest) ? BULLET_EM : 0;
    if (indent.length === 0 && marker === 0) continue;
    const width = `${indent.length * INDENT_REM}rem + ${marker}em`;
    out.push(
      Decoration.line({
        attributes: {
          style: `padding-left: calc(${width}); text-indent: calc(-1 * (${width}));`,
        },
      }).range(line.from),
    );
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
    } else if (target.kind === "file") {
      const context = view.state.facet(documentContext);
      const path = resolveLocalPath(target.path, context.path);
      if (path) context.openFile(path);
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
/** 給程式碼區塊的內容行（不含上下的圍欄）標上行號，由樣式表顯示在左邊。 */
function numberCodeLines(state: EditorState, node: SyntaxNode, out: Range<Decoration>[]) {
  const marks = node.getChildren("CodeMark");
  if (marks.length === 0) return;
  const first = state.doc.lineAt(marks[0].from).number + 1;
  // 還沒打結尾圍欄時，區塊一路到文件結尾，最後一行也是內容
  const closed = marks.length > 1;
  const last = state.doc.lineAt(node.to).number - (closed ? 1 : 0);
  for (let n = first; n <= last; n++) {
    out.push(
      Decoration.line({ attributes: { "data-code-line": String(n - first + 1) } }).range(
        state.doc.line(n).from,
      ),
    );
  }
}

export const livePreview = ViewPlugin.fromClass(
  class {
    decorations: DecorationSet;
    stale = false;
    /** 建立裝飾時 emoji 對照表是否已經載入；載入後要重算一次。 */
    hadEmoji = emojiReady();

    constructor(view: EditorView) {
      this.decorations = buildDecorations(view.state, view.visibleRanges);
      if (!this.hadEmoji) {
        // 載入完成後送一個空的交易，觸發下面的 update 重算
        void loadEmoji().then(() => view.dispatch({}));
      }
    }

    update(update: ViewUpdate) {
      const emojiArrived = emojiReady() && !this.hadEmoji;
      const changed =
        emojiArrived ||
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        update.state.facet(documentContext) !==
          update.startState.facet(documentContext) ||
        update.state.facet(syntaxFacet) !== update.startState.facet(syntaxFacet) ||
        update.state.facet(displayOptions) !== update.startState.facet(displayOptions) ||
        syntaxTree(update.state) !== syntaxTree(update.startState);

      if (update.view.composing) {
        this.decorations = this.decorations.map(update.changes);
        this.stale ||= changed;
        return;
      }
      if (changed || this.stale) {
        this.stale = false;
        this.hadEmoji = emojiReady();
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
