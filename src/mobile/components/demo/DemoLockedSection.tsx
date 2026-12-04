import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/button';
import { DEMO_OUTLINE } from '@/components/common/DemoMark';
import { useAuth } from '@/hooks/use-auth';
import { cn } from '@/lib/utils';
import { SectionPage } from '@/mobile/components/SectionPage';
import type { SettingsSection } from '@/mobile/shell/routes';

/** Per locked section: the row title it shares with Nastavení and the sentence that explains it. */
const COPY: Record<
  string,
  { ns: 'mobile' | 'deviceSync'; title: string; sentence: string } | undefined
> = {
  security: {
    ns: 'mobile',
    title: 'settings.rows.security',
    sentence: 'demo.locked.securityPhone',
  },
  sync: { ns: 'deviceSync', title: 'phone.title', sentence: 'demo.locked.sync' },
  backup: { ns: 'mobile', title: 'settings.rows.backup', sentence: 'demo.locked.data' },
  notifications: {
    ns: 'mobile',
    title: 'settings.rows.notifications',
    sentence: 'demo.locked.notifications',
  },
};

/**
 * A Settings page that needs a real profile (spec 2026-12-04 §4), shown in the demo instead of the
 * page itself: what the page is, why the sample has none, and the way to a profile of one's own.
 * Also what a deep link or a notification target lands on.
 */
export function DemoLockedSection({ section }: { section: SettingsSection }) {
  const { t } = useTranslation('mobile');
  const { t: tsync } = useTranslation('deviceSync');
  const { t: ts } = useTranslation('settings');
  const { t: tc } = useTranslation('common');
  const { closeDemoMutation } = useAuth();
  const copy = COPY[section];
  const title = copy ? (copy.ns === 'mobile' ? t(copy.title) : tsync(copy.title)) : '';
  const pending = closeDemoMutation.isPending;
  return (
    <SectionPage title={title}>
      <section
        data-testid="mobile-demo-locked"
        className={cn('mb-3.5 rounded-[15px] px-4 py-5 text-center', DEMO_OUTLINE)}
      >
        <h2 className="m-0 text-m-row font-600 text-ink">
          {ts('demo.locked.title', { section: title })}
        </h2>
        {copy && <p className="m-0 mt-2 text-m-sub text-ink-3">{ts(copy.sentence)}</p>}
        <Button
          disabled={pending}
          loading={pending}
          className="mt-4 h-auto min-h-12 w-full whitespace-normal rounded-[10px] py-3 text-m-row"
          onClick={() => closeDemoMutation.mutate('ownProfile')}
        >
          {tc('demo.createProfile')}
        </Button>
      </section>
    </SectionPage>
  );
}
