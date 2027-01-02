import { QueueUpdate } from '@/components/queue-update';
import { Fragment } from 'react';
import { AssignmentNotice } from '@/components/assignment-notice';
import { AddTask } from '@/components/add-task';
import { SaveForm } from '@/components/save-form';
import { RecordLink } from '@/components/record-link';
import Link from 'next/link';
import { ItemQueueControls } from '@/components/item-queue-controls';
import { Info, Bell, CalendarDays, Check, ChevronRight, Circle, ClipboardCheck, Clock3, Link2, ListTodo, ShieldAlert, UserRound } from 'lucide-react';
import { setWorkspaceTaskCompletion } from '@/app/actions/tasks';
import { daysUntil, displayState, workflowLabel, itemIsOverdue, itemIsSnoozed, matchesSearch, workspaceToday, shortDate, type ComplianceItem } from '@/lib/compliance';
import { itemVessel } from '@/lib/customer-data';
import { taskReminderIsDue } from '@/lib/task-reminders';
import { summarizeAttention } from '@/lib/attention';
import { complianceStatusFilterOptions, normalizeComplianceStatus } from '@/lib/compliance';
import { matchesWorkView, workFilterHref, type WorkFilters } from '@/lib/work-filters';

export type DashboardTask = {
  id: string;
  title: string;
  details: string | null;
  assigned_to: string;
  status: 'open' | 'completed';
  priority: 'low' | 'normal' | 'high';
  due_date: string | null;
  completed_at: string | null;
  archived_at: string | null;
  created_at: string;
  compliance_item_id: string | null;
  reminder_at: string | null;
  reminder_dismissed_at: string | null;
  compliance_items: { id: string; item_name: string } | null;
};

export type DashboardMember = { user_id: string; full_name: string | null; email: string | null };

function personLabel(person: DashboardMember | undefined) {
  return person?.full_name ?? person?.email ?? 'Workspace user';
}

function dateMeta(value: string | null, prefix: string, today: string) {
  const days = daysUntil(value, today);
  if (days === null) return prefix === 'Expires' ? 'No expiration date' : 'No due date';
  if (days < 0) return `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} overdue`;
  if (days === 0) return `${prefix} today`;
  if (days === 1) return `${prefix} tomorrow`;
  return `${prefix} ${shortDate(value)}`;
}

function expirationMeta(item: ComplianceItem, today: string) {
  if (!item.archived_at) return dateMeta(item.expiration_date, 'Expires', today);
  return item.expiration_date ? 'Expiration ' + shortDate(item.expiration_date) : 'No expiration date';
}

type QueueEntry = { kind: 'task'; task: DashboardTask } | { kind: 'compliance'; item: ComplianceItem };

function compareDeadlines(a: QueueEntry, b: QueueEntry) {
  const left = (a.kind === 'task' ? a.task.due_date : a.item.expiration_date) ?? null;
  const right = (b.kind === 'task' ? b.task.due_date : b.item.expiration_date) ?? null;
  if (left !== right) {
    if (!left) return 1;
    if (!right) return -1;
    return left.localeCompare(right);
  }
  const high = (entry: QueueEntry) => Number(entry.kind === 'task' && entry.task.priority === 'high');
  const key = (entry: QueueEntry) => entry.kind === 'task' ? 'task-' + entry.task.id : 'record-' + entry.item.id;
  return high(b) - high(a) || key(a).localeCompare(key(b));
}

