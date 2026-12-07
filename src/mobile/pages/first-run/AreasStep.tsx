import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FX_SUPPORTED_CODES, currencyName } from '@shared/currencies';
import type { BackupInspection } from '@shared/schema';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useDeviceSyncFeature } from '@/hooks/use-device-sync';
import { useFormat } from '@/lib/use-format';
import { cn } from '@/lib/utils';
import { profileNameSchema } from '@/utils/form-schemas';
import { canSwitchArea, onlyOneAreaOn, type TrackedAreas } from '@/utils/tracked-areas';
import { KeyValueRow } from '@/mobile/components/KeyValueRow';
import { SwitchRow } from '@/mobile/components/SwitchRow';
import type { FirstRunFlow } from '@/mobile/hooks/use-first-run';
import { useRestoreBackup } from '@/mobile/hooks/use-restore-backup';
import { CountryPickerSheet } from '@/mobile/sheets/CountryPickerSheet';
import { CurrencyPickerSheet } from '@/mobile/sheets/CurrencyPickerSheet';
import { RestoreBackupSheet } from '@/mobile/sheets/RestoreBackupSheet';
import { StepHead } from './StepHead';
import {
  caption,
  field48,
  fieldLabel,
  fieldMessage,
  primaryButton,
  rowCard,
  textLink,
} from './styles';

const AREAS = [
  ['accounts', 'area-accounts'],
  ['investments', 'area-investments'],
  ['realEstate', 'area-real-estate'],
  ['liabilities', 'area-liabilities'],
] as const satisfies readonly (readonly [keyof TrackedAreas, string])[];

/**
 * Co sledovat (the run's first step): the four areas, one switch row each, any can be left out but
 * never all (the last one that is on is locked, with the "at least one" note); the main currency
 * (only one with a rate source) and the banking country (rule packs, the import's bank order),
 * each a row that opens a picker sheet. On the new path the footer also offers the ways in for
 * someone moving to this phone or reinstalling: joining sync (when built in) and restoring a
 * backup, which replaces the first run. After Připojení left without sync (the declined path) the
 * profile has no name yet: it is asked above the areas, and "Pokračovat" needs it.
 */
