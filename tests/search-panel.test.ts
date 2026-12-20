// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import type { SearchResults } from "../src/backend";
import { SearchPanel } from "../src/search-panel";

const EMPTY: SearchResults = { files: [], total: 0, truncated: false };

function setup(root: string | null = "/notes") {
  const container = document.createElement("div");
  document.body.append(container);
  const search = vi.fn(async () => EMPTY);
  let finish!: () => void;
  const onReplaceAll = vi.fn(() => new Promise<void>((resolve) => (finish = resolve)));
  new SearchPanel({ container, getRoot: () => root, search, onOpen: () => {}, onReplaceAll });
  const [query, replacement] = [...container.querySelectorAll<HTMLInputElement>(".search-input")];
  const button = container.querySelector<HTMLButtonElement>(".search-replace-all")!;
  const type = (input: HTMLInputElement, value: string) => {
    input.value = value;
    input.dispatchEvent(new Event("input", { bubbles: true }));
  };
  return { container, search, onReplaceAll, query, replacement, button, type, finish: () => finish() };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  document.body.innerHTML = "";
});

describe("全部取代", () => {
  it("沒有輸入搜尋字串時不能按", () => {
    const t = setup();
    expect(t.button.disabled).toBe(true);
    t.type(t.query, "貓");
    expect(t.button.disabled).toBe(false);
    t.type(t.query, "");
    expect(t.button.disabled).toBe(true);
  });

  it("帶著查詢、取代文字與選項交給外面；進行中不能重複按，結束後重新搜尋", async () => {
    const t = setup();
    t.type(t.query, "貓");
    t.type(t.replacement, "狗");
    t.container.querySelector<HTMLButtonElement>('.search-toggle[title="使用正規表示式"]')!.click();
    await settle();
    t.search.mockClear();

    t.button.click();
    expect(t.onReplaceAll).toHaveBeenCalledWith("貓", "狗", { caseSensitive: false, regex: true });
    expect(t.button.disabled).toBe(true);
    t.button.click();
    expect(t.onReplaceAll).toHaveBeenCalledTimes(1);
    expect(t.search).not.toHaveBeenCalled();

    t.finish();
    await settle();
    expect(t.button.disabled).toBe(false);
    expect(t.search).toHaveBeenCalledTimes(1);
  });

  it("在取代欄按 Enter 也可以；取代成空字串代表刪除", async () => {
    const t = setup();
    t.type(t.query, "貓");
    t.replacement.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(t.onReplaceAll).toHaveBeenCalledWith("貓", "", { caseSensitive: false, regex: false });
  });

  it("沒有開啟資料夾時不動作", () => {
    const t = setup(null);
    t.type(t.query, "貓");
    t.button.click();
    expect(t.onReplaceAll).not.toHaveBeenCalled();
  });
});
