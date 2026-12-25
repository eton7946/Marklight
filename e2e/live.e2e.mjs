// 用真正的 Chrome 驗證即時渲染：游標進出、輸入法組字、內容往返一致。
// 執行：npm run build && npm run e2e
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFileSync, mkdirSync, writeFileSync } from "node:fs";
import { preview } from "vite";
import { chromium } from "playwright-core";

const sample = readFileSync(new URL("./sample.md", import.meta.url), "utf8");
// 用真正的 Rust 核心把範例轉成 HTML，匯出測試才是驗證實際的輸出
const coreHtml = execFileSync(
  "cargo",
  ["run", "-q", "-p", "marklight-core", "--example", "render", "--", "--inline-math", "--highlight", "--alerts"],
  { input: sample, encoding: "utf8", cwd: new URL("..", import.meta.url).pathname },
);
const shots = new URL("./screenshots/", import.meta.url);
mkdirSync(shots, { recursive: true });

const server = await preview({ preview: { port: 4173, strictPort: true } });
const browser = await chromium.launch({
  channel: process.env.E2E_CHANNEL ?? "chrome",
  args: ["--no-sandbox"],
});
const page = await browser.newPage({ viewport: { width: 1100, height: 2600 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));

// 假的 Tauri 後端：只提供介面啟動需要的指令
await page.addInitScript(({ text, coreHtml }) => {
  // 這段也會在文件內嵌的 iframe 裡執行；假後端只裝在最上層頁面
  if (window.top !== window) return;
  if (!localStorage.getItem("marklight.settings")) {
    localStorage.setItem(
      "marklight.settings",
      JSON.stringify({
        syntax: { inlineMath: true, highlight: true, alerts: true, mathCode: true, mathBrackets: true },
      }),
    );
  }
  const dot =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==";
  const htmlDoc = [
    "---",
    "title: 網頁語法測試",
    "tags: [a, b]",
    "---",
    "",
    "# 內文",
    "",
    '這是<u>底線</u>、<span style="color: red; position: fixed">紅字</span>，第一行<br>第二行。',
    "",
    `行內圖 <img src="${dot}" width="120" alt="點"> 結束`,
    "",
    '<div align="center">',
    '  <b>置中粗體</b> <a href="https://example.com/doc">外部連結</a>',
    "</div>",
    "",
    "<details>",
    "<summary>展開看更多</summary>",
    "藏起來的內容",
    "</details>",
    "",
    '<img src="x" onerror="window.__pwned = 1">',
    "",
    "<script>window.__pwned = 2</script>",
    "",
    '<div style="page-break-after: always"></div>',
    "",
    '<iframe src="https://example.invalid/embed" width="300" height="100" sandbox="allow-top-navigation"></iframe>',
    "",
    "結尾 <!-- 行內註解 --> 文字",
    "",
  ].join("\n");
  const tree = {
    "/notes": [
      { name: "子資料夾", path: "/notes/子資料夾", isDir: true },
      { name: "other.md", path: "/notes/other.md", isDir: false },
      { name: "sample.md", path: "/notes/sample.md", isDir: false },
      { name: "網頁語法.md", path: "/notes/網頁語法.md", isDir: false },
    ],
    "/notes/子資料夾": [{ name: "深.md", path: "/notes/子資料夾/深.md", isDir: false }],
  };
  window.__saved = null;
  window.__savedPath = null;
  window.__opened = [];
  window.__images = [];
  window.__printed = 0;
  window.__saveDialogs = [];
  window.__pandocExports = [];
  window.__useCoreHtml = false;
  window.__drafts = [];
  window.__draftCleared = 0;
  window.__saveCount = 0;
  window.__previewFlags = [];
  window.__messages = [];
  window.__zooms = [];
  window.__searches = [];
  window.__trashed = [];
  window.__newWindows = [];
  window.__windowDocs = [];
  window.__openElsewhere = null;
  window.__recoverCalls = 0;
  window.__themes = [];
  window.__binary = null;
  window.__replaces = [];
  window.__moves = [];
  window.__opens = [];
  const parentOf = (path) => path.slice(0, path.lastIndexOf("/"));
  const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
  const sortEntries = (list) =>
    list.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name, "en"));
  const exists = (dir, name) => (tree[dir] ?? []).some((entry) => entry.name === name);
  window.__TAURI_INTERNALS__ = {
    metadata: {
      currentWindow: { label: "main" },
      currentWebview: { label: "main", windowLabel: "main" },
    },
    transformCallback: () => 0,
    convertFileSrc: (path) => `http://asset.localhost/${encodeURIComponent(path)}`,
    unregisterCallback: () => {},
    invoke: async (cmd, args, options) => {
      switch (cmd) {
        case "new_window":
          window.__newWindows.push(args.path);
          return null;
        case "set_window_document":
          window.__windowDocs.push(args.path);
          return null;
        case "focus_document":
          return args.path === window.__openElsewhere;
        case "recover_windows":
          window.__recoverCalls++;
          return 0;
        case "startup_file":
          return "/tmp/sample.md";
        case "open_document":
          window.__opens.push(args.path);
          return {
            path: args.path,
            text: args.path.endsWith("sample.md")
              ? text
              : args.path.endsWith("網頁語法.md")
                ? htmlDoc
                : "# 另一份文件\n\n內容，[回到範例](./sample.md)。\n\n第二段\n\n- 甲\n- 乙\n\n第三段\n",
            lineEnding: "lf",
            bom: false,
          };
        case "list_directory":
          if (!tree[args.path]) throw "找不到資料夾";
          return tree[args.path];
        case "plugin:webview|set_webview_zoom":
          window.__zooms.push(args.value);
          return null;
        case "search_directory": {
          window.__searches.push({ root: args.root, query: args.query, options: args.options });
          if (args.options.regex && args.query === "(未關閉") throw "搜尋的正規表示式有誤：unclosed group";
          if (args.query !== "段") return { files: [], total: 0, truncated: false };
          // 對應假的 other.md 內容：「第二段」在第 5 行、「第三段」在第 10 行
          return {
            files: [
              {
                path: "/notes/other.md",
                name: "other.md",
                matches: [
                  { line: 5, column: 2, length: 1, preview: "第二段", previewStart: 2, previewLength: 1 },
                  { line: 10, column: 2, length: 1, preview: "第三段", previewStart: 2, previewLength: 1 },
                ],
              },
              {
                path: "/notes/子資料夾/深.md",
                name: "深.md",
                matches: [
                  { line: 1, column: 5, length: 1, preview: "…前面很長的一段文字", previewStart: 7, previewLength: 1 },
                ],
              },
            ],
            total: 3,
            truncated: true,
          };
        }
        case "replace_directory": {
          window.__replaces.push(args);
          return args.query === "段"
            ? { files: ["/notes/other.md", "/notes/子資料夾/深.md"], replacements: 3, failed: [] }
            : { files: [], replacements: 0, failed: [] };
        }
        case "move_path": {
          const from = parentOf(args.path);
          const name = nameOf(args.path);
          if (exists(args.dir, name)) throw `已經有同名的項目：${name}`;
          const entry = tree[from].find((item) => item.path === args.path);
          tree[from] = tree[from].filter((item) => item !== entry);
          entry.path = `${args.dir}/${name}`;
          tree[args.dir].push(entry);
          sortEntries(tree[args.dir]);
          window.__moves.push([args.path, args.dir]);
          return entry.path;
        }
        case "create_file":
        case "create_directory": {
          const isDir = cmd === "create_directory";
          const name = isDir || args.name.includes(".") ? args.name : `${args.name}.md`;
          if (exists(args.dir, name)) throw `已經有同名的項目：${name}`;
          const path = `${args.dir}/${name}`;
          sortEntries(tree[args.dir]).push({ name, path, isDir });
          sortEntries(tree[args.dir]);
          if (isDir) tree[path] = [];
          return path;
        }
        case "rename_path": {
          const dir = parentOf(args.path);
          if (exists(dir, args.newName)) throw `已經有同名的項目：${args.newName}`;
          const entry = tree[dir].find((item) => item.path === args.path);
          entry.name = args.newName;
          entry.path = `${dir}/${args.newName}`;
          sortEntries(tree[dir]);
          return entry.path;
        }
        case "trash_path": {
          const dir = parentOf(args.path);
          tree[dir] = tree[dir].filter((item) => item.path !== args.path);
          window.__trashed.push(nameOf(args.path));
          return null;
        }
        case "plugin:dialog|open":
          return args.options?.directory ? "/notes" : null;
        case "plugin:dialog|message":
          window.__messages.push(args.message);
          // 「放棄修改？」一律回答放棄
          return args.buttons?.OkCancelCustom?.[0] ?? args.buttons?.ok ?? "放棄修改";
        case "write_draft":
          window.__drafts.push(args.draft);
          return null;
        case "clear_draft":
          window.__draftCleared++;
          return null;
        case "read_draft":
          return JSON.parse(localStorage.getItem("e2e.draft") ?? "null");
        case "save_document":
          window.__saveCount++;
          // 測試存檔很慢的情況：等到 __finishSave 被呼叫才寫完（帶參數代表寫入失敗）
          if (window.__holdSave) {
            window.__holdSave = false;
            const error = await new Promise((done) => (window.__finishSave = done));
            if (error) throw error;
          }
          if (window.__saveError) throw window.__saveError;
          window.__saved = args.document.text;
          window.__savedPath = args.path;
          return null;
        case "save_image": {
          const name = decodeURIComponent(options.headers["x-marklight-name"]);
          const dir = decodeURIComponent(options.headers["x-marklight-dir"]);
          window.__images.push({ dir, name, size: args.length });
          return `${dir}/${name}`;
        }
        case "import_image":
          return `${args.dir}/${args.source.split("/").pop()}`;
        case "print_window":
          window.__printed++;
          return null;
        case "plugin:dialog|save":
          window.__saveDialogs.push(args.options);
          return window.__saveAnswer ?? "/notes/匯出.html";
        case "list_themes":
          return window.__themes;
        case "read_theme":
          if (args.name === "夜晚") {
            return "/* base: dark */\n:root { --bg: #101820; --accent: #ffb000; }\n";
          }
          if (args.name === "example") return ":root { --bg: #fbfaf7; }";
          throw "無法讀寫檔案：找不到檔案";
        case "open_themes_dir":
          window.__themes = ["example", "夜晚"];
          return "/data/themes";
        case "write_binary": {
          const bytes = new Uint8Array(args);
          window.__binary = {
            path: decodeURIComponent(options.headers["x-marklight-path"]),
            size: bytes.length,
            bytes: Array.from(bytes),
          };
          return null;
        }
        case "pandoc_version":
          return window.__pandoc ?? null;
        case "pandoc_export":
          if (args.format === "epub") throw "Pandoc 轉換失敗：模擬的錯誤";
          window.__pandocExports.push(args);
          return null;
        case "plugin:opener|open_url":
          window.__opened.push(args.url);
          return null;
        case "analyze":
          window.__previewFlags.push(args.preview);
          return {
            html: window.__useCoreHtml ? coreHtml : "",
            outline: [],
            wordCount: { words: 0, characters: 0, lines: 0 },
          };
        default:
          return null;
      }
    },
  };
}, { text: sample, coreHtml });

