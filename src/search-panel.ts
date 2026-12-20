// 側欄的「搜尋」分頁：在開啟的資料夾裡跨檔案搜尋。

import type { SearchMatch, SearchOptions, SearchResults } from "./backend";

export interface SearchPanelOptions {
  container: HTMLElement;
  /** 目前開啟的資料夾；還沒開就是 null。 */
  getRoot: () => string | null;
  search: (root: string, query: string, options: SearchOptions) => Promise<SearchResults>;
  /** 使用者點了某一筆結果。 */
  onOpen: (path: string, match: SearchMatch) => void;
  /** 使用者按了「全部取代」；確認、執行與回報都由外面負責，結束後這裡會重新搜尋。 */
  onReplaceAll: (query: string, replacement: string, options: SearchOptions) => Promise<void>;
}

const DEBOUNCE_MS = 250;

export class SearchPanel {
  private readonly input: HTMLInputElement;
  private readonly replacement: HTMLInputElement;
  private readonly replaceButton: HTMLButtonElement;
  private replacing = false;
  private readonly summary: HTMLElement;
  private readonly results: HTMLElement;
  private readonly toggles: Record<"caseSensitive" | "regex", HTMLButtonElement>;
  private timer: number | undefined;
  /** 每次送出查詢遞增，較晚回來的舊結果直接丟掉。 */
  private sequence = 0;

  constructor(private readonly options: SearchPanelOptions) {
    const { container } = options;
    const bar = document.createElement("div");
    bar.className = "search-bar";

    this.input = document.createElement("input");
    this.input.type = "search";
    this.input.className = "search-input";
    this.input.placeholder = "在資料夾中搜尋";
    this.input.spellcheck = false;
    this.input.setAttribute("aria-label", "在資料夾中搜尋");

    const toggle = (label: string, title: string) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "search-toggle";
      button.textContent = label;
      button.title = title;
      button.setAttribute("aria-pressed", "false");
      button.addEventListener("click", () => {
        const on = button.getAttribute("aria-pressed") !== "true";
        button.setAttribute("aria-pressed", String(on));
        void this.run();
      });
      return button;
    };
    this.toggles = {
      caseSensitive: toggle("Aa", "區分大小寫"),
      regex: toggle(".*", "使用正規表示式"),
    };
    bar.append(this.input, this.toggles.caseSensitive, this.toggles.regex);

    this.summary = document.createElement("div");
    this.summary.className = "search-summary";
    this.results = document.createElement("div");
    this.results.className = "search-results";

