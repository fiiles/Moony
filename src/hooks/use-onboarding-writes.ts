import { useQueryClient } from '@tanstack/react-query';
import { rememberGreetingName } from '@/hooks/use-auth';
import { useFirstItemWriter } from '@/hooks/use-first-item-writer';
import { authApi, categorizationApi } from '@/lib/tauri-api';
import {
  runOnboardingWrites,
  type OnboardingWrite,
  type OnboardingWritesOutcome,
} from '@/utils/onboarding-writes';

/** Runs the wizard's planned writes once the profile exists (both wizards, spec D2). */
export function useOnboardingWrites() {
  const queryClient = useQueryClient();
  const writeFirstItem = useFirstItemWriter();

  return (writes: OnboardingWrite[]): Promise<OnboardingWritesOutcome> =>
    runOnboardingWrites(writes, {
      updateProfile: async (update) => {
        const profile = await authApi.updateProfile(update);
        queryClient.setQueryData(['user-profile'], profile);
        // The account step asked no name on the declined path: the lock screen greets by it now
        if (update.name) rememberGreetingName(profile.name);
      },
      enableRulePack: async (packId) => {
        const packs = await categorizationApi.getRulePacks();
        const enabled = new Set(packs.filter((p) => p.enabled).map((p) => p.packId));
        enabled.add('global');
        enabled.add(packId);
        await categorizationApi.setRulePacksEnabled([...enabled]);
        // The settings card and the rules page read this key
        await queryClient.invalidateQueries({ queryKey: ['rulePacks'] });
      },
      writeFirstItem,
    });
}