/** 每個指令在工具列的哪個分頁；要先展開選單的再加上那個按鈕的代號。 */
const TOOL_PLACES = {
  file: ["new", "newWindow", "open", "openFolder", "saveAs", "exportPdf", "exportHtml", "exportImage", "export-docx"],
  "file/exportMenu": ["export-odt", "export-rtf", "export-epub", "export-latex"],
  home: ["bold", "italic", "find", "searchFiles", "bulletList"],
  "home/style": ["heading1", "heading2", "paragraph", "headingUp"],
  "home/clipboardMenu": ["pastePlain", "copyHtmlSource", "selectAll"],
  insert: ["horizontalRule", "mathBlock"],
  view: ["toggleSidebar", "togglePreview", "toggleMode", "focusMode", "typewriterMode", "zoomIn", "zoomOut", "zoomReset"],
};
/** 切到指令所在的分頁（需要時展開選單），回傳它的按鈕。 */
const toolFor = async (id) => {
  const place = Object.keys(TOOL_PLACES).find((key) => TOOL_PLACES[key].includes(id));
  if (!place) return page.locator(`#toolbar .tool-top [data-action="${id}"]`);
  const [tab, menu] = place.split("/");
  const tabButton = page.locator(`[data-tool-tab="${tab}"]`);
  if ((await tabButton.getAttribute("aria-selected")) !== "true") await tabButton.click();
  if (!menu) return page.locator(`#tool-panel [data-action="${id}"]`);
  await page.locator(`#tool-panel [data-action="${menu}"]`).click();
  return page.locator(`.context-menu [data-action="${id}"]`);
};
const runTool = async (id) => (await toolFor(id)).click();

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

  // ---- 階段 3：公式 ----
  await clickText("有序一");
  assert.equal(await page.locator(".ml-math .katex").count(), 1, "行內公式已排版");
  assert.equal(await page.locator(".ml-math-block .katex").count(), 1, "公式區塊已排版");
  assert.equal(await visible("$E=mc^2$"), false);
  assert.equal(await page.locator(".ml-mark", { hasText: "螢光標記" }).count(), 1);
  await shot("06-math-and-table");
  await page.locator(".ml-math-block").click();
  assert.equal(await visible("\\int_0^1"), true, "點公式區塊後顯示原始碼");
  assert.equal(await page.locator(".ml-math-preview .katex").count(), 1, "編輯時下方有預覽");
  await page.keyboard.type(" + C");
  assert.ok((await save()).includes("\\frac{1}{3} + C\n$$"), "公式內容可編輯");
  await shot("07-math-editing");
  await clickText("有序一");

  // ---- 階段 3：圖表、目錄、註腳、提示區塊 ----
  await page.waitForSelector(".ml-diagram svg", { timeout: 60000 });
  assert.equal(await visible("graph TD"), false, "圖表原始碼已換成圖");
  assert.equal(
    await page.locator(".ml-diagram svg").evaluate((svg) => svg.textContent.includes("判斷")),
    true,
    "圖表內容畫出來了",
  );
  assert.deepEqual(
    await page.locator(".ml-toc-item").allInnerTexts(),
    ["Marklight 即時渲染測試", "清單", "結尾", "結尾段落。 新增重點文字中文"],
    "目錄列出所有標題",
  );
  assert.equal(await page.locator(".ml-alert-label").innerText(), "警告");
  assert.equal(await visible("[!WARNING]"), false);
  const note = page.locator(".ml-footnote");
  assert.equal(await note.innerText(), "1");
  assert.ok((await note.getAttribute("title")).startsWith("註腳的 說明文字"), "滑鼠移上註腳顯示內容");
  await shot("06b-diagram-toc-alert");

  await page.locator(".ml-diagram").click();
  assert.equal(await visible("graph TD"), true, "點圖表後顯示原始碼");
  await page.waitForSelector(".ml-diagram-preview svg");
  await page.keyboard.type("\n  C --> D[結束]");
  await page.waitForFunction(
    () => document.querySelector(".ml-diagram-preview svg")?.textContent.includes("結束"),
    null,
    { timeout: 30000 },
  );
  await page.keyboard.type("\n  這不是合法語法 ->->");
  await page.waitForSelector(".ml-diagram-error", { timeout: 30000 });
  for (let i = 0; i < 15; i++) await page.keyboard.press("Backspace");
  await page.waitForSelector(".ml-diagram-preview svg", { timeout: 30000 });
  await shot("06c-diagram-editing");

  await note.click({ modifiers: ["Control"] });
  assert.equal(await visible("[^1]: 註腳的"), true);
  await page.locator(".ml-toc-item", { hasText: "結尾" }).first().dispatchEvent("mousedown");
  assert.equal(await visible("## 結尾"), true, "點目錄項目跳到標題");
  await clickText("有序一");
  assert.equal(await page.locator(".ml-diagram svg").count(), 1, "離開後圖表收合回一張圖");

  // ---- 階段 3：表格 ----
  const cell = (r, c) => page.locator(`.ml-table-grid [data-row="${r}"][data-col="${c}"]`);
  const focused = () =>
    page.evaluate(() => {
      const el = document.activeElement;
      return el?.dataset.row ? `${el.dataset.row},${el.dataset.col}` : "editor";
    });
  assert.equal(await page.locator(".ml-table-grid").count(), 1, "表格換成真正的表格");
  assert.equal(await cell(0, 0).innerText(), "欄位");

  // 在儲存格輸入，原始碼跟著更新並重新對齊
  await cell(1, 0).click();
  await page.keyboard.press("End");
  await page.keyboard.type("pple");
  assert.ok((await save()).includes("| apple | b    |"), "儲存格輸入會寫回 Markdown 並對齊");
  assert.equal(await focused(), "1,0", "存檔後焦點仍在儲存格");

  // 儲存格內的輸入法組字
  await compose(["ㄆ", "ㄆㄧ", "ㄆㄧㄥ", "蘋", "蘋ㄍ", "蘋ㄍㄨ", "蘋ㄍㄨㄛ", "蘋果"], "蘋果");
  assert.equal(await cell(1, 0).innerText(), "apple蘋果", "儲存格內組字不吃字");
  assert.ok((await save()).includes("| apple蘋果 | b    |"));

  // Tab 移動；最後一格按 Tab 會新增一列
  await page.keyboard.press("Tab");
  assert.equal(await focused(), "1,1");
  await page.keyboard.press("Tab");
  assert.equal(await focused(), "2,0", "最後一格按 Tab 新增一列");
  await page.keyboard.type("第二列");
  await page.keyboard.press("Shift+Tab");
  assert.equal(await focused(), "1,1");

  // 工具列：加欄、對齊、刪列
  await page.locator('.ml-table-toolbar [data-action="col-right"]').dispatchEvent("mousedown");
  assert.equal(await focused(), "1,2", "新增的欄取得焦點");
  await page.keyboard.type("x|y");
  await page.locator('.ml-table-toolbar [data-action="align-right"]').dispatchEvent("mousedown");
  let text = await save();
  assert.ok(text.includes("| 欄位      | 說明 |      |"), `表頭多一欄：\n${text.match(/\| 欄位.*\n.*\n.*\n.*/)?.[0]}`);
  assert.ok(text.includes("| --------- | ---- | ---: |"), "第三欄靠右");
  assert.ok(text.includes("| apple蘋果 | b    | x\\|y |"), "儲存格裡的 | 會跳脫");
  await cell(2, 0).click();
  await page.locator('.ml-table-toolbar [data-action="row-delete"]').dispatchEvent("mousedown");
  text = await save();
  assert.ok(!text.includes("第二列"), "刪除列");
  await shot("08-table-editing");

  // 復原：焦點在儲存格時 Ctrl+Z 交給編輯器
  await page.keyboard.press("Control+z");
  assert.ok((await save()).includes("第二列"), "Ctrl+Z 復原刪除的列");
  await page.keyboard.press("Control+y");

  // 方向鍵離開與進入表格
  await cell(1, 0).click();
  await page.keyboard.press("ArrowDown");
  assert.equal(await focused(), "editor", "最後一列按下鍵離開表格");
  await page.keyboard.press("ArrowUp");
  assert.equal(await focused(), "1,0", "從下方按上鍵進入表格最後一列");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  assert.equal(await focused(), "editor", "表頭按上鍵離開表格");
  await page.keyboard.press("ArrowDown");
  assert.equal(await focused(), "0,0", "從上方按下鍵進入表頭");

  // 輸入 | a | b | 後按 Enter 建立表格
  await page.keyboard.press("Control+End");
  await clickText("結尾段落");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("| 品名 | 價格 |");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator(".ml-table-grid").count(), 2, "Enter 建立新表格");
  assert.equal(await focused(), "1,0", "焦點進入第一列資料");
  await page.keyboard.type("茶");
  await page.keyboard.press("Tab");
  await page.keyboard.type("$30");
  text = await save();
  assert.ok(
    text.includes("| 品名 | 價格 |\n| ---- | ---- |\n| 茶   | $30  |"),
    `新表格內容：\n${text.slice(-80)}`,
  );
  await page.keyboard.press("Escape");
  assert.equal(await focused(), "editor", "Esc 離開表格");

  // 刪除表格
  await page.locator(".ml-table-grid").nth(1).locator("th").first().click();
  await page.locator(".ml-table-wrap").nth(1).locator('[data-action="table-delete"]').dispatchEvent("mousedown");
  assert.equal(await page.locator(".ml-table-grid").count(), 1, "刪除表格");

  // 偏好設定：關掉行內公式後回到一般文字
  await runTool("settings");
  await page.locator('[data-syntax="inlineMath"]').uncheck();
  await page.locator("#settings menu button").click();
  await clickText("有序一");
  assert.equal(await page.locator(".ml-math").count(), 0, "關閉行內公式後不再排版");
  assert.equal(await visible("$E=mc^2$"), true);
  assert.equal(await page.locator(".ml-math-block").count(), 1, "公式區塊不受影響");

  // ---- 階段 4：檔案樹 ----
  assert.equal((await page.locator("#files").innerText()).trim(), "尚未開啟資料夾");
  await runTool("openFolder");
  await page.waitForSelector(".tree-item");
  assert.equal(await page.locator(".tree-root-name").innerText(), "notes");
  assert.deepEqual(await page.locator(".tree-item").allInnerTexts(), [
    "子資料夾",
    "other.md",
    "sample.md",
    "網頁語法.md",
  ]);
  await page.locator(".tree-dir").click();
  await page.waitForSelector(".tree-file >> text=深.md");
  await page.locator(".tree-file", { hasText: "other.md" }).click();
  await page.waitForFunction(() =>
    document.querySelector(".cm-content")?.innerText.includes("另一份文件"),
  );
  assert.equal(await page.locator(".tree-file.active").innerText(), "other.md", "標示目前的檔案");
  assert.ok((await page.title()).startsWith("other.md"), "視窗標題跟著換");

  // 連到另一份文件的連結：Ctrl+點擊在編輯器裡開啟
  await page.locator(".ml-link", { hasText: "回到範例" }).click({ modifiers: ["Control"] });
  await page.waitForFunction(() =>
    document.querySelector(".cm-content")?.innerText.includes("即時渲染"),
  );
  assert.equal(await page.locator(".tree-file.active").innerText(), "sample.md");
  await page.locator(".tree-file", { hasText: "other.md" }).click();
  await page.waitForFunction(() =>
    document.querySelector(".cm-content")?.innerText.includes("另一份文件"),
  );

  // ---- 階段 4：專注模式、打字機模式 ----
  await clickText("第二段");
  await page.keyboard.press("F8");
  assert.equal(await page.locator(".ml-focus-mode").count(), 1);
  assert.deepEqual(await page.locator(".ml-focused").allInnerTexts(), ["第二段"]);
  const opacityOf = (text) =>
    page
      .locator(".cm-line", { hasText: text })
      .first()
      .evaluate((el) => getComputedStyle(el).opacity);
  await page.waitForTimeout(250);
  assert.equal(await opacityOf("第二段"), "1");
  assert.equal(await opacityOf("第三段"), "0.3", "其他段落淡化");
  await clickText("甲");
  assert.deepEqual(await page.locator(".ml-focused").allInnerTexts(), ["- 甲", "•乙"], "整個清單一起");
  assert.equal(await (await toolFor("focusMode")).getAttribute("aria-pressed"), "true", "開著的模式亮起來");
  assert.equal(await (await toolFor("typewriterMode")).getAttribute("aria-pressed"), "false");
  await shot("09-focus-mode");

  await page.keyboard.press("F9");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(200);
  const offCenter = await page.evaluate(() => {
    const scroller = document.querySelector(".cm-scroller").getBoundingClientRect();
    const line = document.querySelector(".cm-line.ml-focused").getBoundingClientRect();
    return Math.abs((line.top + line.bottom) / 2 - (scroller.top + scroller.bottom) / 2);
  });
  assert.ok(offCenter < 40, `打字機模式：游標所在行應在中央（偏移 ${offCenter}px）`);
  await page.keyboard.press("F9");

  // ---- 階段 4：主題、自訂 CSS、搜尋 ----
  await runTool("settings");
  await page.locator("#setting-theme").selectOption("dark");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    "rgb(28, 30, 34)",
    "暗色主題",
  );
  await page.locator("#setting-theme").selectOption("sepia");
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.body).backgroundColor),
    "rgb(248, 241, 227)",
    "護眼主題",
  );
  await page.locator("#setting-css").fill(".ml-h1 { letter-spacing: 3px; }");
  await page.locator("#setting-css").blur();
  assert.equal(
    await page.locator(".ml-h1").evaluate((el) => getComputedStyle(el).letterSpacing),
    "3px",
    "自訂 CSS 生效",
  );
  await shot("10-sepia-theme");
  await page.locator("#settings menu button").click();

  await clickText("第二段");
  await page.keyboard.press("Control+f");
  assert.equal(
    await page.locator(".cm-search input[name=search]").getAttribute("placeholder"),
    "尋找",
    "搜尋面板是中文",
  );
  await page.keyboard.type("段");
  // 測試工具輸入中文不會送出按鍵事件，補一個按鍵讓搜尋面板更新查詢
  await page.keyboard.press("End");
  const matches = await page.locator(".cm-searchMatch").count();
  const query = await page.locator(".cm-search input[name=search]").inputValue();
  assert.ok(matches >= 2, `搜尋「${query}」應標出符合處，實際 ${matches} 處`);
  await page.keyboard.press("Escape");

  // ---- 重新載入後設定還在 ----
  await page.reload();
  await page.waitForSelector(".tree-item");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "sepia");
  assert.equal(await page.locator(".ml-focus-mode").count(), 1, "專注模式保留");
  assert.equal(await page.locator(".ml-typewriter-mode").count(), 0);
  assert.equal(await page.locator(".tree-root-name").innerText(), "notes", "記得上次的資料夾");
  assert.equal(
    await page.locator(".ml-h1").first().evaluate((el) => getComputedStyle(el).letterSpacing),
    "3px",
  );

  // ---- 階段 5：貼上圖片 ----
  await page.locator(".tree-file", { hasText: "other.md" }).click();
  await page.waitForFunction(() =>
    document.querySelector(".cm-content")?.innerText.includes("另一份文件"),
  );
  await clickText("第三段");
  await page.keyboard.press("End");
  await page.evaluate(() => {
    const png = Uint8Array.from(
      atob("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="),
      (c) => c.charCodeAt(0),
    );
    const data = new DataTransfer();
    data.items.add(new File([png], "image.png", { type: "image/png" }));
    document
      .querySelector(".cm-content")
      .dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
  });
  await page.waitForFunction(() => window.__images.length === 1);
  const pasted = await page.evaluate(() => window.__images[0]);
  assert.equal(pasted.dir, "/notes/assets", "圖片存到文件旁的 assets 資料夾");
  assert.match(pasted.name, /^image-\d{8}-\d{6}\.png$/, "剪貼簿圖片用時間命名");
  assert.equal(pasted.size, 70, "圖片位元組完整送到後端");
  text = await save();
  assert.ok(
    text.includes(`第三段![${pasted.name.replace(".png", "")}](assets/${pasted.name})`),
    `插入相對路徑的圖片語法：${text.slice(-80)}`,
  );
  await clickText("第二段");
  assert.equal(
    await page.locator(".ml-image").getAttribute("src"),
    `http://asset.localhost/${encodeURIComponent("/notes/assets/" + pasted.name)}`,
    "本機圖片經資產協定顯示",
  );

  // ---- 階段 5：匯出 ----
  await page.evaluate(() => (window.__useCoreHtml = true));
  await runTool("exportHtml");
  await page.waitForFunction(() => window.__savedPath === "/notes/匯出.html", null, { timeout: 60000 });
  const exported = await page.evaluate(() => window.__saved);
  assert.ok(exported.startsWith("<!doctype html>"));
  assert.ok(exported.includes("<title>Marklight 即時渲染</title>"), "標題取第一個標題");
  assert.ok(exported.includes("<math"), "公式轉成 MathML");
  assert.ok(!exported.includes("data-math-style"));
  assert.ok(exported.includes('<div class="diagram"><svg'), "Mermaid 轉成內嵌 SVG");
  assert.ok(!exported.includes("language-mermaid"));
  assert.ok(exported.includes('<nav class="toc">') && exported.includes('href="#清單"'), "目錄含錨點");
  assert.ok(!exported.includes("data-sourcepos"));
  assert.ok(!exported.includes("<script"), "匯出的 HTML 不含指令碼");
  assert.equal(await page.locator(".context-menu").count(), 0, "選完後選單收起");

  // 匯出的檔案單獨開啟也能正常顯示
  const standalone = await browser.newPage({ viewport: { width: 900, height: 1200 } });
  const standaloneErrors = [];
  standalone.on("pageerror", (e) => standaloneErrors.push(String(e)));
  await standalone.setContent(exported);
  assert.equal(await standalone.locator("math").count(), 2);
  assert.equal(await standalone.locator(".diagram svg").count(), 1);
  assert.equal(await standalone.locator(".toc a").count(), 3);
  assert.equal(await standalone.locator("table").count(), 1);
  await standalone.screenshot({ path: new URL("11-exported-html.png", shots).pathname, fullPage: true });
  assert.deepEqual(standaloneErrors, []);
  await standalone.close();

  // PDF：排版放進列印區域並呼叫系統列印
  await runTool("exportPdf");
  await page.waitForFunction(() => window.__printed === 1, null, { timeout: 60000 });
  assert.equal(await page.locator("#print-root").isVisible(), false, "列印區域平常看不到");
  await page.emulateMedia({ media: "print" });
  assert.equal(await page.locator("#print-root").isVisible(), true, "列印時只顯示文件內容");
  assert.equal(await page.locator("#toolbar").isVisible(), false);
  assert.equal(await page.locator("#sidebar").isVisible(), false);
  assert.equal(await page.locator("#print-root .diagram svg").count(), 1);
  const pdf = await page.pdf({ format: "A4" });
  assert.ok(pdf.length > 20000, `PDF 有內容（${pdf.length} bytes）`);
  const pages = (pdf.toString("latin1").match(/\/Type\s*\/Page[^s]/g) ?? []).length;
  assert.ok(pages >= 2, `長文件會分頁，不會被裁成一頁（${pages} 頁）`);
  await page.emulateMedia({ media: "screen" });

  // ---- 原始 HTML 與 front matter ----
  await page.locator(".tree-file", { hasText: "網頁語法.md" }).click();
  await page.waitForFunction(() =>
    document.querySelector(".cm-content")?.innerText.includes("網頁語法測試"),
  );
  await page.waitForTimeout(300);
  assert.equal(await page.locator(".cm-line.ml-frontmatter").count(), 4, "front matter 整塊套樣式");
  assert.equal(await page.locator(".cm-line.ml-heading").count(), 1, "front matter 不會被當成標題");

  assert.equal(await page.locator(".ml-html-u").innerText(), "底線");
  assert.equal(await visible("<u>"), false, "行內標籤藏起來");
  assert.equal(
    await page.locator(".ml-html-span").getAttribute("style"),
    "color: red;",
    "行內樣式只留安全的屬性",
  );
  assert.equal(await page.locator(".ml-html-br").count(), 1, "<br> 換成換行");
  const lineBox = (text) =>
    page.locator(".cm-line", { hasText: text }).first().evaluate((el) => el.getBoundingClientRect().height);
  assert.ok((await lineBox("第二行")) > (await lineBox("結尾")) * 1.6, "有 <br> 的那一行變成兩行高");
  assert.equal(
    await page.locator(".cm-line .ml-image").evaluate((img) => img.style.width),
    "120px",
    "<img> 的寬度生效",
  );
  assert.equal(await page.locator(".ml-comment").innerText(), "<!-- 行內註解 -->");

  // 整塊的 HTML
  assert.equal(await page.locator(".ml-html-block b").innerText(), "置中粗體");
  await page.locator(".ml-html-block a").click();
  assert.equal(
    (await page.evaluate(() => window.__opened)).at(-1),
    "https://example.com/doc",
    "區塊裡的連結交給系統瀏覽器",
  );
  assert.ok(page.url().startsWith("http://localhost:4173"), "頁面沒有被連結帶走");

  const details = page.locator(".ml-html-block details");
  assert.equal(await details.evaluate((el) => el.open), false);
  await details.locator("summary").click();
  assert.equal(await details.evaluate((el) => el.open), true, "details 可以直接展開");
  assert.equal(await visible("<details>"), false, "展開不會切到原始碼");

  // 惡意內容：事件處理器與指令碼都不會執行
  await page.waitForTimeout(300);
  assert.equal(await page.evaluate(() => window.__pwned), undefined, "文件裡的指令碼沒有執行");
  assert.equal(await page.locator(".cm-content script").count(), 0);
  assert.equal(await page.locator(".cm-content [onerror]").count(), 0);
  assert.equal(await page.locator(".cm-content form, .cm-content style").count(), 0);

  assert.equal(
    await page.locator(".ml-html-empty").first().getAttribute("data-label"),
    "HTML（沒有可顯示的內容）",
    "被清空的指令碼區塊有記號可以點",
  );
  assert.equal(await page.locator('.ml-html-empty[data-label="分頁符號"]').count(), 1);
  const frame = page.locator(".ml-html-block iframe");
  assert.equal(
    await frame.getAttribute("sandbox"),
    "allow-scripts allow-same-origin allow-popups allow-presentation",
    "iframe 強制換成固定的沙箱設定",
  );
  await shot("12-raw-html");

  // 點區塊空白處進入編輯：顯示原始碼，下方附預覽
  await page.locator(".ml-html-block b").click();
  assert.equal(await visible('<div align="center">'), true);
  assert.equal(await page.locator(".ml-html-preview b").count(), 1);

  // Ctrl+U 底線
  await page.locator(".cm-line.ml-heading").click();
  await page.keyboard.press("End");
  for (let i = 0; i < 2; i++) await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+u");
  assert.ok((await save()).includes("# <u>內文</u>"), "Ctrl+U 加上底線");
  await clickText("結尾");
  assert.equal(await page.locator(".ml-heading .ml-html-u").innerText(), "內文");

  // 開著預覽時，標題的錨點不會和介面元素的 id 相衝
  await page.evaluate(() => (window.__useCoreHtml = true));
  await runTool("togglePreview");
  await page.waitForFunction(() => document.querySelector("#preview h2"));
  assert.equal(await page.locator("#preview [id]").count(), 0, "預覽裡的元素不帶 id");
  await runTool("togglePreview");
  await page.evaluate(() => (window.__useCoreHtml = false));

  await page.locator(".tree-file", { hasText: "other.md" }).click();
  await page.waitForFunction(() =>
    document.querySelector(".cm-content")?.innerText.includes("另一份文件"),
  );

  // ---- 檔案樹：新增、改名、刪除 ----
  const treeNames = () => page.locator("#files .tree-item").allInnerTexts();
  await page.locator(".tree-action", { hasText: "＋文件" }).click();
  await page.locator(".tree-input").fill("新筆記");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.title.startsWith("新筆記.md"));
  assert.ok((await treeNames()).includes("新筆記.md"), "新增的文件出現在檔案樹並直接開啟");
  assert.equal(await page.locator(".tree-file.active").innerText(), "新筆記.md");

  // 在新文件裡打字（未儲存），再改名：內容與未儲存狀態都要留著
  await page.locator(".cm-content").click();
  await page.keyboard.type("改名前打的字");
  await page.locator(".tree-file", { hasText: "新筆記.md" }).click({ button: "right" });
  assert.deepEqual(await page.locator(".context-menu button").allInnerTexts(), [
    "新增文件",
    "新增資料夾",
    "在新視窗開啟",
    "重新命名",
    "移到資源回收筒",
    "重新整理",
  ]);
  await page.locator(".context-menu button", { hasText: "重新命名" }).click();
  const renameInput = page.locator(".tree-input");
  assert.equal(await renameInput.inputValue(), "新筆記.md");
  assert.deepEqual(
    await renameInput.evaluate((el) => [el.selectionStart, el.selectionEnd]),
    [0, 3],
    "預先選取檔名（不含副檔名）",
  );
  await renameInput.fill("改名後.md");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.title.startsWith("● 改名後.md"));
  assert.equal(await page.locator(".tree-file.active").innerText(), "改名後.md");
  assert.ok((await save()).includes("改名前打的字"), "改名後內容還在");
  assert.equal(await page.evaluate(() => window.__savedPath), "/notes/改名後.md", "之後存檔存到新的路徑");

  // 改成已經存在的名稱：顯示錯誤，檔案不動
  await page.evaluate(() => (window.__messages = []));
  await page.locator(".tree-file", { hasText: "改名後.md" }).focus();
  await page.keyboard.press("F2");
  await page.locator(".tree-input").fill("other.md");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => window.__messages.length === 1);
  assert.ok((await page.evaluate(() => window.__messages[0])).includes("已經有同名的項目"));
  assert.ok((await treeNames()).includes("改名後.md"));

  // Esc 取消改名
  await page.locator(".tree-file", { hasText: "改名後.md" }).focus();
  await page.keyboard.press("F2");
  await page.locator(".tree-input").fill("不要改");
  await page.keyboard.press("Escape");
  await page.waitForFunction(() => !document.querySelector(".tree-input"));
  assert.ok(!(await treeNames()).includes("不要改"));

  // 在子資料夾裡新增資料夾
  await page.locator(".tree-dir", { hasText: "子資料夾" }).click({ button: "right" });
  await page.locator(".context-menu button", { hasText: "新增資料夾" }).click();
  await page.locator(".tree-input").fill("更深一層");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".tree-dir >> text=更深一層");

  // 把開著的文件移到資源回收筒：先確認，之後回到空白文件
  await page.locator(".tree-file", { hasText: "改名後.md" }).click({ button: "right" });
  await page.locator(".context-menu button", { hasText: "移到資源回收筒" }).click();
  await page.waitForFunction(() => window.__trashed.length === 1);
  assert.deepEqual(await page.evaluate(() => window.__trashed), ["改名後.md"]);
  assert.ok(
    (await page.evaluate(() => window.__messages.at(-1))).startsWith("要把「改名後.md」移到資源回收筒嗎？"),
    "刪除前會確認",
  );
  await page.waitForFunction(() => document.title.startsWith("未命名"));
  assert.ok(!(await treeNames()).includes("改名後.md"));

  // ---- 最近開啟 ----
  await page.locator('[data-tool-tab="file"]').click();
  await page.locator('[data-action="recentMenu"]').click();
  const recentRows = page.locator(".context-menu .menu-row", { has: page.locator('[data-action="recent"]') });
  const recentNames = () =>
    recentRows.locator(".menu-label").evaluateAll((els) => els.map((el) => el.firstChild.textContent));
  const recent = await recentNames();
  assert.ok(!recent.includes("改名後.md") && !recent.includes("新筆記.md"), "刪掉的檔案不留在最近開啟");
  assert.deepEqual(recent.slice(0, 3), ["other.md", "網頁語法.md", "sample.md"], "最近開的排最前面");
  assert.equal(recent.at(-1), "notes", "最近的資料夾");
  // 兩個不同資料夾的 sample.md 都列出來，靠底下的位置區分
  const samples = recentRows.filter({ hasText: "sample.md" });
  assert.deepEqual(await samples.locator("small").allInnerTexts(), ["tmp", "notes"]);
  await samples.first().locator(".menu-extra").click();
  assert.equal(await samples.count(), 1, "可以從清單移除，選單不會關掉");
  await recentRows.filter({ hasText: "other.md" }).locator(".menu-item").click();
  await page.waitForFunction(() => document.title.startsWith("other.md"));
  assert.equal(await page.locator(".context-menu").count(), 0);

  // ---- 貼上網頁內容 ----
  const pasteHtml = (html, plain) =>
    page.evaluate(
      ({ html, plain }) => {
        const data = new DataTransfer();
        data.setData("text/html", html);
        data.setData("text/plain", plain);
        document
          .querySelector(".cm-content")
          .dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }));
      },
      { html, plain },
    );
  await clickText("第三段");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await pasteHtml(
    '<h3>貼上的標題</h3><p>有<b>粗體</b>和<a href="https://example.com/p">連結</a></p><ul><li>一</li><li>二</li></ul>',
    "貼上的標題\n有粗體和連結\n一\n二",
  );
  text = await save();
  assert.ok(
    text.includes("### 貼上的標題\n\n有**粗體**和[連結](https://example.com/p)\n\n- 一\n- 二"),
    `網頁內容轉成 Markdown：${text.slice(-120)}`,
  );
  // 從程式編輯器複製的內容（只有樣式）照純文字貼上
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await pasteHtml('<div style="color:#333"><span style="color:#00f">let</span> a = b * c;</div>', "let a = b * c;");
  text = await save();
  assert.ok(text.includes("\nlet a = b * c;"), `沒有結構的內容不轉換、不跳脫：${text.slice(-60)}`);
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");
  await page.keyboard.press("Control+z");

  // ---- 格式快捷鍵、自動完成、表格儲存格渲染 ----
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("官網");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+k");
  await page.keyboard.type("https://example.com/k");
  await page.keyboard.press("End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("待辦一");
  await page.keyboard.press("Control+Shift+X");
  await page.keyboard.press("Enter");
  await page.keyboard.type("待辦二");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  // 測試工具送 Shift 組合鍵時要用大寫字母，才和真實鍵盤送出的事件一樣
  await page.keyboard.press("Control+Shift+K");
  await page.keyboard.type("let x = 1;");
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("End");
  await page.keyboard.type("py");
  await page.waitForSelector(".cm-tooltip-autocomplete");
  assert.ok(
    (await page.locator(".cm-tooltip-autocomplete li").allInnerTexts()).includes("python"),
    "圍欄後面列出語言",
  );
  await page.keyboard.press("Enter");
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("引用我");
  await page.keyboard.press("Control+Shift+Q");
  text = await save();
  assert.ok(text.includes("[官網](https://example.com/k)"), "Ctrl+K 插入連結");
  assert.ok(text.includes("- [ ] 待辦一\n- [ ] 待辦二"), "Ctrl+Shift+X 任務清單，Enter 接續");
  assert.ok(text.includes("> 引用我"), "Ctrl+Shift+Q 引用");
  assert.ok(text.includes("```python\nlet x = 1;\n```"), `Ctrl+Shift+K 程式碼區塊加語言自動完成：${text.slice(-60)}`);

  // emoji：自動完成後換成圖示
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Backspace"); // 離開引用
  await page.keyboard.press("Enter");
  await page.keyboard.type("慶祝 :tad");
  await page.waitForSelector(".cm-tooltip-autocomplete");
  assert.equal(
    await page.locator(".cm-tooltip-autocomplete li").first().innerText(),
    ":tada:🎉",
  );
  await page.keyboard.press("Enter");
  await page.keyboard.type(" 完成");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  assert.equal(await page.locator(".ml-emoji").innerText(), "🎉", "短代碼換成 emoji");
  assert.ok((await save()).includes("慶祝 :tada: 完成"), "原始碼仍是短代碼");

  // 表格儲存格：沒有焦點時渲染，進入編輯時顯示原始文字
  await page.keyboard.type("| 項目 | 說明 |");
  await page.keyboard.press("Enter");
  await page.keyboard.type("**粗體**與`code`");
  await page.keyboard.press("Tab");
  await page.keyboard.type("[連結](https://example.com/t) :tada:");
  assert.equal(await page.evaluate(() => document.activeElement.textContent), "[連結](https://example.com/t) :tada:");
  await page.keyboard.press("Escape");
  const lastTable = page.locator(".ml-table-grid").last();
  const bodyCell = (c) => lastTable.locator(`[data-row="1"][data-col="${c}"]`);
  assert.equal(await bodyCell(0).locator("strong").innerText(), "粗體");
  assert.equal(await bodyCell(0).locator("code").innerText(), "code");
  assert.equal(await bodyCell(0).innerText(), "粗體與code", "儲存格渲染後不顯示語法標記");
  assert.equal(await bodyCell(1).locator(".ml-link").innerText(), "連結");
  assert.ok((await bodyCell(1).innerText()).includes("🎉"));
  await bodyCell(0).click();
  assert.equal(await bodyCell(0).innerText(), "**粗體**與`code`", "點進去顯示原始文字");
  // 含空白與落單反引號的輸入：字要照打的順序出現，游標不能跳
  await page.keyboard.press("Tab");
  await page.keyboard.press("Tab");
  await page.keyboard.type("hello big world ` and | pipe ");
  assert.equal(
    await page.evaluate(() => document.activeElement.textContent),
    "hello big world ` and | pipe ",
    "儲存格裡打空白、反引號、| 都不會讓游標亂跳",
  );
  assert.ok((await save()).includes("| hello big world ` and \\| pipe |"), "寫回原始碼時 | 會跳脫");
  await bodyCell(0).click();
  await page.keyboard.press("End");
  await page.keyboard.type("！");
  await page.keyboard.press("Tab");
  assert.equal(await bodyCell(0).innerText(), "粗體與code！", "離開後重新渲染");
  text = await save();
  assert.ok(
    /\| \*\*粗體\*\*與`code`！ +\| \[連結\]\(https:\/\/example\.com\/t\) :tada: \|/.test(text),
    `儲存格內容寫回原始碼：${text.slice(-200)}`,
  );
  await shot("13-table-cells");
  await page.keyboard.press("Escape");

  // ---- 清單換行對齊、公式的其他寫法 ----
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- " + "這是一個很長的清單項目，用來確認換行之後會不會對齊。".repeat(4));
  await page.keyboard.press("Enter");
  await page.keyboard.press("Tab");
  await page.keyboard.type("巢狀的項目也要夠長才會換行，所以多寫一點字進來湊長度。".repeat(4));
  // 離開清單：新的一行會自動帶出標記，把它清掉再空一行
  await page.keyboard.press("Enter");
  await page.keyboard.press("Home");
  await page.keyboard.press("Shift+End");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Enter");
  await page.keyboard.type("1. " + "有序清單的項目同樣要換行，數字後面的文字要對齊。".repeat(4));
  const leaveList = async () => {
    // 新的一行會自動帶出清單標記，把它清掉再空一行
    await page.keyboard.press("Enter");
    await page.keyboard.press("Home");
    await page.keyboard.press("Shift+End");
    await page.keyboard.press("Backspace");
    await page.keyboard.press("Enter");
  };
  await leaveList();
  /** 一行文字各個視覺行的左邊界（第一個是標記後面的文字起點）。 */
  const textLefts = (snippet) =>
    page.locator(".cm-line", { hasText: snippet }).last().evaluate((line) => {
      const walker = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
      let node;
      let longest = null;
      while ((node = walker.nextNode())) {
        if (!longest || node.textContent.length > longest.textContent.length) longest = node;
      }
      const range = document.createRange();
      range.selectNodeContents(longest);
      const tops = new Map();
      for (const rect of range.getClientRects()) {
        const key = Math.round(rect.top);
        tops.set(key, Math.min(tops.get(key) ?? Infinity, rect.left));
      }
      return [...tops.values()].map((x) => Math.round(x));
    });
  for (const [snippet, label] of [
    ["這是一個很長的清單項目", "無序清單"],
    ["巢狀的項目也要夠長", "巢狀清單"],
    ["有序清單的項目同樣要換行", "有序清單"],
  ]) {
    const lefts = await textLefts(snippet);
    assert.ok(lefts.length >= 2, `${label}的項目有換行（${lefts.length} 行）`);
    assert.ok(
      lefts.every((x) => Math.abs(x - lefts[0]) <= 1),
      `${label}換行後對齊標記後面的文字：${lefts}`,
    );
  }
  const nestedLeft = (await textLefts("巢狀的項目也要夠長"))[0];
  const outerLeft = (await textLefts("這是一個很長的清單項目"))[0];
  assert.ok(nestedLeft - outerLeft >= 20, "巢狀項目比外層縮進去");
  await shot("14-list-hanging-indent");

  const mathBefore = await page.locator(".ml-math .katex").count();
  await page.keyboard.type("括號寫法 \\(a^2 + b^2\\) 與反引號寫法 $`c^2`$ 結束");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("```math");
  await page.keyboard.press("Enter");
  await page.keyboard.type("\\sum_{i=1}^n i");
  await page.keyboard.press("Enter");
  await page.keyboard.type("```");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("\\[");
  await page.keyboard.press("Enter");
  await page.keyboard.type("\\int_0^1 x\\,dx");
  await page.keyboard.press("Enter");
  await page.keyboard.type("\\]");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("公式之後");
  assert.equal((await page.locator(".ml-math .katex").count()) - mathBefore, 2, "兩種行內寫法都排版");
  assert.equal(await page.locator(".ml-math-block .katex").count(), 2, "```math 與 \\[ 區塊都排版");
  assert.equal(await page.locator(".katex-error").count(), 0);
  text = await save();
  // 這幾個區塊是接在清單項目底下打的，所以帶著縮排；排版照樣要正確
  assert.ok(
    /```math\n *\\sum_\{i=1\}\^n i\n *```/.test(text) && /\\\[\n *\\int_0\^1 x\\,dx\n *\\\]/.test(text),
    `公式原始碼：${JSON.stringify(text.slice(-130))}`,
  );

  // ---- 工具列與右鍵選單 ----
  const pressed = (id, scope = "#toolbar") => page.locator(`${scope} [data-action="${id}"]`).getAttribute("aria-pressed");
  // 透過工具列套用格式：選取範圍要留著
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("選單測試文字");
  for (let i = 0; i < 2; i++) await page.keyboard.press("Shift+ArrowLeft");
  await runTool("bold");
  assert.ok((await save()).endsWith("選單測試**文字**"), "套用粗體，作用在原本選取的文字");
  assert.equal(await page.locator("#status-selection").innerText(), "已選取 2 字詞 · 2 字元");
  assert.equal(await pressed("bold"), "true", "粗體按鈕亮起");
  assert.equal(await pressed("italic"), "false");
  // 游標只是停在粗體中間：按鈕一樣亮著，再按一次拿掉整段的標記
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowLeft");
  assert.equal(await pressed("bold"), "true");
  await runTool("bold");
  assert.ok((await save()).endsWith("選單測試文字"), "游標在粗體裡，再按一次就取消");
  assert.equal(await pressed("bold"), "false");
  await page.keyboard.press("Control+z");
  assert.ok((await save()).endsWith("選單測試**文字**"));

  // 段落樣式：顯示目前的樣式，展開後可以用鍵盤選
  const styleTool = page.locator('#toolbar [data-action="style"]');
  assert.equal(await styleTool.innerText(), "內文");
  await styleTool.click();
  assert.equal(await page.locator('.context-menu [data-action="heading1"] .menu-hint').innerText(), "Ctrl+1", "顯示快捷鍵");
  assert.equal(await page.locator('.context-menu [data-action="paragraph"]').getAttribute("aria-checked"), "true");
  await page.screenshot({ path: new URL("15-toolbar.png", shots).pathname, clip: { x: 0, y: 0, width: 1100, height: 620 } });
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.action), "heading2");
  await page.keyboard.press("Enter");
  assert.match(await save(), /\n## +選單測試\*\*文字\*\*$/);
  assert.equal(await styleTool.innerText(), "標題 2");
  assert.equal(await page.evaluate(() => document.activeElement.closest(".cm-content") !== null), true, "選完焦點回到編輯區");
  // 選同一個樣式不會變回內文；同一個按鈕再按一次、按 Esc 都是關閉
  await runTool("heading2");
  assert.equal(await styleTool.innerText(), "標題 2");
  await styleTool.click();
  await styleTool.click();
  assert.equal(await page.locator(".context-menu").count(), 0);
  await styleTool.click();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator(".context-menu").count(), 0, "Esc 關閉選單");
  await runTool("paragraph");
  assert.ok((await save()).endsWith("\n選單測試**文字**"));

  // 清單按鈕亮起與取消
  await runTool("bulletList");
  assert.equal(await pressed("bulletList"), "true");
  await runTool("bulletList");
  assert.equal(await pressed("bulletList"), "false");

  // 檢視分頁的開關
  await runTool("toggleMode");
  assert.equal(await pressed("toggleMode"), "true");
  await runTool("toggleMode");
  assert.equal(await page.locator(".ml-live").count(), 1);

  // 收合：只剩分頁；記住狀態；點分頁再展開
  const barHeight = () => page.locator("#toolbar").evaluate((el) => el.getBoundingClientRect().height);
  assert.ok((await barHeight()) <= 70, `展開時不超過 70 像素（${await barHeight()}）`);
  await runTool("toggleToolbar");
  assert.equal(await page.locator("#tool-panel").count(), 0);
  assert.ok((await barHeight()) <= 34, `收合後不超過 34 像素（${await barHeight()}）`);
  assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem("marklight.settings")).toolbarOpen), false);
  await page.locator(".cm-content").press("Control+F1");
  assert.equal(await page.locator("#tool-panel").count(), 1, "快捷鍵展開");
  await page.locator('[data-tool-tab="home"]').dblclick();
  assert.equal(await page.locator("#tool-panel").count(), 0, "在分頁上按兩下收合");
  await page.locator('[data-tool-tab="insert"]').click();
  assert.equal(await page.locator("#tool-panel").getAttribute("data-panel"), "insert");

  // 視窗變窄：常用分頁只留圖示，仍然是一列
  const fullSize = page.viewportSize();
  await page.locator('[data-tool-tab="home"]').click();
  await page.setViewportSize({ width: 800, height: 700 });
  assert.equal(await page.locator('#toolbar [data-action="find"] .tool-text').isVisible(), false);
  assert.ok((await barHeight()) <= 70, "窄視窗不折行");
  await shot("25-toolbar-narrow");
  await page.setViewportSize(fullSize);

  // 插入分頁：分隔線
  await page.keyboard.press("Control+End");
  await runTool("horizontalRule");
  await page.keyboard.type("分隔線之後");
  assert.ok((await save()).endsWith("**文字**\n\n---\n分隔線之後"));

  // ---- 選取時浮出的按鈕、空白行的「＋」 ----
  const bar = page.locator(".ml-selection-bar");
  const plus = page.locator(".ml-blank-line");
  assert.equal(await bar.count(), 0, "沒有選取時不出現");
  for (let i = 0; i < 2; i++) await page.keyboard.press("Shift+ArrowLeft");
  await bar.waitFor({ state: "visible" });
  const selectedLine = await page.locator(".cm-line", { hasText: "分隔線之後" }).boundingBox();
  const barBox = await bar.boundingBox();
  assert.ok(barBox.y + barBox.height <= selectedLine.y + 4, "在選取的文字上方，不蓋住它");
  assert.deepEqual(
    await bar.locator(".tool").evaluateAll((els) => els.map((el) => el.dataset.action)),
    ["paragraph", "heading1", "heading2", "heading3", "bold", "italic", "underline", "strikethrough", "inlineCode", "link"],
  );
  assert.equal(await pressed("paragraph", ".ml-selection-bar"), "true");
  await bar.locator('[data-action="italic"]').click();
  assert.ok((await save()).endsWith("分隔線*之後*"));
  assert.equal(await pressed("italic", ".ml-selection-bar"), "true", "套用後還在，而且亮起");
  await shot("23-selection-bar");
  await bar.locator('[data-action="heading2"]').click();
  assert.ok((await save()).endsWith("## 分隔線*之後*"));
  await page.keyboard.press("ArrowRight");
  assert.equal(await bar.count(), 0, "取消選取就收起來");
  // 用滑鼠拖曳選取：放開才出現
  const drag = await page.locator(".cm-line", { hasText: "第二段" }).first().boundingBox();
  await page.mouse.move(drag.x + 4, drag.y + drag.height / 2);
  await page.mouse.down();
  await page.mouse.move(drag.x + 44, drag.y + drag.height / 2, { steps: 4 });
  assert.equal(await bar.count(), 0, "拖曳途中不出現");
  await page.mouse.up();
  await bar.waitFor({ state: "visible" });
  // 焦點離開編輯區（例如打開尋找）就收起來
  await page.keyboard.press("Control+f");
  await bar.waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");

  // 空白行：左邊出現「＋」，打字就消失
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await plus.waitFor({ state: "visible" });
  const plusBox = await plus.boundingBox();
  const textLeft = (await page.locator(".cm-line").last().boundingBox()).x;
  assert.ok(plusBox.x + plusBox.width <= textLeft, "在文字左邊的留白裡，不推動游標");
  await page.keyboard.type("字");
  assert.equal(await plus.count(), 0);
  await page.keyboard.press("Backspace");
  await plus.locator("button").click();
  assert.deepEqual(
    await page.locator(".insert-menu .menu-label").allInnerTexts(),
    ["圖片", "表格", "程式碼", "公式", "分隔線", "無序清單", "有序清單", "任務清單", "引用"],
  );
  await shot("24-insert-menu");
  // 這一行在視窗最底部時，選單改放到上方，不蓋住「＋」與正在編輯的那一行
  await page.keyboard.press("Escape");
  const tallSize = page.viewportSize();
  await page.setViewportSize({ width: 1100, height: Math.round(plusBox.y + plusBox.height + 50) });
  await page.locator(".cm-scroller").evaluate((el) => (el.scrollTop = 0));
  await page.waitForTimeout(150);
  await plus.locator("button").click();
  const lowPlus = await plus.boundingBox();
  const lowMenu = await page.locator(".insert-menu").boundingBox();
  assert.ok(lowMenu.y + lowMenu.height <= lowPlus.y, `選單在上方（${lowMenu.y + lowMenu.height} ≤ ${lowPlus.y}）`);
  await page.keyboard.press("Escape");
  await page.setViewportSize(tallSize);
  await page.waitForTimeout(150);
  await plus.locator("button").click();
  // 排成格子：往下是跳一整列
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("ArrowDown");
  assert.equal(await page.evaluate(() => document.activeElement.dataset.action), "bulletList");
  await page.keyboard.press("Enter");
  await page.keyboard.type("從加號插入");
  assert.ok((await save()).endsWith("\n- 從加號插入"));
  // 程式碼區塊裡的空白行不出現「＋」，選取也不出現格式按鈕
  // （空的清單項目要按幾次 Enter 才會離開清單）
  for (let i = 0; i < 4 && (await plus.count()) === 0; i++) await page.keyboard.press("Enter");
  await plus.locator("button").click();
  await page.locator('.insert-menu [data-action="codeBlock"]').click();
  assert.equal(await plus.count(), 0, "程式碼區塊裡不出現");
  await page.keyboard.type("let a = 1;");
  await page.keyboard.press("Shift+Home");
  assert.equal(await bar.count(), 0, "程式碼不能套用格式");
  // 偏好設定可以關掉
  await runTool("settings");
  await page.locator("#setting-floating-tools").uncheck();
  await page.locator("#settings menu button").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  assert.equal(await plus.count(), 0);
  await runTool("settings");
  await page.locator("#setting-floating-tools").check();
  await page.locator("#settings menu button").click();

  // ---- 表格儲存格裡的格式按鈕 ----
  await page.keyboard.press("Control+End");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.locator('[data-tool-tab="home"]').click();
  await page.locator('#toolbar [data-action="insertTable"]').click();
  await page.waitForFunction(() => document.activeElement.closest(".ml-table-grid"));
  await page.keyboard.type("欄名稱");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.waitForFunction(() => document.querySelector('#toolbar [data-action="style"]').disabled);
  assert.equal(await page.locator('#toolbar [data-action="bulletList"]').isDisabled(), true, "儲存格裡不能放清單");
  await page.locator('#toolbar [data-action="bold"]').click();
  assert.ok((await save()).includes("| 欄**名稱** |"), "作用在儲存格裡選取的字");
  assert.equal(await page.evaluate(() => document.getSelection().toString()), "名稱", "選取範圍留著");
  await page.keyboard.press("Control+b");
  assert.ok((await save()).includes("| 欄名稱 |"), "快捷鍵再按一次取消");
  await page.locator(".cm-line", { hasText: "第二段" }).first().click();
  await page.waitForFunction(() => !document.querySelector('#toolbar [data-action="style"]').disabled);

  // 編輯區的右鍵選單：在連結上多出連結的項目
  await page.locator(".ml-link", { hasText: "回到範例" }).click({ button: "right" });
  assert.deepEqual(
    await page.locator(".context-menu .menu-item .menu-label").allInnerTexts(),
    ["開啟文件", "複製連結網址", "剪下", "複製", "貼上", "貼上純文字", "粗體", "斜體", "插入連結", "引用", "無序清單", "任務清單", "程式碼區塊", "表格"],
  );
  await page.keyboard.press("Escape");
  // 在一般文字上按右鍵：游標移到那裡，選到的指令作用在那一行
  await page.locator(".cm-line", { hasText: "第二段" }).first().click({ button: "right" });
  assert.equal(await page.locator('.context-menu [data-action="openLink"]').count(), 0);
  await page.locator('.context-menu [data-action="quote"]').click();
  assert.ok((await save()).includes("\n> 第二段"), "右鍵選單的指令作用在按右鍵的那一行");
  await page.keyboard.press("Control+z");
  // 在選單外面點一下就關掉
  await page.locator(".cm-line", { hasText: "第二段" }).first().click({ button: "right" });
  await page.locator("#status").click();
  assert.equal(await page.locator(".context-menu").count(), 0);

  // ---- 跨檔案搜尋 ----
  await page.locator(".tree-file", { hasText: "other.md" }).click();
  await page.waitForFunction(() =>
    document.querySelector(".cm-content")?.innerText.includes("另一份文件"),
  );
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+Shift+F");
  assert.equal(await page.evaluate(() => document.activeElement.className), "search-input", "快捷鍵把焦點放進搜尋欄");
  assert.equal(await page.locator("#sidebar").getAttribute("data-tab"), "search");
  await page.keyboard.type("段");
  await page.waitForSelector(".search-match");
  assert.equal(
    await page.locator(".search-summary").innerText(),
    "2 個檔案，3 處符合（結果太多，只顯示前面的部分）",
  );
  assert.deepEqual(await page.locator(".search-file").allInnerTexts(), ["other.md\n2", "深.md\n1"]);
  const sidebarRight = await page.locator("#sidebar").evaluate((el) => el.getBoundingClientRect().right);
  const widest = await page
    .locator("#search *")
    .evaluateAll((els) => Math.max(...els.map((el) => el.getBoundingClientRect().right)));
  assert.ok(widest <= sidebarRight + 0.5, `搜尋結果不會超出側欄（${widest} > ${sidebarRight}）`);
  await shot("16-search");
  assert.deepEqual(await page.locator(".search-match mark").allInnerTexts(), ["段", "段", "段"]);
  assert.deepEqual(
    (await page.evaluate(() => window.__searches.at(-1))),
    { root: "/notes", query: "段", options: { caseSensitive: false, regex: false } },
  );
  // 點結果：跳到那一行並選取符合的文字
  await page.locator(".search-match").nth(1).click();
  assert.deepEqual(
    await page.evaluate(() => {
      const sel = getSelection().toString();
      return [sel, document.activeElement.closest(".cm-content") !== null];
    }),
    ["段", true],
    "選取符合的文字，焦點回到編輯區",
  );
  await page.keyboard.type("節");
  assert.ok((await save()).includes("第三節"), "游標確實在搜尋到的位置");
  // 目前的文件有未儲存的修改時，點同一個檔案的結果不會重新載入
  await page.keyboard.type("（改過）");
  await page.locator(".search-match").first().click();
  assert.ok((await save()).includes("第三節（改過）"), "未儲存的修改還在");
  // 點別的檔案的結果：開啟那個檔案
  await page.locator(".search-match").nth(2).click();
  await page.waitForFunction(() => document.title.startsWith("深.md"));
  // 選項與錯誤訊息
  await page.locator(".search-toggle", { hasText: "Aa" }).click();
  await page.waitForFunction(() => window.__searches.at(-1).options.caseSensitive === true);
  await page.locator(".search-toggle", { hasText: ".*" }).click();
  await page.locator(".search-input").first().fill("(未關閉");
  await page.waitForSelector(".search-summary.search-error");
  assert.ok((await page.locator(".search-summary").innerText()).includes("正規表示式有誤"));
  await page.locator(".search-input").first().fill("找不到的字");
  await page.waitForFunction(() => document.querySelector(".search-summary").textContent === "找不到符合的內容");
  // ---- 跨檔案取代 ----
  const replaceAll = page.locator(".search-replace-all");
  await page.locator(".search-input").first().fill("");
  assert.equal(await replaceAll.isDisabled(), true, "沒有搜尋字串時不能取代");
  await page.locator(".search-toggle", { hasText: "Aa" }).click();
  await page.locator(".search-toggle", { hasText: ".*" }).click();
  await page.locator(".search-input").first().fill("段");
  await page.locator(".search-replacement").fill("節");
  await page.waitForSelector(".search-match");
  await shot("18-replace");
  // 開著的文件有沒存的修改：先擋下來，什麼都不改
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("x");
  await page.evaluate(() => (window.__messages.length = 0));
  await replaceAll.click();
  await page.waitForFunction(() => window.__messages.length === 1);
  assert.ok((await page.evaluate(() => window.__messages[0])).includes("請先儲存"));
  assert.equal(await page.evaluate(() => window.__replaces.length), 0);
  // 存檔後再按：先試算、問過，才真的取代，然後把開著的文件重新讀進來
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => !document.title.startsWith("●"));
  await page.evaluate(() => {
    window.__messages.length = 0;
    window.__opens.length = 0;
  });
  await replaceAll.click();
  await page.waitForFunction(() => window.__replaces.length === 2);
  assert.deepEqual(
    await page.evaluate(() => window.__replaces.map((r) => [r.root, r.query, r.replacement, r.dryRun])),
    [
      ["/notes", "段", "節", true],
      ["/notes", "段", "節", false],
    ],
  );
  const confirmText = await page.evaluate(() => window.__messages[0]);
  assert.ok(confirmText.includes("2 個檔案裡的 3 處「段」換成「節」"), confirmText);
  assert.ok(confirmText.includes("無法復原"));
  await page.waitForFunction(
    () => document.querySelector("#status-message").textContent === "已取代 2 個檔案裡的 3 處",
  );
  assert.deepEqual(await page.evaluate(() => window.__opens), ["/notes/子資料夾/深.md"], "開著的文件重新載入");
  // 沒有東西可以取代：不問、不寫
  await page.locator(".search-input").first().fill("找不到的字");
  await replaceAll.click();
  await page.waitForFunction(() => window.__replaces.length === 3);
  await page.waitForFunction(
    () => document.querySelector("#status-message").textContent === "找不到可以取代的內容",
  );
  assert.equal(await page.evaluate(() => window.__replaces.at(-1).dryRun), true);

  await page.locator(".search-input").first().fill("");
  await page.locator(".search-replacement").fill("");
  await page.locator("#sidebar [data-tab=files]").click();
  await page.locator(".tree-file", { hasText: "other.md" }).click();
  await page.waitForFunction(() => document.title.startsWith("other.md"));

  // ---- 檔案樹拖曳搬移 ----
  const centerOf = async (locator) => {
    const box = await locator.boundingBox();
    return [box.x + box.width / 2, box.y + box.height / 2];
  };
  const dragTree = async (from, to) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(from[0] + 3, from[1] + 12, { steps: 3 });
    await page.mouse.move(...to, { steps: 5 });
  };
  const folderRow = page.locator(".tree-dir", { hasText: /^子資料夾$/ });
  await dragTree(await centerOf(page.locator(".tree-file", { hasText: "other.md" })), await centerOf(folderRow));
  assert.equal(await page.locator(".tree-drag-ghost").innerText(), "other.md");
  assert.ok(await folderRow.evaluate((el) => el.classList.contains("drop-target")), "標出可以放的資料夾");
  await shot("19-tree-drag");
  await page.mouse.up();
  await page.waitForFunction(() => window.__moves.length === 1);
  assert.deepEqual(await page.evaluate(() => window.__moves[0]), ["/notes/other.md", "/notes/子資料夾"]);
  await page.waitForFunction(
    () => document.querySelector(".tree-file.active")?.dataset.path === "/notes/子資料夾/other.md",
  );
  assert.equal(await page.locator(".tree-drag-ghost").count(), 0);
  assert.ok((await page.title()).startsWith("other.md"), "開著的文件還在，沒有因為放開滑鼠而重新開啟");
  // 開著的文件跟著換路徑：存檔會存到新的位置
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("y");
  await page.keyboard.press("Control+s");
  await page.waitForFunction(() => window.__savedPath === "/notes/子資料夾/other.md");
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Control+s");
  // 拖到樹下方的空白處：搬回根資料夾
  const filesBox = await page.locator("#files").boundingBox();
  await dragTree(
    await centerOf(page.locator(".tree-file", { hasText: "other.md" })),
    [filesBox.x + filesBox.width / 2, filesBox.y + filesBox.height - 10],
  );
  assert.ok(await page.locator("#files").evaluate((el) => el.classList.contains("drop-root")));
  await page.mouse.up();
  await page.waitForFunction(() => window.__moves.length === 2);
  assert.deepEqual(await page.evaluate(() => window.__moves[1]), ["/notes/子資料夾/other.md", "/notes"]);
  await page.waitForFunction(
    () => document.querySelector(".tree-file.active")?.dataset.path === "/notes/other.md",
  );
  // 拖到不能放的地方（原本的資料夾）放開：不搬
  await dragTree(
    await centerOf(page.locator(".tree-file", { hasText: "other.md" })),
    await centerOf(page.locator(".tree-file", { hasText: "sample.md" })),
  );
  assert.ok(await page.locator(".tree-drag-ghost").evaluate((el) => el.classList.contains("no-drop")));
  await page.mouse.up();
  assert.equal(await page.evaluate(() => window.__moves.length), 2);
  assert.ok((await page.title()).startsWith("other.md"), "放開在別的檔案上不會把它打開");

  // ---- 縮放 ----
  await runTool("zoomIn");
  await runTool("zoomIn");
  assert.deepEqual(await page.evaluate(() => window.__zooms), [1.1, 1.2]);
  assert.equal(await page.locator("#status-zoom").innerText(), "120%");
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+Shift+_");
  assert.equal(await page.locator("#status-zoom").innerText(), "110%", "快捷鍵縮小");
  await runTool("zoomReset");
  assert.equal(await page.locator("#status-zoom").innerText(), "", "100% 時不顯示");
  assert.equal((await page.evaluate(() => window.__zooms)).at(-1), 1);

  // ---- 階段 6：草稿、自動儲存 ----
  await clickText("第二段");
  await page.keyboard.press("End");
  await page.evaluate(() => {
    window.__drafts = [];
    window.__draftCleared = 0;
    window.__previewFlags = [];
  window.__messages = [];
  window.__zooms = [];
  window.__searches = [];
  window.__trashed = [];
  const parentOf = (path) => path.slice(0, path.lastIndexOf("/"));
  const nameOf = (path) => path.slice(path.lastIndexOf("/") + 1);
  const sortEntries = (list) =>
    list.sort((a, b) => Number(b.isDir) - Number(a.isDir) || a.name.localeCompare(b.name, "en"));
  const exists = (dir, name) => (tree[dir] ?? []).some((entry) => entry.name === name);
  });
  await page.keyboard.type("，還沒存檔");
  await page.waitForFunction(() => window.__drafts.length === 1, null, { timeout: 5000 });
  const draft = await page.evaluate(() => window.__drafts[0]);
  assert.equal(draft.path, "/notes/other.md");
  assert.ok(draft.text.includes("第二段，還沒存檔"), "未儲存的內容寫成草稿");
  assert.ok(Math.abs(draft.savedAt - Date.now()) < 60000);
  assert.deepEqual(
    [...new Set(await page.evaluate(() => window.__previewFlags))],
    [false],
    "預覽關著時，打字不要求核心產生 HTML",
  );
  await save();
  await page.waitForFunction(() => window.__draftCleared >= 1);

  await runTool("settings");
  await page.locator("#setting-autosave").check();
  await page.locator("#settings menu button").click();
  await clickText("第二段");
  await page.keyboard.press("End");
  const savesBefore = await page.evaluate(() => window.__saveCount);
  await page.keyboard.type("，自動存");
  await page.waitForFunction((n) => window.__saveCount === n + 1, savesBefore, { timeout: 5000 });
  assert.ok((await page.evaluate(() => window.__saved)).includes("自動存"), "停止輸入後自動存檔");
  assert.ok((await page.locator("#status-message").innerText()).startsWith("已自動儲存"));
  assert.ok(!(await page.title()).startsWith("●"), "存檔後不再標示為未儲存");
  await runTool("settings");
  await page.locator("#setting-autosave").uncheck();

  // ---- 階段 6：自訂快捷鍵 ----
  const keyRow = (label) => page.locator(".key-row", { hasText: label }).first();
  assert.equal(await keyRow("粗體").locator(".key-button").innerText(), "Ctrl+B");
  await keyRow("粗體").locator(".key-button").click();
  await page.keyboard.press("Control+Shift+b");
  assert.equal(await keyRow("粗體").locator(".key-button").innerText(), "Ctrl+Shift+B");
  // 衝突：把斜體設成已被「儲存」使用的 Ctrl+S
  await keyRow("斜體").locator(".key-button").click();
  await page.keyboard.press("Control+s");
  assert.equal(await keyRow("斜體").locator(".key-notice").innerText(), "Ctrl+S 已被「儲存」使用");
  assert.equal(await keyRow("斜體").locator(".key-button").innerText(), "Ctrl+I", "衝突時不套用");
  // 捕捉按鍵時按 Esc 只取消捕捉，不關閉對話框
  await keyRow("斜體").locator(".key-button").click();
  await page.keyboard.press("Escape");
  assert.equal(await page.locator("#settings[open]").count(), 1);
  await page.locator("#settings menu button").click();

  await clickText("甲");
  await page.keyboard.press("End");
  await page.keyboard.press("Shift+ArrowLeft");
  await page.keyboard.press("Control+b");
  assert.ok(!(await save()).includes("**甲**"), "舊的按鍵不再有作用");
  await page.keyboard.press("Control+Shift+b");
  assert.ok((await save()).includes("- **甲**"), "新的按鍵生效");

  await runTool("settings");
  await keyRow("粗體").locator(".key-reset").click();
  assert.equal(await keyRow("粗體").locator(".key-button").innerText(), "Ctrl+B", "還原成預設值");
  await page.locator("#settings menu button").click();

  // ---- Pandoc 匯出 ----
  await runTool("new");
  await page.locator(".cm-content").click();
  await page.keyboard.type("# 報告\n\n**重點** 與 $x^2$\n");
  // 沒有安裝：說明怎麼裝，不會先跳存檔對話框
  await page.evaluate(() => {
    window.__messages.length = 0;
    window.__saveDialogs.length = 0;
  });
  await runTool("export-docx");
  await page.waitForFunction(() => window.__messages.length === 1);
  assert.ok((await page.evaluate(() => window.__messages[0])).includes("pandoc.org/installing.html"));
  assert.equal(await page.evaluate(() => window.__saveDialogs.length), 0);
  // 有安裝：原文交給後端，連同文件路徑（找圖片用）
  await page.evaluate(() => {
    window.__pandoc = "pandoc 3.1.3";
    window.__saveAnswer = "/notes/報告.docx";
  });
  await runTool("export-docx");
  await page.waitForFunction(() => window.__pandocExports.length === 1);
  assert.deepEqual(await page.evaluate(() => window.__pandocExports[0]), {
    markdown: "# 報告\n\n**重點** 與 $x^2$\n",
    format: "docx",
    output: "/notes/報告.docx",
    documentPath: null,
  });
  assert.deepEqual(
    await page.evaluate(() => window.__saveDialogs[0]),
    { filters: [{ name: "Word（.docx）", extensions: ["docx"] }], defaultPath: "未命名.docx" },
    "預設檔名跟著文件檔名、副檔名換成匯出的格式",
  );
  assert.equal(await page.locator("#status-message").innerText(), "已匯出 報告.docx");
  // Pandoc 回報錯誤時顯示出來
  await page.evaluate(() => (window.__messages.length = 0));
  await runTool("export-epub");
  await page.waitForFunction(() => window.__messages.length === 1);
  assert.equal(await page.evaluate(() => window.__messages[0]), "Pandoc 轉換失敗：模擬的錯誤");
  assert.equal(await page.locator(".context-menu .menu-heading").count(), 0);

  // ---- 複製成 HTML ----
  await page.context().grantPermissions(["clipboard-read", "clipboard-write"]);
  const clipboard = () =>
    page.evaluate(async () => {
      const [item] = await navigator.clipboard.read();
      const out = {};
      for (const type of item.types) out[type] = await (await item.getType(type)).text();
      return out;
    });
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+a");
  await page.keyboard.press("Control+c");
  await page.waitForFunction(async () => {
    const [item] = await navigator.clipboard.read();
    return item.types.includes("text/html") && (await (await item.getType("text/html")).text()).includes("<math") === false && (await (await item.getType("text/html")).text()).includes("<h1");
  });
  const copied = await clipboard();
  assert.equal(copied["text/plain"], "# 報告\n\n**重點** 與 $x^2$\n", "純文字仍是 Markdown 原文");
  assert.ok(!copied["text/html"].includes("data-sourcepos"), "不帶編輯器專用的屬性");
  assert.ok(!copied["text/html"].includes("data-math-style"), "公式換回 TeX");
  // 沒有格式的文字照舊只複製純文字
  await page.keyboard.press("Control+End");
  await page.keyboard.type("普通文字");
  await page.keyboard.press("Shift+Home");
  await page.keyboard.press("Control+c");
  await page.waitForFunction(async () => (await navigator.clipboard.readText()) === "普通文字");
  assert.ok(!(await clipboard())["text/html"]?.includes("<h1"), "純文字不附上轉換後的 HTML");
  // 選單：把 HTML 原始碼當成文字複製
  await page.keyboard.press("Control+a");
  await runTool("copyHtmlSource");
  await page.waitForFunction(async () => (await navigator.clipboard.readText()).startsWith("<h1"));
  assert.equal(await page.locator("#status-message").innerText(), "已複製 HTML 原始碼");
  await page.keyboard.press("Control+z");
  await page.evaluate(() => (window.__saveAnswer = undefined));

  // ---- 多視窗 ----
  await page.locator(".tree-file", { hasText: "other.md" }).click();
  await page.waitForFunction(() => document.title.startsWith("other.md"));
  assert.equal(await page.evaluate(() => window.__windowDocs.at(-1)), "/notes/other.md", "回報這個視窗開著的文件");
  // 選單與快捷鍵：開空白的新視窗
  await runTool("newWindow");
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+Shift+N");
  await page.waitForFunction(() => window.__newWindows.length === 2);
  assert.deepEqual(await page.evaluate(() => window.__newWindows), [null, null]);
  // 檔案樹右鍵：在新視窗開啟；資料夾沒有這一項
  await page.locator(".tree-file", { hasText: "sample.md" }).click({ button: "right" });
  await page.locator(".context-menu button", { hasText: "在新視窗開啟" }).click();
  await page.waitForFunction(() => window.__newWindows.length === 3);
  assert.equal(await page.evaluate(() => window.__newWindows[2]), "/notes/sample.md");
  assert.ok((await page.title()).startsWith("other.md"), "這個視窗的文件不變");
  await page.locator(".tree-dir", { hasText: /^子資料夾$/ }).click({ button: "right" });
  assert.equal(await page.locator(".context-menu button", { hasText: "在新視窗開啟" }).count(), 0);
  await page.keyboard.press("Escape");
  // 已經開在別的視窗的文件：切過去，這裡不重複開，也不問要不要放棄修改
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type("z");
  await page.evaluate(() => {
    window.__openElsewhere = "/notes/sample.md";
    window.__opens.length = 0;
    window.__messages.length = 0;
  });
  await page.locator(".tree-file", { hasText: "sample.md" }).click();
  await page.waitForTimeout(150);
  assert.deepEqual(await page.evaluate(() => [window.__opens.length, window.__messages.length]), [0, 0]);
  assert.ok((await page.title()).startsWith("● other.md"), "這個視窗維持原狀，沒存的修改還在");
  await page.evaluate(() => (window.__openElsewhere = null));
  await page.keyboard.press("Backspace");
  await page.keyboard.press("Control+s");
  // 別的視窗改了偏好設定：這個視窗跟著套用
  assert.equal(await page.locator(".cm-line[data-code-line]").count(), 0);
  await page.evaluate(() => {
    const key = "marklight.settings";
    const next = { ...JSON.parse(localStorage.getItem(key)), codeLineNumbers: true };
    localStorage.setItem(key, JSON.stringify(next));
    window.dispatchEvent(new StorageEvent("storage", { key, newValue: JSON.stringify(next) }));
  });
  await page.locator(".tree-file", { hasText: "sample.md" }).click();
  await page.waitForFunction(() => document.title.startsWith("sample.md"));
  await page.waitForSelector(".cm-line[data-code-line]");
  await runTool("settings");
  assert.equal(await page.locator("#setting-line-numbers").isChecked(), true);
  await page.locator("#setting-line-numbers").uncheck();
  await page.locator("#settings menu button").click();
  assert.equal(await page.evaluate(() => window.__recoverCalls), 1, "主視窗啟動時檢查其他視窗留下的草稿");

  // ---- 智慧標點、程式碼行號、目錄層級 ----
  await runTool("new");
  await runTool("settings");
  await page.locator("#setting-smart-punctuation").check();
  await page.locator("#setting-line-numbers").check();
  await page.locator("#setting-toc-depth").selectOption("2");
  await page.locator("#settings menu button").click();
  await page.locator(".cm-content").click();
  await page.keyboard.insertText(
    "[toc]\n\n# 一\n\n## 二\n\n### 三\n\n```js\nconst a = 1;\n\nconst b = 2;\n```\n\n",
  );
  // 引號、破折號、刪節號在輸入時轉換；行內程式碼裡維持原樣
  await page.keyboard.type(`"quote" it's 1--2 wait--- so... `);
  await page.keyboard.type("`a--\"b\"`");
  const smartText = await save();
  assert.ok(smartText.endsWith("“quote” it’s 1–2 wait— so… `a--\"b\"`"), smartText.slice(-40));
  assert.equal(await page.locator(".ml-toc-item").allInnerTexts().then((t) => t.join("|")), "一|二", "目錄只到第 2 層");
  const numbered = page.locator(".cm-line[data-code-line]");
  assert.deepEqual(
    await numbered.evaluateAll((els) => els.map((el) => el.dataset.codeLine)),
    ["1", "2", "3"],
    "行號只標內容行，不含圍欄",
  );
  assert.equal(
    await numbered.first().evaluate((el) => getComputedStyle(el, "::before").content),
    '"1"',
  );
  await shot("22-line-numbers-toc");
  // 關掉之後恢復原狀
  await runTool("settings");
  await page.locator("#setting-smart-punctuation").uncheck();
  await page.locator("#setting-line-numbers").uncheck();
  await page.locator("#setting-toc-depth").selectOption("6");
  await page.locator("#settings menu button").click();
  assert.equal(await page.locator(".cm-line[data-code-line]").count(), 0);
  assert.equal(await page.locator(".ml-toc-item").count(), 3);
  await page.locator(".cm-content").click();
  await page.keyboard.press("Control+End");
  await page.keyboard.type(` "x"--`);
  assert.ok((await save()).endsWith(` "x"--`), "關閉後照原樣輸入");

  // ---- 自訂主題 ----
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const themeOptions = () =>
    page.locator("#setting-custom-themes option").evaluateAll((els) => els.map((el) => [el.value, el.textContent]));
  await runTool("settings");
  await page.locator("#setting-theme").selectOption("dark");
  const darkBg = await bg();
  assert.equal(await page.locator("#setting-custom-themes").evaluate((el) => el.hidden), true, "沒有自訂主題時不顯示分組");
  // 開啟主題資料夾（第一次會建立並放進範例），清單跟著更新
  await page.locator("#setting-open-themes").click();
  await page.waitForFunction(() => document.querySelectorAll("#setting-custom-themes option").length === 2);
  assert.deepEqual(await themeOptions(), [
    ["custom:example", "example"],
    ["custom:夜晚", "夜晚"],
  ]);
  // 套用：底色用主題指定的暗色，主題裡寫的 :root 變數蓋過內建配色
  await page.locator("#setting-theme").selectOption("custom:夜晚");
  await page.waitForFunction(() => document.querySelector("#theme-css").textContent.includes("#101820"));
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "dark");
  assert.equal(await bg(), "rgb(16, 24, 32)");
  assert.notEqual(await bg(), darkBg);
  assert.equal(
    await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue("--fg").trim()),
    "#d9dce1",
    "主題沒改到的變數沿用暗色",
  );
  await shot("20-custom-theme");
  // 重新啟動後還在，而且一開始就用快取的內容
  await page.locator("#settings menu button").click();
  await page.reload();
  await page.waitForFunction(() => document.querySelector(".cm-content"));
  assert.equal(await bg(), "rgb(16, 24, 32)");
  // 主題檔不見了：退回內建配色，清單裡仍看得到原因
  await page.evaluate(() => (window.__themes = ["example"]));
  await runTool("settings");
  await page.locator("#setting-theme").selectOption("custom:example");
  await page.waitForFunction(() => document.documentElement.dataset.theme === "light");
  assert.equal(await bg(), "rgb(251, 250, 247)");
  await page.evaluate(() => {
    const settings = JSON.parse(localStorage.getItem("marklight.settings"));
    localStorage.setItem("marklight.settings", JSON.stringify({ ...settings, theme: "custom:不見了" }));
  });
  await page.locator("#settings menu button").click();
  await page.reload();
  await page.waitForFunction(() => document.querySelector(".cm-content"));
  // 快取是另一個主題的，不會拿來用；讀不到就退回跟隨系統
  await page.waitForFunction(() => localStorage.getItem("marklight.themeCache") === null);
  assert.equal(await page.evaluate(() => document.querySelector("#theme-css").textContent), "");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), undefined);
  await runTool("settings");
  await page.waitForFunction(() => document.querySelectorAll("#setting-custom-themes option").length === 1);
  assert.deepEqual(await themeOptions(), [["custom:不見了", "不見了（找不到檔案）"]]);
  assert.equal(await page.locator("#setting-theme").inputValue(), "custom:不見了");
  await page.locator("#setting-theme").selectOption("sepia");
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), "sepia");
  assert.equal(await page.evaluate(() => localStorage.getItem("marklight.themeCache")), null);
  await page.locator("#settings menu button").click();

  // ---- 匯出圖片 ----
  await page.locator(".tree-file", { hasText: "sample.md" }).click();
  await page.waitForFunction(() => document.title.startsWith("sample.md"));
  await page.evaluate(() => {
    window.__useCoreHtml = true;
    window.__saveAnswer = "/notes/sample.png";
  });
  // 行號的設定也套用在匯出
  await runTool("settings");
  await page.locator("#setting-line-numbers").check();
  await page.locator("#settings menu button").click();
  await runTool("exportImage");
  await page.waitForFunction(() => window.__binary !== null, null, { timeout: 60000 });
  const png = await page.evaluate(() => window.__binary);
  assert.equal(png.path, "/notes/sample.png");
  assert.deepEqual(png.bytes.slice(0, 8), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], "是 PNG 檔");
  const pngBuffer = Buffer.from(png.bytes);
  assert.equal(pngBuffer.readUInt32BE(16), 884 * 2, "寬度是版面寬度的 2 倍");
  assert.ok(pngBuffer.readUInt32BE(20) > 1000, "高度涵蓋整份文件");
  assert.ok(png.size > 20000, `圖片不是空白的（${png.size} 位元組）`);
  writeFileSync(new URL("21-exported-image.png", shots), pngBuffer);
  assert.equal(await page.locator("#status-message").innerText(), "已匯出 sample.png");
  assert.equal(await page.locator("#image-root").count(), 0, "排版用的區域用完就拿掉");
  await runTool("settings");
  await page.locator("#setting-line-numbers").uncheck();
  await page.locator("#settings menu button").click();
  await page.evaluate(() => (window.__saveAnswer = undefined));

  // ---- 存檔失敗、存檔途中換文件：內容不能遺失，也不能寫到別的檔案 ----
  const setAutosave = async (on) => {
    await runTool("settings");
    await page.locator("#setting-autosave").setChecked(on);
    await page.locator("#settings menu button").click();
  };
  const typeAtEnd = async (text) => {
    await page.locator(".cm-content").focus();
    await page.keyboard.press("Control+End");
    await page.keyboard.type(text);
  };
  const openFromTree = async (name) => {
    await page.locator(".tree-file", { hasText: name }).click();
    await page.waitForFunction((n) => document.title.startsWith(n), name);
  };
  /** 讓下一次存檔停在半路，回傳時存檔已經開始。 */
  const startSlowSave = async () => {
    await page.evaluate(() => {
      window.__finishSave = null;
      window.__holdSave = true;
    });
    await page.keyboard.press("Control+s");
    await page.waitForFunction(() => window.__finishSave !== null);
  };
  /** 讓停在半路的存檔結束，並等介面處理完結果。 */
  const finishSave = (error = null) =>
    page.evaluate(async (e) => {
      window.__finishSave(e);
      await new Promise((r) => setTimeout(r, 100));
    }, error);

  // 自動儲存失敗：改寫草稿，當機時才救得回來
  await openFromTree("網頁語法.md");
  await setAutosave(true);
  await page.evaluate(() => {
    window.__drafts = [];
    window.__saveError = "磁碟已滿";
  });
  await typeAtEnd("存不進去的字");
  await page.waitForFunction(() => window.__drafts.length === 1, null, { timeout: 5000 });
  const failedDraft = await page.evaluate(() => window.__drafts[0]);
  assert.equal(failedDraft.path, "/notes/網頁語法.md");
  assert.ok(failedDraft.text.includes("存不進去的字"), "自動儲存失敗的內容寫成草稿");
  assert.equal(await page.locator("#status-message").innerText(), "自動儲存失敗：磁碟已滿");
  assert.ok((await page.title()).startsWith("●"), "沒存成功，仍標示為未儲存");
  // 之後存得進去了：草稿清掉
  await page.evaluate(() => {
    window.__saveError = null;
    window.__draftCleared = 0;
  });
  await typeAtEnd("，又可以存了");
  await page.waitForFunction(() => window.__draftCleared >= 1, null, { timeout: 5000 });
  assert.ok((await page.evaluate(() => window.__saved)).includes("存不進去的字，又可以存了"));

  // 自動儲存還沒寫完就換文件，後來寫入失敗：不能替新文件留草稿
  await page.evaluate(() => {
    window.__drafts = [];
    window.__finishSave = null;
    window.__holdSave = true;
  });
  await typeAtEnd("放棄的字");
  await page.waitForFunction(() => window.__finishSave !== null, null, { timeout: 5000 });
  await openFromTree("sample.md");
  await finishSave("磁碟已滿");
  assert.deepEqual(await page.evaluate(() => window.__drafts), [], "換掉的文件不留草稿");
  assert.equal(await page.locator("#status-message").innerText(), "", "前一份的錯誤不顯示在新文件");
  await setAutosave(false);

  // 存檔還沒寫完就換文件：新文件的路徑與內容都不受影響
  await openFromTree("網頁語法.md");
  await typeAtEnd("換文件前的字");
  await startSlowSave();
  await openFromTree("sample.md");
  await page.evaluate(() => (window.__draftCleared = 0));
  await finishSave();
  assert.equal(await page.evaluate(() => window.__savedPath), "/notes/網頁語法.md");
  assert.ok((await page.evaluate(() => window.__saved)).includes("換文件前的字"), "前一份照樣存完");
  assert.ok((await page.title()).startsWith("sample.md"), "新文件保留自己的路徑，也沒有變成未儲存");
  assert.equal(await page.evaluate(() => window.__draftCleared), 0, "前一份存完不動新文件的草稿");
  await typeAtEnd("新文件的字");
  await page.evaluate(() => (window.__saved = null));
  assert.ok((await save()).includes("新文件的字"));
  assert.equal(
    await page.evaluate(() => window.__savedPath),
    "/notes/sample.md",
    "新文件存到自己的檔案，不會蓋掉前一份",
  );

  // 存檔還沒寫完就改名：之後要存到新的檔名
  await typeAtEnd("改名途中的字");
  await startSlowSave();
  await page.locator(".tree-file", { hasText: "sample.md" }).focus();
  await page.keyboard.press("F2");
  await page.locator(".tree-input").fill("sample-新名字.md");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.title.startsWith("● sample-新名字.md"));
  await finishSave();
  assert.ok(
    (await page.title()).startsWith("● sample-新名字.md"),
    "寫到的是舊檔名，新檔名還沒有這些內容，所以仍是未儲存",
  );
  await page.evaluate(() => (window.__saved = null));
  assert.ok((await save()).includes("改名途中的字"));
  assert.equal(await page.evaluate(() => window.__savedPath), "/notes/sample-新名字.md");

  // ---- 階段 6：當機復原 ----
  await page.evaluate(() =>
    localStorage.setItem(
      "e2e.draft",
      JSON.stringify({
        path: "/notes/other.md",
        text: "# 救回來的內容\n\n當機前沒存到的字\n",
        lineEnding: "lf",
        bom: false,
        savedAt: Date.now(),
      }),
    ),
  );
  await page.reload();
  await page.waitForFunction(() =>
    document.querySelector(".cm-content")?.innerText.includes("救回來的內容"),
  );
  assert.ok((await page.title()).startsWith("● other.md"), "復原的內容標示為未儲存，並保留原路徑");
  assert.equal(await page.locator("#status-message").innerText(), "已復原未儲存的內容");
  assert.equal(await save(), "# 救回來的內容\n\n當機前沒存到的字\n");
  await page.evaluate(() => localStorage.removeItem("e2e.draft"));

  assert.deepEqual(errors, [], "頁面不應有未處理的錯誤");
  console.log("e2e 全部通過");
} finally {
  await browser.close();
  await new Promise((r) => server.httpServer.close(r));
}
