type Named = { name?: string | null; surname?: string | null } | null | undefined;

const parts = (p: Named) =>
  [p?.name, p?.surname].map((s) => (s ?? '').trim()).filter((s) => s !== '');

/** "Alex", or "Alex Meyer" when a surname is stored (sidebar, phone Settings header). */
export function profileDisplayName(p: Named): string {
  return parts(p).join(' ');
}

/** The avatar's letters: the first of each stored part, upper case. */
export function profileInitials(p: Named): string {
  return parts(p)
    .map((s) => Array.from(s)[0])
    .join('')
    .toUpperCase();
}
