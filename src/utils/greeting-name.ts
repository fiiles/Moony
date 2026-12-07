/**
 * The lock card's greeting name (pure). The first name is remembered in the webview's local
 * storage (`moony-greeting-name`) so the card can greet before the database is open; it belongs to
 * the profile that was open when it was stored.
 */

/**
 * The name to greet with, or null for the neutral greeting: never before the backend has reported
 * the profile's state (the first paint), never when no profile exists, and never a blank name.
 */
export function greetingNameToShow(
  stored: string | null | undefined,
  state: { statusKnown: boolean; profileExists: boolean }
): string | null {
  if (!state.statusKnown || !state.profileExists) return null;
  const name = stored?.trim();
  return name ? name : null;
}

/**
 * What to do with the stored name when a profile opens: keep it as the profile's own name, or
 * clear it when the profile has none (an earlier profile's name must not greet it).
 */
export function greetingNameWrite(
  profileName: string | null | undefined
): { action: 'set'; name: string } | { action: 'clear' } {
  const name = profileName?.trim();
  return name ? { action: 'set', name } : { action: 'clear' };
}
