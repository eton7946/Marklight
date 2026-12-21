// 側欄的檔案樹：列出資料夾裡的子資料夾與 Markdown 文件，子資料夾展開時才讀取。
// 可以新增文件與資料夾、重新命名、移到資源回收筒（右鍵選單，或 F2 / Delete），
// 也可以把項目拖到另一個資料夾裡。

import type { Entry } from "./backend";

export interface FileTreeOptions {
  container: HTMLElement;
  listDirectory: (path: string) => Promise<Entry[]>;
  onOpen: (path: string) => void;
  /** 檔案操作；失敗時丟出錯誤，由 onError 顯示。 */
  createFile: (dir: string, name: string) => Promise<string>;
  createDirectory: (dir: string, name: string) => Promise<string>;
  rename: (path: string, newName: string) => Promise<string>;
  /** 在另一個視窗開啟文件。 */
  openInNewWindow: (path: string) => void;
  /** 把項目搬進另一個資料夾，回傳新的路徑。 */
  move: (path: string, dir: string) => Promise<string>;
  trash: (path: string) => Promise<void>;
  /** 刪除前的確認；回傳 false 就不刪。 */
  confirmTrash: (entry: Entry) => Promise<boolean>;
  /** 改名、搬移或刪除完成後通知，讓外面更新目前開啟的文件。 */
  onRenamed: (oldPath: string, newPath: string) => void;
  onTrashed: (path: string) => void;
  onError: (message: string) => void;
}

export const baseName = (path: string) =>
  path.replace(/[\\/]+$/, "").split(/[\\/]/).pop() || path;

/** `path` 是否就是 `parent`，或在它底下。 */
export function isWithin(path: string, parent: string): boolean {
  return (
    path === parent ||
    ((path.startsWith(parent + "/") || path.startsWith(parent + "\\")) && parent !== "")
  );
}

/** 資料夾或檔案改名後，把它（或它底下）的路徑換成新的；不相干的路徑原樣回傳。 */
export function rebasePath(path: string, oldPath: string, newPath: string): string {
  return isWithin(path, oldPath) ? newPath + path.slice(oldPath.length) : path;
}

/** 上一層資料夾的路徑；已經是最上層時回傳空字串。 */
export function parentDir(path: string): string {
  const trimmed = path.replace(/[\\/]+$/, "");
  const cut = Math.max(trimmed.lastIndexOf("/"), trimmed.lastIndexOf("\\"));
  return cut < 0 ? "" : trimmed.slice(0, cut);
}

/** `path` 能不能搬進 `dir`：已經在裡面、或要搬進自己（或自己底下）都不行。 */
export function canMoveInto(path: string, dir: string): boolean {
  return parentDir(path) !== dir && !isWithin(dir, path);
}

/** 滑鼠按住後要移動超過這個距離才算拖曳，免得點一下就誤觸。 */
const DRAG_THRESHOLD = 6;

interface Drag {
  entry: Entry;
  startX: number;
  startY: number;
  /** 超過門檻、真的開始拖之後才有。 */
  ghost: HTMLElement | null;
  /** 目前指到、而且可以放的資料夾。 */
  target: string | null;
}

/** 改名時預先選取的範圍：檔名不含副檔名的部分。 */
export function stemLength(name: string, isDir: boolean): number {
  const dot = name.lastIndexOf(".");
  return isDir || dot <= 0 ? name.length : dot;
}

type Pending =
  | { kind: "create"; dir: string; isDir: boolean }
  | { kind: "rename"; entry: Entry };

export class FileTree {
  private root: string | null = null;
  private active: string | null = null;
  private readonly expanded = new Set<string>();
  /** 每次重畫遞增，用來丟棄較早發出、較晚回來的讀取結果。 */
  private generation = 0;
  /** 正在輸入名稱的新增或改名。 */
  private pending: Pending | null = null;
  private menu: HTMLElement | null = null;
  private drag: Drag | null = null;

