import type { SpaceTaker } from '@shared/schema';
import { policyPath, propertyPath } from '@/mobile/shell/routes';

/** The phone page where a "Co zabírá místo" item is deleted as usual: its property or its policy. */
export function phoneTakerPath(taker: SpaceTaker): string {
  const owner = encodeURIComponent(taker.ownerId);
  return taker.kind === 'insuranceDocument' ? policyPath(owner) : propertyPath(owner);
}
