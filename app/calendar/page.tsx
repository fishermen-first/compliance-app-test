import { fetchAllRows } from '@/lib/fetch-all-rows';
import { AssignmentNotice } from '@/components/assignment-notice';
import { ScheduleList, ShowRows } from '@/components/schedule-list';
import { RecordLink } from '@/components/record-link';
import Link from 'next/link';
import { CustomerSidebar as AppSidebar } from '@/components/customer-sidebar';
import { StatusBadge } from '@/components/status-badge';
import { workspaceToday, daysUntil, formatDate, itemIsSnoozed, isWorkQueueItem, itemHasAnyOwnerCode, itemOwnerCodes, type ComplianceItem } from '@/lib/compliance';
import { getCompanyOwnerCodes, getCustomerContext, getCustomerItems, itemVessel } from '@/lib/customer-data';
import { accessRoleLabel, isCustomerOwnerRole } from '@/lib/roles';

type CalendarPageProps = {
  searchParams?: { owner?: string; scope?: string; kind?: string };
};

function calendarHref(params: { scope?: string; owner?: string; kind?: string }) {
  const search = new URLSearchParams();
  if (params.scope) search.set('scope', params.scope);
  if (params.owner) search.set('owner', params.owner);
  if (params.kind && params.kind !== 'everything') search.set('kind', params.kind);
  const query = search.toString();
  return query ? `/calendar?${query}` : '/calendar';
}

function relativeDate(value: string | null, today: string) {
  const days = daysUntil(value, today);
  if (days === null) return 'No date';
  if (days < 0) return `${Math.abs(days)} days ago`;
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  return `${days} days`;
}

function byDate(field: 'start_working_on' | 'expiration_date' | 'snoozed_until') {
  return (a: ComplianceItem, b: ComplianceItem) => (a[field] ?? '9999-12-31').localeCompare(b[field] ?? '9999-12-31');
}

function byNextRelevantDate(a: ComplianceItem, b: ComplianceItem) {
  const aDate = [a.start_working_on, a.expiration_date].filter(Boolean).sort()[0] ?? '9999-12-31';
  const bDate = [b.start_working_on, b.expiration_date].filter(Boolean).sort()[0] ?? '9999-12-31';
  return aDate.localeCompare(bDate);
}

function takeSection(items: ComplianceItem[], assignedIds: Set<string>, predicate: (item: ComplianceItem) => boolean, sortFn: (a: ComplianceItem, b: ComplianceItem) => number) {
  const sectionItems = items.filter((item) => !assignedIds.has(item.id) && predicate(item)).sort(sortFn);
  sectionItems.forEach((item) => assignedIds.add(item.id));
  return sectionItems;
}

function planningSections(items: ComplianceItem[], today: string) {
  const assignedIds = new Set<string>();
  const needsWorkNow = takeSection(
    items,
    assignedIds,
    (item) => isWorkQueueItem(item, today),
    byDate('expiration_date')
  );
  const deferred = takeSection(
    items,
    assignedIds,
    (item) => itemIsSnoozed(item, today) && isWorkQueueItem({ ...item, snoozed_until: null }, today),
    byDate('snoozed_until')
  );
  const startingSoon = takeSection(
    items,
    assignedIds,
    (item) => {
      const days = daysUntil(item.start_working_on, today);
      return days !== null && days > 0 && days <= 30;
    },
    byDate('start_working_on')
  );
  const expiringSoon = takeSection(
    items,
    assignedIds,
    (item) => {
      const days = daysUntil(item.expiration_date, today);
      return days !== null && days >= 0 && days <= 60;
    },
    byDate('expiration_date')
  );
  const later = takeSection(items, assignedIds, () => true, byNextRelevantDate);

  return [
    {
      id: 'now',
      title: 'Needs work now',
      description: 'Compliance records in the work queue, excluding snoozed work.',
      items: needsWorkNow,
      empty: 'No items need work right now.'
    },
    {
      id: 'starting',
      title: 'Starting in the next 30 days',
      description: 'Start-working dates that are not active yet.',
      items: startingSoon,
      empty: 'No start dates in the next 30 days.'
    },
    {
      id: 'expiring',
      title: 'Expiring in the next 60 days',
      description: 'Hard deadlines that are not already in the active work list.',
      items: expiringSoon,
      empty: 'No additional expirations in the next 60 days.'
    },
    ...(deferred.length ? [{
      id: 'deferred',
      title: 'Snoozed work',
      description: 'These records would otherwise need work now. Each returns to the queue on its snooze date.',
      items: deferred,
      empty: ''
    }] : []),
    {
      id: 'later',
      title: 'Later scheduled work',
      description: 'Open compliance items with dates farther out or still missing one of the two dates.',
      items: later,
      empty: 'No later scheduled work in this scope.'
    }
  ];
}

