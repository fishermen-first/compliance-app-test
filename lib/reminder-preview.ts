export function defaultReminderDates(start: string, expiration: string) {
  const dates = new Map<string, string>();
  if (start) dates.set(start, 'Start working');
  if (expiration) {
    const lead = new Date(expiration + 'T00:00:00Z');
    lead.setUTCDate(lead.getUTCDate() - 14);
    const iso = lead.toISOString().slice(0, 10);
    dates.set(iso, dates.has(iso) ? 'Start working and 14 days before expiration' : '14 days before expiration');
  }
  return [...dates].sort(([a], [b]) => a.localeCompare(b));
}
