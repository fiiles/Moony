import { describe, expect, it } from 'vitest';
import source from './Dashboard.tsx?raw';
import cs from '@/i18n/locales/cs/dashboard.json';

const has = (key: string) =>
  key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown>)?.[part], cs) !==
  undefined;

describe('Dashboard translation keys', () => {
  it("every literal t('…') key of the page exists in the dashboard locale", () => {
    const keys = [...source.matchAll(/\bt\('([A-Za-z0-9_.]+)'/g)].map((m) => m[1]);
    expect(keys.length).toBeGreaterThan(10);
    expect(keys.filter((key) => !has(key))).toEqual([]);
  });
});
