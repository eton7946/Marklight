// Mermaid 圖表。函式庫很大，第一次用到時才載入；畫好的 SVG 會快取，
// 游標進出造成元件重建時不必重畫。

type Result = { svg: string } | { error: string };

const cache = new Map<string, Result>();
const pending = new Map<string, Promise<Result>>();
let counter = 0;

const isDark = () =>
  typeof matchMedia === "function" &&
  matchMedia("(prefers-color-scheme: dark)").matches;

let loader: Promise<typeof import("mermaid").default> | undefined;

function loadMermaid() {
  loader ??= import("mermaid").then(({ default: mermaid }) => {
    mermaid.initialize({
      startOnLoad: false,
      // strict：圖表裡的 HTML 標籤會被跳脫，點擊事件也不會執行
      securityLevel: "strict",
      theme: isDark() ? "dark" : "default",
      fontFamily: "inherit",
    });
    return mermaid;
  });
  return loader;
}

const cacheKey = (code: string) => (isDark() ? "D" : "L") + code;

/** 已經畫過就立刻回傳結果，否則回傳 undefined。 */
export function cachedDiagram(code: string): Result | undefined {
  return cache.get(cacheKey(code));
}

export function renderDiagram(code: string): Promise<Result> {
  const key = cacheKey(code);
  const done = cache.get(key);
  if (done) return Promise.resolve(done);
  let job = pending.get(key);
  if (!job) {
    job = loadMermaid()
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
