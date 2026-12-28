# 發佈流程

## 發一個新版本

1. 把三個地方的版本號改成同一個值：
   - `Cargo.toml` 的 `[workspace.package]` → `version`
   - `package.json` → `version`
   - `src-tauri/tauri.conf.json` → `version`
2. 執行 `node scripts/check-version.mjs` 確認一致（CI 也會檢查）。
3. 合併進 `main`，等 CI 通過。
4. 觸發發佈，兩種方式擇一：
   - 打 tag 並推送：

     ```bash
     git tag v0.2.0
     git push origin v0.2.0
     ```

   - 或在 GitHub 的 Actions 頁面選 `Release` → `Run workflow`，填入 `v0.2.0`。這種方式下 tag 會等到草稿發佈時才建立。

5. `Release` workflow 會建置 Windows、macOS（Apple Silicon）、Linux 的安裝檔，並建立一個**草稿** Release。
6. 到 GitHub 的 Releases 頁面下載安裝檔試裝，沒問題再按「Publish release」。

tag 和檔案裡的版本號不一致時，workflow 會在第一步就失敗，不會產生 Release。

## 目前沒有做的事

### 程式碼簽章

安裝檔沒有簽章，使用者第一次執行會看到警告：

- **Windows**：SmartScreen 顯示「Windows 已保護您的電腦」，要點「其他資訊」→「仍要執行」。解法是購買程式碼簽章憑證，把憑證放進 repo 的 secrets，並在 `tauri.conf.json` 設定 `bundle.windows.certificateThumbprint`。
- **macOS**：Gatekeeper 會擋下未簽章的 App（顯示無法打開或已損毀）。解法是加入 Apple Developer Program，設定簽章與公證（notarization）用的 secrets。

### 自動更新

Tauri 的更新外掛（`tauri-plugin-updater`）要求每個更新檔都用一把私鑰簽章，App 內建對應的公鑰來驗證。要啟用需要：

1. 用 `npm run tauri signer generate` 產生金鑰對，**私鑰只能由專案擁有者保管**。
2. 把私鑰與密碼設成 repo secrets（`TAURI_SIGNING_PRIVATE_KEY`、`TAURI_SIGNING_PRIVATE_KEY_PASSWORD`）。
3. 在 `tauri.conf.json` 加上公鑰與更新檔的網址，加入更新外掛與檢查更新的介面。

第 1、2 步必須由你本人做（私鑰不該交給別人或放進程式碼），做完之後才能接第 3 步。

### 其他平台

- CI 只建置 Windows，所以 macOS 與 Linux 專屬的編譯問題要到跑 Release 時才會發現。
- macOS 只建置 Apple Silicon 版；Intel Mac 需要另外加一組建置。
- Linux 產生 `.deb`、`.rpm`、`.AppImage`，沒有上架到任何套件庫。
