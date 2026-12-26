import { useEffect, useMemo, useRef, useState } from "react";
import { PAGES, type MarketInfo, type PageKey } from "../context";
import { RANGES, type Range } from "../history";
import { AssetBadge } from "./Market";

const LOGO = "https://app.real.xyz/isologo.svg";

function Brand({ onClick }: { onClick: () => void }) {
  const [failed, setFailed] = useState(false);
  return (
    <button className="brand" onClick={onClick} aria-label="REAL Monitor, overview">
      {failed ? "REAL" : <img src={LOGO} alt="REAL" referrerPolicy="no-referrer" onError={() => setFailed(true)} />}
      <span>Monitor</span>
    </button>
  );
}

type SidebarProps = { page: PageKey; onPage: (page: PageKey) => void; onSearch: () => void; newCount: number };

export function Sidebar({ page, onPage, onSearch, newCount }: SidebarProps) {
  const [open, setOpen] = useState(false);
  const go = (key: PageKey) => (setOpen(false), onPage(key));
  useEffect(() => {
    if (!open) return;
    const close = (event: KeyboardEvent) => event.key === "Escape" && setOpen(false);
    document.addEventListener("keydown", close);
    return () => document.removeEventListener("keydown", close);
  }, [open]);
  const link = (item: (typeof PAGES)[number]) => (
    <a key={item.key} className="nav-link" href={`?view=${item.key}`} aria-current={page === item.key ? "page" : undefined} onClick={(event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      go(item.key);
    }}>
      {item.label}
      {item.key === "listings" && newCount > 0 && (
        <span className="count" title={`${newCount} listed in the last 30 days`}>
          {newCount} new
        </span>
      )}
    </a>
  );
  const groups = [...new Set(PAGES.map((item) => item.group))].filter((group) => group && group !== "foot") as string[];

  return (
    <>
      <div className="mobile-bar">
        <Brand onClick={() => go("overview")} />
        <div className="controls">
          <button className="icon-button" aria-label="Search" onClick={onSearch}>
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden>
              <circle cx="11" cy="11" r="6.5" />
              <path d="m16 16 4.5 4.5" />
            </svg>
          </button>
          <button className="icon-button" aria-label="Menu" aria-expanded={open} onClick={() => setOpen(!open)}>
            ☰
          </button>
        </div>
      </div>
      <button className={`scrim ${open ? "open" : ""}`} aria-label="Close menu" tabIndex={-1} onClick={() => setOpen(false)} />
      <aside className={`sidebar ${open ? "open" : ""}`}>
        <Brand onClick={() => go("overview")} />
        <button className="search-button" onClick={() => (setOpen(false), onSearch())}>
          Search <kbd>⌘K</kbd>
        </button>
        <nav aria-label="Pages">
          {PAGES.filter((item) => item.group === null).map(link)}
          {groups.map((group) => (
            <div key={group}>
              <div className="nav-group">{group}</div>
              <div className="nav-children">{PAGES.filter((item) => item.group === group).map(link)}</div>
            </div>
          ))}
        </nav>
        <div className="nav-foot">
          {PAGES.filter((item) => item.group === "foot").map(link)}
          <p className="nav-notice">Community project, not affiliated with Real Markets.</p>
        </div>
      </aside>
    </>
  );
}

export function RangeSelector({ range, onRange }: { range: Range; onRange: (range: Range) => void }) {
  return (
    <div className="segmented" role="group" aria-label="Time range">
      {RANGES.map((item) => (
        <button key={item} aria-pressed={range === item} onClick={() => onRange(item)}>
          {item}
        </button>
      ))}
    </div>
  );
}

type SearchProps = { markets: MarketInfo[]; onClose: () => void; onPage: (page: PageKey) => void; onMarket: (id: string) => void };

export function SearchDialog({ markets, onClose, onPage, onMarket }: SearchProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const previous = useRef<Element | null>(document.activeElement);
  useEffect(() => () => (previous.current as HTMLElement | null)?.focus?.(), []);
  const results = useMemo(() => {
    const needle = query.trim().toLowerCase();
    const pages = PAGES.map((page) => ({ key: `page:${page.key}`, label: page.label, hint: "Page", base: null as string | null, text: page.label, run: () => onPage(page.key) }));
    const items = markets.map((market) => ({ key: market.id, label: market.base, hint: market.name === market.base ? market.symbol : market.name, base: market.base, text: `${market.base} ${market.name} ${market.symbol}`, run: () => onMarket(market.id) }));
    return [...items, ...pages].filter((item) => item.text.toLowerCase().includes(needle));
  }, [query, markets, onPage, onMarket]);
  const choose = (index: number) => {
    const item = results[index];
    if (!item) return;
    onClose();
    item.run();
  };
  // Braces matter: recent Chrome returns a promise from scrollIntoView, which React would call as a cleanup.
  useEffect(() => {
    list.current?.children[active]?.scrollIntoView({ block: "nearest" });
  }, [active]);

  return (
    <div className="search-overlay" onPointerDown={(event) => event.target === event.currentTarget && onClose()}>
      <div className="search-box" role="dialog" aria-modal="true" aria-label="Search markets and pages">
        <input
          autoFocus
          role="combobox"
          aria-expanded="true"
          aria-controls="search-results"
          aria-activedescendant={results[active] ? `result-${active}` : undefined}
          aria-label="Search markets and pages"
          placeholder="Search markets and pages"
          value={query}
          onChange={(event) => (setQuery(event.target.value), setActive(0))}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") setActive(Math.min(results.length - 1, active + 1));
            else if (event.key === "ArrowUp") setActive(Math.max(0, active - 1));
            else if (event.key === "Enter") choose(active);
            else if (event.key === "Escape") onClose();
            else if (event.key !== "Tab") return;
            event.preventDefault();
          }}
        />
        <ul className="search-list" id="search-results" role="listbox" ref={list}>
          {results.map((item, index) => (
            <li key={item.key} id={`result-${index}`} role="option" aria-selected={index === active} onPointerMove={() => setActive(index)} onClick={() => choose(index)}>
              {item.base && <AssetBadge base={item.base} />}
              {item.label}
              <small>{item.hint}</small>
            </li>
          ))}
          {!results.length && <li aria-selected="false">No match for “{query}”.</li>}
        </ul>
      </div>
    </div>
  );
}
