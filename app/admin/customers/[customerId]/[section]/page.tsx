import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { type ReactNode } from 'react';
import { CheckCircle2, ShieldAlert, UploadCloud } from 'lucide-react';
import { applyComplianceWorkbookImport, importComplianceWorkbook } from '@/app/actions/imports';
import { saveOwnerCodeMapping } from '@/app/actions/owner-codes';
import { queueCompanyReminders } from '@/app/actions/reminders';
import { ReferenceListsPanel } from '@/components/reference-lists/reference-lists-panel';
import { getAdminCustomerWorkspace, type AdminCustomerWorkspace } from '@/lib/admin-customer-workspace';
import { setupState } from '@/lib/admin/customer-readiness';
import { customerRoleLabel, getCustomerDetail } from '@/lib/customer-detail';
import { getReferenceLists, type ReferenceListsData } from '@/lib/reference-lists';
import { setOwnerCodeExemption } from '../users/actions';

type CustomerSectionPageProps = {
  params: { customerId: string; section: string };
  searchParams?: { message?: string };
};

const validSections = new Set(['overview', 'setup', 'settings', 'import', 'lists', 'codes', 'diagnostics', 'danger']);
const sectionAliases: Record<string, string> = {
  workbook: 'import',
  reminders: 'diagnostics',
  activity: 'diagnostics'
};

function formatDate(value: string | Date | null) {
  if (!value) return 'Not set';
  return new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date(value));
}

function statusChip(status: string) {
  if (['mapped', 'active', 'ready', 'sent', 'complete', 'exempt'].includes(status)) return 'ready';
  if (['failed', 'needs-email', 'danger', 'expired', 'invalid-admin-email'].includes(status)) return 'danger';
  if (['pending', 'queued', 'review', 'fix'].includes(status)) return 'attention';
  return 'info';
}

function SectionHeader({

  title,
  description,
  action
}: {

  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <header className="cd-tabhead">
      <div>

        <h1>{title}</h1>
        <p className="desc">{description}</p>
      </div>
      {action ? <div className="head-actions">{action}</div> : null}
    </header>
  );
}

function Metric({
  label,
  value,
  detail
}: {
  label: string;
  value: string | number;
  detail: string;
}) {
  return (
    <article className="cd-metric">
      <span>{label}</span>
      <strong>{value}</strong>
      <p>{detail}</p>
    </article>
  );
}

function Settings({ workspace }: { workspace: AdminCustomerWorkspace }) {
  const { customer } = workspace;
  const base = `/admin/customers/${customer.id}`;
  return <section className="cd-body">
    <section className="cd-panel">
      <h2>Company details</h2>
      <p>{customer.timezone} · Created {formatDate(customer.createdAt)} · Updated {formatDate(customer.lastEditAt)}</p>
      <small>Company ID {customer.id}</small>
    </section>
    <details className="cd-panel"><summary>Advanced settings</summary>
      <p><Link href={base + '/diagnostics'}>Diagnostics and reminders</Link></p>
      <p><Link href={base + '/diagnostics#queue-visibility'}>Check user access</Link></p>
      <p><Link href={base + '/danger'}>Review workbook reset safeguards</Link></p>
    </details>
          <section className="cd-panel">
            <div className="cd-panel-head">
              <h2>Recent activity</h2>
              <span className="cd-chip info">Audit trail</span>
            </div>
            <div className="cd-audit-timeline">
              {workspace.diagnostics.auditRows.length === 0 ? (
                <div className="cd-audit-item"><strong>No activity yet</strong><span>Audit rows will appear after imports, mapping, invites, and status changes.</span></div>
              ) : workspace.diagnostics.auditRows.map((row) => (
                <div className="cd-audit-item" key={row.id}>
                  <strong>{row.action.replaceAll('_', ' ')}</strong>
                  <span>{row.entity_type} · {formatDate(row.created_at)}</span>
                </div>
              ))}
            </div>
          </section>
  </section>;
}

