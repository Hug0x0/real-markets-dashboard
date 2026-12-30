/** Raw cache on disk. Every write goes through a temporary file, so an interrupted run never leaves half a file. */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import type { Slice, TradeSlice } from "./trades.ts";

export const CACHE_DIR = process.env.REAL_CACHE_DIR || ".cache/collector";
export const OUTPUT_DIR = process.env.REAL_DATA_DIR || "public/data";

function writeAtomic(path: string, data: string | Buffer) {
  mkdirSync(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  writeFileSync(temporary, data);
  renameSync(temporary, path);
}

export const slicePath = (slice: Slice) => {
  const [day, time] = new Date(slice.from).toISOString().split("T");
  return join(CACHE_DIR, "trades", day, `${time.slice(0, 2)}.json.gz`);
};
/** A slice file exists only when the slice was fetched completely: it is the checkpoint. */
export const hasSlice = (slice: Slice) => existsSync(slicePath(slice));
export const writeSlice = (slice: TradeSlice) => writeAtomic(slicePath(slice), gzipSync(JSON.stringify(slice)));
export const readSlice = (slice: Slice): TradeSlice => JSON.parse(gunzipSync(readFileSync(slicePath(slice))).toString());

export function readJson<T>(path: string, fallback: T): T {
  return existsSync(path) ? (JSON.parse(readFileSync(path, "utf8")) as T) : fallback;
}
export const writeJson = (path: string, value: unknown) => writeAtomic(path, JSON.stringify(value));
export const cachePath = (name: string) => join(CACHE_DIR, name);
export const outputPath = (name: string) => join(OUTPUT_DIR, name);
