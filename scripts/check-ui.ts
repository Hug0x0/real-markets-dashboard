/**
 * npm run check:ui - opens the production build in the installed Google Chrome, on live and collected data.
 * Run `npm run build` first. Screenshots go to .screenshots/.
 */
import { existsSync, mkdirSync } from "node:fs";
import { chromium, type BrowserContext, type Page, type Route } from "playwright-core";
import { preview } from "vite";

const OUT = ".screenshots";
const DATA_TIMEOUT = 150_000;
const SIZES = [
  { name: "1440", width: 1440, height: 1000 },
  { name: "390", width: 390, height: 844 },
];
const VIEWS = [
  { view: "overview", title: "Overview", text: ["Trading volume", "Open interest", "Net fees", "New listings", "Market map"] },
  { view: "markets", title: "Markets", text: ["OI limit used", "Max lev.", "NVDA"] },
  { view: "analytics&market=NVDA", title: "Market detail", text: ["Trading sessions", "Trade flow", "Cumulative volume delta", "NVDA funding history", "NVDA order book depth", "Liquidations over time", "Latest trades"] },
  { view: "listings", title: "New listings", text: ["Launch curves", "Volume since listing", "NVDA"] },
  { view: "liquidity", title: "Liquidity", text: ["Slippage by order size", "Order book, best 20", "All markets"] },
  { view: "funding", title: "Funding", text: ["Funding ranking", "Annualized", "Position cost"] },
  { view: "liquidations", title: "Liquidations", text: ["Liquidations over time", "By market", "Events", "Transaction"] },
  { view: "accounts", title: "Accounts", text: ["Daily active accounts", "Weekly trader retention"] },
  { view: "bridge", title: "Bridge", text: ["Bridge transfers over time", "Delivery time", "USDT0 on IOTA and REAL TVL", "Then deposited on REAL"] },
  { view: "data", title: "Data", text: ["Metric definitions", "Known gaps", "Coverage checks"] },
] as const;
const NOTICE = "not affiliated with Real Markets";

let failures = 0;
function check(name: string, ok: boolean, detail = "") {
  if (!ok) failures += 1;
  console.log(`${ok ? "ok  " : "FAIL"} ${name}${detail ? `: ${detail}` : ""}`);
}

if (!existsSync("dist/index.html")) throw new Error("No build found: run `npm run build` first");
mkdirSync(OUT, { recursive: true });
const server = await preview({ preview: { port: 0, host: "127.0.0.1" }, logLevel: "silent" });
const base = server.resolvedUrls!.local[0];
const browser = await chromium.launch({ channel: "chrome" });

/** Console errors and failed requests to the app or to REAL. A third-party logo that fails has a fallback, so it is only listed. */
function watch(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("console", (message) => {
    if (message.type() === "error" && !/coingecko|fonts\.g/.test(`${message.text()} ${message.location().url}`)) errors.push(message.text());
  });
  return errors;
}
/** Reads an answer to change it. If the network drops it, the page gets a lost connection and asks again, as it would for real. */
async function answer(route: Route) {
  const response = await route.fetch({ timeout: 60_000 }).catch(() => null);
  if (!response) await route.abort().catch(() => undefined);
  return response;
}
/** Live trades and collected history are both on screen, and the refresh is over: before that, the page may show the last visit's cache. */
async function ready(page: Page) {
  await page.waitForSelector(".panel", { timeout: DATA_TIMEOUT });
  await page.waitForFunction(() => document.querySelector(".badge.live") && !document.querySelector(".loading-strip") && document.querySelector(".refresh")?.getAttribute("aria-busy") === "false" && !/Loading/.test(document.querySelector("main")?.textContent ?? ""), null, { timeout: DATA_TIMEOUT });
}
const overflow = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