function issueValue(issue: AdminCustomerWorkspace['importReview']['issues'][number]) {
  const value = issue.details?.value;
  return typeof value === 'string' && value.trim() ? value.trim() : issue.message;
}

function referenceIssueKind(issue: AdminCustomerWorkspace['importReview']['issues'][number]) {
  if (issue.status !== 'open') return null;
  if (issue.issue_type === 'unknown_agency') return 'agency';
  if (issue.issue_type === 'unknown_vessel') return 'vessel';
  return null;
}

function ImportResolutionControls({
  issue,
  referenceLists
}: {
  issue: AdminCustomerWorkspace['importReview']['issues'][number];
  referenceLists: ReferenceListsData;
}) {
  const kind = referenceIssueKind(issue);
  if (!kind) return null;

  const value = issueValue(issue);
  const options = kind === 'agency' ? referenceLists.agencies : referenceLists.vessels;
  const label = kind === 'agency' ? 'Agency' : 'Vessel';

  return (
    <div className="cd-resolution-controls">
      <input type="hidden" name="resolutionIssueId" value={issue.id} />
      <label>
        <span>Action</span>
        <select name={`resolutionAction:${issue.id}`} defaultValue={options.length ? 'map' : 'create'}>
          {options.length ? <option value="map">Map to existing {label.toLowerCase()}</option> : null}
          <option value="create">Create {label.toLowerCase()}</option>
        </select>
      </label>
      {options.length ? (
        <label>
          <span>Existing {label.toLowerCase()}</span>
          <select name={`resolutionTargetId:${issue.id}`} defaultValue={options[0]?.id ?? ''}>
            {options.map((option) => <option value={option.id} key={option.id}>{option.name}</option>)}
          </select>
        </label>
      ) : null}
      <label>
        <span>New name</span>
        <input name={`resolutionCreateName:${issue.id}`} defaultValue={value} />
      </label>
    </div>
  );
}

