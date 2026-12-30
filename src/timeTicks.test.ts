import { describe, expect, it } from "vitest";
import { DAY_MS, HOUR_MS } from "./analytics";
import { timeGaps, timeTicks } from "./timeTicks";

const at = (text: string) => Date.parse(text);

describe("timeTicks", () => {
  it("gives each UTC day once beyond two days, however the points are spread", () => {
    expect(timeTicks(at("2026-12-25T21:00:00Z"), at("2026-12-28T17:20:00Z"), 4)).toEqual([at("2026-12-26T00:00:00Z"), at("2026-12-27T00:00:00Z"), at("2026-12-28T00:00:00Z")]);
  });
  it("never gives more ticks than fit, and keeps them inside the axis", () => {
    const from = at("2026-09-28T10:07:00Z");
    for (const span of [20 * 60_000, 5 * HOUR_MS, 2 * DAY_MS, 9 * DAY_MS, 90 * DAY_MS, 700 * DAY_MS])
      for (const max of [2, 4, 9]) {
        const ticks = timeTicks(from, from + span, max);
        expect(ticks.length).toBeGreaterThan(0);
        expect(ticks.length).toBeLessThanOrEqual(max + 1);
        expect(ticks.every((tick) => tick >= from && tick <= from + span)).toBe(true);
      }
  });
  it("falls on full local hours for short spans", () => {
    for (const tick of timeTicks(at("2026-12-28T03:20:00Z"), at("2026-12-28T17:20:00Z"), 4)) expect(new Date(tick).getMinutes()).toBe(0);
  });
  it("handles a single point", () => {
    expect(timeTicks(5, 5, 4)).toEqual([5]);
  });
});

describe("timeGaps", () => {
  it("finds only the stretches longer than the limit", () => {
    expect(timeGaps([0, HOUR_MS, 4 * HOUR_MS, 9 * HOUR_MS], 3 * HOUR_MS)).toEqual([{ from: 4 * HOUR_MS, to: 9 * HOUR_MS }]);
    expect(timeGaps([], HOUR_MS)).toEqual([]);
  });
});
