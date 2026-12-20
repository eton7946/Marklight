import { describe, expect, it } from "vitest";

import { clampZoom, stepZoom, zoomLabel } from "../src/zoom";

describe("縮放級距", () => {
  it("一級 10%，不會累積浮點誤差", () => {
    let zoom = 1;
    for (let i = 0; i < 7; i++) zoom = stepZoom(zoom, 1);
    expect(zoom).toBe(1.7);
    for (let i = 0; i < 9; i++) zoom = stepZoom(zoom, -1);
    expect(zoom).toBe(0.8);
  });

  it("到上下限就停", () => {
    expect(stepZoom(3, 1)).toBe(3);
    expect(stepZoom(0.5, -1)).toBe(0.5);
  });

  it("不合法的值當成 100%", () => {
    for (const value of [undefined, null, "2", Number.NaN, Infinity]) {
      expect(clampZoom(value)).toBe(1);
    }
  });

  it("顯示成百分比", () => {
    expect(zoomLabel(1)).toBe("100%");
    expect(zoomLabel(1.1)).toBe("110%");
    expect(zoomLabel(0.5)).toBe("50%");
  });
});
