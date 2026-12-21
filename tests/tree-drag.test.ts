// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from "vitest";

import type { Entry } from "../src/backend";
import { FileTree, canMoveInto, parentDir } from "../src/file-tree";

describe("搬移的判斷", () => {
  it("parentDir", () => {
    expect(parentDir("/notes/a/b.md")).toBe("/notes/a");
    expect(parentDir("/notes/a/")).toBe("/notes");
    expect(parentDir("C:\\notes\\a.md")).toBe("C:\\notes");
    expect(parentDir("a.md")).toBe("");
  });

  it("canMoveInto：已經在裡面、搬進自己或自己底下都不行", () => {
    expect(canMoveInto("/notes/a.md", "/notes/sub")).toBe(true);
    expect(canMoveInto("/notes/sub/a.md", "/notes")).toBe(true);
    expect(canMoveInto("/notes/a.md", "/notes")).toBe(false);
    expect(canMoveInto("/notes/sub", "/notes/sub")).toBe(false);
    expect(canMoveInto("/notes/sub", "/notes/sub/deep")).toBe(false);
    expect(canMoveInto("/notes/sub", "/notes/subway")).toBe(true);
  });
});

const dir = (path: string): Entry => ({ path, name: path.split("/").pop()!, isDir: true });
const file = (path: string): Entry => ({ path, name: path.split("/").pop()!, isDir: false });

async function setup() {
  const tree: Record<string, Entry[]> = {
    "/notes": [dir("/notes/甲"), dir("/notes/乙"), file("/notes/a.md")],
    "/notes/甲": [dir("/notes/甲/內"), file("/notes/甲/b.md")],
    "/notes/甲/內": [],
    "/notes/乙": [],
  };
  const container = document.createElement("nav");
  document.body.append(container);
  const move = vi.fn(async (path: string, target: string) => {
    if (target === "/notes/乙" && path.endsWith("壞.md")) throw "已經有同名的項目：壞.md";
    const from = path.slice(0, path.lastIndexOf("/"));
    const entry = tree[from].find((e) => e.path === path)!;
    tree[from] = tree[from].filter((e) => e !== entry);
    const moved = { ...entry, path: `${target}/${entry.name}` };
    tree[target].push(moved);
    // 資料夾搬走時，底下的路徑跟著換
    for (const key of Object.keys(tree)) {
      if (key !== path && !key.startsWith(`${path}/`)) continue;
      const rebased = moved.path + key.slice(path.length);
      tree[rebased] = tree[key].map((e) => ({ ...e, path: rebased + e.path.slice(key.length) }));
      delete tree[key];
    }
    return moved.path;
  });
  const onRenamed = vi.fn();
  const onOpen = vi.fn();
  const onError = vi.fn();
  const fileTree = new FileTree({
    container,
    listDirectory: async (path) => tree[path],
    onOpen,
    createFile: async () => "",
    createDirectory: async () => "",
    rename: async () => "",
    openInNewWindow: () => {},
    move,
    trash: async () => {},
    confirmTrash: async () => true,
    onRenamed,
    onTrashed: () => {},
    onError,
  });
  await fileTree.setRoot("/notes");
  const row = (path: string) =>
    [...container.querySelectorAll<HTMLElement>(".tree-item")].find((el) => el.dataset.path === path)!;
  const fire = (target: Element, type: string, x: number, y: number) =>
    target.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, button: 0 }));
  /** 從 `from` 按下，移到 `to` 上放開。 */
  const dragTo = (from: Element, to: Element) => {
    fire(from, "pointerdown", 10, 10);
    fire(to, "pointermove", 10, 40);
    fire(to, "pointerup", 10, 40);
  };
  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  return { tree, container, fileTree, move, onRenamed, onOpen, onError, row, fire, dragTo, settle };
}

afterEach(() => {
  document.body.innerHTML = "";
  document.body.className = "";
});

