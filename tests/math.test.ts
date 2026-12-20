import { describe, expect, it } from "vitest";

import { texOf } from "../src/math";

describe("texOf", () => {
  it("去掉各種分隔符號", () => {
    expect(texOf("$x^2$")).toEqual({ tex: "x^2", display: false });
    expect(texOf("$$ x^2 $$")).toEqual({ tex: "x^2", display: true });
    expect(texOf("$$\nx^2\n$$")).toEqual({ tex: "x^2", display: true });
    expect(texOf("$`x^2`$")).toEqual({ tex: "x^2", display: false });
    expect(texOf("\\(x^2\\)")).toEqual({ tex: "x^2", display: false });
    expect(texOf("\\[\nx^2\n\\]")).toEqual({ tex: "x^2", display: true });
  });

  it("沒有結尾的區塊（還在打）取到目前為止的內容", () => {
    expect(texOf("$$\nx^2")).toEqual({ tex: "x^2", display: true });
    expect(texOf("\\[\nx^2")).toEqual({ tex: "x^2", display: true });
    expect(texOf("$$")).toEqual({ tex: "", display: true });
  });

  it("內容裡的反斜線指令保留", () => {
    expect(texOf("\\(\\frac{1}{2}\\)").tex).toBe("\\frac{1}{2}");
    expect(texOf("$\\$5$").tex).toBe("\\$5");
  });
});
