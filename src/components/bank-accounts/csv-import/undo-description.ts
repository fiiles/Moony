/**
 * The undo-import confirmation text, pure and shared by both platforms: what is deleted, then what
 * else happens (earlier pending entries stay booked, the statement's balances go too), and last
 * that it cannot be undone (only when something is deleted: with no linked transaction the dialog
 * only removes the import's record).
 */
export function undoDescriptionSentences(parts: {
  description: string;
  promoted: string | null;
  balances: string | null;
  irreversible: string;
  linkedCount: number;
}): string {
  return [
    parts.description,
    parts.promoted,
    parts.balances,
    parts.linkedCount > 0 ? parts.irreversible : null,
  ]
    .filter(Boolean)
    .join(' ');
}
