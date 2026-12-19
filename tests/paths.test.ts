import { describe, expect, it } from "vitest";

import { classifyLink, dirname, resolveLocalPath, slugify } from "../src/paths";

describe("dirname", () => {
  it("POSIX 與 Windows 路徑", () => {
    expect(dirname("/home/eton/notes/a.md")).toBe("/home/eton/notes");
    expect(dirname("C:\\Users\\eton\\a.md")).toBe("C:\\Users\\eton");
    expect(dirname("/a.md")).toBe("/");
    expect(dirname("C:\\a.md")).toBe("C:\\");
    expect(dirname("a.md")).toBe("");
  });
});

describe("resolveLocalPath", () => {
  const posix = "/home/eton/notes/a.md";
  const win = "C:\\Users\\eton\\notes\\a.md";

  it("網路與內嵌圖片不處理", () => {
    expect(resolveLocalPath("https://x/y.png", posix)).toBeNull();
    expect(resolveLocalPath("data:image/png;base64,AA", posix)).toBeNull();
  });

  it("相對路徑以文件所在資料夾為基準", () => {
    expect(resolveLocalPath("img/a.png", posix)).toBe("/home/eton/notes/img/a.png");
    expect(resolveLocalPath("./img/a.png", posix)).toBe("/home/eton/notes/img/a.png");
    expect(resolveLocalPath("../assets/a.png", posix)).toBe("/home/eton/assets/a.png");
  });

  it("Windows 路徑沿用反斜線", () => {
    expect(resolveLocalPath("img/a.png", win)).toBe("C:\\Users\\eton\\notes\\img\\a.png");
    expect(resolveLocalPath("..\\a.png", win)).toBe("C:\\Users\\eton\\a.png");
  });

  it("不會退到根目錄之上", () => {
    expect(resolveLocalPath("../../../../../a.png", posix)).toBe("/a.png");
    expect(resolveLocalPath("..\\..\\..\\..\\..\\a.png", win)).toBe("C:\\a.png");
  });

  it("絕對路徑與 file:// 直接使用", () => {
    expect(resolveLocalPath("/tmp/a.png", posix)).toBe("/tmp/a.png");
    expect(resolveLocalPath("D:\\pic\\a.png", posix)).toBe("D:\\pic\\a.png");
    expect(resolveLocalPath("file:///tmp/a%20b.png", null)).toBe("/tmp/a b.png");
    expect(resolveLocalPath("file:///C:/pic/a.png", null)).toBe("C:/pic/a.png");
  });

  it("解開網址編碼與角括號", () => {
    expect(resolveLocalPath("img/%E5%9C%96%20.png", posix)).toBe("/home/eton/notes/img/圖 .png");
    expect(resolveLocalPath("<img/a b.png>", posix)).toBe("/home/eton/notes/img/a b.png");
    expect(resolveLocalPath("img/100%.png", posix)).toBe("/home/eton/notes/img/100%.png");
  });

  it("文件未存檔時無法解析相對路徑", () => {
    expect(resolveLocalPath("img/a.png", null)).toBeNull();
  });
});

describe("slugify", () => {
  it("比照 GitHub 的錨點規則", () => {
    expect(slugify("Hello World")).toBe("hello-world");
    expect(slugify("  安裝與 設定！ ")).toBe("安裝與-設定");
    expect(slugify("What's New?")).toBe("whats-new");
    expect(slugify("a_b-c")).toBe("a_b-c");
  });
});

describe("classifyLink", () => {
  it("文內錨點", () => {
    expect(classifyLink("#%E5%AE%89%E8%A3%9D")).toEqual({ kind: "anchor", slug: "安裝" });
    expect(classifyLink("#Hello-World")).toEqual({ kind: "anchor", slug: "hello-world" });
  });

  it("對外連結", () => {
    expect(classifyLink("https://example.com")).toEqual({ kind: "external", url: "https://example.com" });
    expect(classifyLink("<mailto:a@b.c>")).toEqual({ kind: "external", url: "mailto:a@b.c" });
    expect(classifyLink("www.example.com")).toEqual({ kind: "external", url: "https://www.example.com" });
  });

  it("指向其他文件的路徑", () => {
    expect(classifyLink("./other.md")).toEqual({ kind: "file", path: "./other.md" });
    expect(classifyLink("../docs/a.markdown#安裝")).toEqual({ kind: "file", path: "../docs/a.markdown" });
    expect(classifyLink("C:\\notes\\a.md")).toEqual({ kind: "file", path: "C:\\notes\\a.md" });
    expect(classifyLink("<my notes.txt>")).toEqual({ kind: "file", path: "my notes.txt" });
  });

  it("不是文件的檔案不在編輯器裡開", () => {
    for (const url of ["./a.png", "setup.exe", "folder/", "script.sh"]) {
      expect(classifyLink(url)).toEqual({ kind: "unsupported" });
    }
  });

  it("其他協定一律不開啟", () => {
    for (const url of ["javascript:alert(1)", "file:///etc/passwd", "vbscript:x", "data:text/html,x", ""]) {
      expect(classifyLink(url)).toEqual({ kind: "unsupported" });
    }
  });
});
