// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

import { closeMenus } from "../src/menu";
import { createTool, createToolbar } from "../src/toolbar";

beforeEach(() => {
  closeMenus();
  document.body.innerHTML = "";
});

describe("createTool", () => {
  it("說明帶快捷鍵，更新時重新讀取狀態與文字", () => {
    let on = false;
    let name = "內文";
    const run = vi.fn();
    const tool = createTool({
      id: "x", label: "粗體", icon: "bold", hint: "Ctrl+B", text: () => name, pressed: () => on, disabled: () => on, run,
    });
    expect(tool.dom.title).toBe("粗體（Ctrl+B）");
    expect(tool.dom.getAttribute("aria-label")).toBe("粗體");
    expect(tool.dom.getAttribute("aria-pressed")).toBe("false");
    tool.dom.click();
    expect(run).toHaveBeenCalledTimes(1);
    [on, name] = [true, "標題 1"];
    tool.update();
    expect(tool.dom.getAttribute("aria-pressed")).toBe("true");
    expect(tool.dom.disabled).toBe(true);
    expect(tool.dom.textContent).toBe("標題 1");
  });

  it("有選單的按鈕：按一次展開、再按一次關閉", () => {
    const closed = vi.fn();
    const tool = createTool({ id: "m", label: "更多", menu: { items: () => [{ label: "甲" }], closed } });
    document.body.append(tool.dom);
    tool.dom.click();
    expect(document.querySelectorAll(".context-menu .menu-item")).toHaveLength(1);
    expect(tool.dom.getAttribute("aria-expanded")).toBe("true");
    tool.dom.click();
    expect(document.querySelector(".context-menu")).toBeNull();
    expect(tool.dom.getAttribute("aria-expanded")).toBe("false");
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

describe("展開的選單放在哪裡", () => {
  /** 按鈕在 `top` 的位置、選單高 `height` 時，選單的上緣。視窗高度是 jsdom 的 768。 */
  function menuTop(top: number, height: number): number {
    const tool = createTool({ id: "m", label: "更多", menu: { items: () => [{ label: "甲" }] } });
    document.body.append(tool.dom);
    const measure = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
      return this === tool.dom ? new DOMRect(10, top, 30, 26) : new DOMRect(0, 0, 200, height);
    });
    tool.dom.click();
    measure.mockRestore();
    return parseFloat(document.querySelector<HTMLElement>(".context-menu")!.style.top);
  }

  it("平常在按鈕下方；下面放不下就到上方；兩邊都放不下才貼齊視窗底部", () => {
    expect(menuTop(30, 300)).toBe(60);
    closeMenus();
    expect(menuTop(700, 300)).toBe(396);
    closeMenus();
    expect(menuTop(400, 600)).toBe(164);
  });
});

describe("createToolbar", () => {
  function setup(open = true) {
    const container = document.createElement("header");
    document.body.append(container);
    const state = { open };
    const tab = (id: string) => ({ id, label: id, groups: () => [{ tools: [{ id: `${id}-tool`, label: id }] }] });
    createToolbar({
      container,
      quick: () => [{ id: "save", label: "儲存" }],
      tabs: [tab("a"), tab("b")],
      end: () => [],
      initialTab: "a",
      isOpen: () => state.open,
      setOpen: (value) => (state.open = value),
      foldHint: () => "",
    });
    const actions = () =>
      [...container.querySelectorAll<HTMLElement>("#tool-panel [data-action]")].map((el) => el.dataset.action);
    const tabButton = (id: string) => container.querySelector<HTMLElement>(`[data-tool-tab="${id}"]`)!;
    return { container, state, actions, tabButton };
  }

  it("切換分頁換一組按鈕，左右方向鍵也可以", () => {
    const t = setup();
    expect(t.actions()).toEqual(["a-tool"]);
    t.tabButton("b").click();
    expect(t.actions()).toEqual(["b-tool"]);
    expect(t.tabButton("b").getAttribute("aria-selected")).toBe("true");
    t.tabButton("b").dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    expect(t.actions()).toEqual(["a-tool"]);
    expect(document.activeElement).toBe(t.tabButton("a"));
  });

  it("收合後只剩分頁，點分頁再展開", () => {
    const t = setup();
    t.container.querySelector<HTMLElement>('[data-action="toggleToolbar"]')!.click();
    expect(t.state.open).toBe(false);
    expect(t.actions()).toEqual([]);
    expect(t.container.querySelector('[data-action="save"]')).not.toBeNull();
    t.tabButton("b").click();
    expect(t.state.open).toBe(true);
    expect(t.actions()).toEqual(["b-tool"]);
  });
});
