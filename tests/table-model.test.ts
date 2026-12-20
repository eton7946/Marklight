import { describe, expect, it } from "vitest";

import {
  deleteColumn,
  deleteRow,
  displayWidth,
  emptyTable,
  escapeCell,
  insertColumn,
  insertRow,
  parseTable,
  serializeTable,
  setAlign,
  setCell,
  splitRow,
} from "../src/table-model";

const SOURCE = `| 名稱 | 數量 | 備註 |
|:--|--:|:-:|
| 蘋果 | 3 | 紅 |
| 香蕉 | 12 | |`;

describe("splitRow", () => {
  it("跳脫的 | 不切開；行內程式碼裡沒跳脫的 | 照樣切開（GFM 規格）", () => {
    expect(splitRow("| a \\| b | `x\\|y` | c |")).toEqual(["a \\| b", "`x\\|y`", "c"]);
    expect(splitRow("| `x|y` | c |")).toEqual(["`x", "y`", "c"]);
  });

  it("落單的反引號不會把後面的儲存格吃掉", () => {
    expect(splitRow("| 打到一半的` | 第二格 | 第三格 |")).toEqual(["打到一半的`", "第二格", "第三格"]);
  });

  it("沒有外側分隔符號也能拆", () => {
    expect(splitRow("a | b")).toEqual(["a", "b"]);
  });

  it("保留中間的空儲存格", () => {
    expect(splitRow("| a |  | c |")).toEqual(["a", "", "c"]);
  });
});

describe("parseTable", () => {
  it("解析表頭、對齊與資料列", () => {
    expect(parseTable(SOURCE)).toEqual({
      prefix: "",
      header: ["名稱", "數量", "備註"],
      aligns: ["left", "right", "center"],
      rows: [
        ["蘋果", "3", "紅"],
        ["香蕉", "12", ""],
      ],
    });
  });

  it("欄數不足的列補空白，多出來的丟掉", () => {
    const model = parseTable("| a | b |\n|---|---|\n| 1 |\n| 1 | 2 | 3 |")!;
    expect(model.rows).toEqual([
      ["1", ""],
      ["1", "2"],
    ]);
  });

  it("還原跳脫字元與換行標籤", () => {
    const model = parseTable("| a |\n|---|\n| x \\| y<br>z |")!;
    expect(model.rows[0][0]).toBe("x | y\nz");
  });

  it("保留引用或縮排前綴", () => {
    const model = parseTable("> | a |\n> |---|\n> | 1 |")!;
    expect(model.prefix).toBe("> ");
    expect(serializeTable(model)).toBe("> | a   |\n> | --- |\n> | 1   |");
  });

  it("不是表格時回傳 null", () => {
    expect(parseTable("| a | b |")).toBeNull();
    expect(parseTable("| a | b |\n| 不是 | 分隔列 |")).toBeNull();
  });
});

describe("serializeTable", () => {
  it("依顯示寬度對齊，中文算兩格", () => {
    expect(serializeTable(parseTable(SOURCE)!)).toBe(
      [
        "| 名稱 | 數量 | 備註 |",
        "| :--- | ---: | :--: |",
        "| 蘋果 |    3 |  紅  |",
        "| 香蕉 |   12 |      |",
      ].join("\n"),
    );
  });

  it("輸出後再解析得到相同的模型", () => {
    const model = parseTable(SOURCE)!;
    expect(parseTable(serializeTable(model))).toEqual(model);
  });

  it("儲存格裡的 | 與換行會被跳脫", () => {
    const model = setCell(emptyTable(1, 1), 1, 0, "a|b\nc");
    const text = serializeTable(model);
    expect(text).toContain("a\\|b<br>c");
    expect(parseTable(text)!.rows[0][0]).toBe("a|b\nc");
  });

  it("escapeCell 不重複跳脫", () => {
    expect(escapeCell("a\\|b||c")).toBe("a\\|b\\|\\|c");
  });
});

describe("displayWidth", () => {
  it("全形與半形", () => {
    expect(displayWidth("abc")).toBe(3);
    expect(displayWidth("中文ab")).toBe(6);
    expect(displayWidth("（）")).toBe(4);
  });
});

describe("修改操作", () => {
  const model = parseTable(SOURCE)!;

  it("setCell 不改動原本的模型", () => {
    const next = setCell(model, 1, 1, "5");
    expect(next.rows[0][1]).toBe("5");
    expect(model.rows[0][1]).toBe("3");
    expect(setCell(model, 0, 0, "品名").header[0]).toBe("品名");
  });

  it("插入與刪除列", () => {
    expect(insertRow(model, 0).rows.map((r) => r[0])).toEqual(["", "蘋果", "香蕉"]);
    expect(insertRow(model, 2).rows.map((r) => r[0])).toEqual(["蘋果", "香蕉", ""]);
    expect(deleteRow(model, 1).rows.map((r) => r[0])).toEqual(["香蕉"]);
    expect(deleteRow(model, 0)).toBe(model);
  });

  it("插入與刪除欄", () => {
    const wider = insertColumn(model, 0);
    expect(wider.header).toEqual(["名稱", "", "數量", "備註"]);
    expect(wider.aligns).toEqual(["left", null, "right", "center"]);
    expect(wider.rows[0]).toEqual(["蘋果", "", "3", "紅"]);
    expect(insertColumn(model, -1).header[0]).toBe("");

    const narrower = deleteColumn(model, 1);
    expect(narrower.header).toEqual(["名稱", "備註"]);
    expect(narrower.rows[1]).toEqual(["香蕉", ""]);
    expect(deleteColumn(emptyTable(1, 1), 0).header.length).toBe(1);
  });

  it("設定對齊", () => {
    expect(setAlign(model, 0, "center").aligns).toEqual(["center", "right", "center"]);
    expect(serializeTable(setAlign(emptyTable(1, 0), 0, "right"))).toBe("|     |\n| --: |");
  });

  it("空白表格", () => {
    expect(serializeTable(emptyTable(2, 1))).toBe(
      "|     |     |\n| --- | --- |\n|     |     |",
    );
  });
});
