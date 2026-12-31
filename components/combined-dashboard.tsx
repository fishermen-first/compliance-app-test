import { AssignmentNotice } from '@/components/assignment-notice';
import { TaskDrawer } from '@/components/task-drawer';
import { SaveForm } from '@/components/save-form';
import { RecordLink } from '@/components/record-link';
import Link from 'next/link';
import { ItemQueueControls } from '@/components/item-queue-controls';
import { Info, Bell, CalendarDays, Check, ChevronRight, Circle, ClipboardCheck, Clock3, Link2, ListTodo, ShieldAlert, UserRound } from 'lucide-react';
import { createWorkspaceTask, dismissWorkspaceTaskReminder, setWorkspaceTaskCompletion, snoozeWorkspaceTaskReminder } from '@/app/actions/tasks';
import { daysUntil, displayState, itemIsOverdue, itemIsSnoozed, matchesSearch, workspaceToday, shortDate, type ComplianceItem } from '@/lib/compliance';
import { itemVessel } from '@/lib/customer-data';
import { formatTaskReminder, taskReminderIsDue } from '@/lib/task-reminders';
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

function dateMeta(value: string | null, prefix = 'Due', today?: string) {
  const days = daysUntil(value, today);
  if (days === null) return 'No due date';
  if (days < 0) return `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} overdue`;
  if (days === 0) return `${prefix} today`;
  if (days === 1) return `${prefix} tomorrow`;
  return `${prefix} ${shortDate(value)}`;
}

