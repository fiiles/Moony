import type { TransactionCategory } from '@shared/schema';
import { EntityRow } from '@/mobile/components/EntityRow';
import { CategoryChip } from './CategoryChip';

interface CategoryRowProps {
  /** The translated name ("Výplata", "Nezařazeno"). */
  title: string;
  /** The category's icon and hue; `null` for the uncategorized group. */
  category: TransactionCategory | null;
  /** The row's amount, already worded in the report currency (signed for transfers). */
  value: string;
  /** The category's transactions in the period; none while the previous period is still shown. */
  href: string | undefined;
}

/**
 * An income or transfer category of the Cashflow report as a one-line entity row (spec §8.7 items
 * 4–5, README §13; audit 2026-12-09, step 1): the category chip, the name and the amount. A tap
 * opens the transactions, whose page counts them. The expense rows, with their limits, are
 * `ExpenseCategoryRow`.
 */
export function CategoryRow({ title, category, value, href }: CategoryRowProps) {
  return (
    <EntityRow
      chip={<CategoryChip category={category} />}
      title={title}
      value={value}
      href={href}
    />
  );
}
