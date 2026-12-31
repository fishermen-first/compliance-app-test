import { redirect } from 'next/navigation';
import { queueTodaysReminders, sendQueuedReminders } from '@/app/actions/reminders';
import { CustomerSidebar as AppSidebar } from '@/components/customer-sidebar';
import { accessRoleLabel } from '@/lib/roles';
import { createClient } from '@/lib/supabase/server';

function titleCase(value: string) {
  return value.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export default async function RemindersPage() {
  const supabase = createClient();
  const { data: userData } = await supabase.auth.getUser();

  if (!userData.user) redirect('/');

  const { data: membership, error: membershipError } = await supabase
    .from('company_memberships')
    .select('company_id, role')
    .eq('user_id', userData.user.id)
    .limit(1)
    .maybeSingle();

  if (membershipError) throw new Error('Could not verify workspace access. Please reload.');
  if (!membership) redirect('/');

  const canManageReminders = membership.role === 'owner';
  const companyId = membership.company_id;
  const countLogs = (statuses: ('scheduled' | 'queued' | 'sent' | 'failed')[]) =>
    supabase.from('reminder_send_log').select('status', { count: 'exact', head: true })
      .eq('company_id', companyId).in('status', statuses);

  const [{ data: company }, { data: profile }, { data: isAppAdmin }, report] = await Promise.all([
    supabase.from('companies').select('name').eq('id', companyId).single(),
    supabase.from('profiles').select('full_name').eq('id', userData.user.id).maybeSingle(),
    supabase.rpc('is_app_admin'),
    canManageReminders ? Promise.all([
      supabase.from('reminder_send_log')
        .select('recipient_email, subject, status, scheduled_for, sent_at, failure_reason')
        .eq('company_id', companyId).order('scheduled_for', { ascending: false }).limit(50),
      supabase.from('compliance_item_reminder_rules').select('id', { count: 'exact', head: true }).eq('company_id', companyId),
      countLogs(['scheduled', 'queued']), countLogs(['sent']), countLogs(['failed'])
    ]) : null
  ]);
  const logs = report?.[0].data;
  const unavailable = !logs || report?.some((result, index) => result.error || (index > 0 && result.count == null));

  return (
    <div className="app-shell">
      <AppSidebar
        companyName={company?.name ?? 'FF Compliance'}
        userRole={accessRoleLabel(membership.role)}
        userName={profile?.full_name ?? userData.user.email}
        userEmail={userData.user.email}
        isAppAdmin={Boolean(isAppAdmin)}
        activePath="/reminders"
      />
      <main className="workspace list-workspace">
        <header className="list-header">
          <div>
            <p className="eyebrow">Reminders</p>
            <h1>Email reminder queue</h1>
            <p>Review scheduled emails and delivery history for this workspace.</p>
          </div>
          {canManageReminders && !unavailable ? (
            <div className="header-action-row">
              <form action={queueTodaysReminders}>
                <button className="secondary-action" type="submit">Queue today</button>
              </form>
              <form action={sendQueuedReminders}>
                <button className="primary-action" type="submit">Send queued</button>
              </form>
            </div>
          ) : null}
        </header>

        {!canManageReminders ? (
          <section className="owner-notice-panel setup-warning-panel">
            <strong>Workspace owner access required</strong>
            <span>Ask a workspace owner to review reminder totals and email history or to queue and send reminders here.</span>
          </section>
        ) : unavailable ? (
          <p role="alert">Couldn’t load the reminder totals or email history. Reload the page to try again.</p>
        ) : <>
        <section className="metric-strip" aria-label="Reminder summary">
          <article>
            <span>Rules</span>
            <strong>{report?.[1].count}</strong>
            <p>Currently configured</p>
          </article>
          <article>
            <span>Queued/Scheduled</span>
            <strong>{report?.[2].count}</strong>
            <p>Currently waiting to send</p>
          </article>
          <article>
            <span>Sent</span>
            <strong>{report?.[3].count}</strong>
            <p>All time</p>
          </article>
          <article>
            <span>Failed</span>
            <strong>{report?.[4].count}</strong>
            <p>All time</p>
          </article>
        </section>

        <section className="panel list-panel">
          <div className="panel-heading">
            <div>
              <span>Latest {logs?.length} entries by scheduled date (up to 50)</span>
              <h2>Reminder send log</h2>
            </div>
          </div>
          <div className="work-table reminder-table" role="table" aria-label="Reminder send log">
            <div className="work-table-row work-table-head" role="row">
              <span>Recipient</span>
              <span>Subject</span>
              <span>Status</span>
              <span>Scheduled</span>
              <span>Sent</span>
              <span>Failure</span>
            </div>
            {(logs ?? []).length === 0 ? <div className="empty-state"><h3>No reminders queued yet</h3><p>Queue today after importing data and adding recipients.</p></div> : null}
            {(logs ?? []).map((log: any) => (
              <div className="work-table-row" role="row" key={`${log.recipient_email}-${log.scheduled_for}-${log.subject}`}>
                <span>{log.recipient_email}</span>
                <strong>{log.subject}</strong>
                <span>{titleCase(log.status)}</span>
                <span>{new Date(log.scheduled_for).toLocaleString()}</span>
                <span>{log.sent_at ? new Date(log.sent_at).toLocaleString() : '-'}</span>
                <span>{log.failure_reason ?? '-'}</span>
              </div>
            ))}
          </div>
        </section>
        </>}
      </main>
    </div>
  );
}
