// Mermaid 圖表。函式庫很大，第一次用到時才載入；畫好的 SVG 會快取，
// 游標進出造成元件重建時不必重畫。

type Result = { svg: string } | { error: string };

const cache = new Map<string, Result>();
const pending = new Map<string, Promise<Result>>();
let counter = 0;

/** 目前畫面是否為暗色：先看使用者選的主題，沒選才跟隨系統。 */
const isDark = () => {
  const theme = document.documentElement.dataset.theme;
  if (theme) return theme === "dark";
  return (
    typeof matchMedia === "function" &&
    matchMedia("(prefers-color-scheme: dark)").matches
  );
};

let loader: Promise<typeof import("mermaid").default> | undefined;

function loadMermaid(dark: boolean) {
  loader ??= import("mermaid").then(({ default: mermaid }) => mermaid);
  return loader.then((mermaid) => {
    // 每次繪製前都設定一次，切換主題後新畫的圖才會跟著換色
    mermaid.initialize({
      startOnLoad: false,
      // strict：圖表裡的 HTML 標籤會被跳脫，點擊事件也不會執行
      securityLevel: "strict",
      theme: dark ? "dark" : "default",
      fontFamily: "inherit",
    });
    return mermaid;
  });
}

const cacheKey = (code: string, dark = isDark()) => (dark ? "D" : "L") + code;

/** 已經畫過就立刻回傳結果，否則回傳 undefined。 */
export function cachedDiagram(code: string): Result | undefined {
  return cache.get(cacheKey(code));
}

/** `dark` 沒給時跟著畫面主題；匯出時固定用亮色。 */
export function renderDiagram(code: string, dark = isDark()): Promise<Result> {
  const key = cacheKey(code, dark);
  const done = cache.get(key);
  if (done) return Promise.resolve(done);
  let job = pending.get(key);
  if (!job) {
    job = loadMermaid(dark)
      .then(async (mermaid): Promise<Result> => {
        const id = `ml-diagram-${++counter}`;
        try {
          const { svg } = await mermaid.render(id, code);
          return { svg };
        } catch (err) {
          // Mermaid 失敗時會留下暫時的元素，清掉以免畫面上出現殘影
          document.getElementById(id)?.remove();
          document.getElementById(`d${id}`)?.remove();
          return { error: err instanceof Error ? err.message : String(err) };
        }
      })
      .catch((err): Result => ({ error: `無法載入圖表元件：${err}` }))
      .then((result) => {
        if (cache.size >= 100) cache.clear();
        cache.set(key, result);
        pending.delete(key);
        return result;
      });
    pending.set(key, job);
  }
  return job;
}
