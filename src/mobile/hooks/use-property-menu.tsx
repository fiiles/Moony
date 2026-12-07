import { useTranslation } from 'react-i18next';
import { ArrowUp } from 'lucide-react';
import type { RealEstate } from '@shared/schema';
import type { EntityRowMenu } from '@/mobile/components/EntityRow';
import { RowMenuItem } from '@/mobile/components/RowMenu';
import { useOpenWithIntent } from '@/mobile/hooks/use-row-intent';
import { propertyPath } from '@/mobile/shell/routes';

/**
 * The long-press menu of a property (README §13, Gestures): its revaluation, opened on the
 * property. One definition for the Nemovitosti row and the Majetek card that opens the one
 * property directly.
 */
export function usePropertyMenu(): (property: Pick<RealEstate, 'id' | 'name'>) => EntityRowMenu {
  const { t } = useTranslation('mobile');
  const { t: tc } = useTranslation('common');
  const openWith = useOpenWithIntent();
  return (property) => ({
    label: tc('mobile:labelValue', { label: tc('labels.actions'), value: property.name }),
    children: (
      <RowMenuItem onSelect={() => openWith(propertyPath(property.id), 'revalue')}>
        <ArrowUp strokeWidth={1.75} aria-hidden />
        {t('realEstate:actions.revalue')}
      </RowMenuItem>
    ),
  });
}
