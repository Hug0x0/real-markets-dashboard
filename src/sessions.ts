/**
 * Trading sessions. The indexer describes them as OpenStreetMap `opening_hours` expressions in a named time zone.
 * Its rule for overlaps: of the active rules, the one with the lowest priority number selects the session.
 * When no rule is active, the market trades on its base settings.
 */
import type { SessionRule, TradingSession } from "./types";

const DAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MINUTE_MS = 60_000;

type Span = [number, number];
type LocalDay = { year: number; month: number; day: number; weekday: number };
type Rule = { matches: (day: LocalDay) => boolean; spans: Span[] };

const formatters = new Map<string, Intl.DateTimeFormat>();
function localTime(ms: number, timeZone: string): LocalDay & { minutes: number } {
  let formatter = formatters.get(timeZone);
  if (!formatter) formatters.set(timeZone, (formatter = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric" })));
  const parts: Record<string, number> = {};
  for (const part of formatter.formatToParts(ms)) if (part.type !== "literal") parts[part.type] = Number(part.value);
  return { year: parts.year, month: parts.month, day: parts.day, weekday: new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay(), minutes: parts.hour * 60 + parts.minute };
}

function parseSpans(text: string): Span[] | null {
  if (/^(off|closed)$/i.test(text)) return [];
  const spans: Span[] = [];
  for (const part of text.split(",")) {
    const match = /^(\d{1,2}):(\d{2})-(\d{1,2}):(\d{2})$/.exec(part.trim());
    if (!match) return null;
    const start = Number(match[1]) * 60 + Number(match[2]);
    const end = Number(match[3]) * 60 + Number(match[4]);
    if (start > 1440 || end > 1440) return null;
    spans.push([start, end > start ? end : end + 1440]);
  }
  return spans;
}

function parseWeekdays(text: string): Set<number> | null {
  const days = new Set<number>();
  for (const part of text.split(",")) {
    const [from, to = from] = part.trim().split("-");
    const start = DAYS.indexOf(from);
    const end = DAYS.indexOf(to);
    if (start < 0 || end < 0) return null;
    for (let day = start; ; day = (day + 1) % 7) {
      days.add(day);
      if (day === end) break;
    }
  }
  return days;
}

function parseDates(text: string): ((day: LocalDay) => boolean) | null {
  const tests: ((day: LocalDay) => boolean)[] = [];
  for (const part of text.split(",")) {
    const match = /^(?:(\d{4}) )?([A-Z][a-z]{2}) (\d{1,2})(?:-(\d{1,2}))?$/.exec(part.trim());
    const month = match ? MONTHS.indexOf(match[2]) + 1 : 0;
    if (!match || !month) return null;
    const [year, first, last] = [match[1] ? Number(match[1]) : null, Number(match[3]), Number(match[4] ?? match[3])];
    tests.push((day) => (year === null || day.year === year) && day.month === month && day.day >= first && day.day <= last);
  }
  return (day) => tests.some((test) => test(day));
}

/** Parses the subset of `opening_hours` REAL uses. Returns null for anything else, so the UI can say "unknown" rather than guess. */
export function parseHours(expression: string): Rule[] | null {
  const rules: Rule[] = [];
  for (const raw of expression.split(";")) {
    const text = raw.trim();
    if (!text) continue;
    if (text === "24/7") {
      rules.push({ matches: () => true, spans: [[0, 1440]] });
      continue;
    }
    const match = /^(.*?)\s*((?:\d{1,2}:\d{2}-\d{1,2}:\d{2}(?:,\s*)?)+|off|closed)$/i.exec(text);
    const spans = match && parseSpans(match[2]);
    if (!match || !spans) return null;
    if (!match[1]) {
      rules.push({ matches: () => true, spans });
      continue;
    }
    const weekdays = parseWeekdays(match[1]);
    const dates = weekdays ? null : parseDates(match[1]);
    if (!weekdays && !dates) return null;
    rules.push({ matches: weekdays ? (day) => weekdays.has(day.weekday) : dates!, spans });
  }
  return rules.length ? rules : null;
}

const parsed = new Map<string, Rule[] | null>();
function rulesOf(expression: string) {
  if (!parsed.has(expression)) parsed.set(expression, parseHours(expression));
  return parsed.get(expression)!;
}

/** Whether a rule is active at `ms`; null when its expression cannot be read. */
export function ruleActive(rule: SessionRule, ms: number): boolean | null {
  if (rule.valid_from_ms != null && ms < rule.valid_from_ms) return false;
  if (rule.valid_until_ms != null && ms >= rule.valid_until_ms) return false;
  const rules = rulesOf(rule.hours);
  if (!rules) return null;
  const now = localTime(ms, rule.timezone);
  // In `opening_hours`, the last rule that matches a day replaces the earlier ones for that day.
  const today = rules.findLast((item) => item.matches(now));
  if (today?.spans.some(([start, end]) => now.minutes >= start && now.minutes < end)) return true;
  const before = new Date(Date.UTC(now.year, now.month - 1, now.day - 1));
  const yesterday = rules.findLast((item) => item.matches({ year: before.getUTCFullYear(), month: before.getUTCMonth() + 1, day: before.getUTCDate(), weekday: before.getUTCDay() }));
  return yesterday?.spans.some(([, end]) => now.minutes + 1440 < end) ?? false;
}

export type SessionStatus = { name: string; /** Other sessions whose rule is active too but has a higher priority number. */ alsoActive: string[] };

/** Null: the market has no session calendar, or part of it cannot be read. */
export function sessionAt(sessions: TradingSession[] | null | undefined, ms: number): SessionStatus | null {
  if (!sessions?.length) return null;
  const active: { name: string; priority: number }[] = [];
  for (const session of sessions) {
    for (const rule of session.schedule ?? []) {
      const state = ruleActive(rule, ms);
      if (state === null) return null;
      if (state) active.push({ name: session.name, priority: rule.priority });
    }
  }
  active.sort((a, b) => a.priority - b.priority);
  if (!active.length) return { name: "Base", alsoActive: [] };
  return { name: active[0].name, alsoActive: [...new Set(active.slice(1).map((item) => item.name))].filter((name) => name !== active[0].name) };
}

export type SessionSegment = SessionStatus & { from: number; to: number };

/** Consecutive sessions over [from, to), sampled every 15 minutes: REAL's boundaries fall on half hours. */
export function sessionTimeline(sessions: TradingSession[] | null | undefined, from: number, to: number, stepMs = 15 * MINUTE_MS): SessionSegment[] {
  const segments: SessionSegment[] = [];
  let at = from;
  while (at < to) {
    const status = sessionAt(sessions, at);
    if (!status) return [];
    const next = Math.min(to, (Math.floor(at / stepMs) + 1) * stepMs);
    const last = segments.at(-1);
    if (last && last.name === status.name && last.alsoActive.join() === status.alsoActive.join()) last.to = next;
    else segments.push({ ...status, from: at, to: next });
    at = next;
  }
  return segments;
}

export const sessionLabel = (name: string) => ({ open: "Open", extended: "Extended hours", off: "Off hours", base: "Base settings" })[name.toLowerCase()] ?? name;
