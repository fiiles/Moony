import { Check } from 'lucide-react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import type { z } from 'zod';
import { useTranslation } from 'react-i18next';
import { MIN_PASSWORD_LENGTH, setupSchema } from '@shared/schema';
import { Button } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { useDeviceSyncFeature } from '@/hooks/use-device-sync';
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { PasswordInput } from '@/components/auth/PasswordInput';
import { cn } from '@/lib/utils';
import type { FirstRunFlow, SetupFormValues } from '@/mobile/hooks/use-first-run';
import { passwordStrength } from '@/utils/password-strength';
import { devicePasswordSchema } from '@/utils/form-schemas';
import { phoneCopyKey } from '@/mobile/lib/platform-copy';
import { StepHead } from './StepHead';
import { field48, fieldMessage, primaryButton, textLink } from './styles';

const EMPTY: SetupFormValues = {
  name: '',
  password: '',
  confirmPassword: '',
};

/**
 * Jméno a heslo: one name and the password that encrypts the database. "Pokračovat" prepares the
 * keys; the recovery key arrives and the flow moves to its step. Validation messages show under
 * their field, one column of 48 pt fields; three short lines say what happens to the data, and
 * "Podrobnosti" opens the phone's longer points. On the join path only this device's password is
 * asked (`JoinPasswordStep`).
 */
export function AccountStep({ flow }: { flow: FirstRunFlow }) {
  if (flow.state.path === 'join') return <JoinPasswordStep flow={flow} />;
  return <NewAccountStep flow={flow} />;
}

const POINTS = ['encryption', 'localOnly', 'marketData'] as const;

/** The three lines about privacy under the password, and the phone's own points behind a link. */
function PrivacyFacts() {
  const { t } = useTranslation('auth');
  const { t: tm } = useTranslation('mobile');
  const syncFeature = useDeviceSyncFeature();
  const fact = (children: React.ReactNode) => (
    <li className="flex items-start gap-2">
      <Check className="mt-px size-3.5 shrink-0 text-gain" aria-hidden />
      <span>{children}</span>
    </li>
  );
  return (
    <Collapsible className="rounded-r3 bg-well px-4 py-3.5 text-m-sub text-ink-2">
      <ul className="m-0 grid list-none gap-2 p-0">
        {fact(t('onboarding.account.facts.localPhone'))}
        {fact(t('onboarding.account.facts.marketData'))}
        {fact(t('onboarding.account.facts.noAccount'))}
      </ul>
      <CollapsibleTrigger asChild>
        <button
          type="button"
          className="mt-1 flex min-h-11 items-center text-m-lead font-650 text-ink underline underline-offset-[3px] [-webkit-touch-callout:none] active:text-ink-2"
        >
          {t('onboarding.account.facts.details')}
        </button>
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-2 grid gap-2 border-t border-line-soft pt-3">
          {POINTS.map((key) => (
            <p key={key} className="m-0">
              <b className="font-650 text-ink">{tm(`firstRun.points.${key}.title`)}</b>{' '}
              {tm(
                phoneCopyKey(
                  key === 'localOnly' && syncFeature
                    ? 'firstRun.points.localOnly.textSync'
                    : `firstRun.points.${key}.text`
                )
              )}
            </p>
          ))}
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

function NewAccountStep({ flow }: { flow: FirstRunFlow }) {
  const { t } = useTranslation('auth');
  const { t: tc } = useTranslation('common');
  const form = useForm<SetupFormValues>({
    resolver: zodResolver(setupSchema),
    // Back from the recovery key: what was typed is still there
    defaultValues: flow.accountDraft ?? EMPTY,
  });
  const pending = flow.pending.setup;
  const strength = passwordStrength(form.watch('password'));

  // Back to Co sledovat / První krok: what was typed comes back when the person returns here
  const goBack = () => {
    flow.setAccountDraft(form.getValues());
    flow.goBack();
  };

  return (
    <div data-testid="first-run-account">
      <StepHead
        title={t('onboarding.account.title')}
        lead={t('onboarding.account.subtitlePhone')}
      />
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit(flow.submitAccount)}
          aria-busy={pending}
          className="space-y-3"
        >
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('onboarding.account.name')}</FormLabel>
                <FormControl>
                  <Input
                    autoComplete="given-name"
                    autoCapitalize="words"
                    autoCorrect="off"
                    enterKeyHint="next"
                    maxLength={100}
                    placeholder={t('onboarding.account.namePlaceholder')}
                    className={field48}
                    readOnly={pending}
                    {...field}
                  />
                </FormControl>
                <FormMessage className={fieldMessage} />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('onboarding.account.password')}</FormLabel>
                <FormControl>
                  <PasswordInput
                    touch
                    autoComplete="new-password"
                    enterKeyHint="next"
                    className={field48}
                    readOnly={pending}
                    {...field}
                  />
                </FormControl>
                {strength && (
                  <FormDescription
                    className={cn(
                      'text-m-sub',
                      strength === 'weak' && 'text-loss',
                      strength === 'strong' && 'text-gain'
                    )}
                  >
                    {t(`onboarding.account.strength.${strength}`, { min: MIN_PASSWORD_LENGTH })}
                  </FormDescription>
                )}
                <FormMessage className={fieldMessage} />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="confirmPassword"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('onboarding.account.confirmPassword')}</FormLabel>
                <FormControl>
                  <PasswordInput
                    touch
                    autoComplete="new-password"
                    enterKeyHint="go"
                    className={field48}
                    readOnly={pending}
                    {...field}
                  />
                </FormControl>
                <FormMessage className={fieldMessage} />
              </FormItem>
            )}
          />
          <PrivacyFacts />
          <div className="pt-2">
            <Button type="submit" className={primaryButton} disabled={pending} loading={pending}>
              {tc('buttons.continue')}
            </Button>
          </div>
        </form>
      </Form>
      <button type="button" className={textLink} onClick={goBack} disabled={pending}>
        {tc('buttons.back')}
      </button>
    </div>
  );
}

