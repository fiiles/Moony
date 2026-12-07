/** Rows in outline: a card of `count` rows, as a section stands while its list is read. */
export function RowsSkeleton({ count }: { count: number }) {
  return (
    <div
      aria-hidden
      className="mb-3.5 overflow-hidden rounded-r4 border border-line bg-paper shadow-e1"
    >
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="flex min-h-[60px] items-center gap-3 px-3.5 py-2.5">
          <div className="skeleton size-9 flex-none rounded-full" />
          <div className="min-w-0 flex-1">
            <div className="skeleton h-3.5 w-2/5" />
            <div className="skeleton mt-2 h-3 w-3/5" />
          </div>
        </div>
      ))}
    </div>
  );
}
