// 用真正的 Chrome 驗證即時渲染：游標進出、輸入法組字、內容往返一致。
// 執行：npm run build && npm run e2e
import assert from "node:assert/strict";
import { readFileSync, mkdirSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright-core";

const sample = readFileSync(new URL("./sample.md", import.meta.url), "utf8");
const shots = new URL("./screenshots/", import.meta.url);
mkdirSync(shots, { recursive: true });

const server = await preview({ preview: { port: 4173, strictPort: true } });
const browser = await chromium.launch({
  channel: process.env.E2E_CHANNEL ?? "chrome",
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 1100, height: 1500 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

// 假的 Tauri 後端：只提供介面啟動需要的指令
await page.addInitScript((text) => {
  window.__saved = null;
  window.__opened = [];
  window.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main", windowLabel: "main" },
    },
    transformCallback: () => 0,
    unregisterCallback: () => {},
    invoke: async (cmd, args) => {
      switch (cmd) {
        case "startup_file":
          return "/tmp/sample.md";
        case "open_document":
          return { path: args.path, text, lineEnding: "lf", bom: false };
        case "save_document":
          window.__saved = args.document.text;
          return null;
        case "plugin:opener|open_url":
          window.__opened.push(args.url);
          return null;
        case "analyze":
          return {
            html: "",
            outline: [],
            wordCount: { words: 0, characters: 0, lines: 0 },
          };
        default:
          return null;
      }
    },
  };
}, sample);

const shot = (name) =>
  page.screenshot({ path: new URL(`${name}.png`, shots).pathname });
const save = async () => {
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => window.__saved !== null);
  const text = await page.evaluate(() => window.__saved);
  await page.evaluate(() => (window.__saved = null));
  return text;
};
const visible = (text) =>
  page.locator(".cm-content").evaluate((el, t) => el.innerText.includes(t), text);
const clickText = (text) =>
  page.locator(".cm-line", { hasText: text }).first().click();

