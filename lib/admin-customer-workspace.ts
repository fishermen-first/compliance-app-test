import 'server-only';

import { getAppAdminClassification } from '@/lib/app-admins';
import {
  getCustomerDetail,
  getCustomerUsers,
  normalizedEmail,
  relation,
  type CustomerDetail,
  type CustomerRole,
  type CustomerUser
} from '@/lib/customer-detail';
import { type Database } from '@/lib/database.types';
import { createAdminClient } from '@/lib/supabase/admin';

type AppRole = Database['public']['Enums']['app_role'];
type ComplianceItemStatus = Database['public']['Enums']['compliance_item_status'];
type RecurrenceUnit = Database['public']['Enums']['recurrence_unit'];
type ReminderStatus = Database['public']['Enums']['reminder_status'];

type ProfileRelation = {
  email: string | null;
  full_name: string | null;
};

type OwnerCodeRow = {
  id: string;
  code: string;
  display_name: string | null;
  user_id: string | null;
  pending_email: string | null;
  handoff_exempt: boolean;
  handoff_exemption_reason: string | null;
  profiles?: ProfileRelation | ProfileRelation[] | null;
};

type ItemRow = {
  archived_at: string | null;
  awaiting_schedule: boolean;
  id: string;
  vessel_id: string | null;
  owner_current: string | null;
  compliance_item_owner_codes: { owner_code: string }[];
  item_name: string;
  period_label: string | null;
  status: ComplianceItemStatus;
  recurrence_unit: RecurrenceUnit;
  start_working_on: string | null;
  expiration_date: string | null;
  source_sheet: string | null;
  source_row_number: number | null;
  updated_at: string;
};

type ImportRunRow = {
  id: string;
  sheet_name: string;
  workbook_name: string | null;
  record_count: number;
  vessel_count: number;
  owner_code_count: number;
  warning_count: number;
  issue_count: number;
  safe_create_count: number;
  safe_update_count: number;
  skipped_count: number;
  mode: string;
  status: string;
  detected_format: string | null;
  template_version: string | null;
  parser_version: string | null;
  applied_from_run_id: string | null;
  applied_run_id: string | null;
  applied_at: string | null;
  imported_by: string | null;
  created_at: string;
};

type ImportWarningRow = {
  id: string;
  row_number: number | null;
  issue: string;
  value: string | null;
  severity: string;
};

type ImportIssueRow = {
  id: string;
  source_row_number: number | null;
  issue_type: string;
  severity: string;
  message: string;
  status: string;
  details: Record<string, unknown> | null;
};

type ReminderLogRow = {
  id: string;
  recipient_email: string;
  status: ReminderStatus;
  failure_reason: string | null;
  scheduled_for: string;
  subject: string;
};

type AuditRow = {
  id: string;
  action: string;
  entity_type: string;
  created_at: string;
  metadata: unknown;
};

type OwnerCodeStatus = 'mapped' | 'pending' | 'needs-email' | 'exempt' | 'invalid-admin-email';

type InviteFailureRow = {
  invitationId: string;
  email: string | null;
  message: string;
  createdAt: string;
};

