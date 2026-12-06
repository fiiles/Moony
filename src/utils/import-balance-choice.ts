/**
 * The two balance checkboxes of an import's last step (spec 2026-12-06 C4), remembered per device:
 * the next import starts the way the last one was left. A per-device convenience in
 * `localStorage` through `device-storage.ts`; `null` means never chosen on this device.
 */
import {
  deviceStorage,
  readSetting,
  writeSetting,
  type ReadableStorage,
  type WritableStorage,
} from './device-storage';

export interface BalanceChoice {
  /** "Zapsat zůstatek z výpisu". */
  closing: boolean;
  /** "Dokreslit i zůstatek za celé období výpisu". */
  history: boolean;
}

export interface StoredBalanceChoice {
  closing: boolean | null;
  history: boolean | null;
}

export const IMPORT_BALANCE_CLOSING_KEY = 'moony-import-balance-closing';
export const IMPORT_BALANCE_HISTORY_KEY = 'moony-import-balance-history';

const flag = (value: string | null): boolean | null =>
  value === '1' ? true : value === '0' ? false : null;

/** `null` = no usable storage; omitted = this device's. */
export function readBalanceChoice(
  storage: ReadableStorage | null | undefined = deviceStorage() ?? null
): StoredBalanceChoice {
  if (!storage) return { closing: null, history: null };
  return {
    closing: flag(readSetting(IMPORT_BALANCE_CLOSING_KEY, storage)),
    history: flag(readSetting(IMPORT_BALANCE_HISTORY_KEY, storage)),
  };
}

export function rememberBalanceChoice(
  choice: Partial<BalanceChoice>,
  storage: WritableStorage | null | undefined = deviceStorage() ?? null
): void {
  if (!storage) return;
  if (choice.closing !== undefined) {
    writeSetting(IMPORT_BALANCE_CLOSING_KEY, choice.closing ? '1' : '0', storage);
  }
  if (choice.history !== undefined) {
    writeSetting(IMPORT_BALANCE_HISTORY_KEY, choice.history ? '1' : '0', storage);
  }
}
