import { baseSymbol } from "./analytics";
import type { Market } from "./types";

/**
 * The API is the first source: `extra.assetClass` on the market. The RWA markets have it (NVDA, ANT), the others do not.
 * This map covers markets the API leaves unlabelled. Anything else is "Other" until the API or this map says more.
 */
const KNOWN: Record<string, string> = {
  BTC: "crypto", ETH: "crypto", SOL: "crypto", HYPE: "crypto", XRP: "crypto", BNB: "crypto", ZEC: "crypto", LIT: "crypto", NEAR: "crypto", XMR: "crypto", ENA: "crypto",
  XAUT: "commodity",
};
const LABELS: Record<string, string> = { crypto: "Crypto", rwa: "RWA", commodity: "Commodity", other: "Other" };
/** Colour follows the class, never its rank. Order validated on #0C0D16 with the dataviz palette script. */
const COLORS: Record<string, string> = { crypto: "#5B57FF", rwa: "#c98500", commodity: "#d55181" };
const FALLBACK_COLOR = "#1f9fb8";
const ORDER = ["crypto", "rwa", "commodity"];

export function assetClassOf(symbol: string, market?: Pick<Market, "extra">): string {
  const reported = market?.extra?.assetClass;
  if (typeof reported === "string" && reported.trim()) return reported.trim().toLowerCase();
  return KNOWN[baseSymbol(symbol)] ?? "other";
}
export const assetClassLabel = (key: string) => LABELS[key] ?? key[0].toUpperCase() + key.slice(1);
export const assetClassColor = (key: string) => COLORS[key] ?? FALLBACK_COLOR;
export function sortClasses(keys: Iterable<string>): string[] {
  const rank = (key: string) => (ORDER.includes(key) ? ORDER.indexOf(key) : ORDER.length);
  return [...new Set(keys)].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}
