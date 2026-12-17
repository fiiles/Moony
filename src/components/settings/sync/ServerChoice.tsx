import { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Check } from 'lucide-react';
import type { ServerChoiceState } from '@/hooks/use-server-choice';
import { hostOf, type HostedMode, type ServerKind } from '@/utils/sync-setup';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { ChoiceCard } from '@/components/ui/choice-card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RadioGroup } from '@/components/ui/radio-group';
import { VoucherField } from '@/components/settings/sync/VoucherField';

/** The plain-http warning and the acknowledgement that must be ticked before going on. */
export function InsecureNotice({
  id,
  acknowledged,
  onChange,
  body,
}: {
  id: string;
  acknowledged: boolean;
  onChange: (value: boolean) => void;
  /** Replaces the setup wording (a join names the server it is about to use). */
  body?: string;
}) {
  const { t } = useTranslation('deviceSync');
  return (
    <Alert className="mt-2.5 text-caption">
      <AlertTriangle />
      <AlertTitle>{t('setup.server.insecureTitle')}</AlertTitle>
      <AlertDescription>
        {body ?? t('setup.server.insecureBody')}
        <div className="mt-2.5 flex items-center gap-2">
          <Checkbox
            id={`${id}-ack`}
            checked={acknowledged}
            onCheckedChange={(checked) => onChange(checked === true)}
          />
          <Label htmlFor={`${id}-ack`} className="text-caption font-650 text-ink">
            {t('setup.server.insecureAck')}
          </Label>
        </div>
      </AlertDescription>
    </Alert>
  );
}

/**
 * One line under the server field: the problem, what the server answered, "Looking for the
 * server…", or the hint of what the field takes.
 */
export function ServerStatus({ state, id }: { state: ServerChoiceState; id: string }) {
  const { t } = useTranslation('deviceSync');
  const { check, checking, problem } = state;
  if (problem) {
    return (
      <p id={id} className="m-0 text-micro font-500 text-loss" role="alert">
        {problem}
      </p>
    );
  }
  if (check) {
    return (
      <p id={id} className="m-0 flex items-center gap-1 text-micro font-500 text-ink-2">
        <Check className="size-3 text-ink-3" aria-hidden />
        {check.hosted
          ? t('setup.server.hostedFound')
          : t('setup.server.found', { version: check.version })}
      </p>
    );
  }
  if (checking) {
    return (
      <p id={id} className="m-0 text-micro font-500 text-ink-3">
        {t('setup.server.checking')}
      </p>
    );
  }
  return (
    <p id={id} className="m-0 text-micro font-500 text-ink-4">
      {state.accepts === 'addressOrCode' ? t('join.serverHint') : t('setup.server.codeHint')}
    </p>
  );
}

/**
 * The server a Recovery Kit QR names, which the person did not type: its host, what it answered
 * and, for plain http, the warning to acknowledge before the join sends anything to it.
 */
export function ServerCheckNotice({ state, id }: { state: ServerChoiceState; id: string }) {
  const { t } = useTranslation('deviceSync');
  const { check, problem } = state;
  return (
    <div className="grid gap-1.5">
      <p className="m-0 text-caption font-650 text-ink">
        {t('join.kitServer', { host: hostOf(state.input) })}
      </p>
      <ServerStatus state={state} id={`${id}-status`} />
      {check?.insecure && !problem && (
        <InsecureNotice
          id={id}
          acknowledged={state.acknowledged}
          onChange={state.setAcknowledged}
        />
      )}
    </div>
  );
}

/** The connection-code field with what the server answered and, for plain http, the warning. */
function CodeField({ state, id }: { state: ServerChoiceState; id: string }) {
  const { t } = useTranslation('deviceSync');
  const fieldId = `${id}-code`;
  const hintId = `${fieldId}-hint`;
  // Joining takes an address or a code, with its own label and hint
  const own = state.accepts === 'addressOrCode';
  return (
    <>
      <div className="mt-3.5 grid gap-1.5">
        <Label htmlFor={fieldId}>{own ? t('join.serverLabel') : t('setup.server.codeLabel')}</Label>
        <Input
          id={fieldId}
          className="font-mono"
          value={state.input}
          onChange={(event) => state.setInput(event.target.value)}
          aria-invalid={state.problem ? true : undefined}
          aria-describedby={hintId}
          autoCapitalize="off"
          autoCorrect="off"
          autoComplete="off"
          spellCheck={false}
        />
        <ServerStatus state={state} id={hintId} />
      </div>
      {state.check?.insecure && !state.problem && (
        <InsecureNotice
          id={id}
          acknowledged={state.acknowledged}
          onChange={state.setAcknowledged}
        />
      )}
    </>
  );
}

