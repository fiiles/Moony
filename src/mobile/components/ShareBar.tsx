/** A share of a whole as a slim bar (the owner's share of a property); `ratio` is 0–1. */
export function ShareBar({ ratio, label }: { ratio: number; label: string }) {
  const clamped = Math.min(1, Math.max(0, ratio));
  return (
    <span
      role="img"
      aria-label={label}
      className="block h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-well-3"
    >
      <span className="block h-full rounded-full bg-s1" style={{ width: `${clamped * 100}%` }} />
    </span>
  );
}