  constructor(private readonly options: FileTreeOptions) {
    const { container } = options;
    container.addEventListener("contextmenu", (event) => {
      if (this.root === null) return;
      event.preventDefault();
      const row = (event.target as HTMLElement).closest<HTMLElement>(".tree-item");
      this.showMenu(event.clientX, event.clientY, row ? this.entryOf(row) : null);
    });
    container.addEventListener("keydown", (event) => {
      const row = (event.target as HTMLElement).closest<HTMLElement>(".tree-item");
      if (!row || (event.target as HTMLElement).tagName === "INPUT") return;
      if (event.key === "F2") {
        event.preventDefault();
        this.startRename(this.entryOf(row));
      } else if (event.key === "Delete") {
        event.preventDefault();
        void this.trash(this.entryOf(row));
      }
    });
    document.addEventListener("mousedown", (event) => {
      if (this.menu && !this.menu.contains(event.target as Node)) this.hideMenu();
    });
    document.addEventListener("keydown", (event) => {
      if (event.key === "Escape") this.hideMenu();
    });
    window.addEventListener("blur", () => this.hideMenu());

    // 拖曳搬移。用指標事件自己做，不用瀏覽器內建的拖放：
    // 視窗接受從檔案總管拖進來的檔案時，Windows 上內建的拖放在頁面裡不會動作。
    container.addEventListener("pointerdown", (event) => {
      if (event.button !== 0 || this.pending) return;
      const row = (event.target as HTMLElement).closest<HTMLElement>(".tree-item");
      if (!row) return;
      this.drag = {
        entry: this.entryOf(row),
        startX: event.clientX,
        startY: event.clientY,
        ghost: null,
        target: null,
      };
    });
    document.addEventListener("pointermove", (event) => this.dragMove(event));
    document.addEventListener("pointerup", (event) => this.dragEnd(event));
    document.addEventListener("pointercancel", () => this.dragCancel());
    document.addEventListener(
      "keydown",
      (event) => {
        if (event.key !== "Escape" || !this.drag?.ghost) return;
        event.preventDefault();
        event.stopPropagation();
        this.dragCancel();
      },
      true,
    );
    window.addEventListener("blur", () => this.dragCancel());
  }

  /** 指標底下的元素代表哪個資料夾：資料夾那一列是它自己，檔案那一列是它所在的資料夾，空白處是根資料夾。 */
  private dropDir(element: EventTarget | null): string | null {
    const { container } = this.options;
    if (this.root === null || !(element instanceof Node) || !container.contains(element)) {
      return null;
    }
    const row = (element as HTMLElement).closest?.<HTMLElement>(".tree-item");
    if (!row) return this.root;
    return row.classList.contains("tree-dir") ? row.dataset.path! : parentDir(row.dataset.path!);
  }

  private markTarget(dir: string | null) {
    const { container } = this.options;
    container.classList.toggle("drop-root", dir !== null && dir === this.root);
    for (const row of container.querySelectorAll<HTMLElement>(".tree-dir")) {
      row.classList.toggle("drop-target", row.dataset.path === dir);
    }
  }

