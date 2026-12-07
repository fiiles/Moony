import { useTranslation } from 'react-i18next';
import { TOP_ITEMS, menuLabelKey, visibleGroups } from '@/components/common/nav-config';
import { useLanguage } from '@/i18n/I18nProvider';
import { greetingMessage } from '@/utils/greeting';
import { vocative } from '@/utils/vocative';
import { cn } from '@/lib/utils';
import type { PreviewSlot } from '@/utils/first-item';
import { preferencesWithAreas, type TrackedAreas } from '@/utils/tracked-areas';

interface OnboardingPreviewProps {
  /** The chosen areas: the sidebar groups and the tiles follow them. */
  areas: TrackedAreas;
  /** First name typed on the name step, for the greeting. */
  name?: string;
  /** The first item's value ("128 400 Kč") and the tile it lands in. */
  item?: { slot: PreviewSlot; text: string };
  /** The profile already exists (a declined join): the first item is written when the wizard finishes. */
  profileExists?: boolean;
  /** Caption above the miniature: changes once the first item has a value. */
  caption: string;
}

/**
 * Live miniature of the future overview: the sidebar is the real navigation tree (`nav-config`,
 * the same groups and short labels as the app) for the chosen areas, the tiles are the chosen
 * areas, and the first item's value lands in the hero number and its own tile.
 */
export function OnboardingPreview({
  areas,
  name,
  item,
  profileExists = false,
  caption,
}: OnboardingPreviewProps) {
  const { t } = useTranslation('common');
  const { t: ta } = useTranslation('auth');
  const { t: td } = useTranslation('dashboard');
  const { getLocale } = useLanguage();
  // The overview's own first greeting, vocative included, so the two always agree
  const greeting = greetingMessage(0, true, vocative(name ?? '', getLocale()));
  const groups = visibleGroups(preferencesWithAreas(null, areas));

  const row = (label: string, active = false) => (
    <div
      key={label}
      className={cn(
        'flex items-center gap-1.5 rounded-[5px] px-2 py-[4px] font-600',
        active ? 'bg-dark text-ink-inverse' : 'text-ink-2'
      )}
    >
      <i className="block size-[7px] shrink-0 rounded-[2px] bg-current opacity-50" />
      {label}
    </div>
  );

  const stat = (slot: PreviewSlot, label: string, on: boolean) =>
    on && (
      <div key={slot} className="rounded-[7px] border border-line bg-paper px-[9px] py-2">
        <small className="block text-[6.5px] font-600 text-ink-3">{label}</small>
        {item?.slot === slot ? (
          <b className="mt-[3px] block text-[10px] font-700 tracking-[-0.04em] text-ink">
            {item.text}
          </b>
        ) : (
          <span className="mt-1 block h-[7px] w-3/5 rounded-[3px] bg-well-2" />
        )}
      </div>
    );

  return (
    <section className="relative flex items-center justify-center overflow-hidden border-t border-line bg-[linear-gradient(160deg,var(--well),var(--canvas))] px-6 pb-10 pt-16 lg:border-l lg:border-t-0 lg:px-10 lg:pb-10 lg:pt-28 xl:px-12 xl:pb-12">
      <div className="pointer-events-none absolute -right-[200px] -top-[220px] size-[520px] rounded-full bg-canvas-glow" />
      <div className="absolute inset-x-6 top-6 text-eyebrow uppercase text-ink-4 lg:inset-x-10 lg:top-20 xl:inset-x-12">
        <span>{caption}</span>
      </div>
      <div
        aria-hidden
        className="relative grid min-h-[260px] w-full max-w-[620px] grid-cols-[150px_1fr] overflow-hidden rounded-[14px] border border-line bg-canvas text-[9px] shadow-modal"
      >
        <div className="border-r border-line-sidebar bg-sidebar-2 px-2.5 py-3.5">
          {TOP_ITEMS.map((top, index) => row(t(top.labelKey), index === 0))}
          {groups.map(({ group, items }) => (
            <div key={group.id}>
              <div className="mb-1 ml-2 mt-3 text-[6.5px] font-700 uppercase tracking-[0.1em] text-ink-4">
                {t(group.labelKey)}
              </div>
              {/* The calculators start collapsed in the real sidebar: only their title shows */}
              {group.id !== 'calculators' && items.map((nav) => row(t(menuLabelKey(nav))))}
            </div>
          ))}
        </div>
        <div className="px-[18px] py-4">
          <div className="mb-3.5 text-[7px] text-ink-4">{ta('onboarding.preview.crumb')}</div>
          <div className="text-[15px] font-700 tracking-[-0.05em] text-ink">
            {td(greeting.key, { name: greeting.name })}
          </div>
          <div className="my-2.5 rounded-[9px] border border-line bg-paper px-3.5 py-3 shadow-e1">
            <small className="text-[7.5px] font-600 text-ink-3">
              {ta('onboarding.preview.netWorth')}
            </small>
            <b className="my-1 block text-[20px] font-750 tracking-[-0.06em] text-ink">
              {item?.text ?? ta('onboarding.preview.empty')}
            </b>
            <small className="text-[7.5px] font-600 text-ink-4">
              {item
                ? ta(
                    profileExists
                      ? 'onboarding.preview.afterWizard'
                      : 'onboarding.preview.afterAccount'
                  )
                : ta('onboarding.preview.fills')}
            </small>
            <svg
              viewBox="0 0 300 40"
              preserveAspectRatio="none"
              className="mt-1.5 block h-10 w-full"
            >
              <path
                d="M0 30 C 40 28, 80 26, 120 22 S 200 16, 240 12 S 280 8, 300 6"
                fill="none"
                stroke="var(--chart-line)"
                strokeWidth="1.5"
                strokeDasharray="3 3"
              />
            </svg>
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {stat('accounts', ta('onboarding.preview.statAccounts'), areas.accounts)}
            {stat('investments', t('nav.groupInvestments'), areas.investments)}
            {stat('realEstate', t('nav.realEstate'), areas.realEstate)}
            {stat('liabilities', t('nav.groupLiabilities'), areas.liabilities)}
          </div>
          <div className="mt-1.5 grid grid-cols-2 gap-1.5">
            {[ta('onboarding.preview.allocation'), ta('onboarding.preview.recent')].map((label) => (
              <div
                key={label}
                className="min-h-[56px] rounded-[7px] border border-line bg-paper px-[9px] py-2 text-[7px] font-600 text-ink-3"
              >
                {label}
                <span className="mt-[5px] block h-[5px] w-[70%] rounded-[3px] bg-well-2" />
                <span className="mt-[5px] block h-[5px] w-[45%] rounded-[3px] bg-well-2" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}
