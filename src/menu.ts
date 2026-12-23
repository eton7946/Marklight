// 彈出選單：工具列按鈕展開的下拉、編輯區與檔案樹的右鍵選單都用這一種。

import { type IconName, createIcon } from "./icons";

export interface MenuItem {
  /** 測試與樣式用的代號。 */
  id?: string;
  label?: string;
  /** 右側顯示的快捷鍵提示。 */
  hint?: string;
  /** 可勾選的項目目前是否勾選；不是勾選項目就不給。 */
  checked?: boolean;
  disabled?: boolean;
  run?: () => void;
  /** 分隔線。 */
  separator?: boolean;
  /** 不可點的小標題（例如「最近開啟」）。 */
  heading?: boolean;
  /** 項目右邊的小按鈕（例如從最近開啟清單移除）；按了之後選單不關閉，重新產生內容。 */
  action?: { label: string; title: string; run: () => void };
  /** 第二行的說明文字（例如檔案所在的資料夾）。 */
  detail?: string;
  icon?: IconName;
  /** 加在這一項上的樣式類別（例如標題的字級）。 */
  className?: string;
}

let openPopup: HTMLElement | null = null;
let onClose: (() => void) | null = null;
/** 展開選單的按鈕；右鍵選單沒有。再按一次同一個按鈕是關閉。 */
let openAnchor: HTMLElement | null = null;
/** 圖示排成格子時一列有幾個；一般的直向選單是 1。 */
let columns = 1;

export function closeMenus() {
  openPopup?.remove();
  openPopup = null;
  openAnchor?.setAttribute("aria-expanded", "false");
  openAnchor = null;
  columns = 1;
  const callback = onClose;
  onClose = null;
  callback?.();
}

function renderItems(popup: HTMLElement, items: () => MenuItem[]) {
  const rows: HTMLElement[] = [];
  for (const item of items()) {
    if (item.separator) {
      rows.push(document.createElement("hr"));
      continue;
    }
    if (item.heading) {
      const heading = document.createElement("div");
      heading.className = "menu-heading";
      heading.textContent = item.label ?? "";
      rows.push(heading);
      continue;
    }
    const row = document.createElement("div");
    row.className = item.className ? `menu-row ${item.className}` : "menu-row";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "menu-item";
    button.setAttribute("role", item.checked === undefined ? "menuitem" : "menuitemcheckbox");
    if (item.checked !== undefined) button.setAttribute("aria-checked", String(item.checked));
    if (item.id) button.dataset.action = item.id;
    button.disabled = Boolean(item.disabled);

    const check = document.createElement("span");
    check.className = "menu-check";
    check.textContent = item.checked ? "✓" : "";
    if (item.icon) {
      check.replaceChildren(createIcon(item.icon, 20));
      // 圖示排成格子時不顯示快捷鍵，放在滑鼠停留的說明裡
      button.title = item.hint ? `${item.label}（${item.hint}）` : (item.label ?? "");
    }
    const label = document.createElement("span");
    label.className = "menu-label";
    label.textContent = item.label ?? "";
    if (item.detail) {
      const detail = document.createElement("small");
      detail.textContent = item.detail;
      label.append(detail);
    }
    const hint = document.createElement("span");
    hint.className = "menu-hint";
    hint.textContent = item.hint ?? "";
    button.append(check, label, hint);
    button.addEventListener("click", () => {
      closeMenus();
      item.run?.();
    });
    row.append(button);

    if (item.action) {
      const { action } = item;
      const extra = document.createElement("button");
      extra.type = "button";
      extra.className = "menu-extra";
      extra.textContent = action.label;
      extra.title = action.title;
      extra.addEventListener("click", () => {
        action.run();
        renderItems(popup, items);
      });
      row.append(extra);
    }
    rows.push(row);
  }
  popup.replaceChildren(...rows);
}

/** 把選單放在指定位置；超出視窗時往回收。 */
function place(popup: HTMLElement, x: number, y: number) {
  const { width, height } = popup.getBoundingClientRect();
  popup.style.left = `${Math.max(0, Math.min(x, window.innerWidth - width - 4))}px`;
  popup.style.top = `${Math.max(0, Math.min(y, window.innerHeight - height - 4))}px`;
}

