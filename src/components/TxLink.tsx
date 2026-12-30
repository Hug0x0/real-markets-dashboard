/** REAL settles on IOTA, where RealScan is the team's explorer; the other side of a bridge transfer is on Ethereum. */
const EXPLORERS = { iota: { name: "RealScan", url: "https://realscan.xyz/tx/" }, ethereum: { name: "Etherscan", url: "https://etherscan.io/tx/" } };

/** Older trades have no transaction in the API, and the newest ones are not settled yet: both show a dash. */
export function TxLink({ digest, chain = "iota" }: { digest?: string | null; chain?: keyof typeof EXPLORERS }) {
  if (!digest) return <span className="muted">—</span>;
  const { name, url } = EXPLORERS[chain];
  return (
    <a className="link-button" href={`${url}${encodeURIComponent(digest)}`} target="_blank" rel="noreferrer" title={`Open the transaction on ${name}`} aria-label={`Transaction ${digest} on ${name}, opens in a new tab`}>
      {digest.slice(0, 6)}…{digest.slice(-4)} ↗
    </a>
  );
}
