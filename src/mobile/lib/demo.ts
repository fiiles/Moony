/**
 * The phone's demo profile (spec 2026-12-04, ADR 0037): the Settings pages that need a real profile.
 * Security, sync and backups are gated in Rust; notifications are kept off so a made-up deadline
 * never reaches the lock screen.
 */
import type { SettingsSection } from '@/mobile/shell/routes';

export const DEMO_LOCKED_SECTIONS: readonly SettingsSection[] = [
  'security',
  'sync',
  'backup',
  'notifications',
];

export function isDemoLockedSection(section: SettingsSection): boolean {
  return DEMO_LOCKED_SECTIONS.includes(section);
}