function PlanningRow({ item, ownerNames, today, personal }: { personal: boolean; today: string; item: ComplianceItem; ownerNames: Map<string, string> }) {
  return (
    <RecordLink className="planning-row" href={`/items/${item.id}`}>
      {!personal && <span className="planning-owner-pill">{item.owner_current ? ownerNames.get(item.owner_current) ?? item.owner_current : 'Unassigned'}</span>}
      <div className="planning-entity">
        <strong>{itemVessel(item)}</strong>
        <span>{item.agency_type ?? 'No agency'} · {item.compliance_area ?? 'Other'}</span>
      </div>
      <div className="planning-item">
        <b>{item.item_name}</b>
        {itemIsSnoozed(item, today) && <small className="planning-snooze">Snoozed until {formatDate(item.snoozed_until ?? null)}</small>}
        <p>{item.status_notes || 'No notes'}</p>
      </div>
      <div className="planning-date-cell">
        <span>Start working on</span>
        <strong>{formatDate(item.start_working_on)}</strong>
        <small>{relativeDate(item.start_working_on, today)}</small>
      </div>
      <div className="planning-date-cell">
        <span>Expiration</span>
        <strong>{formatDate(item.expiration_date)}</strong>
        <small>{relativeDate(item.expiration_date, today)}</small>
      </div>
      <StatusBadge item={item} today={today} />
    </RecordLink>
  );
}

