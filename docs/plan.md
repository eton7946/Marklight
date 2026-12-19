# Marklight 開發計劃

Marklight 是一個以 Rust 為核心的所見即所得 Markdown 編輯器，功能範圍參考 Typora 的公開文件（<https://support.typora.io>）。Typora 是閉源商業軟體，本專案只依公開文件重做功能，程式碼、名稱、圖示與主題都是自己的。

功能逐項對照見 [feature-matrix.md](feature-matrix.md)。

## 架構

```
┌──────────────────────────── Tauri 2 視窗 ────────────────────────────┐
│  介面（WebView，TypeScript）                                          │
│  src/            編輯層：目前是 CodeMirror 6 原始碼模式               │
│        │ invoke                                                      │
│  src-tauri/      外殼：只把呼叫轉給核心                               │
│        │                                                             │
│  crates/marklight-core/   純 Rust，不依賴介面，可單獨測試             │
│      document  讀寫檔、保留換行符號與 BOM、原子存檔                   │
│      render    Markdown → HTML（comrak）                             │
│      outline   標題大綱                                              │
│      stats     字數統計                                              │
└──────────────────────────────────────────────────────────────────────┘
```

決策與理由：

- **Tauri，不用 Electron**：安裝檔小、記憶體用量低，後端天然是 Rust。
- **編輯層放在 WebView，不用純 Rust GUI**：egui、iced 等對富文字編輯與中文輸入法的支援還不成熟，這兩項是編輯器的根本。
- **核心獨立成 crate**：解析、檔案、匯出等邏輯不綁介面，之後要換編輯層或做命令列工具都不用重寫。
- **Markdown 解析用 comrak**：相容 CommonMark 與 GFM，並內建 Typora 文件列出的多數擴充（註腳、公式、提示區塊、螢光標記、上下標、front matter）。

## 階段

| 階段 | 內容 | 狀態 |
| --- | --- | --- |
| 0 | 讀 Typora 文件，整理功能對照表 | 完成 |
| 1 | 專案骨架、CI、開啟/儲存、原始碼模式、預覽、大綱、字數 | 完成（待在實機驗證） |
| 2 | 即時渲染核心：輸入時轉換，游標進入時顯示原始語法 | 未開始 |
| 3 | 進階語法：表格編輯、公式、圖表、程式碼高亮、TOC、原始 HTML | 未開始 |
| 4 | 檔案樹、搜尋取代、專注/打字機模式、CSS 主題 | 未開始 |
| 5 | 圖片處理、匯出 HTML/PDF、Pandoc 匯出 | 未開始 |
| 6 | 自動儲存與復原、效能、快捷鍵設定、發佈 | 未開始 |

### 階段 2 的做法（最難的一段）

先做小型原型，驗證三件事再往下走：

1. **中文輸入法**：組字期間不能觸發語法轉換，否則會吃字或跳游標。
2. **游標進出行內元素**：進入 `**粗體**` 時展開標記，離開時收合，游標位置不能跳動。
3. **往返一致**：開檔後不編輯直接存檔，檔案位元組必須完全相同。

候選方案：

- **A. CodeMirror 6 + 裝飾（decoration）**：文件本體仍是 Markdown 純文字，用裝飾把語法標記隱藏並套樣式。往返一致性天然成立，輸入法行為由 CodeMirror 處理。表格、公式等區塊用 widget 取代。
- **B. ProseMirror 結構化文件**：最接近 Typora 的手感，但需要 Markdown ↔ 文件樹的雙向轉換，容易改動使用者原本的格式。

預設先走 A，原型若在表格與巢狀清單上卡住再評估 B。

## 主要風險

- **即時渲染的游標與輸入法行為**：見上。
- **Markdown 往返一致性**：核心已保證換行符號與 BOM 不變；編輯層要靠測試檔集持續驗證。
- **範圍**：Typora 功能多，做到階段 3 就是可日常使用的版本，之後依需要排序。

## 開發

```bash
npm install
npm run tauri dev        # 開發模式
npm run tauri build      # 打包安裝檔
cargo test               # 核心測試
```

Linux 需要先安裝 WebKitGTK 等系統套件，見 [Tauri 的先決條件](https://tauri.app/start/prerequisites/)。