function ImportReview({
  workspace,
  referenceLists
}: {
  workspace: AdminCustomerWorkspace;
  referenceLists: ReferenceListsData;
}) {
  const { customer, importReview } = workspace;
  const latest = importReview.latestRun;
  const safeRows = importReview.metrics.safeCreateCount + importReview.metrics.safeUpdateCount;
  const canApplySafeRows = latest?.mode === 'dry_run' && !latest.applied_run_id && safeRows > 0;
  const referenceIssues = importReview.issues.filter((issue) => referenceIssueKind(issue));
  const canApplyWithResolutions = latest?.mode === 'dry_run' && !latest.applied_run_id && referenceIssues.length > 0;

  return (
    <>
      <SectionHeader
        title="Workbook"
        description="Preview the workbook, review the results, then apply safe rows."
        action={
          <div className="cd-import-actions">
            <form action={importComplianceWorkbook} className="cd-inline-upload">
              <input type="hidden" name="companyId" value={customer.id} />
              <label className="cd-file-button">
                <UploadCloud aria-hidden="true" /> Upload workbook
                <input name="workbook" type="file" accept=".xlsx,.xls" required />
              </label>
              <button className="cd-button primary" type="submit">Dry run</button>
            </form>
            {latest?.mode === 'dry_run' ? (
              <form action={applyComplianceWorkbookImport} className="cd-inline-apply">
                <input type="hidden" name="companyId" value={customer.id} />
                <input type="hidden" name="importRunId" value={latest.id} />
                <button className="cd-button" type="submit" disabled={!canApplySafeRows}>Apply safe rows</button>
              </form>
            ) : null}
          </div>
        }
      />
      {!latest && !customer.itemCount ? <p>Choose a workbook and run a preview. Nothing is imported until you apply the reviewed rows.</p> :
      <section className="cd-body">
        <div className="cd-metric-grid">
          <Metric label={latest?.mode === 'dry_run' ? 'Rows parsed' : 'Rows imported'} value={importReview.metrics.importedRecords} detail={latest ? `From ${latest.sheet_name}` : 'No import history'} />
          <Metric label="Safe rows" value={safeRows} detail={`${importReview.metrics.safeCreateCount} create · ${importReview.metrics.safeUpdateCount} update`} />
          <Metric label="Issues" value={importReview.metrics.issueCount || importReview.issues.length} detail={latest ? `${importReview.metrics.skippedCount} rows held for review` : 'Run a preview to check rows'} />
          <Metric label="Company-wide" value={importReview.metrics.companyWideCount} detail="Items without a vessel assignment" />
          <Metric label="Vessels found" value={importReview.metrics.vesselCount} detail="Active vessels in workspace" />
          <Metric label="Quarter periods" value={importReview.metrics.periodLabelCount} detail={importReview.metrics.periodLabels.length ? importReview.metrics.periodLabels.join(', ') : 'No Q1-Q4 labels imported'} />
        </div>

        <div className="cd-section-grid ff-review-grid">
          <section className="cd-panel">
            <div className="cd-panel-head">
              <h2>Latest import</h2>
              <span className={`cd-chip ${latest ? 'ready' : 'attention'}`}>{latest ? `${latest.mode} · ${latest.status}` : 'No run'}</span>
            </div>
            {latest ? (
              <div className="cd-audit-timeline">
                <div className="cd-audit-item"><strong>{latest.workbook_name ?? 'Workbook file'}</strong><span>{latest.record_count} records · {latest.owner_code_count} owner codes · {latest.warning_count} warnings</span></div>
                <div className="cd-audit-item"><strong>Run created</strong><span>{formatDate(latest.created_at)} · {latest.detected_format ?? 'legacy format'} · {latest.parser_version ?? 'legacy parser'}</span></div>
                <div className="cd-audit-item"><strong>Re-import behavior</strong><span>Review proposed additions and updates before applying the workbook.</span></div>
              </div>
            ) : (
              <p className="muted">Earlier import details are unavailable. Upload a workbook to preview changes.</p>
            )}
          </section>

          <section className="cd-panel">
            <div className="cd-panel-head">
              <h2>Issues to review</h2>
              <span className="cd-chip attention">{importReview.issues.length || importReview.warnings.length}</span>
            </div>
            <form action={applyComplianceWorkbookImport} className="cd-list cd-import-resolution-list">
              <input type="hidden" name="companyId" value={customer.id} />
              {latest ? <input type="hidden" name="importRunId" value={latest.id} /> : null}
              <div className="cd-row head warning-row"><span>Issue</span><span>Row</span><span>{importReview.issues.length ? 'Issue type' : 'Severity'}</span></div>
              {importReview.issues.length > 0 ? importReview.issues.map((issue) => (
                <div className="cd-row warning-row import-issue-row" key={issue.id}>
                  <strong>{issue.message}</strong>
                  <span>{issue.source_row_number ?? '-'}</span>
                  <span className={`cd-chip ${statusChip(issue.severity)}`}>{issue.issue_type.replaceAll('_', ' ')}</span>
                  <ImportResolutionControls issue={issue} referenceLists={referenceLists} />
                </div>
              )) : importReview.warnings.length === 0 ? (
                <div className="cd-row warning-row"><strong>No issues recorded</strong><span>-</span><span className="cd-chip ready">Clear</span></div>
              ) : importReview.warnings.map((warning) => (
                <div className="cd-row warning-row" key={warning.id}>
                  <strong>{warning.issue}</strong>
                  <span>{warning.row_number ?? '-'}</span>
                  <span className={`cd-chip ${statusChip(warning.severity)}`}>{warning.severity}</span>
                </div>
              ))}
              {canApplyWithResolutions ? (
                <div className="cd-resolution-footer">
                  <button className="cd-button primary" type="submit">Apply with resolutions</button>
                </div>
              ) : null}
            </form>
          </section>
        </div>
        {importReview.history.length > 1 && (
          <details className="cd-panel">
            <summary>Recent import history</summary>
            {importReview.history.map(run => <p key={run.id}>
              {formatDate(run.created_at)} · {run.workbook_name} · {run.mode === 'dry_run' ? 'Preview' : 'Import'} · {run.status} · {run.record_count} rows
            </p>)}
          </details>
        )}
      </section>}
    </>
  );
}