async function views(context: BrowserContext, size: (typeof SIZES)[number]) {
  const page = await context.newPage();
  const errors = watch(page);
  for (const { view, title, text } of VIEWS) {
    errors.length = 0;
    await page.goto(`${base}?view=${view}`);
    await ready(page);
    await page.waitForTimeout(700);
    const body = await page.evaluate(() => document.body.innerText);
    const missing = text.filter((item) => !body.toLowerCase().includes(item.toLowerCase()));
    const badText = /.{0,30}(npm run|[Hh]istory,? (?:which )?is unavailable|History unavailable|[Nn]ot collected yet|\bNaN|undefined|Infinity).{0,20}/.exec(body)?.[0];
    const problems = [
      (await page.locator("h1").innerText()) === title ? "" : "wrong title",
      missing.length ? `missing ${missing.join(", ")}` : "",
badText ? `bad text: ${badText}` : "",
      (await page.getByText(NOTICE).count()) ? "" : "no affiliation notice",
      (await overflow(page)) > 0 ? `overflows by ${await overflow(page)}px` : "",
      errors.length ? `console: ${errors.slice(0, 3).join(" | ")}` : "",
    ].filter(Boolean);
    await page.screenshot({ path: `${OUT}/${view.split("&")[0]}-${size.name}.png`, fullPage: true });
    check(`${size.name}px ${title}`, problems.length === 0, problems.join("; "));
  }
  await page.close();
}

/** When a step times out, says where the page was and keeps a picture of it. */
async function explain(page: Page, errors: string[], steps: () => Promise<void>) {
  try {
    await steps();
  } catch (error) {
    await page.screenshot({ path: `${OUT}/failure.png` }).catch(() => undefined);
    const reason = error instanceof Error ? error.message.split("\n")[0] : String(error);
    throw new Error(`${reason} at ${page.url()}; console: ${errors.join(" | ") || "clean"}; see ${OUT}/failure.png`);
  }
}

async function interactions(context: BrowserContext) {
  const page = await context.newPage();
  const errors = watch(page);
  await explain(page, errors, () => interact(page, errors));
  await page.close();
}

async function interact(page: Page, errors: string[]) {
  await page.goto(`${base}?view=overview`);
  await ready(page);
  const card = page.getByRole("region", { name: "Trading volume" });
  const bars = () => card.locator(".chart svg g[opacity]").count();
  const seen: Record<string, number> = {};
  for (const range of ["24H", "7D", "30D", "90D", "All"]) {
    await page.getByRole("group", { name: "Time range" }).getByRole("button", { name: range, exact: true }).click();
    await page.waitForTimeout(150);
    seen[range] = await bars();
  }
  check("ranges change the charts", seen["24H"] >= 24 && seen["7D"] === 7 && seen["30D"] === 30 && seen["90D"] === Math.min(90, seen["All"]) && seen["All"] >= 89, JSON.stringify(seen));
  await page.getByRole("button", { name: "90D", exact: true }).click();
  const days = seen["All"];
  if (days < 90) check("a range longer than the history says so", (await card.innerText()).includes(`Only ${days} days of history available`));
  check("range is kept in the URL", page.url().includes("range=90D"));

  await card.getByLabel("Volume interval").selectOption("weekly");
  await page.waitForTimeout(100);
  check("weekly interval groups the bars", (await bars()) < seen["90D"] / 4, `${await bars()} bars`);
  await card.getByRole("button", { name: "Cumulative" }).click();
  check("cumulative toggle", (await card.getByRole("button", { name: "Cumulative" }).getAttribute("aria-pressed")) === "true");
  await card.getByRole("button", { name: /export and table/ }).click();
  await card.getByRole("menuitem", { name: "Show as table" }).click();
  check("a chart can be read as a table", (await card.locator("tbody tr").count()) > 0);

  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("dialog").getByRole("combobox").fill("nvda");
  await page.keyboard.press("Enter");
  await page.waitForSelector(".ticker-strip");
  check("⌘K search opens a market", page.url().includes("view=analytics") && page.url().includes("market=NVDA"), page.url().split("?")[1]);
  await page.goBack();
  check("back returns to the last page", (await page.locator("h1").innerText()) === "Overview");
  await page.keyboard.press("ControlOrMeta+k");
  await page.getByRole("dialog").getByRole("combobox").fill("liquidity");
  await page.keyboard.press("Enter");
  check("⌘K search opens a page", (await page.locator("h1").innerText()) === "Liquidity");

  await page.goto(`${base}?view=analytics&market=ETH`);
  await ready(page);
  check("old analytics URL still works", (await page.locator(".ticker-strip select").evaluate((select: HTMLSelectElement) => select.selectedOptions[0].text)).startsWith("ETH"));
  for (const [name, target] of [["trades", "analytics&market=ETH"], ["liquidations", "liquidations"], ["bridge transfers", "bridge"]]) {
    await page.goto(`${base}?view=${target}`);
    await ready(page);
    const links = await page.locator('tbody a[href^="https://realscan.xyz/tx/"]').count();
    check(`${name} link to RealScan`, links > 0, `${links} links`);
  }
  await page.goto(`${base}?view=screener`);
  await ready(page);
  check("old screener URL opens Markets", (await page.locator("h1").innerText()) === "Markets");
  check("no console error while interacting", errors.length === 0, errors.slice(0, 3).join(" | "));
}

