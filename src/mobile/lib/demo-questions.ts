import type { MenuPreferences } from '@shared/schema';
import { areasFromPreferences } from '@/utils/tracked-areas';
import { routes } from '@/mobile/shell/routes';

/**
 * The questions the sample's Přehled card answers (spec 2026-12-06 G, item 7; the desktop's welcome
 * card asks the same three): each opens the screen that answers it. Data, so one more question is
 * one more entry.
 */
export type DemoQuestionKey = 'cashflow' | 'stocks' | 'projection';

export interface DemoQuestion {
  key: DemoQuestionKey;
  href: string;
}

export interface DemoQuestionDef extends DemoQuestion {
  /** The question is asked while the area its screen belongs to is tracked. */
  shown: (prefs: MenuPreferences | null | undefined) => boolean;
}

export const DEMO_QUESTIONS: readonly DemoQuestionDef[] = [
  // Cashflow belongs to "Účty a cashflow" (a missing key is on, as everywhere: `areasFromPreferences`)
  {
    key: 'cashflow',
    href: routes.cashflow,
    shown: (prefs) => areasFromPreferences(prefs).accounts,
  },
  // Akcie is a class page of Majetek, left in by `investments` alone (`visibleClasses`)
  { key: 'stocks', href: routes.stocks, shown: (prefs) => prefs?.investments !== false },
  // Projekce reads every class, so it is asked whatever the areas
  { key: 'projection', href: routes.projection, shown: () => true },
];

/** The questions to show, in the data's order, for the sample's menu preferences. */
export function demoQuestions(
  prefs: MenuPreferences | null | undefined,
  defs: readonly DemoQuestionDef[] = DEMO_QUESTIONS
): DemoQuestion[] {
  return defs.filter((def) => def.shown(prefs)).map(({ key, href }) => ({ key, href }));
}
