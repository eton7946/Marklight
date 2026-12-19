// 表格的資料模型：解析 GFM 表格原始碼、修改、再輸出成對齊好的 Markdown。
// 純函式，不依賴編輯器。

export type Align = "left" | "center" | "right" | null;

export interface TableModel {
  /** 表格前的縮排或引用前綴（例如 `> `），輸出時每行都會加回去。 */
  prefix: string;
  header: string[];
  aligns: Align[];
  rows: string[][];
}

/** 把一行拆成儲存格。`\|` 與行內程式碼裡的 `|` 不算分隔符號。 */
export function splitRow(line: string): string[] {
  const cells: string[] = [];
  let current = "";
  let inCode = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === "\\" && i + 1 < line.length) {
      current += ch + line[i + 1];
      i++;
    } else if (ch === "`") {
      inCode = !inCode;
      current += ch;
    } else if (ch === "|" && !inCode) {
      cells.push(current);
      current = "";
    } else {
      current += ch;
    }
  }
  cells.push(current);
  // 去掉行首與行尾分隔符號外側的空字串
  if (cells.length > 1 && cells[0].trim() === "") cells.shift();
  if (cells.length > 1 && cells[cells.length - 1].trim() === "") cells.pop();
  return cells.map((cell) => cell.trim());
}

function parseAlign(cell: string): Align | undefined {
  const m = /^(:?)-+(:?)$/.exec(cell.trim());
  if (!m) return undefined;
  if (m[1] && m[2]) return "center";
  if (m[2]) return "right";
  if (m[1]) return "left";
  return null;
}

/** 儲存格在原始碼中的寫法 → 使用者看到的文字。 */
export const unescapeCell = (cell: string) =>
  cell.replace(/\\\|/g, "|").replace(/<br\s*\/?>/gi, "\n");

/** 使用者輸入的文字 → 可以安全放進儲存格的寫法。 */
export const escapeCell = (text: string) =>
  text
    .replace(/\r?\n/g, "<br>")
    .replace(/(^|[^\\])\|/g, "$1\\|")
    .replace(/(^|[^\\])\|/g, "$1\\|")
    .trim();

export function parseTable(source: string): TableModel | null {
  const lines = source.split("\n");
  if (lines.length < 2) return null;

  const prefix = /^(?:[ \t]*>)*[ \t]*/.exec(lines[0])?.[0] ?? "";
  const body = lines.map((line) => {
    // 後續行的前綴可能少了空白，寬鬆處理
    const own = /^(?:[ \t]*>)*[ \t]*/.exec(line)?.[0] ?? "";
    return line.slice(Math.min(own.length, line.length));
  });

  const header = splitRow(body[0]);
  const delimiter = splitRow(body[1]).map(parseAlign);
  if (delimiter.length === 0 || delimiter.some((a) => a === undefined)) {
    return null;
  }

  const columns = Math.max(header.length, delimiter.length);
  const fit = (cells: string[]) =>
    Array.from({ length: columns }, (_, i) => unescapeCell(cells[i] ?? ""));

  return {
    prefix,
    header: fit(header),
    aligns: Array.from({ length: columns }, (_, i) => delimiter[i] ?? null),
    rows: body
      .slice(2)
      .filter((line) => line.trim() !== "")
      .map((line) => fit(splitRow(line))),
  };
}

/** 顯示寬度：中日韓全形字算 2 格，讓原始碼在等寬字型下也對齊。 */
export function displayWidth(text: string): number {
  let width = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0)!;
    width +=
      (code >= 0x1100 && code <= 0x115f) ||
      (code >= 0x2e80 && code <= 0xa4cf) ||
      (code >= 0xac00 && code <= 0xd7a3) ||
      (code >= 0xf900 && code <= 0xfaff) ||
      (code >= 0xfe30 && code <= 0xfe4f) ||
      (code >= 0xff00 && code <= 0xff60) ||
      (code >= 0xffe0 && code <= 0xffe6) ||
      (code >= 0x20000 && code <= 0x3fffd)
        ? 2
        : 1;
  }
  return width;
}