/** Adds a market the code has never seen to the API's own answers. */
async function unknownMarket(context: BrowserContext) {
  const id = `0x${"ab".repeat(32)}`;
  const add = (entry: (sample: Record<string, unknown>) => Record<string, unknown>) => async (route: Route) => {
    const response = await answer(route);
    if (!response) return;
    const body = (await response.json()) as { data: Record<string, unknown>[] };
    body.data.unshift(entry(body.data[0]));
    await route.fulfill({ response, json: body });
  };
  const page = await context.newPage();
  const errors = watch(page);
  await page.route(/\/api\/v1\/markets\?/, add((sample) => ({ ...sample, id, symbol: "ZZTEST-USDT", underlying: "ZZTEST", created_at_ms: Date.now() - 86_400_000, extra: {}, trading_sessions: [] })));
  await page.route(/\/api\/v1\/markets\/tickers/, add((sample) => ({ ...sample, market_id: id, symbol: "ZZTEST-USDT", turnover_24h: "900000", open_interest_value: "50000" })));
  await page.route(new RegExp(`/markets/${id}/depth`), (route) => route.fulfill({ json: { data: { market_id: id, buys: [], sells: [], updated_at_ms: Date.now() } } }));
  const missing: string[] = [];
  for (const { view } of VIEWS) {
    const target = view.startsWith("analytics") ? "analytics&market=ZZTEST" : view;
    await page.goto(`${base}?view=${target}`);
    await ready(page);
    const found = view === "accounts" || view === "liquidations" || view === "bridge" ? true : await page.evaluate(() => document.body.innerText.includes("ZZTEST") || [...document.querySelectorAll("option")].some((option) => option.text.includes("ZZTEST")));
    if (!found) missing.push(view);
    if ((await overflow(page)) > 0) missing.push(`${view} overflows`);
  }
  await page.goto(`${base}?view=markets`);
  await ready(page);
  const row = page.locator("tbody tr", { hasText: "ZZTEST" });
  check("an unknown market renders on every page that lists markets", missing.length === 0, missing.join(", "));
  check("it gets a lettered badge, the class Other and a New badge", (await row.locator("span.asset-badge").innerText()) === "ZZ" && /Other/.test(await row.innerText()) && /New/i.test(await row.innerText()));
  await page.screenshot({ path: `${OUT}/unknown-market.png` });
  check("no console error with an unknown market", errors.length === 0, errors.slice(0, 3).join(" | "));
  await page.close();
}