/** The Moony cloud card when it can be chosen (the hosted flag is on). */
export interface CloudChoice {
  kind: ServerKind;
  onKind: (kind: ServerKind) => void;
  mode: HostedMode;
  onMode: (mode: HostedMode) => void;
  voucher: string;
  onVoucher: (voucher: string) => void;
  /** The id of the paragraph showing a refusal, while there is one (ties it to the voucher field). */
  errorId?: string;
  /** Buying is offered: the card leads to the plan step, and the other ways offer it back. */
  payments: boolean;
}

interface ServerChoiceProps {
  state: ServerChoiceState;
  /** Prefix of the element ids; unique on the page. */
  id: string;
  /** Whether a Moony cloud card is shown above the own server. */
  showCloud: boolean;
  /** With it the Moony cloud card can be chosen; without it, it is the disabled "coming soon" card. */
  cloud?: CloudChoice;
}

/**
 * Where the data syncs (design §5): Moony cloud (a voucher, or its connection code) when it can be
 * chosen, else the disabled "coming soon" card; and the person's own server with the connection
 * code field. Either code field takes either kind of code: the backend decides by the server's
 * answer and its address.
 */
export function ServerChoice({ state, id, showCloud, cloud }: ServerChoiceProps) {
  const { t } = useTranslation('deviceSync');
  const kind: ServerKind = cloud?.kind ?? 'own';
  // Swapping the voucher and code fields unmounts the button that was pressed: focus follows to
  // the field that appeared (not on the first render, which would steal focus on opening)
  const mode = cloud?.mode;
  const previousMode = useRef(mode);
  useEffect(() => {
    if (mode === previousMode.current) return;
    previousMode.current = mode;
    if (mode === 'buy') return;
    document.getElementById(mode === 'voucher' ? `${id}-voucher` : `${id}-cloud-code`)?.focus();
  }, [mode, id]);
  return (
    <div className="grid gap-2.5">
      <p className="m-0 text-micro font-500 text-ink-3">{t('setup.server.encrypted')}</p>
      <RadioGroup
        value={kind}
        aria-label={t('setup.server.title')}
        className="gap-2.5"
        onValueChange={(value) => cloud?.onKind(value === 'cloud' ? 'cloud' : 'own')}
      >
        {showCloud && !cloud && (
          <ChoiceCard
            value="cloud"
            id={`${id}-cloud`}
            disabled
            title={t('setup.server.cloud')}
            badge={<Badge>{t('setup.server.soon')}</Badge>}
            description={t('setup.server.cloudHint')}
          />
        )}
        {showCloud && cloud && (
          <ChoiceCard
            value="cloud"
            id={`${id}-cloud`}
            selected={kind === 'cloud'}
            title={t('setup.server.cloud')}
            description={t('setup.server.cloudHint')}
          >
            {kind === 'cloud' &&
              (cloud.mode === 'buy' ? (
                <div className="mt-3.5 flex flex-wrap gap-1.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => cloud.onMode('voucher')}
                  >
                    {t('setup.server.haveVoucher')}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => cloud.onMode('code')}
                  >
                    {t('setup.server.haveCode')}
                  </Button>
                </div>
              ) : cloud.mode === 'voucher' ? (
                <div className="mt-3.5">
                  <VoucherField
                    id={`${id}-voucher`}
                    value={cloud.voucher}
                    onChange={cloud.onVoucher}
                    errorId={cloud.errorId}
                    after={
                      <div className="flex flex-wrap gap-1.5">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="justify-self-start"
                          onClick={() => cloud.onMode('code')}
                        >
                          {t('setup.server.haveCode')}
                        </Button>
                        {cloud.payments && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            onClick={() => cloud.onMode('buy')}
                          >
                            {t('setup.server.choosePlan')}
                          </Button>
                        )}
                      </div>
                    }
                  />
                </div>
              ) : (
                <>
                  <CodeField state={state} id={`${id}-cloud`} />
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      onClick={() => cloud.onMode('voucher')}
                    >
                      {t('setup.server.haveVoucher')}
                    </Button>
                    {cloud.payments && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => cloud.onMode('buy')}
                      >
                        {t('setup.server.choosePlan')}
                      </Button>
                    )}
                  </div>
                </>
              ))}
          </ChoiceCard>
        )}
        <ChoiceCard
          value="own"
          id={`${id}-own`}
          selected={kind === 'own'}
          title={t('setup.server.own')}
        >
          {kind === 'own' && <CodeField state={state} id={id} />}
        </ChoiceCard>
      </RadioGroup>
    </div>
  );
}
