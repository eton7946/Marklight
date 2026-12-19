// 最近開啟的檔案與資料夾清單。純函式，清單本身存在設定裡。

/** 把 `path` 放到清單最前面；重複的拿掉，超過上限就丟掉最舊的。 */
export function addRecent(list: readonly string[], path: string, limit: number): string[] {
  // Windows 的路徑不分大小寫，同一個檔案不要出現兩次
  const same = (a: string) =>
    /^[a-zA-Z]:[\\/]/.test(path) ? a.toLowerCase() === path.toLowerCase() : a === path;
  return [path, ...list.filter((item) => !same(item))].slice(0, limit);
}

export function removeRecent(list: readonly string[], path: string): string[] {
  return list.filter((item) => item !== path);
}

/**
 * 清單裡的顯示名稱：檔名加上所在的資料夾，同名的檔案才分得出來。
 * 例如 `C:\notes\2026\計畫.md` → 「計畫.md」與「notes\2026」。
 */
export function describeRecent(path: string): { name: string; location: string } {
  const parts = path.split(/[\\/]/).filter((part) => part !== "");
  const sep = path.includes("\\") && !path.includes("/") ? "\\" : "/";
  const name = parts.pop() ?? path;
  return { name, location: parts.slice(-2).join(sep) };
}
