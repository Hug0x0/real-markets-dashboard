/** Stands in for a page until real numbers arrive. It never shows a figure. */
export function PageLoader({ failed }: { failed: boolean }) {
  const card = (className: string, height: number) => (
    <div className={`panel loader-card ${className}`} aria-hidden>
      <i className="shimmer" style={{ width: "32%", height: 13 }} />
      <i className="shimmer" style={{ width: "20%", height: 24 }} />
      <i className="shimmer" style={{ height }} />
    </div>
  );
  return (
    <div className="page-loader" aria-busy="true">
      <p className="loader-status" role="status">
        <i className="spinner" aria-hidden />
        {failed ? "REAL's API is not answering yet. Trying again…" : "Loading live data from REAL…"}
      </p>
      <div className="kpi-strip" aria-hidden>
        {Array.from({ length: 5 }, (_, index) => (
          <div className="kpi loader-kpi" key={index}>
            <i className="shimmer" style={{ width: "50%", height: 11 }} />
            <i className="shimmer" style={{ width: "78%", height: 24 }} />
            <i className="shimmer" style={{ width: "40%", height: 10 }} />
          </div>
        ))}
      </div>
      <div className="grid">
        {card("span-8", 300)}
        {card("span-4", 300)}
        {card("span-6", 210)}
        {card("span-6", 210)}
      </div>
    </div>
  );
}
