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
  it('asks where the money goes and how the stocks do, in that order', () => {
    expect(demoQuestions(all)).toEqual([
      { key: 'cashflow', href: routes.cashflow },
      { key: 'stocks', href: routes.stocks },
    ]);
  });

  it('asks both when no preferences are stored', () => {
    expect(demoQuestions(undefined).map((q) => q.key)).toEqual(['cashflow', 'stocks']);
    expect(demoQuestions(null).map((q) => q.key)).toEqual(['cashflow', 'stocks']);
  });

  it('asks the cashflow question when the bankAccounts key is missing (on)', () => {
    const { bankAccounts: _omitted, ...withoutKey } = all;
    expect(demoQuestions(withoutKey).map((q) => q.key)).toEqual(['cashflow', 'stocks']);
  });

  it('leaves out the stocks question when stocks are not tracked', () => {
    expect(demoQuestions({ ...all, investments: false }).map((q) => q.key)).toEqual(['cashflow']);
  });

  it('leaves out the cashflow question when "Účty a cashflow" is off', () => {
    expect(demoQuestions({ ...all, bankAccounts: false }).map((q) => q.key)).toEqual(['stocks']);
  });

  it('has no projection question until the phone has a Projection screen', () => {
    expect(DEMO_QUESTIONS.map((q) => q.key)).not.toContain('projection');
  });

  it('lists a question added to the data after the others (how package H adds Projection)', () => {
    const withProjection: DemoQuestionDef[] = [
      ...DEMO_QUESTIONS,
      { key: 'projection', href: '/projection', shown: () => true },
    ];
    expect(demoQuestions(all, withProjection).map((q) => q.key)).toEqual([
      'cashflow',
      'stocks',
      'projection',
    ]);
  });
});
