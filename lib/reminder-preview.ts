export const platformDefaults = { on_start: true, lead_days: [14], daily_summary: false, weekly_overdue: false };

export function defaultReminderDates(start: string, expiration: string, defaults = platformDefaults) {
  const dates = new Map<string, string>();
  if (start && defaults.on_start) dates.set(start, 'Start working');
  if (expiration) for (const days of defaults.lead_days) {
    const lead = new Date(expiration + 'T00:00:00Z');
    lead.setUTCDate(lead.getUTCDate() - days);
    const iso = lead.toISOString().slice(0, 10);
    const label = days ? `${days} day${days === 1 ? '' : 's'} before expiration` : 'Expiration day';
    dates.set(iso, dates.has(iso) ? 'Start working and ' + label : label);
  }
  return [...dates].sort(([a], [b]) => a.localeCompare(b));
}
