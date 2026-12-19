// 側欄的檔案樹：列出資料夾裡的子資料夾與 Markdown 文件，子資料夾展開時才讀取。

import type { Entry } from "./backend";

export interface FileTreeOptions {
  container: HTMLElement;
  listDirectory: (path: string) => Promise<Entry[]>;
  onOpen: (path: string) => void;
}

const baseName = (path: string) =>
  path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;

export class FileTree {
  private root: string | null = null;
  private active: string | null = null;
  private readonly expanded = new Set<string>();
  /** 每次重畫遞增，用來丟棄較早發出、較晚回來的讀取結果。 */
  private generation = 0;

  constructor(private readonly options: FileTreeOptions) {}

  get rootPath() {
    return this.root;
  }

  /** 切換到另一個資料夾；傳 null 回到尚未開啟的狀態。 */
  async setRoot(path: string | null): Promise<boolean> {
    this.root = path;
    this.expanded.clear();
    return this.refresh();
  }

  /** 標示目前開啟的檔案。 */
  setActive(path: string | null) {
    this.active = path;
    for (const el of this.options.container.querySelectorAll<HTMLElement>(".tree-file")) {
      el.classList.toggle("active", el.dataset.path === path);
    }
  }

  /** 重新讀取，保留已展開的資料夾。回傳根資料夾是否讀得到。 */
  async refresh(): Promise<boolean> {
    const generation = ++this.generation;
    const { container } = this.options;
    if (this.root === null) {
      container.replaceChildren(this.note("尚未開啟資料夾"));
      return true;
    }
    const title = document.createElement("div");
    title.className = "tree-root";
    title.textContent = baseName(this.root);
    title.title = this.root;

    const list = document.createElement("div");
    const ok = await this.fill(list, this.root, 0, generation);
    if (generation !== this.generation) return ok;
    container.replaceChildren(title, list);
    return ok;
  }

  private note(text: string): HTMLElement {
    const el = document.createElement("div");
    el.className = "tree-note";
    el.textContent = text;
    return el;
  }

  private async fill(
    parent: HTMLElement,
    path: string,
    depth: number,
    generation: number,
  ): Promise<boolean> {
    let entries: Entry[];
    try {
      entries = await this.options.listDirectory(path);
    } catch (err) {
      parent.replaceChildren(this.note(`無法讀取：${err}`));
      return false;
    }
    if (generation !== this.generation) return true;
    if (entries.length === 0) {
      const empty = this.note("（沒有 Markdown 文件）");
      empty.style.paddingLeft = `${8 + depth * 14}px`;
      parent.replaceChildren(empty);
      return true;
    }

    const rows: HTMLElement[] = [];
    const pending: Promise<unknown>[] = [];
    for (const entry of entries) {
      const row = document.createElement("button");
      row.type = "button";
      row.style.paddingLeft = `${8 + depth * 14}px`;
      row.title = entry.path;
      row.dataset.path = entry.path;

      if (!entry.isDir) {
        row.className = "tree-item tree-file";
        row.textContent = entry.name;
        row.classList.toggle("active", entry.path === this.active);
        row.addEventListener("click", () => this.options.onOpen(entry.path));
        rows.push(row);
        continue;
      }

      const children = document.createElement("div");
      const open = this.expanded.has(entry.path);
      row.className = "tree-item tree-dir";
      row.textContent = entry.name;
      row.setAttribute("aria-expanded", String(open));
      children.hidden = !open;
      if (open) pending.push(this.fill(children, entry.path, depth + 1, generation));

      row.addEventListener("click", () => {
        const nowOpen = !this.expanded.has(entry.path);
        if (nowOpen) {
          this.expanded.add(entry.path);
          void this.fill(children, entry.path, depth + 1, this.generation);
        } else {
          this.expanded.delete(entry.path);
        }
        row.setAttribute("aria-expanded", String(nowOpen));
        children.hidden = !nowOpen;
      });
      rows.push(row, children);
    }
    parent.replaceChildren(...rows);
    await Promise.all(pending);
    return true;
  }
}
