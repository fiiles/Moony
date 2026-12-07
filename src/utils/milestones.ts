import type { TFunction } from 'i18next';
import type { Milestone, MilestoneKind } from '@shared/schema';

const DAY = 86_400;

/** Undated data upkeep: folded into one line under the agenda, never in the top bar. */
export const UPKEEP_KINDS: readonly MilestoneKind[] = [
  'backup_stale',
  'balances_stale',
  'valuation_stale',
  'loan_balance_check',
  'loan_fixation_expired',
  'sync_stalled',
];

/** Dates the user can miss: the only kinds the top bar shows. */
export const DEADLINE_KINDS: readonly MilestoneKind[] = [
  'insurance_anniversary',
  'insurance_end',
  'loan_fixation_end',
  'bond_maturity',
  'account_termination',
  'savings_rate_end',
];

export type MilestoneGroupId =
  | 'insuranceDates'
  | 'insurancePayments'
  | 'loans'
  | 'bonds'
  | 'accounts'
  | 'targets'
  | 'backup'
  | 'balances'
  | 'valuations'
  | 'loanChecks'
  | 'sync';

/** "Nepřipomínat …" and the settings switches mute whole groups of kinds. */
const GROUP_OF: Record<MilestoneKind, MilestoneGroupId> = {
  insurance_anniversary: 'insuranceDates',
  insurance_end: 'insuranceDates',
  insurance_payment: 'insurancePayments',
  loan_fixation_end: 'loans',
  loan_payoff: 'loans',
  bond_maturity: 'bonds',
  bond_coupon: 'bonds',
  account_termination: 'accounts',
  savings_rate_end: 'accounts',
  watch_target: 'targets',
  stock_split: 'targets',
  backup_stale: 'backup',
  balances_stale: 'balances',
  valuation_stale: 'valuations',
  loan_balance_check: 'loanChecks',
  loan_fixation_expired: 'loanChecks',
  sync_stalled: 'sync',
};

/** Groups in settings order. */
export const MILESTONE_GROUP_IDS: readonly MilestoneGroupId[] = [
  'insuranceDates',
  'insurancePayments',
  'loans',
  'bonds',
  'accounts',
  'targets',
  'backup',
  'balances',
  'valuations',
  'loanChecks',
  'sync',
];

/** The reminder groups Settings lists: `sync` only while the sync feature is on. */
export function visibleMilestoneGroups(syncFeature: boolean): MilestoneGroupId[] {
  return MILESTONE_GROUP_IDS.filter((group) => syncFeature || group !== 'sync');
}

export function groupOf(kind: MilestoneKind): MilestoneGroupId {
  return GROUP_OF[kind];
}

export function kindsOf(group: MilestoneGroupId): MilestoneKind[] {
  return (Object.keys(GROUP_OF) as MilestoneKind[]).filter((kind) => GROUP_OF[kind] === group);
}

export function isUpkeep(m: Milestone): boolean {
  return UPKEEP_KINDS.includes(m.kind);
}

/** A deadline that can still be met (an anniversary past its notice deadline is information). */
export function isDeadline(m: Milestone): boolean {
  return DEADLINE_KINDS.includes(m.kind) && m.tone === 'action';
}

/**
 * The day an agenda row shows: the notice deadline while it can be met, otherwise the
 * event; a crossed target and a stock split notice are today.
 */
export function agendaDay(m: Milestone, today: number): number {
  if (m.kind === 'watch_target' || m.kind === 'stock_split') return today;
  if (m.actionDay !== null && m.tone === 'action') return m.actionDay;
  return m.dueDay ?? today;
}

/**
 * Information with nothing to do: shown only inside its reminder window (`now`), so the
 * agenda does not nag about a payment or a coupon months ahead.
 */
export const INFO_KINDS: readonly MilestoneKind[] = [
  'insurance_payment',
  'bond_coupon',
  'loan_payoff',
  'stock_split',
];

/**
 * Agenda (sorted by its day; ties keep the backend order) and data upkeep. Information kinds
 * outside their reminder window (`soon`) are left out.
 */
