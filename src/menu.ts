// 視窗上方的選單列，以及編輯區的右鍵選單。兩者共用同一種彈出選單。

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
}

export interface MenuDefinition {
  label: string;
  /** 每次打開時才產生內容，勾選狀態與快捷鍵提示才會是最新的。 */
  items: () => MenuItem[];
}

let openPopup: HTMLElement | null = null;
let onClose: (() => void) | null = null;
/** 選單列開著時，左右方向鍵切換到相鄰的選單。右鍵選單沒有這個行為。 */
let onHorizontal: ((step: 1 | -1) => void) | null = null;

export function closeMenus() {
  openPopup?.remove();
  openPopup = null;
  onHorizontal = null;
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
    row.className = "menu-row";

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

/** 在指定位置顯示選單；會收到靠近視窗邊緣時往回收的處理。 */
function showPopup(x: number, y: number, items: () => MenuItem[], closed?: () => void): HTMLElement {
  closeMenus();
  const popup = document.createElement("div");
  popup.className = "context-menu";
  popup.setAttribute("role", "menu");
  // 在選單上按下滑鼠不要搶走編輯區的焦點，格式指令才會作用在原本的選取範圍
  popup.addEventListener("mousedown", (event) => event.preventDefault());
  renderItems(popup, items);
  document.body.append(popup);
  const { width, height } = popup.getBoundingClientRect();
  popup.style.left = `${Math.max(0, Math.min(x, window.innerWidth - width - 4))}px`;
  popup.style.top = `${Math.max(0, Math.min(y, window.innerHeight - height - 4))}px`;
  openPopup = popup;
  onClose = closed ?? null;
  return popup;
}

export function showContextMenu(x: number, y: number, items: MenuItem[]) {
  if (items.length > 0) showPopup(x, y, () => items);
}

document.addEventListener("mousedown", (event) => {
  const target = event.target as HTMLElement;
  if (openPopup && !openPopup.contains(target) && !target.closest(".menubar-button")) closeMenus();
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
        focusAt(index + 1);
        break;
      case "ArrowUp":
        focusAt(index < 0 ? -1 : index - 1);
        break;
      case "Home":
        focusAt(0);
        break;
      case "End":
        focusAt(-1);
        break;
      case "ArrowLeft":
      case "ArrowRight":
        onHorizontal?.(event.key === "ArrowRight" ? 1 : -1);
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

/**
 * 選單列。點標題打開；已經有選單開著時，滑到別的標題會直接切換；
 * 左右方向鍵切換選單，上下方向鍵在項目間移動。
 */
export function createMenuBar(container: HTMLElement, menus: MenuDefinition[], afterClose: () => void) {
  container.setAttribute("role", "menubar");
  let current = -1;

  const buttons = menus.map((menu, index) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "menubar-button";
    button.textContent = menu.label;
    button.setAttribute("aria-haspopup", "menu");
    button.setAttribute("aria-expanded", "false");
    button.addEventListener("mousedown", (event) => event.preventDefault());
    button.addEventListener("click", () => (current === index ? closeMenus() : open(index)));
    button.addEventListener("mouseenter", () => {
      if (current >= 0 && current !== index) open(index);
    });
    container.append(button);
    return button;
  });

  function open(index: number, focusFirst = false) {
    const button = buttons[index];
    const rect = button.getBoundingClientRect();
    const popup = showPopup(rect.left, rect.bottom + 2, menus[index].items, () => {
      buttons[index].setAttribute("aria-expanded", "false");
      // 切換到另一個選單時 current 已經被改掉，不算真正關閉
      if (current === index) {
        current = -1;
        afterClose();
      }
    });
    current = index;
    button.setAttribute("aria-expanded", "true");
    onHorizontal = (step) => open((index + step + menus.length) % menus.length, true);
    if (focusFirst) popup.querySelector<HTMLElement>(".menu-item:not(:disabled)")?.focus();
  }

  return {
    /** 依標題打開選單（測試與快捷鍵用）。 */
    open: (label: string) => {
      const index = menus.findIndex((menu) => menu.label === label);
      if (index >= 0) open(index, true);
    },
  };
}
