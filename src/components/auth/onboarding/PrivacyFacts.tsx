import { Check } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { useDeviceSyncFeature } from '@/hooks/use-device-sync';

const POINTS = ['encryption', 'localOnly', 'marketData'] as const;

/**
 * The three short lines about privacy on the name step (spec 2026-12-06 D2), in place of the
 * three paragraphs of the old privacy step; "Podrobnosti" opens those paragraphs, which keep the
 * cipher names.
 */
export function PrivacyFacts({ phone = false }: { phone?: boolean }) {
  const { t } = useTranslation('auth');
  const syncFeature = useDeviceSyncFeature();
  const fact = (children: React.ReactNode) => (
    <li className="flex items-start gap-2">
      <Check className="mt-px size-3.5 shrink-0 text-gain" aria-hidden />
      <span>{children}</span>
    </li>
  );
  return (
    <Collapsible className="rounded-r3 bg-well px-4 py-3.5 text-caption text-ink-2">
      <ul className="m-0 grid list-none gap-2 p-0">
        {fact(t(phone ? 'onboarding.account.facts.localPhone' : 'onboarding.account.facts.local'))}
        {fact(t('onboarding.account.facts.marketData'))}
        {fact(
          <>
            {t('onboarding.account.facts.noAccount')}{' '}
            <CollapsibleTrigger asChild>
              <button
                type="button"
                className="font-650 text-ink underline underline-offset-[3px] hover:text-ink-2"
              >
                {t('onboarding.account.facts.details')}
              </button>
            </CollapsibleTrigger>
          </>
        )}
      </ul>
      <CollapsibleContent>
        <div className="mt-3 grid gap-2 border-t border-line-soft pt-3">
          {POINTS.map((key) => (
            <p key={key} className="m-0">
              <b className="font-650 text-ink">{t(`onboarding.welcome.points.${key}.title`)}</b>{' '}
              {t(
                key === 'localOnly' && syncFeature
                  ? 'onboarding.welcome.points.localOnly.textSync'
                  : `onboarding.welcome.points.${key}.text`
              )}
            </p>
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}
