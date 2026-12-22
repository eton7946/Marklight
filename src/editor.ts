// 編輯器的組態：共用的基本功能，加上可切換的「即時渲染」與「原始碼」兩種模式。

import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
} from "@codemirror/autocomplete";
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
} from "@codemirror/commands";
import { markdown, markdownLanguage } from "@codemirror/lang-markdown";
import {
  HighlightStyle,
  bracketMatching,
  defaultHighlightStyle,
  foldGutter,
  indentOnInput,
  syntaxHighlighting,
} from "@codemirror/language";
import { languages } from "@codemirror/language-data";
import { highlightSelectionMatches, searchKeymap } from "@codemirror/search";
import { Compartment, EditorState, type Extension } from "@codemirror/state";
import {
  EditorView,
  type KeyBinding,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

import { blockPreview } from "./block-preview";
import { emojiCompletion, languageCompletion } from "./completions";
import { richCopy } from "./copy";
import { displayOptions } from "./editor-options";
import { type FloatingTools, floatingToolbar } from "./floating-tools";
import { smartPunctuation } from "./smart-punctuation";
import { imagePaste } from "./images";
import {
  type DocumentContext,
  documentContext,
  linkClick,
  livePreview,
} from "./live-preview";
import {
  type SyntaxSettings,
  markdownExtensions,
  syntaxFacet,
} from "./markdown-ext";
import { htmlPaste } from "./paste";
import { zhTW } from "./phrases";
import { tableKeymap } from "./table-widget";
import { focusMode, typewriterMode } from "./view-modes";

export type EditorMode = "live" | "source";

/** 即時渲染模式只替程式碼上色，Markdown 本身的樣式交給裝飾處理。 */
const codeHighlight = HighlightStyle.define([
  { tag: t.keyword, color: "var(--tok-keyword)" },
  { tag: [t.string, t.special(t.string)], color: "var(--tok-string)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--tok-number)" },
  { tag: t.comment, color: "var(--tok-comment)", fontStyle: "italic" },
  { tag: [t.typeName, t.className, t.namespace], color: "var(--tok-type)" },
  {
    tag: [t.function(t.variableName), t.function(t.propertyName)],
    color: "var(--tok-function)",
  },
  { tag: t.processingInstruction, color: "var(--fg-soft)" },
  { tag: t.url, color: "var(--fg-soft)" },
]);

const modeExtensions: Record<EditorMode, Extension> = {
  live: [
    livePreview,
    blockPreview,
    keymap.of(tableKeymap),
    syntaxHighlighting(codeHighlight),
    EditorView.editorAttributes.of({ class: "ml-live" }),
  ],
  source: [
    lineNumbers(),
    highlightActiveLineGutter(),
    foldGutter(),
    highlightActiveLine(),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    EditorView.editorAttributes.of({ class: "ml-source" }),
  ],
};

/**
 * 反斜線後面的 ( 與 [ 不自動補上另一半：`\(` 是跳脫字元或公式的開頭，
 * 補成 `\()` 之後使用者再打 `\)` 就會多出一個括號。
 */
const noPairAfterBackslash = EditorView.inputHandler.of((view, from, to, text) => {
  if ((text !== "(" && text !== "[") || from !== to) return false;
  if (view.state.sliceDoc(from - 1, from) !== "\\") return false;
  view.dispatch({
    changes: { from, insert: text },
    selection: { anchor: from + 1 },
    userEvent: "input.type",
  });
  return true;
});

const modeCompartment = new Compartment();
const contextCompartment = new Compartment();
const languageCompartment = new Compartment();
const viewCompartment = new Compartment();
const keysCompartment = new Compartment();

export interface ViewModes {
  focus: boolean;
  typewriter: boolean;
  /** 輸入時轉換引號、破折號與刪節號。 */
  smartPunctuation: boolean;
  codeLineNumbers: boolean;
  tocDepth: number;
  /** 選取時浮出的按鈕與空白行的「＋」；null 代表不顯示。 */
  floating: FloatingTools | null;
}

const viewExtensions = (modes: ViewModes) => [
  modes.focus ? focusMode : [],
  modes.typewriter ? typewriterMode : [],
  // 要排在自動配對括號之前，引號才不會先被補成一對直引號
  modes.smartPunctuation ? smartPunctuation : [],
  modes.floating ? floatingToolbar(modes.floating) : [],
  displayOptions.of({ codeLineNumbers: modes.codeLineNumbers, tocDepth: modes.tocDepth }),
];

const language = (syntax: SyntaxSettings) => [
  markdown({
    base: markdownLanguage,
    codeLanguages: languages,
    extensions: markdownExtensions(syntax),
  }),
  markdownLanguage.data.of({ autocomplete: emojiCompletion }),
  markdownLanguage.data.of({ autocomplete: languageCompletion }),
  syntaxFacet.of(syntax),
];

export interface EditorOptions {
  text: string;
  mode: EditorMode;
  context: DocumentContext;
  syntax: SyntaxSettings;
  view: ViewModes;
  /** 可自訂的快捷鍵（開檔、存檔、粗體等），優先於編輯器內建鍵位。 */
  keys: KeyBinding[];
  onChange: () => void;
  /** 選取範圍改變時通知（狀態列顯示選取的字數）。 */
  onSelectionChange: () => void;
}

export function createEditorState(options: EditorOptions): EditorState {
  return EditorState.create({
    doc: options.text,
    extensions: [
      keysCompartment.of(keymap.of(options.keys)),
      EditorState.phrases.of(zhTW),
      viewCompartment.of(viewExtensions(options.view)),
      highlightSpecialChars(),
      history(),
      drawSelection(),
      dropCursor(),
      EditorState.allowMultipleSelections.of(true),
      indentOnInput(),
      bracketMatching(),
      noPairAfterBackslash,
      closeBrackets(),
      autocompletion(),
      highlightSelectionMatches(),
      EditorView.lineWrapping,
      contextCompartment.of(documentContext.of(options.context)),
      linkClick,
      imagePaste,
      richCopy,
      htmlPaste,
      modeCompartment.of(modeExtensions[options.mode]),
      languageCompartment.of(language(options.syntax)),
      keymap.of([
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...searchKeymap,
        ...historyKeymap,
        ...completionKeymap,
        indentWithTab,
      ]),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) options.onChange();
        if (update.selectionSet || update.docChanged) options.onSelectionChange();
      }),
    ],
  });
}

export function setEditorMode(view: EditorView, mode: EditorMode) {
  view.dispatch({
    effects: modeCompartment.reconfigure(modeExtensions[mode]),
  });
}

/** 文件路徑改變（例如另存新檔）後更新，相對路徑的圖片才會重新解析。 */
export function setDocumentContext(view: EditorView, context: DocumentContext) {
  view.dispatch({
    effects: contextCompartment.reconfigure(documentContext.of(context)),
  });
}

/** 偏好設定裡的擴充語法開關改變後，換一套解析規則。 */
export function setSyntaxSettings(view: EditorView, syntax: SyntaxSettings) {
  view.dispatch({ effects: languageCompartment.reconfigure(language(syntax)) });
}

export function setViewModes(view: EditorView, modes: ViewModes) {
  view.dispatch({ effects: viewCompartment.reconfigure(viewExtensions(modes)) });
}

/** 偏好設定改了快捷鍵之後，換上新的按鍵對應。 */
export function setKeys(view: EditorView, keys: KeyBinding[]) {
  view.dispatch({ effects: keysCompartment.reconfigure(keymap.of(keys)) });
}
