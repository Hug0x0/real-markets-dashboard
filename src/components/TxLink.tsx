/** REAL settles its trades on chain; RealScan is the team's explorer for those transactions. */
const EXPLORER = "https://realscan.xyz/tx/";

/** Older trades have no transaction in the API, and the newest ones are not settled yet: both show a dash. */
export function TxLink({ digest }: { digest?: string | null }) {
  if (!digest) return <span className="muted">—</span>;
  return (
    <a className="link-button" href={`${EXPLORER}${encodeURIComponent(digest)}`} target="_blank" rel="noreferrer" title="Open the settlement transaction on RealScan" aria-label={`Transaction ${digest} on RealScan, opens in a new tab`}>
      {digest.slice(0, 6)}…{digest.slice(-4)} ↗
    </a>
  );
}
