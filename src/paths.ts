// 路徑與連結的純函式，不依賴 Tauri，方便測試。

const isAbsolute = (p: string) =>
  p.startsWith("/") || /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith("\\\\");

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/** 取得檔案所在的資料夾，保留原本的分隔符號。 */
export function dirname(path: string): string {
  const index = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
  if (index < 0) return "";
  // 保留根目錄：`/a.md` → `/`，`C:\a.md` → `C:\`
  return index === 0 || path[index - 1] === ":"
    ? path.slice(0, index + 1)
    : path.slice(0, index);
}

/**
 * 把 Markdown 裡的圖片位置轉成本機絕對路徑。
 * 網路圖片、或文件還沒存檔而無法解析的相對路徑，回傳 null。
 */
export function resolveLocalPath(
  src: string,
  documentPath: string | null,
): string | null {
  if (!src || /^(https?:|data:|blob:)/i.test(src)) return null;

  let path = src.replace(/^<|>$/g, "");
  if (/^file:\/\//i.test(path)) {
    path = safeDecode(path.replace(/^file:\/\//i, ""));
    // file:///C:/a.png → C:/a.png
    return path.replace(/^\/([a-zA-Z]:)/, "$1");
  }
  path = safeDecode(path);
  if (isAbsolute(path)) return path;
  if (!documentPath) return null;

  const base = dirname(documentPath);
  const sep = base.includes("\\") && !base.includes("/") ? "\\" : "/";
  const parts = base.split(/[\\/]/);
  for (const part of path.split(/[\\/]/)) {
    if (part === "" || part === ".") continue;
    // 不往根目錄（或磁碟代號）之上退
    if (part === "..") {
      if (parts.length > 1) parts.pop();
    } else {
      parts.push(part);
    }
  }
  return parts.join(sep);
}

/** 依 GitHub 的規則把標題文字轉成錨點，用來比對 `[文字](#錨點)`。 */
export function slugify(heading: string): string {
  return heading
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}\s_-]/gu, "")
    .replace(/\s/g, "-");
}

export type LinkTarget =
  | { kind: "anchor"; slug: string }
  | { kind: "external"; url: string }
  /** 相對或絕對路徑指向的另一份文件，交給應用程式在編輯器裡開啟。 */
  | { kind: "file"; path: string }
  | { kind: "unsupported" };

/** 判斷連結點下去該做什麼。只放行常見的對外協定。 */
export function classifyLink(url: string): LinkTarget {
  const target = url.replace(/^<|>$/g, "").trim();
  if (target.startsWith("#")) {
    return { kind: "anchor", slug: safeDecode(target.slice(1)).toLowerCase() };
  }
  if (/^(https?:\/\/|mailto:)/i.test(target)) {
    return { kind: "external", url: target };
  }
  if (/^www\./i.test(target)) {
    return { kind: "external", url: `https://${target}` };
  }
  // 其餘帶協定的（javascript:、file: 等）一律不處理
  if (/^[a-z][a-z0-9+.-]*:/i.test(target) && !/^[a-zA-Z]:[\\/]/.test(target)) {
    return { kind: "unsupported" };
  }
  const path = target.replace(/[#?].*$/, "");
  if (/\.(md|markdown|mdown|txt)$/i.test(path)) return { kind: "file", path };
  return { kind: "unsupported" };
}
