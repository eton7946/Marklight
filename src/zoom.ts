// 畫面縮放的級距計算。實際縮放交給 WebView 原生的縮放功能。

export const ZOOM_MIN = 0.5;
export const ZOOM_MAX = 3;
const STEP = 0.1;

/** 把任意數值整理成合法的縮放倍率：限制在範圍內，並對齊到 10% 的級距。 */
export function clampZoom(value: unknown): number {
  if (typeof value !== "number" || !Number.isFinite(value)) return 1;
  const stepped = Math.round(value / STEP) * STEP;
  return Math.round(Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, stepped)) * 100) / 100;
}

/** 放大或縮小一級。 */
export function stepZoom(current: number, direction: 1 | -1): number {
  return clampZoom(clampZoom(current) + direction * STEP);
}

export const zoomLabel = (zoom: number) => `${Math.round(zoom * 100)}%`;