try {
  await page.goto("http://localhost:4173/");
  await page.waitForFunction(
    () => document.querySelector(".cm-content")?.innerText.includes("即時渲染"),
  );
  await page.locator(".cm-line", { hasText: "結尾段落" }).click();
  await shot("01-rendered");

  // 1. 語法標記已隱藏
  assert.equal(await visible("**粗體**"), false, "粗體標記應該隱藏");
  assert.equal(await visible("# Marklight"), false, "標題的 # 應該隱藏");
  assert.equal(await visible("https://example.com"), false, "連結網址應該隱藏");
  assert.equal(await page.locator(".ml-task").count(), 2, "兩個核取方塊");
  assert.equal(await page.locator(".ml-bullet").count(), 4, "四個圓點");
  assert.equal(await page.locator(".ml-hr").count(), 1, "一條分隔線");

  // 1b. 程式碼圍欄收合；巢狀清單逐層縮排
  const collapsed = page.locator(".ml-fence-collapsed");
  assert.equal(await collapsed.count(), 3, "三行圍欄收合");
  const heights = await collapsed.evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().height),
  );
  assert.ok(heights.every((h) => h <= 8), `收合的圍欄行高度應很小：${heights}`);
  assert.equal(
    (await page.locator(".ml-fence-lang").innerText()).trim(),
    "rust",
    "開頭圍欄只留語言名稱",
  );
  const lefts = await page
    .locator(".ml-bullet")
    .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().left)));
  assert.ok(
    lefts[2] - lefts[1] >= 20 && lefts[3] - lefts[2] >= 20,
    `巢狀清單每層至少縮排 20px，實際位置 ${lefts}`,
  );
  await clickText("println");
  assert.equal(await visible("```rust"), true, "游標進入程式碼區塊後顯示圍欄");
  assert.equal(await collapsed.count(), 2, "所在區塊的圍欄展開");
  await shot("01b-cursor-in-code");
  // 從區塊上方一路按方向鍵穿過，游標不應卡在收合的圍欄行
  await clickText("第二行");
  for (let i = 0; i < 9; i++) await page.keyboard.press("ArrowDown");
  await page.keyboard.type("X");
  await page.keyboard.press("Backspace");
  await page.locator(".cm-line", { hasText: "結尾段落" }).click();

  // 1c. Ctrl+點擊連結
  await page.locator(".ml-link", { hasText: "連結" }).first().click({ modifiers: ["Control"] });
  assert.deepEqual(await page.evaluate(() => window.__opened), ["https://example.com"]);
  await page.locator(".ml-link", { hasText: "跳到結尾" }).click({ modifiers: ["Control"] });
  const headLine = await page.evaluate(
    () => document.querySelector(".cm-activeLine, .cm-line.ml-h2:last-of-type")?.textContent,
  );
  assert.equal(await visible("## 結尾"), true, `錨點連結應跳到標題行（${headLine}）`);
  await page.locator(".cm-line", { hasText: "結尾段落" }).click();

  // 2. 不編輯直接存檔，內容完全相同
  assert.equal(await save(), sample, "未編輯存檔應與原檔相同");

  // 3. 游標進入後顯示原始語法，離開後收合
  await clickText("粗體");
  assert.equal(await visible("# Marklight"), false);
  await page.keyboard.press("Home");
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowRight");
  assert.equal(await visible("**粗體**"), true, "游標進入粗體後應顯示標記");
  await shot("02-cursor-in-bold");
  await page.keyboard.press("End");
  assert.equal(await visible("**粗體**"), false, "游標離開後應收合");

  await clickText("Marklight 即時渲染");
  assert.equal(await visible("# Marklight"), true, "游標在標題行應顯示 #");
  await shot("03-cursor-in-heading");

  // 4. 輸入時即時轉換
  await page.locator(".cm-line", { hasText: "結尾段落" }).click();
  await page.keyboard.press("End");
  await page.keyboard.type(" 新增**重點**文字");
  assert.equal(await page.locator(".ml-strong", { hasText: "重點" }).count(), 1);
  assert.equal(await visible("**重點**"), false, "打完後標記應收合");

  // 5. 中文輸入法組字（透過 CDP 送出真正的 composition 事件）
  const cdp = await page.context().newCDPSession(page);
  const compose = async (steps, commit) => {
    for (const s of steps) {
      await cdp.send("Input.imeSetComposition", {
        text: s,
        selectionStart: s.length,
        selectionEnd: s.length,
      });
      await page.waitForTimeout(30);
    }
    await cdp.send("Input.insertText", { text: commit });
    await page.waitForTimeout(80);
  };

  // 5a. 一般段落結尾
  await compose(["ㄓ", "ㄓㄨ", "ㄓㄨㄥ", "中", "中ㄨ", "中ㄨㄣ", "中文"], "中文");
  // 5b. 緊貼在已收合的粗體後面
  await clickText("粗體");
  await page.keyboard.press("Home");
  for (let i = 0; i < 8; i++) await page.keyboard.press("ArrowRight"); // 這是**粗體**|
  await compose(["ㄗ", "ㄗˋ", "字"], "字");
  // 5c. 在粗體標記裡面組字
  for (let i = 0; i < 4; i++) await page.keyboard.press("ArrowLeft"); // **粗|體**
  await compose(["ㄏ", "ㄏㄣ", "ㄏㄣˇ", "很"], "很");
  // 5d. 在標題行組字
  await clickText("Marklight 即時渲染");
  await page.keyboard.press("End");
  await compose(["ㄘ", "ㄘㄜ", "ㄘㄜˋ", "測", "測ㄕ", "測ㄕˋ", "測試"], "測試");
  await shot("04-after-ime");

  await page.locator(".cm-line", { hasText: "有序一" }).click();
  const expected = sample
    .replace("# Marklight 即時渲染", "# Marklight 即時渲染測試")
    .replace("這是**粗體**、", "這是**粗很體**字、")
    .replace("結尾段落。", "結尾段落。 新增**重點**文字中文");
  assert.equal(await save(), expected, "組字後的內容不應吃字或錯位");
  assert.equal(await visible("**粗很體**"), false, "組字結束後裝飾應補算");
  assert.equal(await visible("# Marklight"), false);

  // 6. 點核取方塊切換狀態
  await page.locator(".ml-task").first().dispatchEvent("mousedown");
  assert.ok((await save()).includes("- [x] 待辦事項"), "核取方塊應可點擊切換");

  // 7. 快捷鍵：粗體與標題
  await clickText("第一項");
  await page.keyboard.press("End");
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+b");
  await clickText("結尾段落");
  await page.keyboard.press("Control+3");
  const formatted = await save();
  assert.ok(formatted.includes("- **第一項**"), "Ctrl+B 應加上粗體");
  assert.ok(formatted.includes("### 結尾段落"), "Ctrl+3 應設成標題");

  // 8. 切到原始碼模式再切回來
  await page.keyboard.press("Control+/");
  assert.equal(await visible("**第一項**"), true, "原始碼模式顯示全部語法");
  assert.equal(await page.locator(".cm-lineNumbers").count(), 1);
  await shot("05-source-mode");
  await page.keyboard.press("Control+/");
  await clickText("有序一");
  assert.equal(await visible("**第一項**"), false);
  assert.equal(await save(), formatted, "切換模式不應改動內容");

  assert.deepEqual(errors, [], "頁面不應有未處理的錯誤");
  console.log("e2e 全部通過");
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
