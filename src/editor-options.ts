// 編輯區的顯示選項（偏好設定裡的開關），讓裝飾規則讀得到。

import { Facet } from "@codemirror/state";

export interface EditorDisplayOptions {
  /** 程式碼區塊顯示行號。 */
  codeLineNumbers: boolean;
  /** `[toc]` 目錄顯示到第幾層標題（1–6）。 */
  tocDepth: number;
}

export const DEFAULT_DISPLAY: EditorDisplayOptions = { codeLineNumbers: false, tocDepth: 6 };

export const displayOptions = Facet.define<EditorDisplayOptions, EditorDisplayOptions>({
  combine: (values) => values[0] ?? DEFAULT_DISPLAY,
});

/** 把設定值整理成 1–6 的整數；不是數字就用 6（全部顯示）。 */
export function clampTocDepth(value: unknown): number {
  const n = typeof value === "number" && Number.isFinite(value) ? Math.round(value) : 6;
  return Math.min(6, Math.max(1, n));
}
