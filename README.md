# Marklight

以 Rust 為核心的所見即所得 Markdown 編輯器，功能範圍參考 Typora 的公開文件。

> 開發初期：功能大致齊全，但還沒有在實機上完整測試過，也還沒發佈正式版本。

## 目前能做什麼

- 開啟、儲存、另存 Markdown 檔，不改動原本的換行符號與 BOM
- 即時渲染：輸入時直接套用樣式並隱藏語法標記，游標移進去時顯示原始語法
- 表格圖形化編輯：儲存格直接輸入並渲染行內樣式，工具列增刪列欄與對齊，原始碼自動對齊
- 自動完成：emoji 短代碼（`:tada:`）與程式碼區塊的語言名稱
- 公式：`$$` 區塊與 `$…$` 行內（KaTeX），編輯時即時預覽
- Mermaid 圖表、`[toc]` 目錄、註腳、提示區塊
- 原始 HTML（底線、文字顏色、圖片尺寸、`<details>`、影片與 iframe 嵌入），經白名單消毒
- YAML front matter
- 貼上截圖或拖入圖片，自動存到文件旁的 `assets/` 並插入語法
- 匯出單一檔案的 HTML（程式碼上色、圖片內嵌）、PNG 長圖，或經列印對話框存成 PDF
- 匯出 Word、OpenDocument、RTF、EPUB、LaTeX（需要另外安裝 [Pandoc](https://pandoc.org/installing.html)）
- 複製的內容貼到 Word、郵件時保留格式
- 分頁式工具列（檔案、常用、插入、檢視），按鈕會亮起目前的格式，可以收合成一列
- 選取文字時浮出格式按鈕；空白行按「＋」插入圖片、表格、程式碼等
- 右鍵選單；狀態列顯示字數、選取字數與預估閱讀時間
- 本機與網路圖片直接顯示；按住 Ctrl 點擊連結可開啟網址或跳到標題
- 檔案樹側欄：瀏覽、新增、改名、移到資源回收筒；最近開啟清單；文件間的連結可直接跳轉
- 貼上網頁或文書軟體的內容時自動轉成 Markdown（Ctrl+Shift+V 貼純文字）
- 專注模式、打字機模式
- 四種主題（跟隨系統、亮、暗、護眼）加自訂 CSS；也可以把自己的主題檔放進主題資料夾
- 當機復原與自動儲存；快捷鍵可自訂
- 原始碼模式（Ctrl+/ 切換），含語法上色、自動配對、搜尋取代
- 並排預覽（預設隱藏）：GFM 表格、任務清單、註腳、公式區塊、front matter
- 大綱側欄，點擊跳到標題
- 搜尋取代（Ctrl+F）與在資料夾中跨檔案搜尋、取代（Ctrl+Shift+F），支援正規表示式
- 多視窗：同一份文件只會開在一個視窗
- 檔案樹裡用拖曳把文件或資料夾搬到別的資料夾
- 可選的智慧標點（彎引號、破折號、刪節號）、程式碼行號、目錄顯示層級
- 畫面縮放
- 字數統計（支援中日韓文字）

## 文件

- [操作手冊](docs/manual.md)
- [開發計劃](docs/plan.md)
- [功能對照表](docs/feature-matrix.md)
- [發佈流程](docs/release.md)

## 開發

需要 [Rust](https://rustup.rs)、Node.js 20 以上，以及 [Tauri 的系統先決條件](https://tauri.app/start/prerequisites/)。

```bash
npm install
npm run tauri dev      # 開發模式
npm run tauri build    # 打包安裝檔
cargo test             # 核心函式庫測試
npm test               # 介面邏輯測試
```

| 快捷鍵 | 動作 |
| --- | --- |
| Ctrl+N / O / S | 新增 / 開啟 / 儲存 |
| Ctrl+Shift+O | 開啟資料夾 |
| Ctrl+F1 | 收合或展開工具列 |
| Ctrl+F / Ctrl+Shift+F | 搜尋與取代 / 在資料夾中搜尋與取代 |
| Ctrl+Shift+= / - / 9 | 放大 / 縮小 / 實際大小 |
| F8 / F9 | 專注模式 / 打字機模式 |
| Ctrl+Shift+S | 另存新檔 |
| Ctrl+/ | 切換即時渲染與原始碼模式 |
| Ctrl+B / I / U | 粗體 / 斜體 / 底線 |
| Ctrl+K / Ctrl+Shift+I | 插入連結 / 圖片 |
| Ctrl+Shift+Q | 引用 |
| Ctrl+Shift+[ / ] / X | 有序 / 無序 / 任務清單 |
| Ctrl+Shift+K / M | 程式碼區塊 / 公式區塊 |
| Ctrl+= / Ctrl+- | 標題放大 / 縮小一級 |
| Ctrl+Shift+` | 行內程式碼 |
| Alt+Shift+5 | 刪除線 |
| Ctrl+1 到 6、Ctrl+0 | 標題層級 / 還原成段落 |
| Ctrl+T | 插入表格 |
| Ctrl+Shift+L | 顯示或隱藏側欄 |
| Ctrl+Shift+P | 顯示或隱藏預覽 |

macOS 上把 Ctrl 換成 ⌘。以上是預設值，可在「偏好設定」更改。

表格內：Tab / Shift+Tab 換格，Enter 到下一列，方向鍵上下移動並可離開表格，Esc 回到內文。

行內公式、公式的其他寫法（```` ```math ````、`\(…\)`）、螢光標記、提示區塊預設關閉，在「偏好設定」開啟。

## 授權

[MIT](LICENSE)。Marklight 與 Typora 沒有任何關聯，也沒有使用其程式碼或素材。