export function CombinedDashboard({
  currentUserId,
  complianceItems,
  tasks,
  members,
  ownerNames,
  canViewEveryone,
  showEveryone,
  timeZone,
  missingAssignments = false,
  manageableItemIds = [],
  reminderDates = {},
  fullQueue = false,
  queueView = 'active',
  query = '',
  statusFilter = '',
  vessel = '',
  size = '',
  page = 1
}: {
  currentUserId: string;
  complianceItems: ComplianceItem[];
  tasks: DashboardTask[];
  members: DashboardMember[];
  ownerNames: Record<string, string>;
  canViewEveryone: boolean;
  showEveryone: boolean;
  timeZone: string;
  missingAssignments?: boolean;
  manageableItemIds?: string[];
  reminderDates?: Record<string, string | null>;
  fullQueue?: boolean;
  queueView?: string;
  query?: string;
  statusFilter?: string;
  vessel?: string;
  size?: string;
  page?: number;
}) {
  const today = workspaceToday(timeZone);
  const status = normalizeComplianceStatus(statusFilter);
  const canManage = new Set(manageableItemIds);
  function workHref(updates: Partial<WorkFilters> & { page?: string } = {}) {
    return workFilterHref({ owner: showEveryone ? 'all' : 'mine', view: queueView, q: query, status, vessel, size }, updates);
  }
  const { openTasks, complianceWork, deadlines, total, deferredCardCount, additionalWorkCount } = summarizeAttention(complianceItems, tasks, today);
  const scope = showEveryone ? 'all' : 'mine';
  const personal = !canViewEveryone;
  const queueTabs = [
    ['active', personal ? 'Active' : 'Active work'],
    ['snoozed', 'Snoozed'],
    ['awaiting', personal ? 'Awaiting dates' : 'Awaiting schedule']
  ];
  const tasksHref = `/tasks?view=${scope}&status=open`;
  const taskHref = (id: string) => `${tasksHref}&task=${id}#task-${id}`;
  const overdueTasks = openTasks.filter((task) => (daysUntil(task.due_date, today) ?? 0) < 0);
  const dueReminders = openTasks.filter((task) => task.assigned_to === currentUserId && taskReminderIsDue(task));
  const membersById = new Map(members.map((member) => [member.user_id, member]));
  const attentionItems = [
    ...(queueView === 'active' && !status && !vessel ? openTasks : []).filter((task) => matchesSearch(query, [task.title, task.details])).map((task) => ({ kind: 'task' as const, task })),
    ...complianceItems.filter(item => (!vessel || itemVessel(item) === vessel) && matchesWorkView(item, queueView, status, today)).filter((item) => matchesSearch(query, [item.item_name, itemVessel(item), item.item_number])).map((item) => ({ kind: 'compliance' as const, item }))
  ].sort(compareDeadlines);
  const vessels = Array.from(new Set(complianceItems.map(itemVessel))).sort();
  const pageSize = size === '50' ? 50 : size === '25' ? 25 : 20;
  const pageCount = Math.max(1, Math.ceil(attentionItems.length / pageSize));
  const currentPage = Number.isSafeInteger(page) ? Math.max(1, Math.min(page, pageCount)) : 1;
  const attention = fullQueue ? attentionItems.slice((currentPage - 1) * pageSize, currentPage * pageSize) : attentionItems.slice(0, 5);

  function group(entry: QueueEntry) {
    const days = daysUntil(entry.kind === 'task' ? entry.task.due_date : entry.item.expiration_date, today);
    return days === null ? 'No deadline' : days < 0 ? 'Overdue' : days === 0 ? 'Today' : days <= 7 ? 'Next 7 days' : days <= 30 ? '8–30 days' : 'Later';
  }
  const upcoming = [
    ...openTasks.flatMap((task) => {
      const days = daysUntil(task.due_date, today);
      return days !== null && days > 0 && days <= 30 ? [{ kind: 'task' as const, date: task.due_date!, label: 'Task due', title: task.title, id: task.id }] : [];
    }),
    ...complianceItems.filter((item) => !item.archived_at && !item.awaiting_schedule && !['complete', 'discontinued'].includes(item.status)).flatMap((item) => {
      const candidates = [item.start_working_on, item.expiration_date].filter(Boolean) as string[];
      const date = candidates.sort().find((value) => { const days = daysUntil(value, today); return days !== null && days > 0 && days <= 30; });
      return date ? [{ kind: 'compliance' as const, date, label: date === item.expiration_date ? 'Expires' : 'Start', title: item.item_name, id: item.id }] : [];
    })
  ].sort((a, b) => a.date.localeCompare(b.date)).slice(0, 4);

  return (
    <main className={personal ? 'workspace combined-dashboard personal-work' : 'workspace combined-dashboard'}>
      <header className="cdash-header">
        <div>
          <h1>{fullQueue ? (personal ? 'My work queue' : 'Work queue') : personal ? 'My dashboard' : showEveryone ? 'Team dashboard' : 'Dashboard'}</h1>
          <p><strong>{total}</strong> {total === 1 ? 'item needs' : 'items need'} {showEveryone ? 'the team’s' : 'your'} attention</p>
        </div>
        <div className="owner-actions">
          {canViewEveryone ? (
            <nav className="cdash-scope" aria-label="Dashboard scope">
              <Link className={!showEveryone ? 'active' : ''} href={fullQueue ? workHref({ owner: 'mine' }) : '/?owner=mine'}><UserRound aria-hidden="true" /> Mine</Link>
              <Link className={showEveryone ? 'active' : ''} href={fullQueue ? workHref({ owner: 'all' }) : '/?owner=all'}>Everyone</Link>
            </nav>
          ) : null}
          {!fullQueue && <AddTask currentUserId={currentUserId} members={members} canManageAll={canViewEveryone}
            complianceRecords={complianceItems.filter(item => !item.archived_at && !['complete', 'discontinued'].includes(item.status))}
            timeZone={timeZone} />}
        </div>
      </header>

      {missingAssignments && <AssignmentNotice />}
      {!fullQueue && !missingAssignments ? <section className="cdash-stats" aria-label="Work summary">
        <article><span className="danger"><ShieldAlert aria-hidden="true" /></span><div><small><Link href={`/items?card=overdue&scope=${scope}`}>Overdue compliance</Link></small><strong>{deadlines.overdue.length}</strong><p>Past expiration</p></div></article>
        <article><span className="warning"><CalendarDays aria-hidden="true" /></span><div><small><Link href={`/items?card=today&scope=${scope}`}>Expires today</Link></small><strong>{deadlines.today.length}</strong><p>Compliance</p></div></article>
        <article><span className="warning"><Clock3 aria-hidden="true" /></span><div><small><Link href={`/items?card=due&scope=${scope}`}>Due soon</Link></small><strong>{deadlines.due.length}</strong><p>Expires in 1–30 days</p></div></article>
        <article><span className="neutral"><ListTodo aria-hidden="true" /></span><div><small><Link href={tasksHref}>Open tasks</Link></small><strong>{openTasks.length}</strong><p><Link href={`${tasksHref}&due=overdue`}>{overdueTasks.length} overdue</Link></p></div></article>
      </section> : null}

      {!fullQueue && !missingAssignments ? <details className="attention-explanation">
        <summary><Info size={15} aria-hidden="true" /> How these counts relate</summary>
        <p className="attention-breakdown">{complianceWork.length} compliance record{complianceWork.length === 1 ? '' : 's'} + {openTasks.length} open task{openTasks.length === 1 ? '' : 's'}. Snoozed work excluded.</p>
        {showEveryone ? <p className="attention-breakdown">The sidebar badge always shows your personal work.</p> : null}

        <p>Deadline counts include snoozed work and future starts. Of those counted, {deferredCardCount} {deferredCardCount === 1 ? 'is' : 'are'} outside the queue. The queue also includes {additionalWorkCount} other active {additionalWorkCount === 1 ? 'record' : 'records'}. Overdue tasks are included in open tasks.</p>
      </details> : null}

      {!fullQueue && dueReminders.length > 0 && (
        <Link className="due-task-link" href={tasksHref}><Bell size={16} aria-hidden="true" />
          {dueReminders.length} task reminder{dueReminders.length === 1 ? '' : 's'} due · Review in Tasks
        </Link>
      )}

      {fullQueue ? <>
        <form className="work-search" action="/work">
          <input name="owner" type="hidden" value={showEveryone ? 'all' : 'mine'} />
          <input type="hidden" name="view" value={queueView} />
          <label>Search work<input key={query} name="q" defaultValue={query} placeholder={queueView === 'active' ? 'Search tasks and records' : 'Search records'} /></label>
          <details className="owner-fold" open={Boolean(status || vessel)}>
            <summary>Filters{status || vessel ? ' · Active' : ''}</summary>
            <label className="work-status-filter">Compliance status<select key={status} name="status" defaultValue={status}>
              <option value="">All statuses (including tasks)</option>
              {complianceStatusFilterOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
            </select></label>
            <label>Vessel<select name="vessel" key={vessel} defaultValue={vessel}>
              <option value="">All vessels and company work</option>
              {vessels.map(name => <option key={name} value={name}>{name}</option>)}
            </select></label>
            <small>Vessel and status filters show compliance records only.</small>
          </details>
          <label className="rows-choice">Rows<select name="size" defaultValue={String(pageSize)} key={pageSize}>
            {[20,25,50].map(n => <option key={n}>{n}</option>)}
          </select></label>
          <button type="submit">Apply</button>
          {query || status || vessel ? <Link href={workHref({ q: '', status: '', vessel: '' })}>Clear filters</Link> : null}
        </form>
        <nav className="work-scope" aria-label="Queue view">{queueTabs.map(([value, label]) => {
          const count = personal ? complianceItems.filter(item => matchesWorkView(item, value, '', today)).length + (value === 'active' ? openTasks.length : 0) : null;
          return <Link className={queueView === value ? 'active' : ''} key={value} href={workHref({ view: value })}>
            {label}{count !== null && <span aria-label={`${count} total`}> {count}</span>}
          </Link>;
        })}</nav>
      </> : null}
      <section className="cdash-card cdash-attention" aria-labelledby="needs-attention">
        <div className="cdash-card-head">
          <div><h2 id="needs-attention">{fullQueue ? queueView === 'snoozed' ? 'Snoozed work' : queueView === 'archived' ? 'Archived records' : queueView === 'awaiting' ? 'Awaiting schedule' : 'Active work' : 'Needs attention'}</h2><p>{fullQueue ? `${attentionItems.length} ${attentionItems.length === 1 ? 'record' : 'records'} in this view` : 'Most urgent first'}</p></div>
          {!fullQueue ? <Link href={workHref()}>View queue <ChevronRight aria-hidden="true" /></Link> : null}
        </div>
        {!fullQueue && complianceItems.some((item) => itemIsSnoozed(item, today)) ? <nav className="work-scope workflow-dashboard-links" aria-label="Deferred work"><Link href={workHref({ view: 'snoozed' })}>Snoozed ({complianceItems.filter((item) => itemIsSnoozed(item, today)).length})</Link></nav> : null}
        <div className={fullQueue ? 'cdash-work-list compact-work' : 'cdash-work-list'}>
          {attention.length ? attention.map((entry, index) => <Fragment key={entry.kind === 'task' ? 'task-' + entry.task.id : 'record-' + entry.item.id}>
            {fullQueue && queueView === 'active' && (index === 0 || group(entry) !== group(attention[index-1])) && <h3 className="deadline-heading">{group(entry)}</h3>}
            {entry.kind === 'task' ? (
            <article className="cdash-work-row" key={`task-${entry.task.id}`}>
              <SaveForm action={setWorkspaceTaskCompletion}>
                <input type="hidden" name="taskId" value={entry.task.id} /><input type="hidden" name="complete" value="true" />
                <button className="cdash-check" type="submit" aria-label={`Complete ${entry.task.title}`}><Circle aria-hidden="true" /><Check aria-hidden="true" /></button>
              </SaveForm>
              <div><span className="cdash-type task">{entry.task.assigned_to === currentUserId && taskReminderIsDue(entry.task) ? 'Reminder due' : 'Task'}</span><h3><Link href={taskHref(entry.task.id)}>{entry.task.title}</Link></h3><p>{dateMeta(entry.task.due_date, 'Task due', today)}{!personal && <> · {personLabel(membersById.get(entry.task.assigned_to))}</>}{entry.task.compliance_items ? <> · <RecordLink id={`linked-${entry.task.id}`} className="cdash-record-link" href={`/items/${entry.task.compliance_items.id}`}><Link2 aria-hidden="true" />{entry.task.compliance_items.item_name}</RecordLink></> : null}</p></div>
              {entry.task.priority === 'high' ? <span className="cdash-priority">High priority</span> : null}
              <Link className="cdash-row-link" href={taskHref(entry.task.id)} aria-label={`Open task ${entry.task.title}`}><ChevronRight aria-hidden="true" /></Link>
            </article>
          ) : (
            <article className="cdash-work-row" key={`compliance-${entry.item.id}`}>
              <span className={`cdash-status-dot ${itemIsOverdue(entry.item, today) ? 'overdue' : ''}`}><ClipboardCheck aria-hidden="true" /></span>
              <div>{personal || !fullQueue ? <span className="cdash-type compliance">{personal ? itemVessel(entry.item) : 'Compliance'}</span> : null}<h3><RecordLink href={`/items/${entry.item.id}`}>{entry.item.item_name}</RecordLink></h3><p>{expirationMeta(entry.item, today)}{!personal && <> · {itemVessel(entry.item)} · {entry.item.owner_current ? ownerNames[entry.item.owner_current] ?? entry.item.owner_current : 'Unassigned'}</>}</p>{itemIsSnoozed(entry.item, today) ? <small className="workflow-row-note">Snoozed until {entry.item.snoozed_until} · {entry.item.snooze_reason || 'No reason added'}</small> : entry.item.archived_at ? <small className="workflow-row-note">{entry.item.archive_reason}</small> : null}</div>
              <div className="workflow-row-actions"><span className="cdash-state">{entry.item.archived_at ? 'Archived' : workflowLabel(displayState(entry.item, today))}</span>
                {fullQueue && canManage.has(entry.item.id) && !entry.item.archived_at && !['complete','discontinued'].includes(entry.item.status) && <QueueUpdate reminderDate={reminderDates[entry.item.id]} item={entry.item} today={today} />}
                {fullQueue && canManage.has(entry.item.id) ? <ItemQueueControls secondaryArchive returnTo={fullQueue ? workHref({ page: String(currentPage) }) : showEveryone ? '/?owner=all' : '/?owner=mine'} itemId={entry.item.id} itemName={entry.item.item_name} archivedAt={entry.item.archived_at} snoozedUntil={entry.item.snoozed_until} snoozeReason={entry.item.snooze_reason} isOpenItem={!['complete', 'discontinued'].includes(entry.item.status)} today={today} /> : null}
              </div>
              <RecordLink id={`open-${entry.item.id}`} className="cdash-row-link" href={`/items/${entry.item.id}`} aria-label={`Open compliance record ${entry.item.item_name}`}><ChevronRight aria-hidden="true" /></RecordLink>
            </article>
          )}</Fragment>) : <div className="cdash-empty"><Check aria-hidden="true" /><strong>{fullQueue ? 'No work in this view' : missingAssignments ? 'No open tasks' : 'You’re all caught up'}</strong><p>{fullQueue ? 'Try another view or search.' : missingAssignments ? 'Use Add task to create a personal to-do.' : 'No tasks or compliance records need attention.'}</p></div>}
        </div>
      </section>

      {fullQueue && pageCount > 1 ? <nav className="work-scope" aria-label="Work pages">{currentPage > 1 ? <Link href={workHref({ page: String(currentPage - 1) })}>Previous</Link> : null}<span>Page {currentPage} of {pageCount}</span>{currentPage < pageCount ? <Link href={workHref({ page: String(currentPage + 1) })}>Next</Link> : null}</nav> : null}
      {!fullQueue ? <div className="owner-upcoming">
        <section className="cdash-card" aria-labelledby="coming-up">
          <div className="cdash-card-head"><div><h2 id="coming-up">Coming up</h2><p>Next 30 days</p></div>{missingAssignments ? <Link href="/tasks">My tasks</Link> : <Link href={showEveryone ? '/calendar?scope=all' : '/calendar?scope=my'}>View schedule <ChevronRight aria-hidden="true" /></Link>}</div>
          <div className="cdash-upcoming">
            {upcoming.length ? upcoming.map((entry, index) => <article key={`${entry.kind}-${entry.title}-${entry.date}-${index}`}><time dateTime={entry.date}><strong>{shortDate(entry.date).split(' ')[1]}</strong><span>{shortDate(entry.date).split(' ')[0]}</span></time><span className={`cdash-type ${entry.kind}`}>{entry.kind}</span><div><h3>{entry.kind === 'task' ? <Link href={taskHref(entry.id)}>{entry.title}</Link> : <RecordLink id={`upcoming-${entry.id}`} href={`/items/${entry.id}`}>{entry.title}</RecordLink>}</h3><p>{dateMeta(entry.date, entry.label, today)}</p></div></article>) : <div className="cdash-empty compact"><CalendarDays aria-hidden="true" /><p>Nothing scheduled in the next 30 days.</p></div>}
          </div>
        </section>

      </div> : null}
    </main>
  );
}