/** 把選單放在按鈕下方；下面放不下時改放到上方，不要蓋住按鈕和它旁邊的內容。 */
function placeByAnchor(popup: HTMLElement, anchor: HTMLElement) {
  const GAP = 4;
  const rect = anchor.getBoundingClientRect();
  const { height } = popup.getBoundingClientRect();
  const above = rect.top - GAP - height;
  const fitsBelow = rect.bottom + GAP + height <= window.innerHeight - GAP;
  place(popup, rect.left, fitsBelow || above < 0 ? rect.bottom + GAP : above);
}

/** 在指定位置顯示選單。 */
function showPopup(
  x: number,
  y: number,
  items: () => MenuItem[],
  closed?: () => void,
  className = "",
): HTMLElement {
  closeMenus();
  const popup = document.createElement("div");
  popup.className = `context-menu ${className}`.trim();
  popup.setAttribute("role", "menu");
  // 在選單上按下滑鼠不要搶走編輯區的焦點，格式指令才會作用在原本的選取範圍
  popup.addEventListener("mousedown", (event) => event.preventDefault());
  renderItems(popup, items);
  document.body.append(popup);
  place(popup, x, y);
  openPopup = popup;
  onClose = closed ?? null;
  return popup;
}

export function showContextMenu(x: number, y: number, items: MenuItem[]) {
  if (items.length > 0) showPopup(x, y, () => items);
}

document.addEventListener("mousedown", (event) => {
  const target = event.target as HTMLElement;
  if (openPopup && !openPopup.contains(target) && !openAnchor?.contains(target)) closeMenus();
});
// 選單開著時鍵盤歸選單管。用滑鼠打開選單時焦點還留在編輯區，
// 所以要在捕捉階段攔下來，否則方向鍵會去移動文件裡的游標。
document.addEventListener(
  "keydown",
  (event) => {
    if (!openPopup) return;
    const buttons = [...openPopup.querySelectorAll<HTMLButtonElement>(".menu-item:not(:disabled)")];
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const focusAt = (i: number) => buttons[(i + buttons.length) % buttons.length]?.focus();
    switch (event.key) {
      case "Escape":
        closeMenus();
        break;
      case "ArrowDown":
        focusAt(index < 0 ? 0 : index + columns);
        break;
      case "ArrowUp":
        focusAt(index < 0 ? -1 : index - columns);
        break;
      case "Home":
        focusAt(0);
        break;
      case "End":
        focusAt(-1);
        break;
      case "ArrowLeft":
      case "ArrowRight":
        if (columns > 1) focusAt(event.key === "ArrowRight" ? index + 1 : Math.max(index, 0) - 1);
        break;
      case "Enter":
      case " ":
        // 焦點在項目上時交給按鈕自己處理
        if (index >= 0) return;
        break;
      case "Tab":
        break;
      default:
        return;
    }
    event.preventDefault();
    event.stopPropagation();
  },
  true,
);
window.addEventListener("blur", closeMenus);
window.addEventListener("resize", closeMenus);

export interface AnchoredMenuOptions {
  /** 加在整個選單上的樣式類別。 */
  className?: string;
  /** 圖示排成格子時一列放幾個。 */
  columns?: number;
  /** 選單關掉後（不論有沒有選）通知，用來把焦點還給編輯區。 */
  closed?: () => void;
}

/**
 * 在按鈕下方展開選單；同一個按鈕已經展開時改為關閉。
 * 內容每次展開才產生，勾選狀態與快捷鍵提示才會是最新的。
 */
export function toggleMenu(
  anchor: HTMLElement,
  items: () => MenuItem[],
  options: AnchoredMenuOptions = {},
) {
  if (openAnchor === anchor) {
    closeMenus();
    return;
  }
  const popup = showPopup(0, 0, items, options.closed, options.className);
  if (options.columns) {
    columns = options.columns;
    popup.style.gridTemplateColumns = `repeat(${columns}, 1fr)`;
  }
  placeByAnchor(popup, anchor);
  openAnchor = anchor;
  anchor.setAttribute("aria-expanded", "true");
}
