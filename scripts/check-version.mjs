// 檢查三個地方的版本號一致；發佈時再加上 tag。
//   node scripts/check-version.mjs          只檢查檔案之間
//   node scripts/check-version.mjs v0.2.0   連同 tag 一起檢查
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

const versions = {
  "Cargo.toml": /\[workspace\.package\][^[]*?\nversion\s*=\s*"([^"]+)"/.exec(read("Cargo.toml"))?.[1],
  "package.json": JSON.parse(read("package.json")).version,
  "src-tauri/tauri.conf.json": JSON.parse(read("src-tauri/tauri.conf.json")).version,
};
const tag = process.argv[2];
if (tag) versions["tag"] = tag.replace(/^v/, "");

const unique = new Set(Object.values(versions));
for (const [where, version] of Object.entries(versions)) {
  console.log(`${where.padEnd(28)} ${version ?? "（找不到）"}`);
}
if (unique.size !== 1 || unique.has(undefined)) {
  console.error("\n版本號不一致，請改成相同的值再發佈。");
  process.exit(1);
}
