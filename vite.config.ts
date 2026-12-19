import { defineConfig } from "vite";

// Tauri 需要固定的連接埠；找不到就直接失敗，不要默默換埠。
export default defineConfig({
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**", "**/target/**"] },
  },
  build: { target: "es2022" },
});
