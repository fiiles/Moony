import { useTranslation } from 'react-i18next';
import { LogOut, RotateCcw, UserPlus } from 'lucide-react';
import { useAuth } from '@/hooks/use-auth';
import { EntityRows } from '@/mobile/components/EntityRow';
import { SettingsRow } from '@/mobile/components/SettingsRow';

/**
 * The demo's three actions as one group of rows, shared by the demo sheet (the nav-bar pill) and
 * Nastavení's Ukázka group: create your own profile, reset the demo, leave the demo.
 *
 * - `onReset`: the owner opens its own `ResetDemoSheet` (the rows do not render it, so a sheet that
 *   hosts the rows can close itself first if stacked sheets misbehave).
 * - `onBeforeLeave`: called right before either close mutation (create own profile, exit), so a
 *   hosting sheet can close itself; the screen underneath is replaced by the lock/wizard anyway.
 */
export function DemoActionRows({
  onReset,
  onBeforeLeave,
}: {
  onReset: () => void;
  onBeforeLeave?: () => void;
}) {
  const { t } = useTranslation('common');
  const { t: ts } = useTranslation('settings');
  const { closeDemoMutation } = useAuth();
  const leave = (exit: 'choice' | 'ownProfile') => {
    if (closeDemoMutation.isPending) return;
    onBeforeLeave?.();
    closeDemoMutation.mutate(exit);
  };
  return (
    <EntityRows>
      <SettingsRow
        icon={UserPlus}
        title={t('demo.createProfile')}
        sub={ts('demo.createHint')}
        onClick={() => leave('ownProfile')}
      />
      <SettingsRow
        icon={RotateCcw}
        title={t('demo.reset.title')}
        sub={ts('demo.resetHint')}
        onClick={() => {
          if (closeDemoMutation.isPending) return;
          onReset();
        }}
      />
      <SettingsRow
        icon={LogOut}
        title={t('demo.exit')}
        sub={ts('demo.exitHint')}
        onClick={() => leave('choice')}
      />
    </EntityRows>
  );
}
