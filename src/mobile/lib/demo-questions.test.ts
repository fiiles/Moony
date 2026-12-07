import { describe, expect, it } from 'vitest';
import type { MenuPreferences } from '@shared/schema';
import { routes } from '@/mobile/shell/routes';
import { DEMO_QUESTIONS, demoQuestions, type DemoQuestionDef } from './demo-questions';

const all: MenuPreferences = {
  loans: true,
  insurance: true,
  investments: true,
  bonds: true,
  realEstate: true,
  crypto: true,
  otherAssets: true,
  bankAccounts: true,
};

describe('demoQuestions', () => {
  it('asks where the money goes, how the stocks do and what twenty years bring, in that order', () => {
    expect(demoQuestions(all)).toEqual([
      { key: 'cashflow', href: routes.cashflow },
      { key: 'stocks', href: routes.stocks },
      { key: 'projection', href: routes.projection },
    ]);
  });

  it('asks all three when no preferences are stored', () => {
    const keys = ['cashflow', 'stocks', 'projection'];
    expect(demoQuestions(undefined).map((q) => q.key)).toEqual(keys);
    expect(demoQuestions(null).map((q) => q.key)).toEqual(keys);
  });

  it('asks the cashflow question when the bankAccounts key is missing (on)', () => {
    const { bankAccounts: _omitted, ...withoutKey } = all;
    expect(demoQuestions(withoutKey).map((q) => q.key)).toEqual([
      'cashflow',
      'stocks',
      'projection',
    ]);
  });

  it('leaves out the stocks question when stocks are not tracked', () => {
    expect(demoQuestions({ ...all, investments: false }).map((q) => q.key)).toEqual([
      'cashflow',
      'projection',
    ]);
  });

  it('leaves out the cashflow question when "Účty a cashflow" is off', () => {
    expect(demoQuestions({ ...all, bankAccounts: false }).map((q) => q.key)).toEqual([
      'stocks',
      'projection',
    ]);
  });

  it('lists a question added to the data after the others', () => {
    const extra: DemoQuestionDef[] = [
      ...DEMO_QUESTIONS,
      { key: 'cashflow', href: '/x', shown: () => true },
    ];
    expect(demoQuestions(all, extra).map((q) => q.href)).toEqual([
      routes.cashflow,
      routes.stocks,
      routes.projection,
      '/x',
    ]);
  });
});
