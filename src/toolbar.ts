// 視窗上方的工具列：第一列是分頁，第二列是目前分頁的按鈕。
// 選取文字時浮出的那一排也用同一種按鈕（見 floating-tools.ts）。

import { type IconName, createIcon } from "./icons";
import { type AnchoredMenuOptions, type MenuItem, toggleMenu } from "./menu";

export interface Tool {
  /** 測試與樣式用的代號。 */
  id: string;
  /** 滑鼠停留時的說明，也給螢幕閱讀器用。 */
  label: string;
  icon?: IconName;
  /** 說明後面括號裡的快捷鍵。 */
  hint?: string;
  /** 顯示在圖示旁邊的文字；不給就只有圖示。給函式時每次更新會重新取得。 */
  text?: string | (() => string);
  /** 目前是不是開著（粗體、側欄…）；不是開關就不給。 */
  pressed?: () => boolean;
  disabled?: () => boolean;
  run?: () => void;
  /** 按下去展開選單，而不是直接執行。 */
  menu?: { items: () => MenuItem[] } & AnchoredMenuOptions;
  className?: string;
}

export interface ToolGroup {
  /** 顯示在這一組最前面的小字。 */
  label?: string;
  tools: Tool[];
}

export interface ToolTab {
  id: string;
  label: string;
  groups: () => ToolGroup[];
}

interface ToolView {
  dom: HTMLButtonElement;
  /** 重新讀取開關、停用狀態與文字；沒變的不動 DOM。 */
  update: () => void;
}

const setAttribute = (el: HTMLElement, name: string, value: string) => {
  if (el.getAttribute(name) !== value) el.setAttribute(name, value);
};

export function createTool(tool: Tool): ToolView {
  const button = document.createElement("button");
  button.type = "button";
  button.className = `tool ${tool.className ?? ""}`.trim();
  button.dataset.action = tool.id;
  button.title = tool.hint ? `${tool.label}（${tool.hint}）` : tool.label;
  button.setAttribute("aria-label", tool.label);
  if (tool.icon) button.append(createIcon(tool.icon));

  let text: HTMLElement | null = null;
  if (tool.text !== undefined) {
    text = document.createElement("span");
    text.className = "tool-text";
    button.append(text);
  }
  if (tool.menu) {
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.append(createIcon("down", 11));
  }

  // 按下滑鼠不要搶走編輯區的焦點，指令才會作用在原本的選取範圍
  button.addEventListener("mousedown", (event) => event.preventDefault());
  button.addEventListener("click", () => {
    if (tool.menu) toggleMenu(button, tool.menu.items, tool.menu);
    else tool.run?.();
  });

  const update = () => {
    if (tool.pressed) setAttribute(button, "aria-pressed", String(tool.pressed()));
    const disabled = tool.disabled?.() ?? false;
    if (button.disabled !== disabled) button.disabled = disabled;
    if (text) {
      const value = typeof tool.text === "function" ? tool.text() : (tool.text ?? "");
      if (text.textContent !== value) text.textContent = value;
    }
  };
  update();
  return { dom: button, update };
}

export function createToolGroup(group: ToolGroup): { dom: HTMLElement; tools: ToolView[] } {
  const dom = document.createElement("div");
  dom.className = "tool-group";
  if (group.label) {
    const label = document.createElement("span");
    label.className = "tool-group-label";
    label.textContent = group.label;
    dom.append(label);
  }
  const tools = group.tools.map(createTool);
  dom.append(...tools.map((tool) => tool.dom));
  return { dom, tools };
}

export interface ToolbarOptions {
  container: HTMLElement;
  /** 分頁左邊一直都在的按鈕（儲存、復原）。 */
  quick: () => Tool[];
  tabs: ToolTab[];
  /** 最右邊的按鈕（偏好設定）。 */
  end: () => Tool[];
  initialTab: string;
  /** 第二列有沒有展開。 */
  isOpen: () => boolean;
  setOpen: (open: boolean) => void;
  /** 收合按鈕的快捷鍵提示。 */
  foldHint: () => string;
}

export interface Toolbar {
  /** 重新讀取每個按鈕的狀態。游標移動、文件改變時呼叫。 */
  update: () => void;
  /** 整個重建。按鈕本身有變（例如改了快捷鍵）時呼叫。 */
  render: () => void;
}

export function createToolbar(options: ToolbarOptions): Toolbar {
  const { container, tabs } = options;
  let current = options.initialTab;
  let views: ToolView[] = [];

  const select = (id: string, open = true) => {
    current = id;
    options.setOpen(open);
    render();
  };

  function render() {
    const open = options.isOpen();
    const quick = createToolGroup({ tools: options.quick() });

    const tabList = document.createElement("div");
    tabList.className = "tool-tabs";
    tabList.setAttribute("role", "tablist");
    tabList.setAttribute("aria-label", "工具列分頁");
    for (const tab of tabs) {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "tool-tab";
      button.dataset.toolTab = tab.id;
      button.textContent = tab.label;
      button.setAttribute("role", "tab");
      button.setAttribute("aria-selected", String(tab.id === current));
      button.setAttribute("aria-controls", "tool-panel");
      button.tabIndex = tab.id === current ? 0 : -1;
      button.addEventListener("mousedown", (event) => event.preventDefault());
      button.addEventListener("click", () => select(tab.id));
      // 和 Word 一樣，在分頁上按兩下可以收合
      button.addEventListener("dblclick", () => select(tab.id, false));
      tabList.append(button);
    }
    tabList.addEventListener("keydown", (event) => {
      const step = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
      if (step === 0) return;
      event.preventDefault();
      const index = tabs.findIndex((tab) => tab.id === current);
      select(tabs[(index + step + tabs.length) % tabs.length].id, options.isOpen());
      container.querySelector<HTMLElement>('.tool-tab[aria-selected="true"]')?.focus();
    });

    const spacer = document.createElement("span");
    spacer.className = "spacer";
    const end = createToolGroup({
      tools: [
        ...options.end(),
        {
          id: "toggleToolbar",
          label: open ? "收合工具列" : "展開工具列",
          hint: options.foldHint(),
          icon: open ? "up" : "down",
          run: () => select(current, !options.isOpen()),
        },
      ],
    });

    const top = document.createElement("div");
    top.className = "tool-top";
    top.append(quick.dom, tabList, spacer, end.dom);
    views = [...quick.tools, ...end.tools];
    const rows = [top];

    if (open) {
      const panel = document.createElement("div");
      panel.id = "tool-panel";
      panel.className = "tool-panel";
      panel.dataset.panel = current;
      panel.setAttribute("role", "tabpanel");
      for (const group of tabs.find((tab) => tab.id === current)!.groups()) {
        const built = createToolGroup(group);
        panel.append(built.dom);
        views.push(...built.tools);
      }
      rows.push(panel);
    }
    container.replaceChildren(...rows);
  }

  render();
  return { render, update: () => views.forEach((view) => view.update()) };
}
