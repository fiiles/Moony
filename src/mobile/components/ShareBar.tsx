import { clamp01 } from '@/mobile/lib/clamp01';

/**
 * A share of a whole as a slim bar (the owner's share of a property); `ratio` is 0–1. With a `label`
 * it is an image with that text alternative; without one it is decorative (the card's caption says it).
 */
export function ShareBar({ ratio, label }: { ratio: number; label?: string }) {
  return (
    <span
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
      className="block h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-well-3"
    >
      <span
        className="block h-full rounded-full bg-s1"
        style={{ width: `${clamp01(ratio) * 100}%` }}
      />
    </span>
  );
}
