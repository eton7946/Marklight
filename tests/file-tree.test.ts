import { describe, expect, it } from "vitest";

import { baseName, isWithin, rebasePath, stemLength } from "../src/file-tree";
import { addRecent, describeRecent, removeRecent } from "../src/recent";

describe("路徑關係", () => {
  it("isWithin：自己或底下才算，名稱相近的兄弟不算", () => {
    expect(isWithin("/notes/a", "/notes/a")).toBe(true);
    expect(isWithin("/notes/a/b.md", "/notes/a")).toBe(true);
    expect(isWithin("C:\\notes\\a\\b.md", "C:\\notes\\a")).toBe(true);
    expect(isWithin("/notes/ab/c.md", "/notes/a")).toBe(false);
    expect(isWithin("/notes", "/notes/a")).toBe(false);
    expect(isWithin("/x", "")).toBe(false);
  });

  it("rebasePath：資料夾改名後，底下的路徑跟著換", () => {
    expect(rebasePath("/notes/old/sub/a.md", "/notes/old", "/notes/new")).toBe("/notes/new/sub/a.md");
    expect(rebasePath("/notes/old", "/notes/old", "/notes/new")).toBe("/notes/new");
    expect(rebasePath("/notes/older/a.md", "/notes/old", "/notes/new")).toBe("/notes/older/a.md");
    expect(rebasePath("C:\\n\\old\\a.md", "C:\\n\\old", "C:\\n\\new")).toBe("C:\\n\\new\\a.md");
  });

  it("baseName 與改名時預選的範圍", () => {
    expect(baseName("/notes/a.md")).toBe("a.md");
    expect(baseName("C:\\notes\\")).toBe("notes");
    expect(stemLength("計畫.md", false)).toBe(2);
    expect(stemLength("v1.2.md", false)).toBe(4);
    expect(stemLength("無副檔名", false)).toBe(4);
    expect(stemLength(".gitkeep", false)).toBe(8);
    expect(stemLength("資料夾.v2", true)).toBe(6);
  });
});

describe("最近開啟", () => {
  it("新的放最前面，重複的不重複列，超過上限丟掉最舊的", () => {
    let list: string[] = [];
    for (const path of ["/a.md", "/b.md", "/c.md", "/a.md"]) list = addRecent(list, path, 3);
    expect(list).toEqual(["/a.md", "/c.md", "/b.md"]);
    expect(addRecent(list, "/d.md", 3)).toEqual(["/d.md", "/a.md", "/c.md"]);
  });

  it("Windows 路徑不分大小寫，POSIX 區分", () => {
    expect(addRecent(["C:\\Notes\\A.md"], "c:\\notes\\a.md", 5)).toEqual(["c:\\notes\\a.md"]);
    expect(addRecent(["/Notes/A.md"], "/notes/a.md", 5)).toEqual(["/notes/a.md", "/Notes/A.md"]);
  });

  it("移除與顯示名稱", () => {
    expect(removeRecent(["/a.md", "/b.md"], "/a.md")).toEqual(["/b.md"]);
    expect(describeRecent("C:\\Users\\eton\\notes\\2026\\計畫.md")).toEqual({
      name: "計畫.md",
      location: "notes\\2026",
    });
    expect(describeRecent("/home/eton/notes")).toEqual({ name: "notes", location: "home/eton" });
    expect(describeRecent("/a.md")).toEqual({ name: "a.md", location: "" });
  });
});
