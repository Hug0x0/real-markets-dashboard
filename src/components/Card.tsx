import { useEffect, useRef, useState, type ReactNode } from "react";
import { pct } from "../format";

export function Info({ text }: { text: string }) {
  return (
    <span className="info" tabIndex={0} role="note" aria-label={text} data-help={text}>
      i
    </span>
  );
}

export function Delta({ value, note, suffix }: { value: number | null; note?: string; suffix?: "pp" }) {
  if (value === null || !Number.isFinite(value)) return null;
  const tone = Math.abs(value) < 5e-4 ? "flat" : value > 0 ? "up" : "down";
  const text = suffix === "pp" ? `${value > 0 ? "+" : ""}${(value * 100).toFixed(1)} pp` : pct(value, 1);
  return (
    <span className={`delta ${tone}`} title={note}>
      {tone === "up" ? "▲ " : tone === "down" ? "▼ " : ""}
      {text}
    </span>
  );
}

export type TableData = { columns: string[]; rows: (string | number | null)[][] };
const slug = (title: string) => title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function download(name: string, blob: Blob) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(blob);
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

export function toCsv({ columns, rows }: TableData): string {
  const cell = (value: string | number | null) => {
    const text = value === null ? "" : String(value);
    return /[",\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
  };
  return [columns, ...rows].map((row) => row.map(cell).join(",")).join("\n");
}

/** Draws the card's SVG on the panel colour. Styles are copied inline because the exported image has no stylesheet. */
async function exportPng(svg: SVGSVGElement, title: string) {
  const clone = svg.cloneNode(true) as SVGSVGElement;
  const originals = [svg, ...svg.querySelectorAll<SVGElement>("*")];
  const copies = [clone, ...clone.querySelectorAll<SVGElement>("*")];
  originals.forEach((element, index) => {
    const style = getComputedStyle(element);
    for (const property of ["fill", "stroke", "stroke-width", "opacity", "font-size", "font-family", "font-weight"]) copies[index].style.setProperty(property, style.getPropertyValue(property));
  });
  clone.setAttribute("xmlns", "http://www.w3.org/2000/svg");
  const { width, height } = svg.getBoundingClientRect();
  const image = new Image();
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`;
  await image.decode();
  const canvas = document.createElement("canvas");
  const head = 34;
  canvas.width = (width + 32) * 2;
  canvas.height = (height + head + 32) * 2;
  const context = canvas.getContext("2d")!;
  context.scale(2, 2);
  context.fillStyle = "#0c0d16";
  context.fillRect(0, 0, width + 32, height + head + 32);
  context.fillStyle = "#f4f4f7";
  context.font = "500 14px Geist, sans-serif";
  context.fillText(title, 16, 26);
  context.fillStyle = "#8b8d9c";
  context.font = "400 11px Geist, sans-serif";
  const source = "Community data, not affiliated with Real Markets";
  context.fillText(source, width + 16 - context.measureText(source).width, 26);
  context.drawImage(image, 16, head + 8, width, height);
  canvas.toBlob((blob) => blob && download(`real-${slug(title)}.png`, blob));
}

type CardProps = {
  title: string;
  info?: string;
  /** Turns the title into a link to a fuller page. */
  onOpen?: () => void;
  value?: ReactNode;
  delta?: ReactNode;
  note?: ReactNode;
  controls?: ReactNode;
  table?: TableData;
  children: ReactNode;
  className?: string;
};

export function Card({ title, info, onOpen, value, delta, note, controls, table, children, className = "" }: CardProps) {
  const root = useRef<HTMLElement>(null);
  const [open, setOpen] = useState(false);
  const [showTable, setShowTable] = useState(false);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (event instanceof KeyboardEvent ? event.key === "Escape" : !(event.target as Element).closest?.(".menu")) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => (document.removeEventListener("pointerdown", close), document.removeEventListener("keydown", close));
  }, [open]);
  const png = () => {
    const svg = root.current?.querySelector<SVGSVGElement>(".chart svg");
    if (svg) void exportPng(svg, title);
    setOpen(false);
  };

  return (
    <section className={`panel ${className}`} ref={root} aria-label={title}>
      <header className="panel-head">
        <div className="panel-title">
          <h2>
            {onOpen ? (
              <button className="title-link" onClick={onOpen}>
                {title} ›
              </button>
            ) : (
              title
            )}
          </h2>
          {info && <Info text={info} />}
        </div>
        <div className="controls">
          {controls}
          {table && (
            <div className="menu">
              <button className="icon-button" aria-label={`${title}: export and table`} aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)}>
                ⋯
              </button>
              {open && (
                <div className="menu-list" role="menu">
                  <button role="menuitem" onClick={() => (setShowTable(!showTable), setOpen(false))}>
                    {showTable ? "Show chart" : "Show as table"}
                  </button>
                  <button role="menuitem" onClick={() => (download(`real-${slug(title)}.csv`, new Blob([toCsv(table)], { type: "text/csv" })), setOpen(false))}>
                    Download CSV
                  </button>
                  {!showTable && (
                    <button role="menuitem" onClick={png}>
                      Download PNG
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </header>
      {(value !== undefined || delta || note) && (
        <div className="card-value">
          {value !== undefined && <strong>{value}</strong>}
          {delta}
          {note && <small>{note}</small>}
        </div>
      )}
      {showTable && table ? <DataTable {...table} /> : children}
    </section>
  );
}

export function DataTable({ columns, rows }: TableData) {
  return (
    <div className="table-wrap scroll" tabIndex={0} role="region" aria-label="Chart data">
      <table>
        <thead>
          <tr>
            {columns.map((column, index) => (
              <th key={column} className={index === 0 ? "left" : ""}>
                {column}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, column) => (
                <td key={column} className={column === 0 ? "left" : ""}>
                  {cell === null ? "—" : typeof cell === "number" ? cell.toLocaleString("en-US", { maximumFractionDigits: Math.abs(cell) >= 100 ? 0 : 8 }) : cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function Kpi({ label, info, value, note, spark }: { label: string; info?: string; value: ReactNode; note?: ReactNode; spark?: (number | null)[] }) {
  return (
    <div className="kpi">
      <span>
        {label}
        {info && <Info text={info} />}
      </span>
      <strong>{value}</strong>
      {note && <small>{note}</small>}
      {spark && spark.length > 1 && <Sparkline values={spark} />}
    </div>
  );
}

function Sparkline({ values }: { values: (number | null)[] }) {
  const points = values.map((value) => value ?? 0);
  const low = Math.min(...points);
  const span = Math.max(...points) - low || 1;
  const at = (value: number, index: number) => `${((index / (points.length - 1)) * 68 + 1).toFixed(1)},${(27 - ((value - low) / span) * 24).toFixed(1)}`;
  const line = points.map(at).join(" L");
  return (
    <svg className="spark" width={70} height={30} aria-hidden>
      <path d={`M${line} L69,30 L1,30 Z`} fill="var(--series)" opacity={0.14} />
      <path d={`M${line}`} fill="none" stroke="var(--accent)" strokeWidth={1.5} strokeLinejoin="round" />
    </svg>
  );
}
