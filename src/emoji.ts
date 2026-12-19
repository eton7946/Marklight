// Emoji 短代碼（:smile:）。對照表有一千多筆，第一次用到時才載入。

interface EmojiEntry {
  name: string;
  emoji: string;
}

let byName: Map<string, string> | null = null;
let entries: EmojiEntry[] = [];
let loading: Promise<void> | undefined;

export function loadEmoji(): Promise<void> {
  loading ??= import("gemoji").then(({ gemoji }) => {
    const map = new Map<string, string>();
    for (const item of gemoji) {
      for (const name of item.names) map.set(name, item.emoji);
    }
    entries = [...map].map(([name, emoji]) => ({ name, emoji }));
    byName = map;
  });
  return loading;
}

export const emojiReady = () => byName !== null;

/** 短代碼對應的 emoji；對照表還沒載入或沒有這個名稱時回傳 null。 */
export function emojiFor(name: string): string | null {
  return byName?.get(name.toLowerCase()) ?? null;
}

/** 依輸入的前幾個字找候選：名稱開頭符合的排前面，其次是名稱中間包含的。 */
export function searchEmoji(query: string, limit = 40): EmojiEntry[] {
  const q = query.toLowerCase();
  const starts: EmojiEntry[] = [];
  const contains: EmojiEntry[] = [];
  for (const entry of entries) {
    if (entry.name.startsWith(q)) starts.push(entry);
    else if (entry.name.includes(q)) contains.push(entry);
  }
  const byLength = (a: EmojiEntry, b: EmojiEntry) =>
    a.name.length - b.name.length || a.name.localeCompare(b.name);
  return [...starts.sort(byLength), ...contains.sort(byLength)].slice(0, limit);
}