export function splitMilestones(
  list: readonly Milestone[],
  today: number
): { agenda: Milestone[]; upkeep: Milestone[] } {
  const agenda = list.filter(
    (m) => !isUpkeep(m) && !(INFO_KINDS.includes(m.kind) && m.stage === 'soon')
  );
  const upkeep = list.filter(isUpkeep);
  agenda.sort((a, b) => agendaDay(a, today) - agendaDay(b, today));
  return { agenda, upkeep };
}

/**
 * Without "Účty a cashflow" the stale-balance reminder ("Zapsat zůstatky") has nothing to ask
 * for; the other reminders are about assets and loans and stay.
 */
export function withoutBalanceUpkeep(list: readonly Milestone[], accountsOn: boolean): Milestone[] {
  return accountsOn ? [...list] : list.filter((m) => m.kind !== 'balances_stale');
}

/**
 * Whether "Připomenout za týden" makes sense: upkeep always (a month); anything else only when
 * its agenda day is more than a week away, otherwise the snooze would reach past it.
 */
export function canRemindLater(m: Milestone, today: number): boolean {
  return isUpkeep(m) || daysBetween(today, agendaDay(m, today)) > 7;
}

/** A deadline at most 7 days away: the only rows with a dark date chip. */
export function isUrgent(m: Milestone, today: number): boolean {
  return isDeadline(m) && daysBetween(today, agendaDay(m, today)) <= 7;
}

/** Deadlines from today up to `withinDays` ahead, nearest first (the top bar). */
export function upcomingDeadlines(
  list: readonly Milestone[],
  today: number,
  withinDays = 14
): Milestone[] {
  return list
    .filter((m) => {
      if (!isDeadline(m)) return false;
      const days = daysBetween(today, agendaDay(m, today));
      return days >= 0 && days <= withinDays;
    })
    .sort((a, b) => agendaDay(a, today) - agendaDay(b, today));
}

/** Two columns filled top to bottom, the first one first. */
export function columns<T>(items: readonly T[]): [T[], T[]] {
  const half = Math.ceil(items.length / 2);
  return [items.slice(0, half), items.slice(half)];
}

/** The page a milestone row leads to. */
export function milestoneHref(m: Milestone): string {
  const id = encodeURIComponent(m.sourceId ?? '');
  switch (m.kind) {
    case 'insurance_anniversary':
    case 'insurance_end':
    case 'insurance_payment':
      return `/insurance/${id}`;
    case 'loan_fixation_end':
    case 'loan_fixation_expired':
    case 'loan_payoff':
    case 'loan_balance_check':
      return `/loans/${id}`;
    case 'bond_maturity':
    case 'bond_coupon':
      return '/bonds';
    case 'account_termination':
    case 'savings_rate_end':
      return `/bank-accounts/${id}`;
    case 'balances_stale':
      return '/bank-accounts';
    case 'valuation_stale':
      return `/real-estate/${id}`;
    case 'backup_stale':
      return '/settings/data';
    case 'watch_target':
      return `/stock-monitor/${id}`;
    case 'stock_split':
      return `/stocks/${id}`;
    case 'sync_stalled':
      return '/settings/sync';
  }
}

/** Whole UTC days from `from` to `to` (unix seconds); negative when `to` is earlier. */
export function daysBetween(from: number, to: number): number {
  return Math.floor(to / DAY) - Math.floor(from / DAY);
}

export type RelativeKey = 'today' | 'tomorrow' | 'inDays' | 'inMonths' | 'daysAgo' | 'monthsAgo';

/** "dnes", "zítra", "za 38 dní", "za 5 měsíců", "před 41 dny", "před 13 měsíci". */
export function relativeLabel(days: number): { key: RelativeKey; count: number } {
  if (days === 0) return { key: 'today', count: 0 };
  if (days === 1) return { key: 'tomorrow', count: 1 };
  if (days < 0) {
    const ago = -days;
    return ago <= 60
      ? { key: 'daysAgo', count: ago }
      : { key: 'monthsAgo', count: Math.round(ago / 30) };
  }
  return days <= 60
    ? { key: 'inDays', count: days }
    : { key: 'inMonths', count: Math.round(days / 30) };
}

/** "Byt 3+kk Vinohrady přecenit": one item of the folded upkeep line. */
export function upkeepShort(m: Milestone, t: TFunction<'milestones'>): string {
  if (m.kind === 'balances_stale') return t('short.balances_stale', { count: m.count ?? 0 });
  return t(`short.${m.kind}`, { title: m.title });
}
