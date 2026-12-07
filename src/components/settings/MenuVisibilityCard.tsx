import { useTranslation } from 'react-i18next';
import { Switch } from '@/components/ui/switch';
import { SettingsCard, SettingsRow } from '@/components/settings/SettingsCard';
import { useAuth } from '@/hooks/use-auth';
import { useSettingsMutations } from '@/hooks/use-settings-mutations';
import { menuToggleItems, type MenuPrefKey } from '@/components/common/nav-config';
import { canHidePreference } from '@/utils/tracked-areas';

/**
 * Menu visibility toggles (prototype `settings.html`, "Viditelnost v menu").
 * The rows come from the sidebar's own nav tree and reuse its `nav.*` labels,
 * so the two can never diverge. Stored preferences that still
 * carry the retired `savings` key are read and written back without it.
 */
export function MenuVisibilityCard() {
  const { t } = useTranslation('settings');
  const { t: tc } = useTranslation('common');
  const { user } = useAuth();
  const { updateMenuPreferences } = useSettingsMutations();

  const handleToggle = (key: MenuPrefKey, checked: boolean) => {
    if (!user?.menuPreferences) return;
    if (!checked && !canHidePreference(user.menuPreferences, key)) return;
    updateMenuPreferences.mutate({ ...user.menuPreferences, [key]: checked });
  };

  const rows = menuToggleItems().map((item) => {
    const checked = user?.menuPreferences?.[item.prefKey] ?? true;
    return {
      item,
      checked,
      locked: checked && !canHidePreference(user?.menuPreferences, item.prefKey),
    };
  });

  return (
    <SettingsCard title={t('menuVisibility.title')} description={t('menuVisibility.description')}>
      {rows.map(({ item, checked, locked }) => (
        <SettingsRow
          key={item.id}
          htmlFor={`menu-${item.id}`}
          label={tc(item.toggleLabelKey ?? item.labelKey)}
        >
          <Switch
            id={`menu-${item.id}`}
            checked={checked}
            disabled={locked}
            aria-describedby={locked ? 'menu-last-area' : undefined}
            onCheckedChange={(on) => handleToggle(item.prefKey, on)}
          />
        </SettingsRow>
      ))}
      {rows.some((row) => row.locked) && (
        <p id="menu-last-area" className="m-0 px-[21px] pb-3 text-micro font-500 text-ink-4">
          {t('menuVisibility.lastArea')}
        </p>
      )}
    </SettingsCard>
  );
}
