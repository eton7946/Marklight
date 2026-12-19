// 貼上圖片：剪貼簿裡的圖片資料（例如螢幕截圖）交給應用程式存檔，再插入對應的 Markdown。

import { EditorView } from "@codemirror/view";

import { documentContext } from "./live-preview";
import { imageMarkdown } from "./paths";

/** 在指定位置插入一或多張圖片的 Markdown，游標停在最後一張後面。 */
export function insertImages(view: EditorView, paths: string[], at?: number) {
  if (paths.length === 0) return;
  const pos = Math.min(at ?? view.state.selection.main.head, view.state.doc.length);
  const insert = paths.map(imageMarkdown).join("\n");
  view.dispatch({
    changes: { from: pos, insert },
    selection: { anchor: pos + insert.length },
    scrollIntoView: true,
    userEvent: "input.paste",
  });
}

function timestamp(now = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`
  );
}

/** 剪貼簿圖片通常沒有有意義的檔名（都叫 image.png），改用時間命名。 */
export function pastedImageName(file: { name: string; type: string }, now = new Date()): string {
  const fromType = /^image\/([a-z0-9.+-]+)$/i.exec(file.type)?.[1].toLowerCase();
  const ext =
    { jpeg: "jpg", "svg+xml": "svg", "x-icon": "ico" }[fromType ?? ""] ??
    fromType ??
    /\.([a-z0-9]+)$/i.exec(file.name)?.[1].toLowerCase() ??
    "png";
  const generic = /^(image|圖片|untitled)?(\.[a-z0-9]+)?$/i.test(file.name);
  const stem = generic ? `image-${timestamp(now)}` : file.name.replace(/\.[^.]+$/, "");
  return `${stem}.${ext}`;
}

export const imagePaste = EditorView.domEventHandlers({
  paste(event, view) {
    const files = Array.from(event.clipboardData?.files ?? []).filter((file) =>
      file.type.startsWith("image/"),
    );
    if (files.length === 0) return false;
    event.preventDefault();

    const { savePastedImage } = view.state.facet(documentContext);
    const pos = view.state.selection.main.head;
    const startDoc = view.state.doc;

    void (async () => {
      const saved: string[] = [];
      for (const file of files) {
        const path = await savePastedImage(file, pastedImageName(file));
        if (path) saved.push(path);
      }
      // 存檔要時間，期間使用者可能繼續打字：文件沒變就插在原位置，否則插在目前游標
      insertImages(view, saved, view.state.doc === startDoc ? pos : undefined);
    })();
    return true;
  },
});