export default async function CalendarPage({ searchParams }: CalendarPageProps) {
  const { membership, company, profile, user, supabase } = await getCustomerContext();
  const today = workspaceToday(company?.timezone || 'America/Los_Angeles');
  const [items, ownerCodes] = await Promise.all([
    getCustomerItems(membership.company_id),
    getCompanyOwnerCodes(membership.company_id)
  ]);
  const openItems = items.filter((item) => !item.awaiting_schedule && !['complete', 'discontinued'].includes(item.status));
  const ownerNames = new Map(ownerCodes.map((owner) => [owner.code, owner.display_name ?? owner.code]));
  const ownerCodeRows = Array.from(new Set([
    ...ownerCodes.map((owner) => owner.code),
    ...openItems.flatMap(itemOwnerCodes)
  ])).sort();
  const mappedOwnerCodes = ownerCodes.filter((owner) => owner.is_assigned_to_current_user).map((owner) => owner.code);
  const personal = membership.role === 'office_user';
  const canViewAllOwners = isCustomerOwnerRole(membership.role);
  const requestedOwner = searchParams?.owner && searchParams.owner !== 'all' ? searchParams.owner : null;
  const hasValidRequestedOwner = canViewAllOwners && requestedOwner ? ownerCodeRows.includes(requestedOwner) : false;
  const showAllOwners = canViewAllOwners && !hasValidRequestedOwner && (
    searchParams?.scope === 'all' || searchParams?.owner === 'all'
    || (!searchParams?.scope && !searchParams?.owner && mappedOwnerCodes.length === 0)
  );
  // Workbook codes identify records. Tasks are assigned to logins instead.
  const kind = hasValidRequestedOwner ? 'compliance'
    : searchParams?.kind === 'tasks' || searchParams?.kind === 'compliance' ? searchParams.kind : 'everything';
  const scope = showAllOwners ? 'all' : 'my';
  const tasks = kind === 'compliance' ? [] : await fetchAllRows<{ id: string; title: string; due_date: string }>((from, to) => {
    let query = supabase.from('workspace_tasks')
      .select('id, title, due_date', { count: 'exact' })
      .eq('company_id', membership.company_id)
      .eq('status', 'open').is('archived_at', null).not('due_date', 'is', null)
      .order('due_date').order('id');
    if (scope === 'my') query = query.eq('assigned_to', user.id);
    return query.range(from, to);
  });
  const selectedOwnerCodes = hasValidRequestedOwner
    ? [requestedOwner as string]
    : showAllOwners
      ? []
      : mappedOwnerCodes;
  const scopedItems = showAllOwners
    ? openItems
    : selectedOwnerCodes.length > 0
      ? openItems.filter((item) => itemHasAnyOwnerCode(item, selectedOwnerCodes))
      : [];
  const sections = planningSections(scopedItems, today);
  const needsWorkNow = sections[0]?.items ?? [];
  const startingSoon = sections[1]?.items ?? [];
  const expiringSoon = sections[2]?.items ?? [];
  const deferredCount = sections.find((section) => section.id === 'deferred')?.items.length ?? 0;
  const scopeLabel = showAllOwners
    ? 'All owners'
    : selectedOwnerCodes.length
      ? `Owner ${selectedOwnerCodes.join(', ')}`
      : 'Owner setup needed';

  return (
    <div className="app-shell">
      <AppSidebar
        companyName={company?.name ?? 'FF Compliance'}
        userRole={accessRoleLabel(membership.role)}
        userName={profile?.full_name ?? user.email}
        userEmail={user.email}
        activePath="/calendar"
      />
      <main className={`workspace list-workspace schedule-workspace${personal ? ' personal-schedule' : ''}`}>
        <header className="list-header">
          <div>
            <h1>{personal ? 'My schedule' : 'Schedule'}</h1>
            {!personal && <p>{hasValidRequestedOwner ? scopeLabel : scope === 'all' ? 'Everyone' : 'My work'}</p>}
          </div>
          <Link className="primary-action" href={showAllOwners ? '/work?owner=all' : '/work?owner=mine'}>{hasValidRequestedOwner ? 'My work queue' : 'Work queue'}</Link>
        </header>

        <nav className="schedule-kinds" aria-label="Schedule content">
          {(['everything', 'compliance', 'tasks'] as const).map(value => (
            <Link key={value} aria-current={kind === value ? 'page' : undefined}
              href={calendarHref({ scope, kind: value, owner: value === 'compliance' && hasValidRequestedOwner ? requestedOwner! : undefined })}>
              {{ everything: 'Everything', compliance: 'Compliance', tasks: 'Tasks' }[value]}
            </Link>
          ))}
        </nav>
        {!personal && <section className="panel planning-toolbar" aria-label="Planning filters">
          <div>
            <Link className={!showAllOwners && !hasValidRequestedOwner ? 'active' : ''} href={calendarHref({ scope: 'my', kind: hasValidRequestedOwner ? 'everything' : kind })}>Mine</Link>
            {canViewAllOwners ? <Link className={showAllOwners ? 'active' : ''} href={calendarHref({ scope: 'all', kind: hasValidRequestedOwner ? 'everything' : kind })}>Everyone</Link> : null}
          </div>
          {canViewAllOwners && kind !== 'tasks' ? (
            <form action="/calendar" className="schedule-owner">
              {kind === 'compliance' && <input type="hidden" name="kind" value="compliance" />}
              <label>Assigned to
                <select name="owner" key={scopeLabel} defaultValue={showAllOwners ? 'all' : hasValidRequestedOwner ? requestedOwner! : ''} required>
                  {!showAllOwners && !hasValidRequestedOwner && <option disabled value="">Mine</option>}
                  <option value="all">All owners</option>
                  {ownerCodeRows.map((owner) => <option value={owner} key={owner}>{ownerNames.get(owner) && ownerNames.get(owner) !== owner ? `${owner} · ${ownerNames.get(owner)}` : owner}</option>)}
                </select>
              </label>
              <button type="submit" className="secondary-action">Apply</button>
            </form>
          ) : null}
        </section>}

        {hasValidRequestedOwner && <p className="schedule-hint">Owner codes filter records only. Choose Mine or Everyone to include tasks.</p>}
        {kind !== 'compliance' && (
          <details className="panel scheduled-tasks" open={kind === 'tasks' || tasks.length <= 5}>
            <summary>Tasks with due dates ({tasks.length})</summary>
            {tasks.length ? tasks.map(task => (
              <Link key={task.id} href={`/tasks?view=${scope === 'all' ? 'all' : 'mine'}&status=open&task=${task.id}#task-${task.id}`}>
                <span>{task.title}</span>
                <time dateTime={task.due_date} className={task.due_date < today ? 'is-overdue' : undefined}>
                  {formatDate(task.due_date)} · {relativeDate(task.due_date, today)}
                </time>
              </Link>
            )) : <p>No open tasks with a due date. <Link href={scope === 'all' ? '/tasks?view=all' : '/tasks'}>View tasks</Link></p>}
          </details>
        )}
        {kind !== 'tasks' && (personal && !scopedItems.length ? (
          !mappedOwnerCodes.length ? <AssignmentNotice /> : (
            <div className="empty-state"><h3>No scheduled compliance records</h3><p>Assigned records will appear here once they have a schedule.</p></div>
          )
        ) : <>
        <section className="customer-summary-grid" aria-label="Compliance schedule summary">
          <article>
            <span>Needs work now</span>
            <strong><a href="#now" aria-label={`Needs work now: ${needsWorkNow.length}`}>{needsWorkNow.length}</a></strong>
            <p>In the work queue{deferredCount > 0 && <> · <a href="#deferred">{deferredCount} deferred</a></>}</p>
          </article>
          <article>
            <span>Starting soon</span>
            <strong><a href="#starting" aria-label={`Starting soon: ${startingSoon.length}`}>{startingSoon.length}</a></strong>
            <p>Start-working dates in 30 days</p>
          </article>
          <article>
            <span>Expiring soon</span>
            <strong><a href="#expiring" aria-label={`Expiring soon: ${expiringSoon.length}`}>{expiringSoon.length}</a></strong>
            <p>Additional deadlines in 60 days</p>
          </article>
        </section>

        {!personal && selectedOwnerCodes.length === 0 && !showAllOwners ? (
          <section className="owner-notice-panel setup-warning-panel">
            <strong>Owner setup needed</strong>
            <span>Your planning list will appear after a workspace owner maps your login to owner initials from the workbook.</span>
          </section>
        ) : null}

        <section className="panel list-panel">
          {scopedItems.length === 0 ? (
            <div className="empty-state"><h3>No planned items in this scope</h3><p>Adjust the owner filter or add start and expiration dates to build the planning list.</p></div>
          ) : null}

          <ScheduleList key={calendarHref(searchParams ?? {})} count={scopedItems.length}>
            {sections.map((section) => (
              <details className="planning-section" open={section.id === 'now'} id={section.id} key={section.title}>
                <summary className="planning-section-heading">
                  <h3>{section.title}</h3>
                  <strong>{section.items.length}</strong>
                </summary>
                <p className="section-hint">{section.description}</p>
                {section.items.length > 0 ? (
                  <div className="planning-table">
                    <div className="planning-table-head" aria-hidden="true">
                      {!personal && <span>Assigned to</span>}
                      <span>Vessel / company</span>
                      <span>Item and notes</span>
                      <span>Start working on</span>
                      <span>Expiration</span>
                      <span>Status</span>
                    </div>
                    {section.items.map((item) => <PlanningRow personal={personal} today={today} item={item} ownerNames={ownerNames} key={item.id} />)}
                  </div>
                ) : (
                  <p className="planning-empty">{section.empty}</p>
                )}
                <ShowRows count={section.items.length} />
              </details>
            ))}
          </ScheduleList>
        </section>
        </>)}
      </main>
    </div>
  );
}
