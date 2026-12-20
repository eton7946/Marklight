// 複製與剪下：剪貼簿裡同時放 Markdown 原文（純文字）與渲染後的 HTML，
// 貼到 Word、郵件這類軟體時會保留標題、粗體、表格等格式。

import { EditorView } from "@codemirror/view";

import { documentContext } from "./live-preview";

/** 選取的文字；多個選取範圍以換行相接。沒有選取任何東西時回傳空字串。 */
export function selectedText(view: EditorView): string {
  const { state } = view;
  return state.selection.ranges
    .filter((range) => !range.empty)
    .map((range) => state.sliceDoc(range.from, range.to))
    .join("\n");
}

/**
 * 把純文字與 HTML 一起寫進剪貼簿。HTML 要等後端轉換，所以交給剪貼簿一個尚未完成的結果；
 * 轉換或寫入失敗時回傳 false（此時剪貼簿裡仍是編輯器同步放進去的純文字）。
 */
export async function writeRichClipboard(text: string, html: Promise<string>): Promise<boolean> {
  if (typeof ClipboardItem === "undefined" || !navigator.clipboard?.write) return false;
  try {
    await navigator.clipboard.write([
      new ClipboardItem({
        "text/plain": new Blob([text], { type: "text/plain" }),
        "text/html": html.then((value) => new Blob([value], { type: "text/html" })),
      }),
    ]);
    return true;
  } catch {
    return false;
  }
}

/**
 * 把稍後才算得出來的文字寫進剪貼簿。寫入的動作要在使用者按下去的當下就開始，
 * 等轉換完才呼叫的話，有些 WebView 會因為「不是使用者觸發的」而拒絕。
 */
export async function writeTextLater(text: Promise<string>): Promise<boolean> {
  try {
    if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": text.then((value) => new Blob([value], { type: "text/plain" })),
        }),
      ]);
    } else {
      await navigator.clipboard.writeText(await text);
    }
    return true;
  } catch {
    return false;
  }
}

export const richCopy = EditorView.domEventHandlers({
  copy: (_event, view) => (enrich(view), false),
  cut: (_event, view) => (enrich(view), false),
});

function enrich(view: EditorView) {
  const text = selectedText(view);
  // 沒有選取（編輯器會複製整行）或只是一小段沒有格式的文字時，純文字就夠了
  if (text === "" || !/[*_`#>|[\]~=$<-]|^\s*\d+[.)]\s/m.test(text)) return;
  const { renderForClipboard } = view.state.facet(documentContext);
  // 回傳 false 讓編輯器照常處理（同步放進純文字、剪下時刪掉選取的內容）；
  // 這裡再非同步補上 HTML 版本。
  void writeRichClipboard(text, renderForClipboard(text));
}