function attentionRank(entry: { kind: 'task'; task: DashboardTask } | { kind: 'compliance'; item: ComplianceItem }, today: string) {
  if (entry.kind === 'task') {
    const days = daysUntil(entry.task.due_date, today);
    if (days !== null && days < 0) return 0;
    if (days === 0) return 1;
    if (entry.task.priority === 'high') return 2;
    return 4;
  }
  if (itemIsOverdue(entry.item, today)) return 0;
  if (displayState(entry.item, today) === 'Due') return 1;
  return 3;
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
  fullQueue = false,
  queueView = 'active',
  query = '',
  statusFilter = '',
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
  fullQueue?: boolean;
  queueView?: string;
  query?: string;
  statusFilter?: string;
  page?: number;
}) {
  const today = workspaceToday(timeZone);
  const status = normalizeComplianceStatus(statusFilter);
  const canManage = new Set(manageableItemIds);
  function workHref(updates: Partial<WorkFilters> & { page?: string } = {}) {
    return workFilterHref({ owner: showEveryone ? 'all' : 'mine', view: queueView, q: query, status }, updates);
  }
  const { openTasks, complianceWork, overdueCompliance, dueSoonCompliance, total, deferredCardCount, additionalWorkCount } = summarizeAttention(complianceItems, tasks, today);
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
    ...(queueView === 'active' && !status ? openTasks : []).filter((task) => matchesSearch(query, [task.title, task.details])).map((task) => ({ kind: 'task' as const, task })),
    ...complianceItems.filter((item) => matchesWorkView(item, queueView, status, today)).filter((item) => matchesSearch(query, [item.item_name, itemVessel(item), item.item_number])).map((item) => ({ kind: 'compliance' as const, item }))
  ].sort((a, b) => attentionRank(a, today) - attentionRank(b, today)
    || (a.kind === 'task' ? a.task.due_date ?? '9999-12-31' : a.item.expiration_date ?? '9999-12-31').localeCompare(b.kind === 'task' ? b.task.due_date ?? '9999-12-31' : b.item.expiration_date ?? '9999-12-31'));
  const pageSize = 20;
  const pageCount = Math.max(1, Math.ceil(attentionItems.length / pageSize));
  const currentPage = Math.min(page, pageCount);
  const attention = fullQueue ? attentionItems.slice((currentPage - 1) * pageSize, currentPage * pageSize) : attentionItems.slice(0, 5);

  const upcoming = [
    ...openTasks.flatMap((task) => {
      const days = daysUntil(task.due_date, today);
      return days !== null && days > 0 && days <= 30 ? [{ kind: 'task' as const, date: task.due_date!, title: task.title, id: task.id }] : [];
    }),
    ...complianceItems.filter((item) => !item.archived_at && !item.awaiting_schedule && !['complete', 'discontinued'].includes(item.status)).flatMap((item) => {
      const candidates = [item.start_working_on, item.expiration_date].filter(Boolean) as string[];
      const date = candidates.sort().find((value) => { const days = daysUntil(value, today); return days !== null && days > 0 && days <= 30; });
      return date ? [{ kind: 'compliance' as const, date, title: item.item_name, id: item.id }] : [];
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
          {!fullQueue && <TaskDrawer>
            <div className="cdash-quick-add">
              <SaveForm action={createWorkspaceTask} resetAfterSave success="Task created.">
                {!canViewEveryone ? <input type="hidden" name="assignedTo" value={currentUserId} /> : null}
                <label><span>Task</span><input name="title" maxLength={240} placeholder="What needs to get done?" required /></label>
                <div className="cdash-form-row">
                  <label><span>Due date</span><input type="date" name="dueDate" /></label>
                  <label><span>Priority</span><select name="priority" defaultValue="normal"><option value="low">Low</option><option value="normal">Normal</option><option value="high">High</option></select></label>
                </div>
                {canViewEveryone ? <label><span>Assigned to</span><select name="assignedTo" defaultValue={currentUserId}>{members.map((member) => <option value={member.user_id} key={member.user_id}>{personLabel(member)}</option>)}</select></label> : null}
                <button type="submit">Add task</button>
              </SaveForm>
            </div>
          </TaskDrawer>}
        </div>
      </header>

      {missingAssignments && <AssignmentNotice />}
      {!fullQueue && !missingAssignments ? <section className="cdash-stats" aria-label="Work summary">
        <article><span className="danger"><ShieldAlert aria-hidden="true" /></span><div><small><Link href={`/items?card=overdue&scope=${scope}`}>Overdue compliance</Link></small><strong>{overdueCompliance.length}</strong><p>Past expiration</p></div></article>
        <article><span className="warning"><Clock3 aria-hidden="true" /></span><div><small><Link href={`/items?card=due&scope=${scope}`}>Due soon</Link></small><strong>{dueSoonCompliance.length}</strong><p>Compliance</p></div></article>
        <article><span className="neutral"><ListTodo aria-hidden="true" /></span><div><small><Link href={tasksHref}>Open tasks</Link></small><strong>{openTasks.length}</strong><p><Link href={`${tasksHref}&due=overdue`}>{overdueTasks.length} overdue</Link></p></div></article>
      </section> : null}

      {!fullQueue && !missingAssignments ? <details className="attention-explanation">
        <summary><Info size={15} aria-hidden="true" /> How these counts relate</summary>
        <p className="attention-breakdown">{complianceWork.length} compliance record{complianceWork.length === 1 ? '' : 's'} + {openTasks.length} open task{openTasks.length === 1 ? '' : 's'}. Snoozed work excluded.</p>
        {showEveryone ? <p className="attention-breakdown">The sidebar badge always shows your personal work.</p> : null}

        <p>The cards show compliance deadlines and tasks. Your attention queue also includes active In progress and Submitted records. Snoozed records stay in the deadline cards but leave the queue until their return date. Records awaiting a schedule are also excluded from the queue.</p>
        <p>{overdueCompliance.length + dueSoonCompliance.length} records in the compliance cards − {deferredCardCount} snoozed or awaiting schedule + {additionalWorkCount} other active records = {complianceWork.length} compliance records needing attention. Add {openTasks.length} open task{openTasks.length === 1 ? '' : 's'} for {total} total. Overdue tasks are already included in open tasks.</p>
      </details> : null}

      {dueReminders.length > 0 && !fullQueue ? (
        <section className="cdash-card cdash-reminders" aria-labelledby="dashboard-task-reminders">
          <div className="cdash-card-head"><div><h2 id="dashboard-task-reminders"><Bell aria-hidden="true" /> Task reminders</h2><p>{dueReminders.length} reminder{dueReminders.length === 1 ? '' : 's'} need your attention</p></div><Link href={tasksHref}>View tasks <ChevronRight aria-hidden="true" /></Link></div>
          <div className="cdash-reminder-list">
            {dueReminders.map((task) => <article key={`dashboard-reminder-${task.id}`}><div><strong><Link href={taskHref(task.id)}>{task.title}</Link></strong><span>Reminded {formatTaskReminder(task.reminder_at, timeZone)}</span></div><div><SaveForm action={snoozeWorkspaceTaskReminder}><input type="hidden" name="taskId" value={task.id} /><button type="submit">Snooze</button></SaveForm><SaveForm action={dismissWorkspaceTaskReminder}><input type="hidden" name="taskId" value={task.id} /><button type="submit">Dismiss</button></SaveForm></div></article>)}
          </div>
        </section>
      ) : null}

      {fullQueue ? <>
        <form className="work-search" action="/work">
          <input name="owner" type="hidden" value={showEveryone ? 'all' : 'mine'} />
          <input type="hidden" name="view" value={queueView} />
          <label>Search work<input key={query} name="q" defaultValue={query} placeholder={queueView === 'active' ? 'Search tasks and records' : 'Search records'} /></label>
          <details className="owner-fold" open={Boolean(status)}>
            <summary>Filters{status ? ' (1)' : ''}</summary>
            <label className="work-status-filter">Compliance status<select key={status} name="status" defaultValue={status}>
              <option value="">All statuses (including tasks)</option>
              {complianceStatusFilterOptions.map((option) => <option value={option.value} key={option.value}>{option.label}</option>)}
            </select></label>
            <small>Choosing a compliance status hides tasks.</small>
          </details>
          <button type="submit">Apply</button>
          {query || status ? <Link href={workHref({ q: '', status: '' })}>Clear filters</Link> : null}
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
        <div className="cdash-work-list">
          {attention.length ? attention.map((entry) => entry.kind === 'task' ? (
            <article className="cdash-work-row" key={`task-${entry.task.id}`}>
              <SaveForm action={setWorkspaceTaskCompletion}>
                <input type="hidden" name="taskId" value={entry.task.id} /><input type="hidden" name="complete" value="true" />
                <button className="cdash-check" type="submit" aria-label={`Complete ${entry.task.title}`}><Circle aria-hidden="true" /><Check aria-hidden="true" /></button>
              </SaveForm>
              <div><span className="cdash-type task">Task</span><h3><Link href={taskHref(entry.task.id)}>{entry.task.title}</Link></h3><p>{dateMeta(entry.task.due_date, 'Due', today)}{!personal && <> · {personLabel(membersById.get(entry.task.assigned_to))}</>}{entry.task.compliance_items ? <> · <RecordLink id={`linked-${entry.task.id}`} className="cdash-record-link" href={`/items/${entry.task.compliance_items.id}`}><Link2 aria-hidden="true" />{entry.task.compliance_items.item_name}</RecordLink></> : null}</p></div>
              {entry.task.priority === 'high' ? <span className="cdash-priority">High priority</span> : null}
              <Link className="cdash-row-link" href={taskHref(entry.task.id)} aria-label={`Open task ${entry.task.title}`}><ChevronRight aria-hidden="true" /></Link>
            </article>
          ) : (
            <article className="cdash-work-row" key={`compliance-${entry.item.id}`}>
              <span className={`cdash-status-dot ${itemIsOverdue(entry.item, today) ? 'overdue' : ''}`}><ClipboardCheck aria-hidden="true" /></span>
              <div><span className="cdash-type compliance">{personal ? itemVessel(entry.item) : 'Compliance'}</span><h3><RecordLink href={`/items/${entry.item.id}`}>{entry.item.item_name}</RecordLink></h3><p>{dateMeta(entry.item.expiration_date, 'Expires', today)}{!personal && <> · {itemVessel(entry.item)} · {entry.item.owner_current ? ownerNames[entry.item.owner_current] ?? entry.item.owner_current : 'Unassigned'}</>}</p>{itemIsSnoozed(entry.item, today) ? <small className="workflow-row-note">Snoozed until {entry.item.snoozed_until} · {entry.item.snooze_reason || 'No reason added'}</small> : entry.item.archived_at ? <small className="workflow-row-note">{entry.item.archive_reason}</small> : null}</div>
              <div className="workflow-row-actions"><span className={`cdash-state ${itemIsOverdue(entry.item, today) ? 'overdue' : ''}`}>{entry.item.archived_at ? 'Archived' : itemIsOverdue(entry.item, today) ? 'Overdue' : displayState(entry.item, today)}</span>
                {fullQueue && canManage.has(entry.item.id) ? <ItemQueueControls secondaryArchive={personal} returnTo={fullQueue ? workHref({ page: String(currentPage) }) : showEveryone ? '/?owner=all' : '/?owner=mine'} itemId={entry.item.id} itemName={entry.item.item_name} archivedAt={entry.item.archived_at} snoozedUntil={entry.item.snoozed_until} snoozeReason={entry.item.snooze_reason} isOpenItem={!['complete', 'discontinued'].includes(entry.item.status)} today={today} /> : null}
              </div>
              <RecordLink id={`open-${entry.item.id}`} className="cdash-row-link" href={`/items/${entry.item.id}`} aria-label={`Open compliance record ${entry.item.item_name}`}><ChevronRight aria-hidden="true" /></RecordLink>
            </article>
          )) : <div className="cdash-empty"><Check aria-hidden="true" /><strong>{fullQueue ? 'No work in this view' : missingAssignments ? 'No open tasks' : 'You’re all caught up'}</strong><p>{fullQueue ? 'Try another view or search.' : missingAssignments ? 'Use Add task to create a personal to-do.' : 'No tasks or compliance records need attention.'}</p></div>}
        </div>
      </section>

      {fullQueue && pageCount > 1 ? <nav className="work-scope" aria-label="Work pages">{currentPage > 1 ? <Link href={workHref({ page: String(currentPage - 1) })}>Previous</Link> : null}<span>Page {currentPage} of {pageCount}</span>{currentPage < pageCount ? <Link href={workHref({ page: String(currentPage + 1) })}>Next</Link> : null}</nav> : null}
      {!fullQueue ? <div className="owner-upcoming">
        <section className="cdash-card" aria-labelledby="coming-up">
          <div className="cdash-card-head"><div><h2 id="coming-up">Coming up</h2><p>Next 30 days</p></div>{missingAssignments ? <Link href="/tasks">My tasks</Link> : <Link href={showEveryone ? '/calendar?scope=all' : '/calendar?scope=my'}>View schedule <ChevronRight aria-hidden="true" /></Link>}</div>
          <div className="cdash-upcoming">
            {upcoming.length ? upcoming.map((entry, index) => <article key={`${entry.kind}-${entry.title}-${entry.date}-${index}`}><time dateTime={entry.date}><strong>{shortDate(entry.date).split(' ')[1]}</strong><span>{shortDate(entry.date).split(' ')[0]}</span></time><span className={`cdash-type ${entry.kind}`}>{entry.kind}</span><div><h3>{entry.kind === 'task' ? <Link href={taskHref(entry.id)}>{entry.title}</Link> : <RecordLink id={`upcoming-${entry.id}`} href={`/items/${entry.id}`}>{entry.title}</RecordLink>}</h3><p>{dateMeta(entry.date, 'Due', today)}</p></div></article>) : <div className="cdash-empty compact"><CalendarDays aria-hidden="true" /><p>Nothing scheduled in the next 30 days.</p></div>}
          </div>
        </section>

      </div> : null}
    </main>
  );
}