/** Without the API and without a cache, the page shows loaders and no figure at all, then fills in by itself. */
async function apiDown(context: BrowserContext) {
  const page = await context.newPage();
  let down = true;
  await page.route(/\/api\/v1\//, (route) => (down ? route.abort() : route.continue()));
  const shown: string[] = [];
  for (const { view } of VIEWS) {
    await page.goto(`${base}?view=${view}`);
    await page.getByText("Trying again").waitFor({ timeout: 20_000 }).catch(() => shown.push(`${view}: no loader`));
    const text = await page.locator("main").innerText();
    if (/\d/.test(text) || (await page.locator("main svg").count()) > 0) shown.push(`${view}: ${text.slice(0, 60)}`);
  }
  await page.screenshot({ path: `${OUT}/api-down.png` });
  check("no data is shown while the API is down, only loaders", shown.length === 0, shown.join("; "));
  down = false;
  await page.locator(".kpi strong").first().waitFor({ timeout: 90_000 }).catch(() => undefined);
  check("the page fills in once the API answers", (await page.locator(".kpi strong").count()) > 0 && (await page.locator(".page-loader").count()) === 0);
  await page.close();
}

/** Some trade requests fail for good: the page must say that its 24h figures are incomplete, not pass them off as live. */
async function failedSlices(context: BrowserContext) {
  const page = await context.newPage();
  // The first page is cut to leave older hours to fetch, and those requests fail.
  let first = true;
  let failing = true;
  await page.route(/\/api\/v1\/trades\?/, async (route) => {
    if (!failing) return route.continue();
    if (!first) {
      // Slow failures, so that the page can be looked at in the middle of a retry.
      await new Promise((resolve) => setTimeout(resolve, 500));
      return route.fulfill({ status: 503, body: "" });
    }
    const response = await answer(route);
    if (!response) return;
    first = false;
    const body = (await response.json()) as { data: unknown[]; pagination?: { next_cursor: string | null } };
    await route.fulfill({ response, json: { data: body.data.slice(0, 50), pagination: { next_cursor: "more" } } });
  });
  await page.goto(`${base}?view=overview`);
  const alert = page.getByRole("alert");
  await alert.waitFor({ timeout: 60_000 }).catch(() => undefined);
  check("missing live hours are announced", (await alert.count()) === 1 && (await page.locator(".badge").first().innerText()) === "PARTIAL");
  await page.waitForFunction(() => document.querySelector(".refresh")?.getAttribute("aria-busy") === "true", null, { timeout: 40_000 });
  await page.waitForTimeout(300);
  const retrying = await page.locator(".refresh").getAttribute("aria-busy");
  check("the warning stays while it tries again", retrying === "true" && (await alert.count()) === 1 && (await page.locator(".badge").first().innerText()) === "PARTIAL");
  failing = false;
  await page.waitForFunction(() => document.querySelector(".badge.live") && !document.querySelector("[role=alert]") && document.querySelector(".refresh")?.getAttribute("aria-busy") === "false", null, { timeout: 90_000 }).then(
    () => check("the missing hours load by themselves later", true),
    () => check("the missing hours load by themselves later", false),
  );
  await page.close();
}

try {
  const fresh = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const failure = failedSlices(fresh).finally(() => fresh.close());
  const offline = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const outage = apiDown(offline).finally(() => offline.close());
  // One context per size: the first page fills the browser cache, the others start from it.
  await Promise.all(
    SIZES.map(async (size) => {
      const context = await browser.newContext({ viewport: { width: size.width, height: size.height } });
      await views(context, size);
      if (size.width === 1440) {
        await interactions(context);
        await unknownMarket(context);
      }
      await context.close();
    }),
  );
  await Promise.all([failure, outage]);
} catch (error) {
  check("run completes", false, error instanceof Error ? error.message.split("\n").slice(0, 6).join(" ") : String(error));
} finally {
  await browser.close();
  await server.close();
}
console.log(failures ? `${failures} UI check(s) failed` : "All UI checks passed");
process.exit(failures ? 1 : 0);
