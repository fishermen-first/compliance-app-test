const origins = new Map([
  ['/', 'Dashboard'], ['/items', 'Compliance records'], ['/work', 'Work queue'],
  ['/tasks', 'Tasks'], ['/calendar', 'Schedule'], ['/completed', 'Completed']
]);

export function recordOrigin(value: unknown) {
  const href = typeof value === 'string' && !/[\\\x00-\x1f\x7f]/.test(value) ? value : '';
  const path = href.split(/[?#]/, 1)[0];
  const label = origins.get(path);
  return label ? { href, path, label } : { href: '/items', path: '/items', label: 'Compliance records' };
}

export function recordPage(value: unknown, pages: number) {
  const n = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : 1;
  return Number.isSafeInteger(n) ? Math.max(1, Math.min(n, pages)) : 1;
}

export function columnParam(selected: string[], defaults: string[]) {
  return selected.join(',') === defaults.join(',') ? undefined : selected.join(',');
}