    const replaceBar = document.createElement("div");
    replaceBar.className = "search-bar search-replace";
    this.replacement = document.createElement("input");
    this.replacement.type = "text";
    this.replacement.className = "search-input search-replacement";
    this.replacement.placeholder = "取代為";
    this.replacement.spellcheck = false;
    this.replacement.setAttribute("aria-label", "取代為");
    this.replaceButton = document.createElement("button");
    this.replaceButton.type = "button";
    this.replaceButton.className = "search-replace-all";
    this.replaceButton.textContent = "全部取代";
    this.replaceButton.title = "把資料夾裡所有符合的地方換掉（會先確認）";
    this.replaceButton.addEventListener("click", () => void this.replaceAll());
    this.replacement.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) void this.replaceAll();
    });
    replaceBar.append(this.replacement, this.replaceButton);
    container.replaceChildren(bar, replaceBar, this.summary, this.results);
    this.updateReplaceButton();

    this.input.addEventListener("input", () => {
      this.updateReplaceButton();
      window.clearTimeout(this.timer);
      this.timer = window.setTimeout(() => void this.run(), DEBOUNCE_MS);
    });
    this.input.addEventListener("keydown", (event) => {
      if (event.isComposing) return;
      if (event.key === "Enter") {
        window.clearTimeout(this.timer);
        void this.run();
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        this.results.querySelector<HTMLElement>(".search-match")?.focus();
      }
    });
    // 在結果之間用方向鍵移動
    this.results.addEventListener("keydown", (event) => {
      if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
      event.preventDefault();
      const rows = [...this.results.querySelectorAll<HTMLElement>(".search-match")];
      const index = rows.indexOf(document.activeElement as HTMLElement);
      if (event.key === "ArrowUp" && index <= 0) this.input.focus();
      else rows[index + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
    });
    this.showNote("");
  }

  /** 把焦點放進搜尋欄並選取原本的字，方便直接重打。 */
  focus() {
    this.input.focus();
    this.input.select();
  }

  /** 資料夾換了或檔案有變動時，用同樣的查詢重找一次。 */
  refresh() {
    if (this.input.value !== "") void this.run();
  }

  private searchOptions(): SearchOptions {
    return {
      caseSensitive: this.toggles.caseSensitive.getAttribute("aria-pressed") === "true",
      regex: this.toggles.regex.getAttribute("aria-pressed") === "true",
    };
  }

  private updateReplaceButton() {
    this.replaceButton.disabled = this.replacing || this.input.value === "";
  }

  private async replaceAll() {
    if (this.replaceButton.disabled || this.options.getRoot() === null) return;
    // 還在等的搜尋不必跑了：取代完會重找一次
    window.clearTimeout(this.timer);
    this.replacing = true;
    this.updateReplaceButton();
    try {
      await this.options.onReplaceAll(this.input.value, this.replacement.value, this.searchOptions());
    } finally {
      this.replacing = false;
      this.updateReplaceButton();
    }
    await this.run();
  }

  private showNote(text: string) {
    this.summary.textContent = text;
    this.summary.classList.remove("search-error");
  }

  private async run() {
    const sequence = ++this.sequence;
    const query = this.input.value;
    const root = this.options.getRoot();
    if (query === "") {
      this.results.replaceChildren();
      this.showNote("");
      return;
    }
    if (root === null) {
      this.results.replaceChildren();
      this.showNote("先開啟資料夾，才能在裡面搜尋");
      return;
    }
    let found: SearchResults;
    try {
      found = await this.options.search(root, query, this.searchOptions());
    } catch (err) {
      if (sequence !== this.sequence) return;
      this.results.replaceChildren();
      this.summary.textContent = String(err);
      this.summary.classList.add("search-error");
      return;
    }
    if (sequence !== this.sequence) return;
    this.render(found);
  }

  private render(found: SearchResults) {
    if (found.total === 0) {
      this.results.replaceChildren();
      this.showNote("找不到符合的內容");
      return;
    }
    this.showNote(
      `${found.files.length} 個檔案，${found.total} 處符合` +
        (found.truncated ? "（結果太多，只顯示前面的部分）" : ""),
    );
    const rows: HTMLElement[] = [];
    for (const file of found.files) {
      const header = document.createElement("div");
      header.className = "search-file";
      header.title = file.path;
      const name = document.createElement("span");
      name.textContent = file.name;
      const count = document.createElement("span");
      count.className = "search-count";
      count.textContent = String(file.matches.length);
      header.append(name, count);
      rows.push(header);

      for (const match of file.matches) {
        const row = document.createElement("button");
        row.type = "button";
        row.className = "search-match";
        row.title = `第 ${match.line} 行`;
        const line = document.createElement("span");
        line.className = "search-line";
        line.textContent = String(match.line);
        // 位置是 UTF-16 碼元，和 JavaScript 的字串索引一致，可以直接切
        const end = match.previewStart + match.previewLength;
        const hit = document.createElement("mark");
        hit.textContent = match.preview.slice(match.previewStart, end);
        const text = document.createElement("span");
        text.className = "search-preview";
        text.append(match.preview.slice(0, match.previewStart), hit, match.preview.slice(end));
        row.append(line, text);
        row.addEventListener("click", () => this.options.onOpen(file.path, match));
        rows.push(row);
      }
    }
    this.results.replaceChildren(...rows);
  }
}