function OwnerCodes({ workspace }: { workspace: AdminCustomerWorkspace }) {
  const { customer } = workspace;

  return (
    <>
      <SectionHeader
        title="Owner codes"
        description="Enter a login email or record an exception for each code."
      />
      <section className="cd-body">
        <div className="cd-list cd-owner-code-list">
          {!workspace.ownerCodeRows.length && <p className="cd-panel">No owner codes found. Review the owner column in the workbook before adding users.</p>}
          {workspace.ownerCodeRows.map((owner) => (
            <div className="ff-mapping" key={owner.id}>
              <div className="ff-code">
                <strong>{owner.code}</strong>
                <small>{owner.records} {owner.records === 1 ? 'record' : 'records'}</small>
              </div>
              <span className={`cd-chip ${statusChip(owner.status)}`}>
                {owner.status === 'needs-email' ? 'Needs email' : owner.status === 'pending' ? 'Email saved' :
                  owner.status === 'mapped' ? 'Mapped' : owner.status === 'exempt' ? 'Exempt' : 'Invalid email'}
              </span>
              <form action={saveOwnerCodeMapping} className="cd-code-form">
                <input type="hidden" name="companyId" value={customer.id} />
                <input type="hidden" name="code" value={owner.code} />
                <input type="hidden" name="redirectTo" value={`/admin/customers/${customer.id}/codes`} />
                <input name="personName" defaultValue={owner.displayName ?? ''} placeholder="Person or desk (optional)" aria-label={`Person for ${owner.code}`} />
                <input name="loginEmail" type="email" defaultValue={owner.loginEmail ?? ''} placeholder="name@customer.com" aria-label={`Login email for ${owner.code}`} />
                <button className="cd-button" type="submit">Save</button>
              </form>
              <details className="ff-exception" key={String(owner.handoffExempt)}>
                <summary aria-label={`Exception for ${owner.code}`}>
                  {owner.handoffExempt ? 'View exception' : 'Exception'}
                </summary>
                <form action={setOwnerCodeExemption} className="cd-exempt-form">
                  <input type="hidden" name="customerId" value={customer.id} />
                  <input type="hidden" name="code" value={owner.code} />
                  <input type="hidden" name="handoffExempt" value={String(!owner.handoffExempt)} />
                  {owner.handoffExempt ? (
                    <span>{owner.handoffExemptionReason || 'No reason recorded'}</span>
                  ) : (
                    <input name="reason" required pattern=".*\S.*" placeholder={`Why is ${owner.code} exempt?`} aria-label={`Exception reason for ${owner.code}`} />
                  )}
                  <button className="cd-button" type="submit">
                    {owner.handoffExempt ? 'Clear exception' : 'Save exception'}
                  </button>
                </form>
              </details>
            </div>
          ))}
        </div>
      </section>
    </>
  );
}

function ReferenceLists({
  workspace,
  data,
  message
}: {
  workspace: AdminCustomerWorkspace;
  data: ReferenceListsData;
  message?: string | null;
}) {
  const { customer } = workspace;

  return (
    <>
      <SectionHeader
        title="Reference lists"
        description="FF Admin can inspect and configure customer reference lists without becoming a customer workspace user."
      />
      <section className="cd-body">
        <ReferenceListsPanel
          data={data}
          redirectTo={`/admin/customers/${customer.id}/lists`}
          message={message}
          ffAdminInspecting
        />
      </section>
    </>
  );
}