function pad(text: string, width: number, align: Align): string {
  const space = Math.max(0, width - displayWidth(text));
  if (align === "right") return " ".repeat(space) + text;
  if (align === "center") {
    const left = Math.floor(space / 2);
    return " ".repeat(left) + text + " ".repeat(space - left);
  }
  return text + " ".repeat(space);
}

function delimiterCell(width: number, align: Align): string {
  const dashes = (n: number) => "-".repeat(Math.max(1, n));
  if (align === "center") return `:${dashes(width - 2)}:`;
  if (align === "right") return `${dashes(width - 1)}:`;
  if (align === "left") return `:${dashes(width - 1)}`;
  return dashes(width);
}

export function serializeTable(model: TableModel): string {
  const header = model.header.map(escapeCell);
  const rows = model.rows.map((row) => row.map(escapeCell));
  const widths = header.map((cell, i) =>
    Math.max(3, displayWidth(cell), ...rows.map((r) => displayWidth(r[i] ?? ""))),
  );
  const line = (cells: string[]) =>
    `${model.prefix}| ${cells.join(" | ")} |`;

  return [
    line(header.map((cell, i) => pad(cell, widths[i], model.aligns[i]))),
    line(widths.map((w, i) => delimiterCell(w, model.aligns[i]))),
    ...rows.map((row) =>
      line(widths.map((w, i) => pad(row[i] ?? "", w, model.aligns[i]))),
    ),
  ].join("\n");
}

// ---- 修改操作：都回傳新的模型，不改動原本的 -------------------------------

const clone = (m: TableModel): TableModel => ({
  prefix: m.prefix,
  header: [...m.header],
  aligns: [...m.aligns],
  rows: m.rows.map((r) => [...r]),
});

/** 列號：0 是表頭，1 起是資料列。 */
export function setCell(
  model: TableModel,
  row: number,
  column: number,
  text: string,
): TableModel {
  const next = clone(model);
  if (row === 0) next.header[column] = text;
  else next.rows[row - 1][column] = text;
  return next;
}

/** 在指定列的下方插入空白列；`after` 為 0 表示插在表頭下方。 */
export function insertRow(model: TableModel, after: number): TableModel {
  const next = clone(model);
  next.rows.splice(after, 0, model.header.map(() => ""));
  return next;
}

/** 刪除資料列；表頭不能刪。 */
export function deleteRow(model: TableModel, row: number): TableModel {
  if (row === 0) return model;
  const next = clone(model);
  next.rows.splice(row - 1, 1);
  return next;
}

/** 在指定欄的右邊插入空白欄；`after` 為 -1 表示插在最左邊。 */
export function insertColumn(model: TableModel, after: number): TableModel {
  const next = clone(model);
  const at = after + 1;
  next.header.splice(at, 0, "");
  next.aligns.splice(at, 0, null);
  for (const row of next.rows) row.splice(at, 0, "");
  return next;
}

/** 刪除一欄；只剩一欄時不刪。 */
export function deleteColumn(model: TableModel, column: number): TableModel {
  if (model.header.length <= 1) return model;
  const next = clone(model);
  next.header.splice(column, 1);
  next.aligns.splice(column, 1);
  for (const row of next.rows) row.splice(column, 1);
  return next;
}

export function setAlign(
  model: TableModel,
  column: number,
  align: Align,
): TableModel {
  const next = clone(model);
  next.aligns[column] = align;
  return next;
}

export function emptyTable(columns: number, rows: number): TableModel {
  const blank = () => Array.from({ length: columns }, () => "");
  return {
    prefix: "",
    header: blank(),
    aligns: Array.from({ length: columns }, () => null),
    rows: Array.from({ length: rows }, blank),
  };
}
