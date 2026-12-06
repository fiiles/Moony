import { useTranslation } from 'react-i18next';
import { useAuth } from '@/hooks/use-auth';
import { useSettingsMutations } from '@/hooks/use-settings-mutations';
import { SectionPage } from '@/mobile/components/SectionPage';
import { SwitchRow } from '@/mobile/components/SwitchRow';
import {
  areasFromPreferences,
  canSwitchArea,
  preferencesWithAreas,
  type TrackedAreas,
} from '@/utils/tracked-areas';

/** The card the section's controls sit in (`.m-card`), rows `line-soft` apart. */
const CARD =
  'mb-3.5 divide-y divide-line-soft rounded-r4 border border-line bg-paper px-3 shadow-e1';

/**
 * Nastavení → Co sledovat: the four areas of the first run's step, switched here later, and the
 * desktop's "Vyloučit osobní nemovitosti z přehledů". Hiding an area only hides it (its data
 * stays), and the Majetek and Finance tabs follow the stored menu preferences.
 */
export default function TrackingSection() {
  const { t } = useTranslation('mobile');
  const { t: ta } = useTranslation('auth');
  const { t: ts } = useTranslation('settings');
  const { user } = useAuth();
  const { updateMenuPreferences, updateProfile } = useSettingsMutations();

  const areas = areasFromPreferences(user?.menuPreferences);
  const setArea = (key: keyof TrackedAreas, on: boolean) => {
    if (updateMenuPreferences.isPending || !canSwitchArea(areas, key, on)) return;
    updateMenuPreferences.mutate(
      preferencesWithAreas(user?.menuPreferences, { ...areas, [key]: on })
    );
  };
  const busy = !user || updateMenuPreferences.isPending;
  // The last area that is on cannot be switched off
  const lastOn = (key: keyof TrackedAreas) => areas[key] && !canSwitchArea(areas, key, false);
  const atLastArea = (Object.keys(areas) as (keyof TrackedAreas)[]).some(lastOn);

  return (
    <SectionPage title={t('settings.rows.tracking')} lead={t('settings.tracking.lead')}>
      <div className={CARD}>
        <SwitchRow
          id="area-accounts"
          label={ta('onboarding.areas.accounts.title')}
          sub={ta('onboarding.areas.accounts.description')}
          checked={areas.accounts}
          disabled={busy || lastOn('accounts')}
          onCheckedChange={(on) => setArea('accounts', on)}
        />
        <SwitchRow
          id="area-investments"
          label={ta('onboarding.areas.investments.title')}
          sub={ta('onboarding.areas.investments.description')}
          checked={areas.investments}
          disabled={busy || lastOn('investments')}
          onCheckedChange={(on) => setArea('investments', on)}
        />
        <SwitchRow
          id="area-real-estate"
          label={ta('onboarding.areas.realEstate.title')}
          sub={ta('onboarding.areas.realEstate.description')}
          checked={areas.realEstate}
          disabled={busy || lastOn('realEstate')}
          onCheckedChange={(on) => setArea('realEstate', on)}
        />
        <SwitchRow
          id="area-liabilities"
          label={ta('onboarding.areas.liabilities.title')}
          sub={ta('onboarding.areas.liabilities.description')}
          checked={areas.liabilities}
          disabled={busy || lastOn('liabilities')}
          onCheckedChange={(on) => setArea('liabilities', on)}
        />
      </div>
      <p className={`mx-1 mt-0 text-m-sub text-ink-3 ${atLastArea ? 'mb-1' : 'mb-4'}`}>
        {t('settings.tracking.hideOnly')}
      </p>
      {atLastArea && (
        <p className="mx-1 mb-4 mt-0 text-m-sub text-ink-3">{ts('menuVisibility.lastArea')}</p>
      )}

      <div className={CARD}>
        <SwitchRow
          id="exclude-personal-real-estate"
          label={ts('dashboardPreferences.excludeRealEstate')}
          sub={ts('dashboardPreferences.excludeRealEstateHint')}
          checked={user?.excludePersonalRealEstate ?? false}
          disabled={!user || updateProfile.isPending}
          onCheckedChange={(on) => {
            if (!updateProfile.isPending) updateProfile.mutate({ excludePersonalRealEstate: on });
          }}
        />
      </div>
    </SectionPage>
  );
}
