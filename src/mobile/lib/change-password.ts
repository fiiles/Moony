/**
 * Zabezpečení → Změnit heslo (spec §8.9, ruling 13): the desktop's two-phase change with the phone's
 * own key step. Pure rules of the sheet; the calls live in `use-change-password.ts`.
 */

/**
 * Where the change is: `form` (the three passwords), `key` (the new recovery key, saved and marked
 * as saved; nothing has changed yet) and `done` (the password and the key are changed; the
 * sheet closes).
 */
export type ChangePasswordStep = 'form' | 'key' | 'done';

/**
 * "Změnit heslo" is on once the person marked the key as saved, and off while the change is
 * running, so a second tap never sends it twice.
 */
export function canConfirmChange(input: { keySaved: boolean; confirming: boolean }): boolean {
  return input.keySaved && !input.confirming;
}
