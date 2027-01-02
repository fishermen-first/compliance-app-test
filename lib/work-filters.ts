import { type ComplianceItem, itemIsSnoozed, isWorkQueueItem, matchesComplianceStatus } from '@/lib/compliance';

export type WorkFilters = { owner: string; view: string; q: string; status: string; vessel?: string; size?: string };

export function workFilterHref(current: WorkFilters, updates: Partial<WorkFilters> & { page?: string } = {}) {
  const next = { ...current, ...updates };
  const params = new URLSearchParams({ owner: next.owner });
  if (next.view !== 'active') params.set('view', next.view);
  if (next.q) params.set('q', next.q);
  if (next.status) params.set('status', next.status);
  if (next.vessel) params.set('vessel', next.vessel);
  if (next.size) params.set('size', next.size);
  if (updates.page) params.set('page', updates.page);
  return `/work?${params}`;
}

export function matchesWorkView(item: ComplianceItem, view: string, status: string, today: string) {
  const inView = view === 'archived' ? Boolean(item.archived_at)
    : view === 'snoozed' ? itemIsSnoozed(item, today)
    : view === 'awaiting' ? !item.archived_at && Boolean(item.awaiting_schedule)
    : isWorkQueueItem(item, today);
  return inView && matchesComplianceStatus(item, status, today);
}
