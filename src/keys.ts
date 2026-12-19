// 快捷鍵設定：把按鍵事件轉成 CodeMirror 的按鍵寫法、顯示用的文字，以及衝突檢查。
// 純函式，不依賴編輯器。

export interface KeyEventLike {
  key: string;
  code: string;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
  shiftKey: boolean;
}

const MODIFIER_KEYS = new Set(["Control", "Shift", "Alt", "Meta", "AltGraph", "CapsLock"]);

const PUNCTUATION: Record<string, string> = {
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Slash: "/",
  Minus: "-",
  Equal: "=",
  Backquote: "`",
  Comma: ",",
  Period: ".",
  Semicolon: ";",
  Quote: "'",
};

/** 可以不帶修飾鍵單獨當快捷鍵的按鍵。其他按鍵單獨按是在打字，不能拿來設定。 */
const STANDALONE = /^(F\d{1,2}|Escape)$/;

/**
 * 把按下的組合鍵轉成 CodeMirror 的寫法，例如 `Mod-Shift-s`。
 * `Mod` 在 macOS 是 ⌘、其他平台是 Ctrl。只按修飾鍵、或不適合當快捷鍵時回傳 null。
 */
export function keyFromEvent(event: KeyEventLike, mac: boolean): string | null {
  if (MODIFIER_KEYS.has(event.key)) return null;

  // 用實體按鍵位置取字母、數字與符號，Shift+5 才會是 5 而不是 %、Shift+[ 才會是 [ 而不是 {
  let base: string;
  if (/^Key[A-Z]$/.test(event.code)) base = event.code.slice(3).toLowerCase();
  else if (/^Digit\d$/.test(event.code)) base = event.code.slice(5);
  else if (event.code in PUNCTUATION) base = PUNCTUATION[event.code];
  else if (event.key === " ") base = "Space";
  else base = event.key.length === 1 ? event.key.toLowerCase() : event.key;

  const mod = mac ? event.metaKey : event.ctrlKey;
  const parts: string[] = [];
  if (mod) parts.push("Mod");
  if (mac && event.ctrlKey) parts.push("Ctrl");
  if (!mac && event.metaKey) parts.push("Meta");
  if (event.altKey) parts.push("Alt");
  if (event.shiftKey) parts.push("Shift");

  const hasCommandModifier = mod || event.altKey || (mac ? event.ctrlKey : event.metaKey);
  if (!hasCommandModifier && !STANDALONE.test(base)) return null;
  return [...parts, base].join("-");
}

const DISPLAY: Record<string, string> = {
  ArrowUp: "↑",
  ArrowDown: "↓",
  ArrowLeft: "←",
  ArrowRight: "→",
  Escape: "Esc",
  Space: "空白鍵",
  "`": "`",
};

/** 顯示給使用者看的寫法，例如 `Ctrl+Shift+S`。 */
export function formatKey(key: string, mac: boolean): string {
  if (!key) return "未設定";
  const parts = key.split("-");
  // 按鍵本身就是 "-" 時，split 會多出空字串
  const base = key.endsWith("-") ? "-" : parts.pop()!;
  const mods = key.endsWith("-") ? parts.slice(0, -2) : parts;
  const names = mods.map((m) =>
    m === "Mod" ? (mac ? "⌘" : "Ctrl") : m === "Meta" ? (mac ? "⌘" : "Win") : m === "Alt" && mac ? "⌥" : m,
  );
  const shown = DISPLAY[base] ?? (base.length === 1 ? base.toUpperCase() : base);
  return [...names, shown].join("+");
}

export interface KeyedCommand {
  id: string;
  label: string;
  defaultKey: string;
}

/** 每個指令實際使用的按鍵：有自訂就用自訂的，否則用預設值。空字串代表停用。 */
export function effectiveKeys(
  commands: readonly KeyedCommand[],
  overrides: Record<string, string>,
): Map<string, string> {
  return new Map(
    commands.map((c) => [c.id, typeof overrides[c.id] === "string" ? overrides[c.id] : c.defaultKey]),
  );
}

/** 找出已經使用這個按鍵的另一個指令。 */
export function findConflict(
  commands: readonly KeyedCommand[],
  overrides: Record<string, string>,
  id: string,
  key: string,
): KeyedCommand | null {
  if (!key) return null;
  const keys = effectiveKeys(commands, overrides);
  return commands.find((c) => c.id !== id && keys.get(c.id) === key) ?? null;
}

/** 設定某個指令的按鍵；與預設值相同時移除自訂紀錄，設定檔才不會越存越多。 */
export function withKey(
  commands: readonly KeyedCommand[],
  overrides: Record<string, string>,
  id: string,
  key: string,
): Record<string, string> {
  const next = { ...overrides };
  if (commands.find((c) => c.id === id)?.defaultKey === key) delete next[id];
  else next[id] = key;
  return next;
}
