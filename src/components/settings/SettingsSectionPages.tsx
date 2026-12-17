import { DataSection } from '@/components/settings/DataSection';
import { StorageCard } from '@/components/settings/storage/StorageCard';
import { LeftoverSyncCard } from '@/components/settings/sync/LeftoverSyncCard';
import { CategoriesCard } from '@/components/settings/CategoriesCard';
import { ProfileCard } from '@/components/settings/ProfileCard';
import { LanguageCard } from '@/components/settings/LanguageCard';
import { AppearanceCard } from '@/components/settings/AppearanceCard';
import { DashboardPreferencesCard } from '@/components/settings/DashboardPreferencesCard';
import { MilestoneSettingsCard } from '@/components/settings/MilestoneSettingsCard';
import { MenuVisibilityCard } from '@/components/settings/MenuVisibilityCard';
import { ChangePasswordCard } from '@/components/settings/ChangePasswordCard';
import { AutoLockSlot } from '@/components/settings/AutoLockSlot';
import { BiometricUnlockCard } from '@/components/settings/BiometricUnlockCard';
import { KeepSafeCard } from '@/components/settings/KeepSafeCard';
import { UpdatesCard } from '@/components/settings/UpdatesCard';
import { McpServerCard } from '@/components/settings/McpServerCard';
import { RulePacksCard } from '@/components/settings/RulePacksCard';
import { CategorizationRulesLinkCard } from '@/components/settings/CategorizationRulesLinkCard';
import { DangerZoneCard } from '@/components/settings/DangerZoneCard';

/** /settings */
export function GeneralSection() {
  return (
    <>
      <ProfileCard />
      <LanguageCard />
      <AppearanceCard />
      <DashboardPreferencesCard />
      <MilestoneSettingsCard />
      <MenuVisibilityCard />
    </>
  );
}

/** /settings/security */
export function SecuritySection() {
  return (
    <>
      <ChangePasswordCard />
      <AutoLockSlot />
      <BiometricUnlockCard />
      <KeepSafeCard />
      <UpdatesCard />
    </>
  );
}

/** /settings/data */
export function DataSettingsSection() {
  return (
    <>
      <DataSection>{(blocked) => <StorageCard backupsDisabled={blocked} />}</DataSection>
      <LeftoverSyncCard />
    </>
  );
}

/** /settings/integrations */
export function IntegrationsSection() {
  return <McpServerCard />;
}

/** /settings/categorization */
export function CategorizationSection() {
  return (
    <>
      <RulePacksCard />
      <CategoriesCard />
      <CategorizationRulesLinkCard />
    </>
  );
}

/** /settings/account */
export function AccountSection() {
  return <DangerZoneCard />;
}
