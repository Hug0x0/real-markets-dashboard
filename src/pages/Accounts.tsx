import { DAY_MS } from "../analytics";
import { Card, Kpi } from "../components/Card";
import { TimeChart, seriesTable, type ChartSeries } from "../components/TimeChart";
import type { Monitor } from "../context";
import { count, usdCompact } from "../format";
import { rangeNote, rangeStart, sum } from "../history";
import { CoverageNote, NoHistory, countAxis } from "./shared";

const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

export function Accounts({ monitor }: { monitor: Monitor }) {
  const { history, range, timeline, totals } = monitor;
  if (!history) return <NoHistory what="This page" />;
  const { days, accounts, weekly } = history.daily;
  // Account counts are daily: 24H shows a week, so the chart still has a shape.
  const shownRange = range === "24H" ? "7D" : range;
  const from = rangeStart(days.length, shownRange);
  const starts = days.slice(from);
  const coverageEnd = history.manifest.coverage.toMs;
  const returning = accounts.active.map((active, index) => active - accounts.fresh[index]);
  const split: ChartSeries[] = [
    { key: "returning", label: "Returning", color: "#5b57ff", values: returning.slice(from) },
    { key: "fresh", label: "New", color: "#c98500", values: accounts.fresh.slice(from) },
  ];
  const weekFrom = weekly.weeks.findIndex((week) => week + 7 * DAY_MS > starts[0]);
  const weeks = weekly.weeks.slice(weekFrom);
  // The current week is not over, so it cannot be compared with a full one yet.
  const complete = weekly.weeks.map((week) => week + 7 * DAY_MS <= coverageEnd);
  const retention = weekly.weeks.map((_, index) => (index > 0 && complete[index] && weekly.active[index - 1] > 0 ? weekly.retained[index] / weekly.active[index - 1] : null));
  const lastWeek = complete.lastIndexOf(true);
  const weeklySeries: ChartSeries[] = [
    { key: "returning", label: "Returning", color: "#5b57ff", values: weekly.active.map((value, index) => value - weekly.fresh[index]).slice(weekFrom) },
    { key: "fresh", label: "New", color: "#c98500", values: weekly.fresh.slice(weekFrom) },
  ];
  const retentionSeries: ChartSeries[] = [{ key: "retention", label: "Retention", color: "var(--series)", values: retention.slice(weekFrom) }];
  const total: ChartSeries[] = [{ key: "total", label: "Accounts", color: "var(--series)", values: accounts.fresh.map(((running) => (value: number) => (running += value))(0)).slice(from) }];
  const note = [range === "24H" ? "7 days shown: account counts are daily" : null, rangeNote(range, days.length)].filter(Boolean).join(" · ") || undefined;
  const ranked = monitor.markets.filter((market) => history.daily.marketAccounts[market.id] !== undefined).sort((a, b) => history.daily.marketAccounts[b.id] - history.daily.marketAccounts[a.id]);

  return (
    <>
      <CoverageNote history={history} timeline={timeline} />
      <div className="kpi-strip four">
        <Kpi label="Active in 24h" info="Distinct accounts that bought or sold in the last 24 hours, from live trades." value={count(totals.activeAccounts24h)} spark={accounts.active} />
        <Kpi label="Active in 7 days" info="Distinct accounts over the last seven collected days." value={count(accounts.rolling7.at(-1) ?? 0)} spark={accounts.rolling7} />
        <Kpi label="Ever traded" info="Distinct accounts since launch." value={count(history.manifest.accounts)} note="Since launch" spark={total[0].values.length > 1 ? (total[0].values as number[]) : undefined} />
        <Kpi label="Weekly retention" info="Part of one week's accounts that traded again the week after. Weeks start on Monday, UTC. Only complete weeks count." value={retention[lastWeek] == null ? "—" : percent(retention[lastWeek]!)} note={lastWeek >= 0 ? `Week of ${new Date(weekly.weeks[lastWeek]).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" })}` : undefined} spark={retention.filter((value) => value !== null)} />
      </div>
      <div className="grid">
        <Card className="span-12" title="Daily active accounts" info="New means the account's first trade on REAL happened that day." value={count(accounts.active.at(-1) ?? 0)} note={["today so far", note].filter(Boolean).join(" · ")} table={seriesTable(starts, DAY_MS, split)}>
          <TimeChart kind="bars" height={280} starts={starts} bucketMs={DAY_MS} series={split} format={count} axisFormat={countAxis} partialLast label="Daily active accounts, new and returning" />
        </Card>
        <Card className="span-6" title="Weekly active accounts" info="Distinct accounts per week, Monday to Sunday, UTC." value={count(weekly.active.at(-1) ?? 0)} note="this week so far" table={seriesTable(weeks, 7 * DAY_MS, weeklySeries)}>
          <TimeChart kind="bars" starts={weeks} bucketMs={7 * DAY_MS} series={weeklySeries} format={count} axisFormat={countAxis} partialLast label="Weekly active accounts, new and returning" />
        </Card>
        <Card className="span-6" title="Weekly trader retention" info="Accounts active in both a week and the week before, divided by accounts active the week before." value={retention[lastWeek] == null ? undefined : percent(retention[lastWeek]!)} note="last complete week" table={seriesTable(weeks, 7 * DAY_MS, retentionSeries)}>
          <TimeChart kind="line" starts={weeks} bucketMs={7 * DAY_MS} series={retentionSeries} format={percent} axisFormat={(value) => `${+(value * 100).toFixed(1)}%`} label="Weekly trader retention" empty="No two complete weeks in this range. Choose a longer one." />
        </Card>
        <Card className="span-6" title="Accounts since launch" info="Running count of accounts that made at least one trade." value={count(history.manifest.accounts)} table={seriesTable(starts, DAY_MS, total)}>
          <TimeChart kind="line" starts={starts} bucketMs={DAY_MS} series={total} format={count} axisFormat={countAxis} zero={false} label="Accounts that ever traded, running total" />
        </Card>
        <section className="panel span-6" aria-label="Accounts by market">
          <header className="panel-head">
            <h2>Accounts by market, since listing</h2>
          </header>
          <div className="table-wrap scroll" tabIndex={0} role="region" aria-label="Accounts by market">
            <table>
              <thead>
                <tr>
                  <th className="asset">Market</th>
                  <th>Accounts</th>
                  <th>Part of all</th>
                  <th>Volume per account</th>
                </tr>
              </thead>
              <tbody>
                {ranked.map((market) => {
                  const value = history.daily.marketAccounts[market.id];
                  const volume = sum(history.daily.markets[market.id]?.volume ?? []);
                  return (
                    <tr key={market.id}>
                      <td className="left">{market.base}</td>
                      <td>{count(value)}</td>
                      <td>{history.manifest.accounts ? percent(value / history.manifest.accounts) : "—"}</td>
                      <td>{value ? usdCompact(volume / value) : "—"}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </div>
      <p className="subtle">Accounts are not people: one person can hold several, and market makers and liquidators are counted. Today's figures run to the last collection.</p>
    </>
  );
}
