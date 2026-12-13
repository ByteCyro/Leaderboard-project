const indiaOffset = 330 * 60_000;

export function campaignWindow(startDate) {
  if (typeof startDate !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(startDate)) return null;
  const begins = Date.parse(startDate + 'T00:00:00+05:30');
  if (!Number.isFinite(begins)) return null;
  const date = new Date(begins + indiaOffset);
  if (date.toISOString().slice(0, 10) !== startDate) return null;
  const year = date.getUTCFullYear();
  const month = date.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month + 2, 0)).getUTCDate();
  const ends = Date.UTC(year, month + 1, Math.min(date.getUTCDate(), lastDay)) - indiaOffset;
  return { startDate, begins, ends };
}
