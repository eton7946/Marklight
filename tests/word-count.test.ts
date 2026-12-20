import { describe, expect, it } from "vitest";

import { countWords, readingMinutes } from "../src/word-count";

describe("countWords（結果要和 Rust 核心一致）", () => {
  it("英文", () => {
    expect(countWords("Hello, world! It's well-known.")).toEqual({ words: 4, characters: 27 });
  });

  it("中文與中英混合", () => {
    expect(countWords("我用 Rust 寫編輯器\n第二行")).toEqual({ words: 10, characters: 13 });
  });

  it("空字串與只有空白或標點", () => {
    expect(countWords("")).toEqual({ words: 0, characters: 0 });
    expect(countWords("  \n\t ")).toEqual({ words: 0, characters: 0 });
    expect(countWords("——！？")).toEqual({ words: 0, characters: 4 });
  });

  it("擴充區的漢字與 emoji", () => {
    expect(countWords("𠮷野家").words).toBe(3);
    expect(countWords("🎉").words).toBe(0);
  });
});

describe("readingMinutes", () => {
  it("無條件進位，沒有內容是 0", () => {
    expect(readingMinutes(0)).toBe(0);
    expect(readingMinutes(1)).toBe(1);
    expect(readingMinutes(300)).toBe(1);
    expect(readingMinutes(301)).toBe(2);
  });
});
