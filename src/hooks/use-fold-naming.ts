import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { conjoin, type FoldNaming } from '@/utils/allocation-percent';

/** The fold's names in the UI language (`cards.foldSecond` cases the second name, `cards.foldMany`). */
export function useFoldNaming(): FoldNaming {
  const { t, i18n } = useTranslation('dashboard');
  return useMemo(
    () => ({
      pair: (first: string, second: string) =>
        conjoin(i18n.language, first, t('cards.foldSecond', { second })),
      many: t('cards.foldMany'),
    }),
    [t, i18n.language]
  );
}
