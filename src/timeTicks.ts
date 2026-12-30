import { DAY_MS, HOUR_MS } from "./analytics";

const MINUTE_MS = HOUR_MS / 60;
const HOUR_STEPS = [1, 5, 15, 30, 60, 120, 180, 360, 720, 1440].map((minutes) => minutes * MINUTE_MS);
const DAY_STEPS = [1, 2, 7, 14, 30, 60, 90, 180, 365].map((days) => days * DAY_MS);

/**
 * Round times for an axis whose points are not evenly spaced, at most `max` of them.
 * Up to two days they fall on local hours, beyond that on UTC days, like the labels.
 */
export function timeTicks(fromMs: number, toMs: number, max: number): number[] {
  const span = toMs - fromMs;
  if (span <= 0) return [fromMs];
  const byDay = span > 2 * DAY_MS;
  const steps = byDay ? DAY_STEPS : HOUR_STEPS;
  const step = steps.find((candidate) => span / candidate <= max) ?? steps.at(-1)!;
  const offset = byDay ? 0 : new Date(fromMs).getTimezoneOffset() * MINUTE_MS;
  const ticks: number[] = [];
  for (let at = Math.ceil((fromMs - offset) / step) * step + offset; at <= toMs; at += step) ticks.push(at);
  return ticks;
}

/** Pairs of neighbouring points that are more than `maxMs` apart. */
export function timeGaps(starts: number[], maxMs: number): { from: number; to: number }[] {
  return starts.slice(1).flatMap((to, index) => (to - starts[index] > maxMs ? [{ from: starts[index], to }] : []));
}