  private dragMove(event: PointerEvent) {
    const drag = this.drag;
    if (!drag) return;
    if (!drag.ghost) {
      const moved = Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY);
      if (moved < DRAG_THRESHOLD) return;
      drag.ghost = document.createElement("div");
      drag.ghost.className = "tree-drag-ghost";
      drag.ghost.textContent = drag.entry.name;
      document.body.append(drag.ghost);
      document.body.classList.add("tree-dragging");
      this.hideMenu();
    }
    drag.ghost.style.left = `${event.clientX + 12}px`;
    drag.ghost.style.top = `${event.clientY + 8}px`;
    const dir = this.dropDir(event.target);
    drag.target = dir !== null && canMoveInto(drag.entry.path, dir) ? dir : null;
    drag.ghost.classList.toggle("no-drop", drag.target === null);
    this.markTarget(drag.target);
  }

  private dragEnd(event: PointerEvent) {
    const drag = this.drag;
    if (!drag) return;
    const started = drag.ghost !== null;
    // 放開的位置以這一刻為準（滑鼠可能沒再移動就放開）
    if (started) this.dragMove(event);
    const target = drag.target;
    this.dragCancel();
    if (!started) return;
    // 拖完放開時瀏覽器還會送一次 click，不能讓它變成「開啟檔案」或「展開資料夾」
    const swallow = (click: Event) => {
      click.stopPropagation();
      click.preventDefault();
    };
    window.addEventListener("click", swallow, { capture: true, once: true });
    window.setTimeout(() => window.removeEventListener("click", swallow, true), 0);
    if (target !== null) void this.move(drag.entry, target);
  }

  private dragCancel() {
    this.drag?.ghost?.remove();
    this.drag = null;
    document.body.classList.remove("tree-dragging");
    this.markTarget(null);
  }

  /** 改名或搬移之後，把記著的路徑（展開的資料夾、目前開啟的檔案）換成新的。 */
  private rebase(oldPath: string, newPath: string) {
    for (const path of [...this.expanded]) {
      if (isWithin(path, oldPath)) {
        this.expanded.delete(path);
        this.expanded.add(rebasePath(path, oldPath, newPath));
      }
    }
    if (this.active) this.active = rebasePath(this.active, oldPath, newPath);
  }

  private async move(entry: Entry, dir: string) {
    try {
      const newPath = await this.options.move(entry.path, dir);
      if (newPath !== entry.path) {
        this.rebase(entry.path, newPath);
        // 展開目的地，搬過去的東西才看得到
        if (dir !== this.root) this.expanded.add(dir);
        this.options.onRenamed(entry.path, newPath);
      }
    } catch (err) {
      this.options.onError(String(err));
    }
    await this.refresh();
  }

  get rootPath() {
    return this.root;
  }

  /** 切換到另一個資料夾；傳 null 回到尚未開啟的狀態。 */
  async setRoot(path: string | null): Promise<boolean> {
    this.root = path;
    this.expanded.clear();
    this.pending = null;
    return this.refresh();
  }

  /** 標示目前開啟的檔案。 */
  setActive(path: string | null) {
    this.active = path;
    for (const el of this.options.container.querySelectorAll<HTMLElement>(".tree-file")) {
      el.classList.toggle("active", el.dataset.path === path);
    }
  }

  /** 在根資料夾（或指定的資料夾）裡開始新增。 */
  startCreate(isDir: boolean, dir = this.root) {
    if (dir === null) return;
    if (dir !== this.root) this.expanded.add(dir);
    this.pending = { kind: "create", dir, isDir };
    void this.refresh();
  }

  startRename(entry: Entry) {
    this.pending = { kind: "rename", entry };
    void this.refresh();
  }

  /** 重新讀取，保留已展開的資料夾。回傳根資料夾是否讀得到。 */
  async refresh(): Promise<boolean> {
    const generation = ++this.generation;
    const { container } = this.options;
    if (this.root === null) {
      container.replaceChildren(this.note("尚未開啟資料夾"));
      return true;
    }
    const header = document.createElement("div");
    header.className = "tree-root";
    const title = document.createElement("span");
    title.className = "tree-root-name";
    title.textContent = baseName(this.root);
    title.title = this.root;
    header.append(
      title,
      this.headerButton("＋文件", "在這個資料夾新增文件", () => this.startCreate(false)),
      this.headerButton("＋資料夾", "在這個資料夾新增子資料夾", () => this.startCreate(true)),
    );

    const list = document.createElement("div");
    const ok = await this.fill(list, this.root, 0, generation);
    if (generation !== this.generation) return ok;
    container.replaceChildren(header, list);
    container.querySelector<HTMLInputElement>(".tree-input")?.focus();
    return ok;
  }

  private headerButton(label: string, title: string, run: () => void): HTMLElement {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "tree-action";
    button.textContent = label;
    button.title = title;
    button.addEventListener("click", run);
    return button;
  }

  private note(text: string): HTMLElement {
    const el = document.createElement("div");
    el.className = "tree-note";
    el.textContent = text;
    return el;
  }

  private entryOf(row: HTMLElement): Entry {
    return {
      path: row.dataset.path!,
      name: row.dataset.name!,
      isDir: row.classList.contains("tree-dir"),
    };
  }

  /** 輸入名稱用的欄位：Enter 或失去焦點時確認，Esc 取消。 */
  private nameInput(depth: number, initial: string, select: number, pending: Pending): HTMLElement {
    const input = document.createElement("input");
    input.className = "tree-input";
    input.value = initial;
    input.spellcheck = false;
    input.placeholder = pending.kind === "create" && pending.isDir ? "資料夾名稱" : "檔案名稱";
    input.style.marginLeft = `${8 + depth * 14}px`;
    queueMicrotask(() => input.setSelectionRange(0, select));

    let done = false;
    const finish = (commit: boolean) => {
      if (done) return;
      done = true;
      this.pending = null;
      const name = input.value.trim();
      if (commit && name !== "" && name !== initial) void this.commit(pending, name);
      else void this.refresh();
    };
    input.addEventListener("keydown", (event) => {
      // 輸入法選字時按的 Enter 不算確認
      if (event.isComposing) return;
      if (event.key === "Enter" || event.key === "Escape") {
        // 擋掉按鍵的預設行為：確認後焦點會移到編輯區，不能讓這個 Enter 跟著打進文件
        event.preventDefault();
        finish(event.key === "Enter");
      }
      event.stopPropagation();
    });
    input.addEventListener("blur", () => finish(true));
    return input;
  }

  private async commit(pending: Pending, name: string) {
    const { options } = this;
    try {
      if (pending.kind === "rename") {
        const oldPath = pending.entry.path;
        const newPath = await options.rename(oldPath, name);
        this.rebase(oldPath, newPath);
        options.onRenamed(oldPath, newPath);
      } else if (pending.isDir) {
        this.expanded.add(await options.createDirectory(pending.dir, name));
      } else {
        const path = await options.createFile(pending.dir, name);
        await this.refresh();
        options.onOpen(path);
        return;
      }
    } catch (err) {
      options.onError(String(err));
    }
    await this.refresh();
  }

  private async trash(entry: Entry) {
    if (!(await this.options.confirmTrash(entry))) return;
    try {
      await this.options.trash(entry.path);
      for (const path of [...this.expanded]) {
        if (isWithin(path, entry.path)) this.expanded.delete(path);
      }
      this.options.onTrashed(entry.path);
    } catch (err) {
      this.options.onError(String(err));
    }
    await this.refresh();
  }

  private showMenu(x: number, y: number, entry: Entry | null) {
    this.hideMenu();
    const menu = document.createElement("div");
    menu.className = "context-menu";
    menu.setAttribute("role", "menu");
    const item = (label: string, run: () => void) => {
      const button = document.createElement("button");
      button.type = "button";
      button.setAttribute("role", "menuitem");
      button.textContent = label;
      button.addEventListener("click", () => {
        this.hideMenu();
        run();
      });
      menu.append(button);
    };

    // 在資料夾上按右鍵：新增在它裡面；在檔案或空白處：新增在根資料夾
    const dir = entry?.isDir ? entry.path : this.root!;
    item("新增文件", () => this.startCreate(false, dir));
    item("新增資料夾", () => this.startCreate(true, dir));
    if (entry) {
      menu.append(document.createElement("hr"));
      if (!entry.isDir) item("在新視窗開啟", () => this.options.openInNewWindow(entry.path));
      item("重新命名", () => this.startRename(entry));
      item("移到資源回收筒", () => void this.trash(entry));
    }
    menu.append(document.createElement("hr"));
    item("重新整理", () => void this.refresh());

    document.body.append(menu);
    // 靠近視窗邊緣時往回收，不要超出畫面
    const { width, height } = menu.getBoundingClientRect();
    menu.style.left = `${Math.max(0, Math.min(x, window.innerWidth - width - 4))}px`;
    menu.style.top = `${Math.max(0, Math.min(y, window.innerHeight - height - 4))}px`;
    this.menu = menu;
  }

  private hideMenu() {
    this.menu?.remove();
    this.menu = null;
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

    const rows: HTMLElement[] = [];
    const pending = this.pending;
    if (pending?.kind === "create" && pending.dir === path) {
      rows.push(this.nameInput(depth, "", 0, pending));
    }
    if (entries.length === 0 && rows.length === 0) {
      const empty = this.note("（沒有 Markdown 文件）");
      empty.style.paddingLeft = `${8 + depth * 14}px`;
      parent.replaceChildren(empty);
      return true;
    }

    const loading: Promise<unknown>[] = [];
    for (const entry of entries) {
      if (pending?.kind === "rename" && pending.entry.path === entry.path) {
        rows.push(
          this.nameInput(depth, entry.name, stemLength(entry.name, entry.isDir), pending),
        );
        continue;
      }
      const row = document.createElement("button");
      row.type = "button";
      row.style.paddingLeft = `${8 + depth * 14}px`;
      row.title = entry.path;
      row.dataset.path = entry.path;
      row.dataset.name = entry.name;
      row.textContent = entry.name;

      if (!entry.isDir) {
        row.className = "tree-item tree-file";
        row.classList.toggle("active", entry.path === this.active);
        row.addEventListener("click", () => this.options.onOpen(entry.path));
        rows.push(row);
        continue;
      }

      const children = document.createElement("div");
      const open = this.expanded.has(entry.path);
      row.className = "tree-item tree-dir";
      row.setAttribute("aria-expanded", String(open));
      children.hidden = !open;
      if (open) loading.push(this.fill(children, entry.path, depth + 1, generation));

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
    await Promise.all(loading);
    return true;
  }
}
