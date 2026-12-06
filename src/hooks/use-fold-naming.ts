import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { FoldNaming } from '@/utils/allocation-percent';

/** The fold's names in the UI language (`dashboard:cards.foldPair`, `cards.foldMany`). */
export function useFoldNaming(): FoldNaming {
  const { t } = useTranslation('dashboard');
  return useMemo(
    () => ({
      pair: (first: string, second: string) => t('cards.foldPair', { first, second }),
      many: t('cards.foldMany'),
    }),
    [t]
  );
}