type DevicePasswordValues = z.infer<typeof devicePasswordSchema>;

/**
 * The join path's account step (spec 2026-11-14 §5.2): this device's password, twice, with the
 * strength hint. Name and surname come from the synced profile; the password unlocks this
 * phone only and may differ from the other devices'. "Zpět" returns to Co sledovat and to the normal
 * path, and the typed password does not come back.
 */
function JoinPasswordStep({ flow }: { flow: FirstRunFlow }) {
  const { t } = useTranslation('auth');
  const { t: tc } = useTranslation('common');
  const form = useForm<DevicePasswordValues>({
    resolver: zodResolver(devicePasswordSchema),
    defaultValues: { password: '', confirmPassword: '' },
  });
  const pending = flow.pending.setup;
  const strength = passwordStrength(form.watch('password'));

  return (
    <div data-testid="first-run-join-account">
      <StepHead
        title={t('onboarding.joinAccount.title')}
        lead={t('onboarding.joinAccount.subtitle')}
      />
      <Form {...form}>
        <form
          onSubmit={form.handleSubmit((data) => flow.submitJoinPassword(data.password))}
          aria-busy={pending}
          className="space-y-3"
        >
          <FormField
            control={form.control}
            name="password"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('onboarding.account.password')}</FormLabel>
                <FormControl>
                  <PasswordInput
                    touch
                    autoComplete="new-password"
                    enterKeyHint="next"
                    className={field48}
                    readOnly={pending}
                    {...field}
                  />
                </FormControl>
                {strength && (
                  <FormDescription
                    className={cn(
                      'text-m-sub',
                      strength === 'weak' && 'text-loss',
                      strength === 'strong' && 'text-gain'
                    )}
                  >
                    {t(`onboarding.account.strength.${strength}`, { min: MIN_PASSWORD_LENGTH })}
                  </FormDescription>
                )}
                <FormMessage className={fieldMessage} />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="confirmPassword"
            render={({ field }) => (
              <FormItem>
                <FormLabel>{t('onboarding.account.confirmPassword')}</FormLabel>
                <FormControl>
                  <PasswordInput
                    touch
                    autoComplete="new-password"
                    enterKeyHint="go"
                    className={field48}
                    readOnly={pending}
                    {...field}
                  />
                </FormControl>
                <FormMessage className={fieldMessage} />
              </FormItem>
            )}
          />
          <div className="pt-2">
            <Button type="submit" className={primaryButton} disabled={pending} loading={pending}>
              {tc('buttons.continue')}
            </Button>
          </div>
        </form>
      </Form>
      <button type="button" className={textLink} onClick={flow.goBack} disabled={pending}>
        {tc('buttons.back')}
      </button>
    </div>
  );
}
