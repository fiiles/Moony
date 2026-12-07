interface ClassSkeletonProps {
  /** The hero chart's height; 160 pt as the class pages draw it, lower on Akcie (96 pt). */
  chartHeight?: number;
  /** The stats are one compact line (Akcie), not three tiles. */
  statsLine?: boolean;
}

/** While a class page loads: the hero, the stats and a few rows in outline. */
export function ClassSkeleton({ chartHeight = 160, statsLine = false }: ClassSkeletonProps) {
  return (
    <div aria-hidden>
      <div className="mb-3.5 rounded-r4 border border-line bg-paper px-4 pb-3 pt-4 shadow-e1">
        <div className="skeleton h-3 w-24" />
        <div className="skeleton mt-3 h-9 w-56" />
        <div className="skeleton mt-3 h-3 w-40" />
        <div className="skeleton mt-4 w-full" style={{ height: chartHeight }} />
      </div>
      {statsLine ? (
        // The compact line's own shape: label and value in each of three cells of one card
        <div className="mb-3 grid grid-cols-3 rounded-r3 border border-line bg-paper py-2.5 shadow-e1">
          {[0, 1, 2].map((i) => (
            <div key={i} className="min-w-0 px-3">
              <span className="block text-m-caption">
                <span className="skeleton block h-[0.8em] w-3/5" />
              </span>
              <span className="flex h-[1.25em] items-center text-m-row">
                <span className="skeleton block h-[0.8em] w-4/5" />
              </span>
            </div>
          ))}
        </div>
      ) : (
        <div className="mb-3.5 grid grid-cols-3 gap-2.5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="rounded-r3 border border-line bg-paper px-3 py-2.5 shadow-e1">
              <div className="skeleton h-2.5 w-3/5" />
              <div className="skeleton mt-2.5 h-4 w-4/5" />
            </div>
          ))}
        </div>
      )}
      <div className="mb-3.5 overflow-hidden rounded-r4 border border-line bg-paper shadow-e1">
        {[0, 1, 2].map((i) => (
          <div key={i} className="flex min-h-[60px] items-center gap-3 px-3.5 py-2.5">
            <div className="skeleton size-9 flex-none rounded-full" />
            <div className="min-w-0 flex-1">
              <div className="skeleton h-3.5 w-2/5" />
              <div className="skeleton mt-2 h-3 w-3/5" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