export type AdminCustomerWorkspace = {
  customer: CustomerDetail;
  importReview: {
    latestRun: ImportRunRow | null;
    history: ImportRunRow[];
    warnings: ImportWarningRow[];
    issues: ImportIssueRow[];
    metrics: {
      importedRecords: number;
      warningCount: number;
      issueCount: number;
      safeCreateCount: number;
      safeUpdateCount: number;
      skippedCount: number;
      companyWideCount: number;
      vesselCount: number;
      manualRecurrenceCount: number;
      missingDateCount: number;
      periodLabelCount: number;
      periodLabels: string[];
    };
    sampleItems: ItemRow[];
  };
  ownerCodeRows: Array<{
    id: string;
    code: string;
    records: number;
    displayName: string | null;
    loginEmail: string | null;
    handoffExempt: boolean;
    handoffExemptionReason: string | null;
    status: OwnerCodeStatus;
  }>;
  users: CustomerUser[];
  diagnostics: {
    reminderLogs: ReminderLogRow[];
    inviteFailures: InviteFailureRow[];
    missingPrimary: Array<Pick<ItemRow, 'id' | 'item_name' | 'expiration_date' | 'owner_current'>>;
    failedReminderCount: number;
    pendingInviteCount: number;
    expiredInviteCount: number;
    firstLoginVerified: boolean;
    statusChangeCount: number;
    auditRows: AuditRow[];
    visibilityRows: Array<{
      label: string;
      email: string | null;
      role: CustomerRole;
      codes: string[];
      visibleRecords: number;
      note: string;
    }>;
  };
  danger: {
    itemCount: number;
    vesselCount: number;
    ownerCodeCount: number;
    activeUserCount: number;
    pendingInviteCount: number;
    recentActivityCount: number;
  };
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function stringValue(value: unknown) {
  return typeof value === 'string' ? value : '';
}

function statusForOwner(owner: OwnerCodeRow, appAdminEmails: Set<string>): OwnerCodeStatus {
  const profile = relation(owner.profiles);
  const loginEmail = normalizedEmail(profile?.email ?? owner.pending_email);

  if (loginEmail && appAdminEmails.has(loginEmail)) return 'invalid-admin-email';
  if (owner.handoff_exempt && owner.handoff_exemption_reason?.trim()) return 'exempt' as const;
  if (owner.user_id) return 'mapped' as const;
  if (owner.pending_email) return 'pending' as const;
  return 'needs-email' as const;
}

function inviteFailuresFromAudit(row: AuditRow): InviteFailureRow[] {
  if (row.action !== 'handoff_invites_sent' || !isRecord(row.metadata)) return [];

  const failures = row.metadata.failedInvitations;
  if (!Array.isArray(failures)) return [];

  return failures.flatMap((failure) => {
    if (!isRecord(failure)) return [];

    const invitationId = stringValue(failure.invitationId);
    const message = stringValue(failure.message) || 'Unknown invite send failure';

    return [{
      invitationId,
      email: stringValue(failure.email) || null,
      message,
      createdAt: row.created_at
    }];
  });
}

function visibleRecordsFor(user: CustomerUser, items: ItemRow[]) {
  if (user.role === 'owner') return items.length;
  return items.filter(item => item.compliance_item_owner_codes.length
    ? item.compliance_item_owner_codes.some(row => user.codes.includes(row.owner_code))
    : item.owner_current && user.codes.includes(item.owner_current)).length;
}

export async function getAdminCustomerWorkspace(customerId: string): Promise<AdminCustomerWorkspace> {
  const admin = createAdminClient();
  const classification = await getAppAdminClassification();

  if (classification.status === 'unverified') {
    throw new Error('FF-admin classification could not be verified.');
  }

  const [
    customer,
    users,
    itemsResult,
    ownerCodesResult,
    latestImportResult,
    reminderLogsResult,
    statusHistoryResult,
    auditResult,
    inviteAuditResult
  ] = await Promise.all([
    getCustomerDetail(customerId),
    getCustomerUsers(customerId),
    admin
      .from('compliance_items')
      .select('id, archived_at, awaiting_schedule, vessel_id, owner_current, compliance_item_owner_codes(owner_code), item_name, period_label, status, recurrence_unit, start_working_on, expiration_date, source_sheet, source_row_number, updated_at')
      .eq('company_id', customerId)
      .order('source_row_number', { ascending: true, nullsFirst: false }),
    admin
      .from('company_owner_codes')
      .select('id, code, display_name, user_id, pending_email, handoff_exempt, handoff_exemption_reason, profiles!company_owner_codes_user_id_fkey(email, full_name)')
      .eq('company_id', customerId)
      .order('code'),
    admin
      .from('company_import_runs')
      .select('id, sheet_name, workbook_name, record_count, vessel_count, owner_code_count, warning_count, issue_count, safe_create_count, safe_update_count, skipped_count, mode, status, detected_format, template_version, parser_version, applied_from_run_id, applied_run_id, applied_at, imported_by, created_at')
      .eq('company_id', customerId)
      .order('created_at', { ascending: false })
      .limit(10),
    admin
      .from('reminder_send_log')
      .select('id, recipient_email, status, failure_reason, scheduled_for, subject')
      .eq('company_id', customerId)
      .order('scheduled_for', { ascending: false })
      .limit(8),
    admin
      .from('compliance_item_status_history')
      .select('id', { count: 'exact', head: true })
      .eq('company_id', customerId),
    admin
      .from('audit_log')
      .select('id, action, entity_type, created_at, metadata')
      .eq('company_id', customerId)
      .order('created_at', { ascending: false })
      .limit(8),
    admin
      .from('audit_log')
      .select('id, action, entity_type, created_at, metadata')
      .eq('company_id', customerId)
      .eq('action', 'handoff_invites_sent')
      .order('created_at', { ascending: false })
      .limit(25)
  ]);

  const results = [
    itemsResult,
    ownerCodesResult,
    latestImportResult,
    reminderLogsResult,
    statusHistoryResult,
    auditResult,
    inviteAuditResult
  ];
  const firstError = results.find((result) => result.error)?.error;
  if (firstError) throw new Error(firstError.message);

  const items = (itemsResult.data ?? []) as ItemRow[];
  const ownerCodes = (ownerCodesResult.data ?? []) as unknown as OwnerCodeRow[];
  const history = (latestImportResult.data ?? []) as ImportRunRow[];
  const latestRun = history[0] ?? null;
  const issueRunId = latestRun?.mode === 'apply'
    ? latestRun.applied_from_run_id ?? latestRun.id
    : latestRun?.id ?? null;
  const warningsResult = latestRun
    ? await admin
        .from('company_import_warnings')
        .select('id, row_number, issue, value, severity')
        .eq('import_run_id', latestRun.id)
        .order('row_number', { ascending: true, nullsFirst: false })
        .limit(50)
    : { data: [], error: null };
  const issuesResult = issueRunId
    ? await admin
        .from('compliance_import_issues')
        .select('id, source_row_number, issue_type, severity, message, status, details')
        .eq('import_run_id', issueRunId)
        .order('source_row_number', { ascending: true, nullsFirst: false })
        .limit(75)
    : { data: [], error: null };

  if (warningsResult.error) throw new Error(warningsResult.error.message);
  if (issuesResult.error) throw new Error(issuesResult.error.message);

  const ownerCounts = new Map(customer.ownerCodes.map(owner => [owner.code, owner.records]));
  const appAdminEmails = classification.appAdminEmails;
  const ownerCodeRows: AdminCustomerWorkspace['ownerCodeRows'] = ownerCodes.map((owner) => {
    const profile = relation(owner.profiles);
    return {
      id: owner.id,
      code: owner.code,
      records: ownerCounts.get(owner.code) ?? 0,
      displayName: owner.display_name,
      loginEmail: profile?.email ?? owner.pending_email,
      handoffExempt: owner.handoff_exempt,
      handoffExemptionReason: owner.handoff_exemption_reason,
      status: statusForOwner(owner, appAdminEmails)
    };
  });

  const mappedCodes = new Set(ownerCodes.filter(owner => owner.user_id && relation(owner.profiles)?.email?.trim()).map(owner => owner.code));
  const missingPrimary = items.filter(item => !item.archived_at && !item.awaiting_schedule &&
    !['complete', 'discontinued'].includes(item.status) && !mappedCodes.has(item.owner_current ?? ''))
    .sort((a,b) => (a.expiration_date ?? '9999').localeCompare(b.expiration_date ?? '9999'));
  const reminderLogs = (reminderLogsResult.data ?? []) as ReminderLogRow[];
  const auditRows = (auditResult.data ?? []) as AuditRow[];
  const inviteFailures = ((inviteAuditResult.data ?? []) as AuditRow[]).flatMap(inviteFailuresFromAudit);
  const activeUsers = users.filter((user) => user.kind === 'membership' && user.status === 'active');
  const periodLabels = Array.from(new Set(items.map((item) => item.period_label).filter(Boolean) as string[])).sort();

  return {
    customer,
    importReview: {
      latestRun,
      history,
      warnings: (warningsResult.data ?? []) as ImportWarningRow[],
      issues: (issuesResult.data ?? []) as ImportIssueRow[],
      metrics: {
        importedRecords: latestRun?.record_count ?? customer.itemCount,
        warningCount: latestRun?.warning_count ?? 0,
        issueCount: latestRun?.issue_count ?? 0,
        safeCreateCount: latestRun?.safe_create_count ?? 0,
        safeUpdateCount: latestRun?.safe_update_count ?? 0,
        skippedCount: latestRun?.skipped_count ?? 0,
        companyWideCount: items.filter((item) => !item.vessel_id).length,
        vesselCount: customer.vesselCount,
        manualRecurrenceCount: items.filter((item) => item.recurrence_unit === 'manual' || item.recurrence_unit === 'none').length,
        missingDateCount: items.filter((item) => !item.start_working_on || !item.expiration_date).length,
        periodLabelCount: items.filter((item) => item.period_label).length,
        periodLabels
      },
      sampleItems: items.slice(0, 8)
    },
    ownerCodeRows,
    users,
    diagnostics: {
      reminderLogs,
      missingPrimary,
      inviteFailures,
      failedReminderCount: reminderLogs.filter((log) => log.status === 'failed').length,
      pendingInviteCount: users.filter((user) => user.status === 'pending').length,
      expiredInviteCount: users.filter((user) => user.status === 'expired').length,
      firstLoginVerified: activeUsers.some((user) => Boolean(user.lastLoginAt)),
      statusChangeCount: statusHistoryResult.count ?? 0,
      auditRows,
      visibilityRows: users.map((user) => ({
        label: user.name ?? user.email ?? 'Customer user',
        email: user.email,
        role: user.role,
        codes: user.codes,
        visibleRecords: visibleRecordsFor(user, items),
        note: user.role === 'owner' ? 'Workspace owner sees all workspace items' : 'Derived from assigned owner codes'
      }))
    },
    danger: {
      itemCount: customer.itemCount,
      vesselCount: customer.vesselCount,
      ownerCodeCount: customer.ownerCodeCount,
      activeUserCount: users.filter((user) => user.status === 'active').length,
      pendingInviteCount: users.filter((user) => user.status === 'pending' || user.status === 'expired').length,
      recentActivityCount: auditRows.length
    }
  };
}
