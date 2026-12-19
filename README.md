# Marklight

以 Rust 為核心的所見即所得 Markdown 編輯器，功能範圍參考 Typora 的公開文件。

> 開發初期：目前是原始碼編輯加即時預覽，「輸入即渲染」的編輯模式還沒做。

## 目前能做什麼

- 開啟、儲存、另存 Markdown 檔，不改動原本的換行符號與 BOM
- 原始碼編輯（語法上色、自動配對、搜尋取代）
- 並排預覽：GFM 表格、任務清單、註腳、公式區塊、front matter
- 大綱側欄，點擊跳到標題
- 字數統計（支援中日韓文字）
- 亮色、暗色跟隨系統

## 文件

- [開發計劃](docs/plan.md)
- [功能對照表](docs/feature-matrix.md)

## 開發

需要 [Rust](https://rustup.rs)、Node.js 20 以上，以及 [Tauri 的系統先決條件](https://tauri.app/start/prerequisites/)。

```bash
npm install
npm run tauri dev      # 開發模式
npm run tauri build    # 打包安裝檔
cargo test             # 核心函式庫測試
```

| 快捷鍵 | 動作 |
| --- | --- |
| Ctrl+N / O / S | 新增 / 開啟 / 儲存 |
| Ctrl+Shift+S | 另存新檔 |
| Ctrl+/ | 顯示或隱藏預覽 |
| Ctrl+Shift+L | 顯示或隱藏大綱 |

macOS 上把 Ctrl 換成 ⌘。

## 授權

[MIT](LICENSE)。Marklight 與 Typora 沒有任何關聯，也沒有使用其程式碼或素材。
