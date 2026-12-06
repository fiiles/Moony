/** The desktop Cashflow on one month (`?month=YYYY-MM`), e.g. the import's "kam šly peníze". */
export function cashflowMonthPath(day: number): string {
  const date = new Date(day * 1000);
  const month = `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}`;
  return `/reports/cashflow?month=${month}`;
}

/** UTC midnight of the first day of `?month=YYYY-MM`; null when absent or unreadable. */
export function monthFromSearch(search: string): number | null {
  const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(new URLSearchParams(search).get('month') ?? '');
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, 1) / 1000 : null;
}
