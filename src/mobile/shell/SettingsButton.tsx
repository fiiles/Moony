import { useTranslation } from 'react-i18next';
import { Settings } from 'lucide-react';
import { Link } from 'wouter';
import { backState } from '@/mobile/lib/back-label';
import { routes } from './routes';

/**
 * Nastavení from a tab root: the cog, drawn as the nav bar's icon buttons are (`NavIconButton`),
 * always the last button of the trailing slot (after `+` and `···`). The push names the tab it
 * leaves (`from`), so Nastavení's back button says where back returns to.
 */
export function SettingsButton({ from }: { from: string }) {
  const { t: tc } = useTranslation('common');
  return (
    <Link
      href={routes.settings}
      state={backState(from)}
      aria-label={tc('nav.settings')}
      className="inline-flex size-11 flex-none items-center justify-center rounded-[12px] text-ink [-webkit-touch-callout:none] active:bg-well-2 [&_svg]:size-6"
    >
      <Settings strokeWidth={1.75} aria-hidden />
    </Link>
  );
}
