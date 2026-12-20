// @vitest-environment jsdom
import { EditorSelection, EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { afterEach, describe, expect, it, vi } from "vitest";

import { richCopy, selectedText, writeRichClipboard, writeTextLater } from "../src/copy";
import { documentContext } from "../src/live-preview";

function viewOf(doc: string, ranges: [number, number][], render = vi.fn(async (md: string) => `<p>${md}</p>`)) {
  const context = { ...EditorState.create().facet(documentContext), renderForClipboard: render };
  const view = new EditorView({
    state: EditorState.create({
      doc,
      selection: EditorSelection.create(ranges.map(([a, b]) => EditorSelection.range(a, b))),
      extensions: [
        EditorState.allowMultipleSelections.of(true),
        documentContext.of(context),
        richCopy,
      ],
    }),
    parent: document.body,
  });
  return { view, render };
}

/** 假的剪貼簿：記下寫進去的內容。 */
function fakeClipboard() {
  const written: Record<string, string>[] = [];
  class Item {
    constructor(public data: Record<string, Blob | Promise<Blob>>) {}
  }
  vi.stubGlobal("ClipboardItem", Item);
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: {
      write: async (items: Item[]) => {
        const entry: Record<string, string> = {};
        for (const [type, value] of Object.entries(items[0].data)) {
          entry[type] = await (await value).text();
        }
        written.push(entry);
      },
    },
  });
  return written;
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.innerHTML = "";
});

describe("selectedText", () => {
  it("沒有選取時是空字串", () => {
    expect(selectedText(viewOf("abc", [[1, 1]]).view)).toBe("");
  });

  it("多個選取範圍以換行相接", () => {
    expect(selectedText(viewOf("**a** b _c_", [[0, 5], [8, 11]]).view)).toBe("**a**\n_c_");
  });
});

describe("複製時附上 HTML", () => {
  it("有格式的選取內容：純文字與 HTML 都寫進剪貼簿", async () => {
    const written = fakeClipboard();
    const { view, render } = viewOf("# 標題\n\n**粗體**", [[0, 12]]);
    view.contentDOM.dispatchEvent(new Event("copy", { bubbles: true, cancelable: true }));
    await settle();
    expect(render).toHaveBeenCalledWith("# 標題\n\n**粗體**");
    expect(written).toEqual([
      { "text/plain": "# 標題\n\n**粗體**", "text/html": "<p># 標題\n\n**粗體**</p>" },
    ]);
  });

  it("剪下也一樣", async () => {
    const written = fakeClipboard();
    const { view } = viewOf("a **b** c", [[2, 7]]);
    view.contentDOM.dispatchEvent(new Event("cut", { bubbles: true, cancelable: true }));
    await settle();
    expect(written[0]["text/plain"]).toBe("**b**");
  });

  it("沒有選取、或只是沒有格式的文字時不多做事", async () => {
    const written = fakeClipboard();
    for (const [doc, range] of [
      ["**粗體**", [3, 3]],
      ["普通的一句話，沒有格式。", [0, 6]],
    ] as [string, [number, number]][]) {
      const { view, render } = viewOf(doc, [range]);
      view.contentDOM.dispatchEvent(new Event("copy", { bubbles: true, cancelable: true }));
      await settle();
      expect(render).not.toHaveBeenCalled();
    }
    expect(written).toEqual([]);
  });

  it("編號清單算是有格式", async () => {
    fakeClipboard();
    const { view, render } = viewOf("1. 一\n2. 二", [[0, 9]]);
    view.contentDOM.dispatchEvent(new Event("copy", { bubbles: true, cancelable: true }));
    await settle();
    expect(render).toHaveBeenCalled();
  });
});

describe("writeRichClipboard", () => {
  it("剪貼簿不支援時回傳 false", async () => {
    vi.stubGlobal("ClipboardItem", undefined);
    expect(await writeRichClipboard("a", Promise.resolve("<p>a</p>"))).toBe(false);
  });

  it("轉換失敗時回傳 false，不丟出例外", async () => {
    fakeClipboard();
    expect(await writeRichClipboard("a", Promise.reject(new Error("壞了")))).toBe(false);
  });
});

describe("writeTextLater", () => {
  it("寫入在轉換完成前就開始，內容稍後補上", async () => {
    const written = fakeClipboard();
    let finish!: (value: string) => void;
    const done = writeTextLater(new Promise<string>((resolve) => (finish = resolve)));
    finish("<h1>標題</h1>");
    expect(await done).toBe(true);
    expect(written).toEqual([{ "text/plain": "<h1>標題</h1>" }]);
  });

  it("轉換失敗時回傳 false", async () => {
    fakeClipboard();
    expect(await writeTextLater(Promise.reject(new Error("壞了")))).toBe(false);
  });
});
