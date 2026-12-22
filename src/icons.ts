// 工具列的圖示。都畫在 20×20 的格子上、只有線條，顏色跟著文字走，換主題不必另外處理。

const FILE = "M5 3h6.5L15 6.5V17H5zM11.5 3v3.5H15";
const LENS = "M3.5 8.5a5 5 0 1 0 10 0a5 5 0 1 0-10 0M12.2 12.2 16.5 16.5";

const PATHS = {
  // 檔案
  new: `${FILE}M10 9.5v5M7.5 12h5`,
  newWindow: "M3 4.5h14v11H3zM3 7.5h14M10 9.5v4M8 11.5h4",
  open: FILE,
  folder: "M3 4.5h5l1.5 2H17v9H3z",
  recent: "M3.5 10a6.5 6.5 0 1 0 13 0a6.5 6.5 0 1 0-13 0M10 6.5V10l2.5 1.5",
  save: "M3.5 3.5h9.5l3.5 3.5v9.5h-13zM6.5 3.5v4h6v-4M6.5 16.5v-5h7v5",
  saveAs: "M10 16.5H3.5v-13h9.5l3.5 3.5v2M6.5 3.5v4h6v-4M12 16.5l.5-2 4-4 1.5 1.5-4 4z",
  pdf: `${FILE}M7.5 10h5M7.5 13h5`,
  html: `${FILE}M8.5 9.5 7 11.5 8.5 13.5M11.5 9.5l1.5 2-1.5 2`,
  word: `${FILE}M7.2 10l1.2 4 1.6-3 1.6 3 1.2-4`,
  more: "M5 10h.01M10 10h.01M15 10h.01",
  // 編輯
  undo: "M7.5 4.5 4 8l3.5 3.5M4 8h7.5a4.25 4.25 0 0 1 0 8.5H8",
  redo: "M12.5 4.5 16 8l-3.5 3.5M16 8H8.5a4.25 4.25 0 0 0 0 8.5H12",
  cut: "M5 3l8.5 10.5M15 3 6.5 13.5M3 15a2 2 0 1 0 4 0a2 2 0 1 0-4 0M13 15a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
  copy: "M7.5 7.5h9v9h-9zM12.5 7.5v-4h-9v9h4",
  paste: "M7 4H4.5v12.5h11V4H13M7 2.75h6v3H7z",
  find: LENS,
  searchFiles:
    "M9 15.5H3v-11h5l1.5 2H17V9M10.5 12.5a2.5 2.5 0 1 0 5 0a2.5 2.5 0 1 0-5 0M15 14.5l2 2",
  // 文字
  bold: "M6 3.5h5a3.25 3.25 0 0 1 0 6.5H6zM6 10h6a3.25 3.25 0 0 1 0 6.5H6z",
  italic: "M8.5 3.5h6M5.5 16.5h6M11.5 3.5l-3 13",
  underline: "M5.5 3v6a4.5 4.5 0 0 0 9 0V3M4.5 17h11",
  strikethrough:
    "M3.5 10h13M14 6.2c-.6-1.7-2.1-2.7-4-2.7-2.3 0-4 1.2-4 3 0 1 .5 1.8 1.4 2.4M6 13.5c.5 1.9 2.1 3 4.1 3 2.4 0 4.2-1.3 4.2-3.3 0-.5-.1-.9-.3-1.2",
  inlineCode: "M7 5.5 2.5 10 7 14.5M13 5.5l4.5 4.5-4.5 4.5",
  link: "M8.5 11.5a3 3 0 0 0 4.2 0l3-3a3 3 0 0 0-4.2-4.2l-1 1M11.5 8.5a3 3 0 0 0-4.2 0l-3 3a3 3 0 0 0 4.2 4.2l1-1",
  // 段落與插入
  bulletList:
    "M8 5h9M8 10h9M8 15h9M3 5a.8.8 0 1 0 1.6 0a.8.8 0 1 0-1.6 0M3 10a.8.8 0 1 0 1.6 0a.8.8 0 1 0-1.6 0M3 15a.8.8 0 1 0 1.6 0a.8.8 0 1 0-1.6 0",
  orderedList:
    "M9 5h8M9 10h8M9 15h8M3.2 3.7 4.5 3v4.5M3 12.5c.3-.9 2.2-.9 2.2.3 0 .9-2.2 1.8-2.2 2.9h2.4",
  taskList: "M3 3.5h4.5V8H3zM3 12h4.5v4.5H3zM11 6h6M11 14h6M4.2 5.8l.8.8 1.5-1.7",
  quote: "M4 4v12M8 6h8M8 10h8M8 14h5",
  image:
    "M3 4h14v12H3zM3 13.5l4-4 3.5 3.5 2.5-2.5 4 4M12.5 7.5a1 1 0 1 0 2 0a1 1 0 1 0-2 0",
  insertTable: "M3 4h14v12H3zM3 8h14M3 12h14M8 4v12M12.5 4v12",
  codeBlock: "M3 4h14v12H3zM8 7.5 5.5 10 8 12.5M12 7.5l2.5 2.5-2.5 2.5",
  mathBlock: "M14.5 6V4h-9l5 6-5 6h9v-2",
  horizontalRule: "M3 10h14M6 5.5h8M6 14.5h8",
  plus: "M10 4v12M4 10h12",
  // 檢視
  sidebar: "M3 4h14v12H3zM8 4v12",
  preview: "M3 4h14v12H3zM10 4v12M12.5 8h2M12.5 11h2",
  source: "M6 6 2.5 10 6 14M14 6l3.5 4-3.5 4M11.5 4.5l-3 11",
  focusMode: "M3 7V3.5h4M13 3.5h4V7M17 13v3.5h-4M7 16.5H3V13M7 10h6",
  typewriterMode: "M4 10h12M10 3v4M8.5 5.5 10 7l1.5-1.5M10 17v-4M8.5 14.5 10 13l1.5 1.5",
  zoomIn: `${LENS}M6.5 8.5h4M8.5 6.5v4`,
  zoomOut: `${LENS}M6.5 8.5h4`,
  zoomReset: "M4 7l1.5-1v8M14 7l1.5-1v8M9.8 8h.01M9.8 12h.01",
  // 介面
  settings:
    "M3 6h8M15 6h2M11 6a2 2 0 1 0 4 0a2 2 0 1 0-4 0M3 14h2M9 14h8M5 14a2 2 0 1 0 4 0a2 2 0 1 0-4 0",
  down: "M5 7.5l5 5 5-5",
  up: "M5 12.5l5-5 5 5",
} as const;

export type IconName = keyof typeof PATHS;

const SVG = "http://www.w3.org/2000/svg";

export function createIcon(name: IconName, size = 17): SVGSVGElement {
  const svg = document.createElementNS(SVG, "svg");
  svg.setAttribute("viewBox", "0 0 20 20");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("class", `icon icon-${name}`);
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVG, "path");
  path.setAttribute("d", PATHS[name]);
  svg.append(path);
  return svg;
}