export function AreasStep({ flow }: { flow: FirstRunFlow }) {
  const { t } = useTranslation('auth');
  const { t: tc } = useTranslation('common');
  const { t: tm } = useTranslation('mobile');
  const fmt = useFormat();
  const syncFeature = useDeviceSyncFeature();
  const { state, dispatch } = flow;
  const fieldId = useId();
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const [countryOpen, setCountryOpen] = useState(false);
  const [nameTried, setNameTried] = useState(false);
  const declined = state.path === 'declined';
  const nameParsed = profileNameSchema.safeParse({ name: flow.declinedName });
  const nameError = declined && nameTried && !nameParsed.success;

  const { pickRestore, restore, restoring } = useRestoreBackup();
  const [inspection, setInspection] = useState<BackupInspection | null>(null);
  const chooseRestore = async () => {
    const picked = await pickRestore();
    if (picked) setInspection(picked);
  };
  // `restore` has told the person what went wrong: the sheet stays open to try again or cancel;
  // on success the page reloads to the restored profile's lock screen
  const confirmRestore = () => {
    if (inspection) void restore(inspection).catch(() => undefined);
  };

  const submit = () => {
    if (declined) {
      setNameTried(true);
      if (!nameParsed.success) return;
    }
    dispatch({ type: 'areasDone' });
  };

  return (
    <div data-testid="first-run-areas">
      <StepHead title={t('onboarding.areas.title')} lead={tm('firstRun.areasLead')} />

      {declined && (
        <div className="mb-5 space-y-3" data-testid="first-run-areas-name">
          <p className={caption}>{t('onboarding.areas.nameLead')}</p>
          <div>
            <label htmlFor={`${fieldId}-name`} className={fieldLabel}>
              {t('onboarding.account.name')}
            </label>
            <Input
              id={`${fieldId}-name`}
              value={flow.declinedName}
              onChange={(event) => flow.setDeclinedName(event.target.value)}
              autoComplete="given-name"
              autoCapitalize="words"
              autoCorrect="off"
              enterKeyHint="done"
              maxLength={100}
              aria-invalid={nameError || undefined}
              aria-describedby={nameError ? `${fieldId}-name-error` : undefined}
              className={field48}
            />
            {nameError && (
              <p
                id={`${fieldId}-name-error`}
                role="alert"
                className={cn(fieldMessage, 'mx-0.5 mt-1.5 font-semibold text-loss')}
              >
                {tc('validation.nameRequired')}
              </p>
            )}
          </div>
        </div>
      )}

      <div className={cn(rowCard, 'mb-2')}>
        {AREAS.map(([area, id]) => (
          <SwitchRow
            key={area}
            id={id}
            label={t(`onboarding.areas.${area}.title`)}
            sub={t(`onboarding.areas.${area}.description`)}
            checked={state.areas[area]}
            disabled={state.areas[area] && !canSwitchArea(state.areas, area, false)}
            onCheckedChange={(on) => dispatch({ type: 'toggleArea', area, on })}
          />
        ))}
      </div>
      {onlyOneAreaOn(state.areas) && (
        <p className={cn(caption, 'mb-4')}>{t('onboarding.areas.atLeastOne')}</p>
      )}

      <div className={cn(rowCard, 'mt-4')}>
        <div className="pb-2.5">
          <KeyValueRow
            label={t('onboarding.welcome.currency')}
            value={`${flow.currency} · ${currencyName(flow.currency, fmt.locale)}`}
            onClick={() => setCurrencyOpen(true)}
            wrap
          />
          <p className={caption}>{t('onboarding.welcome.currencyHint')}</p>
        </div>
        <div className="pb-2.5">
          <KeyValueRow
            label={t('onboarding.welcome.country')}
            value={flow.countryName ?? t('onboarding.welcome.countryNone')}
            onClick={() => setCountryOpen(true)}
            wrap
          />
          <p className={caption}>{t('onboarding.welcome.countryHint')}</p>
        </div>
      </div>

      <p className={cn(caption, 'mb-4')}>
        {flow.countryName
          ? t('onboarding.areas.rulesTitle', { country: flow.countryName })
          : t('onboarding.areas.hint')}
      </p>

      <Button className={primaryButton} onClick={submit}>
        {tc('buttons.continue')}
      </Button>

      {/* The ways in for someone moving to this phone or reinstalling: joining sync (when built
          in), or the restored profile, which replaces the first run and is unlocked by its own
          password */}
      {state.path === 'new' && (
        <>
          <p className={cn(caption, 'mt-5 text-center')}>
            {syncFeature
              ? t('onboarding.welcome.otherDeviceLead')
              : t('onboarding.welcome.restoreLead')}
          </p>
          {syncFeature && (
            <button
              type="button"
              className={cn(textLink, 'mt-0')}
              disabled={restoring}
              onClick={() => dispatch({ type: 'startJoin' })}
              data-testid="first-run-join-sync"
            >
              {t('onboarding.welcome.joinSync')}
            </button>
          )}
          <button
            type="button"
            className={cn(textLink, 'mt-0')}
            disabled={restoring}
            onClick={() => void chooseRestore()}
            data-testid="first-run-restore-backup"
          >
            {t('onboarding.welcome.restoreBackup')}
          </button>
        </>
      )}

      <RestoreBackupSheet
        fresh
        inspection={inspection}
        onOpenChange={(open) => {
          if (!open) setInspection(null);
        }}
        onConfirm={confirmRestore}
        isPending={restoring}
      />
      <CurrencyPickerSheet
        open={currencyOpen}
        onOpenChange={setCurrencyOpen}
        value={flow.currency}
        onPick={flow.setCurrency}
        options={FX_SUPPORTED_CODES}
      />
      <CountryPickerSheet
        open={countryOpen}
        onOpenChange={setCountryOpen}
        value={flow.country}
        onPick={flow.setCountry}
      />
    </div>
  );
}
