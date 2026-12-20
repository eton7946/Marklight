// 字數統計（介面端）。規則和 Rust 核心的 stats 模組相同，用在選取範圍這種
// 需要立即顯示、不值得繞一趟後端的地方。

export interface WordCount {
  words: number;
  characters: number;
}

function isCjk(code: number): boolean {
  return (
    (code >= 0x3040 && code <= 0x30ff) || // 平假名、片假名
    (code >= 0x3400 && code <= 0x4dbf) || // 擴充 A
    (code >= 0x4e00 && code <= 0x9fff) || // 基本漢字
    (code >= 0xac00 && code <= 0xd7af) || // 韓文音節
    (code >= 0xf900 && code <= 0xfaff) || // 相容漢字
    (code >= 0x20000 && code <= 0x2ffff) // 擴充 B 以後
  );
}

const WORD_CHAR = /[\p{L}\p{N}]/u;

/** 中日韓文字每字算一個詞，其他語言以空白與標點分隔；字元數不含空白。 */
export function countWords(text: string): WordCount {
  let words = 0;
  let characters = 0;
  let inWord = false;
  for (const ch of text) {
    if (!/\s/u.test(ch)) characters++;
    if (isCjk(ch.codePointAt(0)!)) {
      words++;
      inWord = false;
    } else if (WORD_CHAR.test(ch) || (inWord && (ch === "'" || ch === "’" || ch === "-"))) {
      if (!inWord) {
        words++;
        inWord = true;
      }
    } else {
      inWord = false;
    }
  }
  return { words, characters };
}

/** 一般閱讀速度的估計值：每分鐘 300 個字詞。 */
const WORDS_PER_MINUTE = 300;

/** 預估閱讀時間（分鐘，無條件進位）；沒有內容時為 0。 */
export function readingMinutes(words: number): number {
  return words <= 0 ? 0 : Math.ceil(words / WORDS_PER_MINUTE);
}
