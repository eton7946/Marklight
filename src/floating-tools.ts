// 浮在編輯區上的按鈕：選取文字時出現格式按鈕，游標停在空白行時左邊出現「＋」。
//
// 兩個都用編輯器的提示框（tooltip）機制畫在文件內容之外，不會動到正在輸入的那一行，
// 輸入法選字不受影響；捲動時跟著移動、捲出畫面就隱藏。

import { type EditorState, Facet, StateEffect, StateField } from "@codemirror/state";
import {
  EditorView,
  type Tooltip,
  type TooltipView,
  ViewPlugin,
  showTooltip,
  tooltips,
} from "@codemirror/view";

import { inLiteralBlock } from "./format-state";

/** 浮出來的內容由外面提供，這裡只決定什麼時候、在哪裡出現。 */
export interface FloatingContent {
  dom: HTMLElement;
  update?: () => void;
}

export interface FloatingTools {
  selectionBar: () => FloatingContent;
  blankLine: () => FloatingContent;
}

const floatingTools = Facet.define<FloatingTools, FloatingTools | null>({
  combine: (values) => values[0] ?? null,
});

/** 選取範圍值不值得顯示格式按鈕：只有一段選取、裡面有文字，而且不在程式碼這類原樣保留的區塊裡。 */
export function selectionWantsBar(state: EditorState): boolean {
  const { ranges, main } = state.selection;
  if (ranges.length !== 1 || main.empty) return false;
  // 只看前面一小段就夠判斷有沒有文字，全選很長的文件時不必整份取出來
  if (state.sliceDoc(main.from, Math.min(main.to, main.from + 2000)).trim() === "") return false;
  return !inLiteralBlock(state, main.from) && !inLiteralBlock(state, main.to);
}

/** 游標是不是停在可以插入東西的空白行。 */
export function onBlankLine(state: EditorState): boolean {
  const { ranges, main } = state.selection;
  if (ranges.length !== 1 || !main.empty) return false;
  return state.doc.lineAt(main.head).text.trim() === "" && !inLiteralBlock(state, main.head);
}

/** 滑鼠還按著（正在拖曳選取）時先不顯示，放開才出現，免得擋住要選的文字。 */
const setPointerDown = StateEffect.define<boolean>();

function wrap(content: FloatingContent, className: string): TooltipView {
  content.dom.classList.add(className);
  return { dom: content.dom, update: () => content.update?.() };
}

// 提示框靠 create 是不是同一個函式判斷能不能沿用，所以要定義在外面
const createBar = (view: EditorView): TooltipView =>
  wrap(view.state.facet(floatingTools)!.selectionBar(), "ml-selection-bar");

const createPlus = (view: EditorView): TooltipView => ({
  ...wrap(view.state.facet(floatingTools)!.blankLine(), "ml-blank-line"),
  overlap: true,
  // 放在這一行左邊的留白裡，和文字同高
  getCoords: (pos) => {
    const caret = view.coordsAtPos(pos) ?? { left: 0, top: 0, bottom: 0 };
    const middle = (caret.top + caret.bottom) / 2 - 13;
    const left = caret.left - 34;
    return { left, right: left, top: middle, bottom: middle };
  },
});

function tooltipFor(state: EditorState, pointerDown: boolean): Tooltip | null {
  if (pointerDown || !state.facet(floatingTools)) return null;
  if (selectionWantsBar(state)) {
    return { pos: state.selection.main.from, above: true, create: createBar };
  }
  if (onBlankLine(state)) {
    return { pos: state.doc.lineAt(state.selection.main.head).from, above: false, create: createPlus };
  }
  return null;
}

interface FloatingState {
  pointerDown: boolean;
  tooltip: Tooltip | null;
}

const floatingField = StateField.define<FloatingState>({
  create: (state) => ({ pointerDown: false, tooltip: tooltipFor(state, false) }),
  update(value, tr) {
    let { pointerDown } = value;
    for (const effect of tr.effects) if (effect.is(setPointerDown)) pointerDown = effect.value;
    if (!tr.docChanged && !tr.selection && !tr.reconfigured && pointerDown === value.pointerDown) {
      return value;
    }
    return { pointerDown, tooltip: tooltipFor(tr.state, pointerDown) };
  },
  provide: (field) => showTooltip.from(field, (value) => value.tooltip),
});

const trackPointer = ViewPlugin.fromClass(
  class {
    private down = false;
    private readonly release = () => {
      if (!this.down) return;
      this.down = false;
      this.view.dispatch({ effects: setPointerDown.of(false) });
    };
    constructor(readonly view: EditorView) {
      document.addEventListener("mouseup", this.release);
      window.addEventListener("blur", this.release);
    }
    press() {
      this.down = true;
      this.view.dispatch({ effects: setPointerDown.of(true) });
    }
    destroy() {
      document.removeEventListener("mouseup", this.release);
      window.removeEventListener("blur", this.release);
    }
  },
  {
    eventHandlers: {
      mousedown(event) {
        if (event.button === 0) this.press();
        return false;
      },
    },
  },
);

export const floatingToolbar = (tools: FloatingTools) => [
  floatingTools.of(tools),
  floatingField,
  trackPointer,
  // 只在編輯區的範圍裡找位置，不要蓋到上面的工具列與旁邊的側欄
  tooltips({ tooltipSpace: (view) => view.scrollDOM.getBoundingClientRect() }),
];
