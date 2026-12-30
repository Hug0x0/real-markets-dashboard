import { useState } from "react";
import { assetClassColor, assetClassLabel } from "../assetClass";
import type { MarketInfo } from "../context";
import { isNewListing } from "../listings";
import { logoUrl } from "../logos";

export function AssetBadge({ base }: { base: string }) {
  const logo = logoUrl(base);
  const [failed, setFailed] = useState<string | null>(null);
  if (logo && failed !== logo) return <img className="asset-badge asset-logo" src={logo} alt="" aria-hidden loading="lazy" referrerPolicy="no-referrer" onError={() => setFailed(logo)} />;
  let hash = 0;
  for (const char of base) hash = (hash * 31 + char.charCodeAt(0)) % 90;
  return (
    <span className="asset-badge" style={{ background: `hsl(${210 + hash} 55% 38%)` }} aria-hidden>
      {base.slice(0, 2)}
    </span>
  );
}

export const NewBadge = ({ createdAtMs }: { createdAtMs: number | null }) => (isNewListing(createdAtMs, Date.now()) ? <span className="badge new">New</span> : null);

export function MarketCell({ info }: { info: MarketInfo }) {
  return (
    <span className="asset-cell">
      <AssetBadge base={info.base} />
      <span>
        <b>
          {info.base} <NewBadge createdAtMs={info.createdAtMs} />
        </b>
        <small>{info.name !== info.base ? info.name : info.symbol}</small>
      </span>
    </span>
  );
}

export function ClassTag({ assetClass }: { assetClass: string }) {
  return (
    <span className="class-tag">
      <i style={{ background: assetClassColor(assetClass) }} aria-hidden />
      {assetClassLabel(assetClass)}
    </span>
  );
}

/** Lets a table row act as a link to the market page, by mouse and keyboard. */
export const rowLink = (open: () => void) => ({ tabIndex: 0, onClick: open, onKeyDown: (event: React.KeyboardEvent) => event.key === "Enter" && open() });