describe("檔案樹拖曳", () => {
  it("把檔案拖到資料夾上：搬進去、展開目的地、通知外面", async () => {
    const t = await setup();
    t.fileTree.setActive("/notes/a.md");
    t.fire(t.row("/notes/a.md"), "pointerdown", 10, 10);
    t.fire(t.row("/notes/乙"), "pointermove", 10, 40);
    expect(document.querySelector(".tree-drag-ghost")?.textContent).toBe("a.md");
    expect(t.row("/notes/乙").classList.contains("drop-target")).toBe(true);
    expect(document.body.classList.contains("tree-dragging")).toBe(true);
    t.fire(t.row("/notes/乙"), "pointerup", 10, 40);
    await t.settle();

    expect(t.move).toHaveBeenCalledWith("/notes/a.md", "/notes/乙");
    expect(t.onRenamed).toHaveBeenCalledWith("/notes/a.md", "/notes/乙/a.md");
    expect(document.querySelector(".tree-drag-ghost")).toBeNull();
    expect(document.body.classList.contains("tree-dragging")).toBe(false);
    // 目的地展開了，搬過去的檔案看得到，而且仍標示為目前開啟的檔案
    expect(t.row("/notes/乙").getAttribute("aria-expanded")).toBe("true");
    expect(t.row("/notes/乙/a.md").classList.contains("active")).toBe(true);
  });

  it("放在檔案上＝搬到它所在的資料夾；放在空白處＝搬到根資料夾", async () => {
    const t = await setup();
    t.row("/notes/甲").click();
    await t.settle();
    t.dragTo(t.row("/notes/a.md"), t.row("/notes/甲/b.md"));
    await t.settle();
    expect(t.move).toHaveBeenLastCalledWith("/notes/a.md", "/notes/甲");

    t.fire(t.row("/notes/甲/b.md"), "pointerdown", 10, 10);
    t.fire(t.container, "pointermove", 10, 80);
    expect(t.container.classList.contains("drop-root")).toBe(true);
    t.fire(t.container, "pointerup", 10, 80);
    await t.settle();
    expect(t.move).toHaveBeenLastCalledWith("/notes/甲/b.md", "/notes");
    expect(t.container.classList.contains("drop-root")).toBe(false);
  });

  it("不能放的地方不會搬：原本的資料夾、自己裡面、樹以外", async () => {
    const t = await setup();
    t.row("/notes/甲").click();
    await t.settle();
    const outside = document.createElement("div");
    document.body.append(outside);
    for (const [from, to] of [
      [t.row("/notes/a.md"), t.container], // 已經在根資料夾
      [t.row("/notes/甲"), t.row("/notes/甲/內")], // 搬進自己底下
      [t.row("/notes/甲"), t.row("/notes/甲")],
      [t.row("/notes/a.md"), outside],
    ]) {
      t.fire(from, "pointerdown", 10, 10);
      t.fire(to, "pointermove", 10, 60);
      expect(document.querySelector(".tree-drag-ghost")?.classList.contains("no-drop")).toBe(true);
      expect(t.container.querySelector(".drop-target")).toBeNull();
      t.fire(to, "pointerup", 10, 60);
    }
    await t.settle();
    expect(t.move).not.toHaveBeenCalled();
  });

  it("只是點一下（沒有移動超過門檻）照常開啟，不算拖曳", async () => {
    const t = await setup();
    const row = t.row("/notes/a.md");
    t.fire(row, "pointerdown", 10, 10);
    t.fire(row, "pointermove", 12, 11);
    expect(document.querySelector(".tree-drag-ghost")).toBeNull();
    t.fire(row, "pointerup", 12, 11);
    row.click();
    expect(t.onOpen).toHaveBeenCalledWith("/notes/a.md");
    expect(t.move).not.toHaveBeenCalled();
  });

  it("拖完放開時跟著來的 click 不會開啟檔案", async () => {
    const t = await setup();
    const row = t.row("/notes/a.md");
    t.fire(row, "pointerdown", 10, 10);
    t.fire(row, "pointermove", 10, 40);
    t.fire(row, "pointerup", 10, 40);
    row.click();
    expect(t.onOpen).not.toHaveBeenCalled();
    // 只吞掉那一次
    await t.settle();
    t.row("/notes/a.md").click();
    expect(t.onOpen).toHaveBeenCalledTimes(1);
  });

  it("Esc 取消拖曳", async () => {
    const t = await setup();
    t.fire(t.row("/notes/a.md"), "pointerdown", 10, 10);
    t.fire(t.row("/notes/乙"), "pointermove", 10, 40);
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    expect(document.querySelector(".tree-drag-ghost")).toBeNull();
    expect(t.container.querySelector(".drop-target")).toBeNull();
    t.fire(t.row("/notes/乙"), "pointerup", 10, 40);
    await t.settle();
    expect(t.move).not.toHaveBeenCalled();
  });

  it("搬移失敗時顯示原因，樹維持原狀", async () => {
    const t = await setup();
    t.tree["/notes"].push(file("/notes/壞.md"));
    await t.fileTree.refresh();
    t.dragTo(t.row("/notes/壞.md"), t.row("/notes/乙"));
    await t.settle();
    expect(t.onError).toHaveBeenCalledWith("已經有同名的項目：壞.md");
    expect(t.onRenamed).not.toHaveBeenCalled();
    expect(t.row("/notes/壞.md")).toBeTruthy();
  });

  it("搬資料夾時，底下展開的狀態跟著過去", async () => {
    const t = await setup();
    t.row("/notes/甲").click();
    await t.settle();
    t.row("/notes/甲/內").click();
    await t.settle();
    t.dragTo(t.row("/notes/甲"), t.row("/notes/乙"));
    await t.settle();
    expect(t.onRenamed).toHaveBeenCalledWith("/notes/甲", "/notes/乙/甲");
    expect(t.row("/notes/乙/甲").getAttribute("aria-expanded")).toBe("true");
    expect(t.row("/notes/乙/甲/內").getAttribute("aria-expanded")).toBe("true");
  });
});
