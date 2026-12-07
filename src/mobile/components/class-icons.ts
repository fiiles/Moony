import { Bitcoin, FileText, Gem, House, Landmark, TrendingUp, type LucideIcon } from 'lucide-react';
import type { WealthClass } from '@/mobile/lib/wealth-rows';

/**
 * The icon of each asset class: Majetek's cards and Projekce's rows (whose classes name theirs by
 * the same keys through `ProjectionClass.field`).
 */
export const CLASS_ICON: Record<WealthClass, LucideIcon> = {
  investments: TrendingUp,
  crypto: Bitcoin,
  bonds: FileText,
  otherAssets: Gem,
  realEstate: House,
  savings: Landmark,
};
