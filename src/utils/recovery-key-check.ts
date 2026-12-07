/** The recovery key in its six groups and the text of its file. */

/** Split "ABCD-EFGH-…" into its groups (dashes/whitespace tolerant). */
export function recoveryKeyGroups(key: string): string[] {
  return key
    .toUpperCase()
    .split(/[\s-]+/)
    .filter((g) => g.length > 0);
}

/** Text for the "Save to file" action: the key plus how it is meant to be used. */
export function recoveryKeyFileContents(
  key: string,
  lines: { title: string; note: string }
): string {
  return `${lines.title}\n\n${key}\n\n${lines.note}\n`;
}
