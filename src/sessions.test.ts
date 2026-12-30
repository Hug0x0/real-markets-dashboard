import { describe, expect, it } from "vitest";
import { parseHours, sessionAt, sessionTimeline } from "./sessions";
import type { TradingSession } from "./types";

const timezone = "America/New_York";
/** NVDA's calendar as returned by the indexer on 2026-12-25 (holiday list shortened). */
const NVDA: TradingSession[] = [
  { name: "Base", schedule: [] },
  { name: "open", schedule: [{ priority: 0, hours: "Mo-Fr 09:30-16:00; 2026 Dec 24,2027 Nov 26 09:30-13:00", timezone }] },
  { name: "extended", schedule: [{ priority: 1, hours: "Mo-Th 00:00-09:30,16:00-24:00; Fr 00:00-09:30,16:00-20:00; Su 20:00-24:00; 2026 Dec 24,2027 Nov 26 00:00-09:30,13:00-17:00", timezone }] },
  { name: "off", schedule: [{ priority: 2, hours: "Fr 20:00-24:00; Sa 00:00-24:00; Su 00:00-20:00; 2026 Dec 25,2027 Jan 01 00:00-24:00; 2026 Dec 24,2027 Nov 26 17:00-24:00", timezone }] },
];
const at = (iso: string) => sessionAt(NVDA, Date.parse(iso));

describe("sessionAt", () => {
  it("follows New York time in winter and in summer", () => {
    expect(at("2026-12-22T14:29:00Z")?.name).toBe("extended");
    expect(at("2026-12-22T14:30:00Z")?.name).toBe("open");
    expect(at("2026-12-22T21:00:00Z")?.name).toBe("extended");
    expect(at("2027-07-07T13:30:00Z")?.name).toBe("open");
  });
  it("is off on the weekend and reopens on Sunday evening", () => {
    expect(at("2026-12-27T00:59:00Z")?.name).toBe("off");
    expect(at("2026-12-28T00:59:00Z")?.name).toBe("off");
    expect(at("2026-12-28T01:00:00Z")?.name).toBe("extended");
  });
  it("lets a date rule replace the weekday rule on early-close days", () => {
    expect(at("2026-12-24T17:59:00Z")?.name).toBe("open");
    expect(at("2026-12-24T18:00:00Z")?.name).toBe("extended");
    expect(at("2026-12-24T22:00:00Z")?.name).toBe("off");
  });
  it("applies the documented priority on a holiday, and reports the other active session", () => {
    expect(at("2026-12-25T15:00:00Z")).toEqual({ name: "open", alsoActive: ["off"] });
  });
  it("returns null without a calendar or with an unreadable one", () => {
    expect(sessionAt([], 0)).toBeNull();
    expect(sessionAt([{ name: "x", schedule: [{ priority: 0, hours: "PH sunrise-sunset", timezone }] }], 0)).toBeNull();
  });
  it("falls back to base settings when nothing is active", () => {
    expect(sessionAt([{ name: "x", schedule: [{ priority: 0, hours: "Mo 10:00-11:00", timezone: "UTC" }] }], Date.parse("2026-12-22T10:30:00Z"))?.name).toBe("Base");
  });
});

describe("parseHours", () => {
  it("reads spans that cross midnight", () => {
    const overnight: TradingSession[] = [{ name: "night", schedule: [{ priority: 0, hours: "Mo 22:00-02:00", timezone: "UTC" }] }];
    expect(sessionAt(overnight, Date.parse("2026-12-22T01:59:00Z"))?.name).toBe("night");
    expect(sessionAt(overnight, Date.parse("2026-12-22T02:00:00Z"))?.name).toBe("Base");
  });
  it("supports 24/7 and rejects what it does not know", () => {
    expect(parseHours("24/7")).toHaveLength(1);
    expect(parseHours("week 1-10 Mo 10:00-12:00")).toBeNull();
  });
});

describe("sessionTimeline", () => {
  it("merges samples into segments that cover the whole range", () => {
    const from = Date.parse("2026-12-22T05:00:00Z");
    const to = from + 24 * 3_600_000;
    const segments = sessionTimeline(NVDA, from, to);
    expect(segments.map((segment) => segment.name)).toEqual(["extended", "open", "extended"]);
    expect(segments[0].from).toBe(from);
    expect(segments.at(-1)!.to).toBe(to);
    expect(segments[1].from).toBe(Date.parse("2026-12-22T14:30:00Z"));
  });
});