function Diagnostics({ workspace }: { workspace: AdminCustomerWorkspace }) {
  const { customer, diagnostics } = workspace;

  return (
    <>
      <SectionHeader
        title="Diagnostics and reminders"
        description="Inspect reminder delivery, access state, recent changes, and computed queue visibility."
        action={
          <form action={queueCompanyReminders}>
            <input type="hidden" name="companyId" value={customer.id} />
            <button className="cd-button primary" type="submit">Queue due reminders</button>
          </form>
        }
      />
      <section className="cd-body">
        {diagnostics.missingPrimary.length > 0 && (
          <section className="cd-panel">
            <div className="cd-panel-head"><h2>Missing primary reminder email</h2><span className="cd-chip">{diagnostics.missingPrimary.length}</span></div>
            <p>These open records have no mapped primary email. Separately configured external copies may still send.</p>
            {diagnostics.missingPrimary.map(item => (
              <div className="cd-row diag-row" key={item.id}>
                <Link href={`/admin/companies/${customer.id}/items/${item.id}`}>{item.item_name}</Link>
                <span>{item.owner_current || 'Unassigned'}</span>
                <span>{item.expiration_date ? 'Expires ' + item.expiration_date : 'No expiration date'}</span>
              </div>
            ))}
          </section>
        )}
        <div className="cd-metric-grid">
          <Metric label="Failed reminders" value={diagnostics.failedReminderCount} detail="From latest reminder log rows" />
          <Metric label="Pending invites" value={diagnostics.pendingInviteCount} detail={`${diagnostics.expiredInviteCount} expired`} />
          <Metric label="Invite failures" value={diagnostics.inviteFailures.length} detail="Delivery errors from group sends" />
          <Metric label="First login" value={diagnostics.firstLoginVerified ? 'Yes' : 'No'} detail="Derived from auth last sign-in" />
        </div>

        <div className="cd-section-grid ff-review-grid">
          <section className="cd-panel">
            <div className="cd-panel-head"><h2>Reminder send log</h2><span className="cd-chip info">{diagnostics.reminderLogs.length}</span></div>
            <div className="cd-list">
              <div className="cd-row head diag-row"><span>Recipient</span><span>Subject</span><span>Status</span><span>Scheduled</span></div>
              {diagnostics.reminderLogs.length === 0 ? (
                <div className="cd-row diag-row"><strong>No reminder log rows</strong><span>-</span><span className="cd-chip info">None</span><span>-</span></div>
              ) : diagnostics.reminderLogs.map((log) => (
                <div className="cd-row diag-row" key={log.id}>
                  <strong>{log.recipient_email}</strong>
                  <span>
                    {log.subject}
                    {log.failure_reason && <small className="ff-delivery-error">{log.failure_reason}</small>}
                  </span>
                  <span className={`cd-chip ${statusChip(log.status)}`}>{log.status}</span>
                  <span>{formatDate(log.scheduled_for)}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="cd-panel">
            <div className="cd-panel-head"><h2>Invite send failures</h2><span className={`cd-chip ${diagnostics.inviteFailures.length > 0 ? 'danger' : 'ready'}`}>{diagnostics.inviteFailures.length}</span></div>
            <div className="cd-list">
              <div className="cd-row head invite-failure-row"><span>Email</span><span>Failure</span><span>Recorded</span></div>
              {diagnostics.inviteFailures.length === 0 ? (
                <div className="cd-row invite-failure-row"><strong>No invite failures</strong><span>-</span><span>-</span></div>
              ) : diagnostics.inviteFailures.map((failure) => (
                <div className="cd-row invite-failure-row" key={`${failure.invitationId}-${failure.createdAt}`}>
                  <strong>{failure.email ?? failure.invitationId}</strong>
                  <span>{failure.message}</span>
                  <span>{formatDate(failure.createdAt)}</span>
                </div>
              ))}
            </div>
          </section>

          <section className="cd-panel" id="queue-visibility">
            <div className="cd-panel-head"><h2>Queue visibility</h2><span className="cd-chip ready">Computed</span></div>
            <div className="cd-list">
              <div className="cd-row head visibility-row"><span>User</span><span>Role</span><span>Owner codes</span><span>Visible records</span></div>
              {diagnostics.visibilityRows.length === 0 ? (
                <div className="cd-row visibility-row"><strong>No users yet</strong><span>-</span><span>-</span><span>0</span></div>
              ) : diagnostics.visibilityRows.map((row) => (
                <div className="cd-row visibility-row" key={`${row.email}-${row.label}`}>
                  <strong>{row.label}</strong>
                  <span>{customerRoleLabel[row.role]}</span>
                  <span>{row.codes.length > 0 ? row.codes.join(', ') : 'All/none'}</span>
                  <span>{row.visibleRecords}</span>
                </div>
              ))}
            </div>
          </section>
        </div>
      </section>
    </>
  );
}

function Danger({ workspace }: { workspace: AdminCustomerWorkspace }) {
  const { customer, danger } = workspace;

  return (
    <>
      <SectionHeader
        title="Workbook reset review"
        description="This implementation shows live preflight counts and guardrails only. It does not reset or delete customer data."
      />
      <section className="cd-body">
        <div className="cd-section-grid">
          <section className="cd-panel danger-panel">
            <div className="cd-panel-head">
              <h2>Reset imported workbook data</h2>
              <span className="cd-chip danger">Preflight only</span>
            </div>
            <div className="cd-danger-counts">
              <div><span>Customer ID</span><strong className="mono">{customer.id}</strong></div>
              <div><span>Items</span><strong>{danger.itemCount}</strong></div>
              <div><span>Vessels</span><strong>{danger.vesselCount}</strong></div>
              <div><span>Owner codes</span><strong>{danger.ownerCodeCount}</strong></div>
              <div><span>Active users</span><strong>{danger.activeUserCount}</strong></div>
              <div><span>Pending invites</span><strong>{danger.pendingInviteCount}</strong></div>
            </div>
            <button className="cd-button danger" type="button" disabled>
              <ShieldAlert aria-hidden="true" /> Reset not implemented
            </button>
          </section>

          <section className="cd-panel">
            <div className="cd-panel-head"><h2>Guardrails</h2><span className="cd-chip ready"><CheckCircle2 aria-hidden="true" /> Active</span></div>
            <div className="cd-audit-timeline">
              <div className="cd-audit-item"><strong>No silent deletes</strong><span>Any future destructive action must begin with row counts and exact IDs.</span></div>
              <div className="cd-audit-item"><strong>No open signup</strong><span>Customer users come through controlled FF Admin invite flow.</span></div>
              <div className="cd-audit-item"><strong>No guessed owner mappings</strong><span>Owner codes are explicit customer data from the workbook.</span></div>
            </div>
          </section>
        </div>
      </section>
    </>
  );
}

export default async function CustomerSectionPage({ params, searchParams }: CustomerSectionPageProps) {
  const alias = sectionAliases[params.section];
  if (alias) redirect(`/admin/customers/${params.customerId}/${alias}`);
  if (!validSections.has(params.section)) notFound();

  if (params.section === 'overview' || params.section === 'setup') {
    const state = setupState(await getCustomerDetail(params.customerId));
    const destination = params.section === 'overview' ? state.homeHref : state.href;
    redirect(destination + (searchParams?.message ? '?message=' + encodeURIComponent(searchParams.message) : ''));
  }
  const workspace = await getAdminCustomerWorkspace(params.customerId);
  const referenceLists = params.section === 'lists' || params.section === 'import'
    ? await getReferenceLists(params.customerId)
    : null;

  return (
    <>
      {searchParams?.message ? <div className="cd-inline-message" role="status">{searchParams.message}</div> : null}
      {params.section === 'settings' && <Settings workspace={workspace} />}
      {params.section === 'import' && <Link className="ff-sub" href={`/admin/customers/${params.customerId}/lists`}>Manage reference lists →</Link>}
      {params.section === 'import' && referenceLists ? <ImportReview workspace={workspace} referenceLists={referenceLists} /> : null}
      {params.section === 'lists' && referenceLists ? <ReferenceLists workspace={workspace} data={referenceLists} message={searchParams?.message} /> : null}
      {params.section === 'codes' ? <OwnerCodes workspace={workspace} /> : null}
      {params.section === 'diagnostics' ? <Diagnostics workspace={workspace} /> : null}
      {params.section === 'danger' ? <Danger workspace={workspace} /> : null}
    </>
  );
}
