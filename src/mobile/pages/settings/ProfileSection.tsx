import { useMemo, useState } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';
import { useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import {
  Form,
  FormControl,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { useAuth } from '@/hooks/use-auth';
import { useSettingsMutations } from '@/hooks/use-settings-mutations';
import { profileNameSchema } from '@/utils/form-schemas';
import { RULE_PACK_COUNTRY_IDS, countryOptionsFromPacks } from '@/utils/locale-defaults';
import { KeyValueRow } from '@/mobile/components/KeyValueRow';
import { SectionPage } from '@/mobile/components/SectionPage';
import { CountryPickerSheet } from '@/mobile/sheets/CountryPickerSheet';

type ProfileData = z.infer<typeof profileNameSchema>;

/** Fields and the primary button as on the lock screen (`Lock.tsx`): 48 pt, radius 10. */
const field48 = 'h-12 rounded-[10px] text-m-field';
const primaryButton =
  'h-auto min-h-12 whitespace-normal py-2 text-center w-full rounded-[10px] text-m-row';
const fieldMessage = 'text-left text-m-sub';

/**
 * Nastavení → Profil (spec §8.9): the name and an optional surname, as on the desktop's profile card, then
 * the country (the desktop card's select): it puts the person's banks first in the import and picks
 * the statements' file encoding. The country is saved as soon as it is picked (a picker sheet, as
 * the language's), and alone: a name edit never rewrites it. The main currency is not
 * here: it is a row of Nastavení next to the language (Jazyk a měna).
 */
export default function ProfileSection() {
  const { t } = useTranslation('mobile');
  const { t: tc } = useTranslation('common');
  const { t: ts, i18n } = useTranslation('settings');
  const { user } = useAuth();
  const { updateProfile } = useSettingsMutations();
  const [countryOpen, setCountryOpen] = useState(false);
  const country = user?.country ? user.country.toLowerCase() : null;
  const countryName = useMemo(
    () =>
      countryOptionsFromPacks([...RULE_PACK_COUNTRY_IDS], i18n.language).find(
        (option) => option.packId === country
      )?.name ?? null,
    [country, i18n.language]
  );
  // '' clears the country, as on the desktop
  const pickCountry = (picked: string | null) => {
    const chosen = picked === null ? '' : picked.toUpperCase();
    if (chosen !== (user?.country ?? '')) updateProfile.mutate({ country: chosen });
  };

  const form = useForm<ProfileData>({
    resolver: zodResolver(profileNameSchema),
    defaultValues: {
      name: user?.name ?? '',
      surname: user?.surname ?? '',
    },
  });

  return (
    <SectionPage title={t('settings.rows.profile')} lead={t('settings.profile.lead')}>
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit((data) =>
            updateProfile.mutate({ name: data.name, surname: data.surname ?? '' })
          )}
          aria-busy={updateProfile.isPending}
          className="space-y-4"
        >
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{tc('labels.name')}</FormLabel>
                <FormControl>
                  <Input
                    autoComplete="given-name"
                    autoCapitalize="words"
                    enterKeyHint="next"
                    className={field48}
                    {...field}
                  />
                </FormControl>
                <FormMessage className={fieldMessage} />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="surname"
            render={({ field }) => (
              <FormItem>
                <FormLabel className="flex justify-between">
                  <span>{tc('labels.surname')}</span>
                  <span className="font-500 text-ink-5">{tc('labels.optional')}</span>
                </FormLabel>
                <FormControl>
                  <Input
                    autoComplete="family-name"
                    autoCapitalize="words"
                    enterKeyHint="done"
                    className={field48}
                    {...field}
                  />
                </FormControl>
                <FormMessage className={fieldMessage} />
              </FormItem>
            )}
          />
          <Button type="submit" className={primaryButton} loading={updateProfile.isPending}>
            {tc('buttons.saveChanges')}
          </Button>
        </form>
      </Form>

      <div className="mt-6 rounded-r4 border border-line bg-paper px-3 pb-2.5 shadow-e1">
        <KeyValueRow
          label={ts('profile.country')}
          wrap
          value={countryName ?? ts('profile.countryNone')}
          onClick={() => {
            if (!updateProfile.isPending) setCountryOpen(true);
          }}
        />
        <p className="m-0 text-m-sub text-ink-4">{ts('profile.countryHint')}</p>
      </div>
      <CountryPickerSheet
        open={countryOpen}
        onOpenChange={setCountryOpen}
        value={country}
        onPick={pickCountry}
      />
    </SectionPage>
  );
}
