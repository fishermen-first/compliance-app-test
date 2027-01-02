import 'server-only';

import { createHash } from 'node:crypto';
import { Resend } from 'resend';
import { workspaceToday } from '@/lib/compliance';
import { env } from '@/lib/env';
import { buildReminderEmail, buildSummary } from '@/lib/reminder-email';
import { createAdminClient } from '@/lib/supabase/admin';

const senderEmail = process.env.RESEND_FROM_EMAIL ?? 'FF Compliance <alerts@fishermenfirst.org>';
const batchSize = 25;

type ClaimedReminder = {
  id: string;
  company_id: string;
  item_id: string;
  recipient_email: string;
  scheduled_for: string;
  item_name: string;
  owner_current: string | null;
  start_working_on: string | null;
  expiration_date: string | null;
  status: string;
  instructions: string | null;
  vessel_name: string | null;
};

type ReminderContext = {
  recipientKind: 'office' | 'external';
  ownerName: string;
  ownerEmail: string | null;
};

function relation<T>(value: T | T[] | null | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

async function reminderContext(admin: ReturnType<typeof createAdminClient>, reminder: ClaimedReminder): Promise<ReminderContext> {
  const { data: ownerCode, error } = await admin.from('company_owner_codes')
    .select('display_name, profiles!company_owner_codes_user_id_fkey(full_name, email)')
    .eq('company_id', reminder.company_id)
    .eq('code', reminder.owner_current ?? '').maybeSingle();
  if (error) throw new Error(error.message);
  const profile = relation((ownerCode as any)?.profiles);
  const ownerName = (ownerCode as any)?.display_name ?? profile?.full_name ?? reminder.owner_current ?? 'Office';

  return {
    recipientKind: reminder.owner_current && profile?.email?.trim().toLowerCase() === reminder.recipient_email ? 'office' : 'external',
    ownerName,
    ownerEmail: profile?.email ?? null
  };
}

type Admin = ReturnType<typeof createAdminClient>;
type Outcome = 'sent' | 'failed' | 'skipped';

async function finishUnsent(admin: Admin, id: string, status: 'failed' | 'skipped', reason: string) {
  const { error } = await admin.from('reminder_send_log')
    .update({ status, failure_reason: reason })
    .eq('id', id).eq('status', 'queued').is('sent_at', null);
  if (error) throw new Error(error.message);
  return status;
}

async function externalRecipientActive(admin: Admin, reminder: ClaimedReminder) {
  const { data, error } = await admin.from('compliance_item_notification_recipients')
    .select('recipient_type, recipient_email, contact_group_id')
    .eq('company_id', reminder.company_id).eq('item_id', reminder.item_id);
  if (error) throw new Error(error.message);
  for (const row of data ?? []) {
    if (['additional', 'external'].includes(row.recipient_type) && row.recipient_email.trim().toLowerCase() === reminder.recipient_email) return true;
    if (row.recipient_type !== 'group' || !row.contact_group_id) continue;
    const members = await admin.from('contact_group_members').select('email')
      .eq('company_id', reminder.company_id).eq('group_id', row.contact_group_id);
    if (members.error) throw new Error(members.error.message);
    if (members.data?.some(member => member.email.trim().toLowerCase() === reminder.recipient_email)) return true;
  }
  return false;
}

async function deliver(admin: Admin, resend: Resend, reminder: ClaimedReminder, timezone: string): Promise<Outcome> {
  // Multiple rules may land on the same date. The scheduler normalizes recipient
  // addresses and uses a single scheduled time per workspace day.
  const { data: siblings, error } = await admin.from('reminder_send_log')
    .select('id, status, sent_at, provider_message_id, body, reminder_rule_id')
    .eq('company_id', reminder.company_id).eq('item_id', reminder.item_id)
    .eq('recipient_email', reminder.recipient_email).eq('scheduled_for', reminder.scheduled_for)
    .order('created_at').order('id');
  if (error) throw new Error(error.message);
  const row = siblings?.find(entry => entry.id === reminder.id);
  if (!row || row.status !== 'queued' || row.sent_at) return 'skipped';
  if (row.body || row.provider_message_id) {
    return finishUnsent(admin, row.id, 'failed', 'Prior delivery uncertain. Verify with provider before resending.');
  }
  const [current, rules] = await Promise.all([
    admin.from('compliance_items').select('archived_at, awaiting_schedule, status, owner_current, start_working_on, expiration_date')
      .eq('company_id', reminder.company_id).eq('id', reminder.item_id).single(),
    admin.from('compliance_item_reminder_rules').select('id, active, audience, trigger_type, days_before, repeat_every_days, send_on')
      .eq('company_id', reminder.company_id).eq('item_id', reminder.item_id).eq('active', true)
  ]);
  if (current.error || rules.error) throw new Error('Could not verify reminder eligibility');
  const item = current.data;
  if (item.archived_at || item.awaiting_schedule || ['complete', 'discontinued'].includes(item.status)) {
    return finishUnsent(admin, row.id, 'skipped', 'Record is no longer active');
  }
  const latest = { ...reminder, ...item };
  const context = await reminderContext(admin, latest);
  const scheduled = workspaceToday(timezone, new Date(reminder.scheduled_for));
  const external = context.recipientKind === 'external';
  const allowed = !external || await externalRecipientActive(admin, reminder);
  const eligible = new Set(rules.data.filter(rule => {
    if (!allowed || !['owner', 'external'].includes(rule.audience) || (external && rule.audience !== 'external')) return false;
    switch (rule.trigger_type) {
      case 'on_start_date': return item.start_working_on === scheduled;
      case 'on_specific_date': return rule.send_on === scheduled;
      case 'days_before_expiration': return item.expiration_date &&
        Date.parse(item.expiration_date) - Date.parse(scheduled) === (rule.days_before ?? 0) * 86400000;
      case 'repeat_after_start': return item.status !== 'submitted' && item.start_working_on &&
        item.start_working_on <= scheduled && rule.repeat_every_days && rule.repeat_every_days > 0 &&
        (Date.parse(scheduled) - Date.parse(item.start_working_on)) % (rule.repeat_every_days * 86400000) === 0;
      default: return false;
    }
  }).map(rule => rule.id));
  if (!row.reminder_rule_id || !eligible.has(row.reminder_rule_id)) {
    return finishUnsent(admin, row.id, 'skipped', 'Rule, date or recipient no longer eligible');
  }
  if (siblings?.some(entry => entry.sent_at || entry.status === 'sent' || entry.provider_message_id || entry.body)
      || siblings?.find(entry => entry.status !== 'skipped' && eligible.has(entry.reminder_rule_id ?? ''))?.id !== row.id) {
    return finishUnsent(admin, row.id, 'skipped', 'Duplicate reminder for this record, recipient and time');
  }

  const { subject, body, html } = buildReminderEmail(latest, { ...context, today: workspaceToday(timezone), appBaseUrl: env.appBaseUrl });
  // The scheduler inserts an empty body. Persist the payload exactly once BEFORE
  // contacting Resend. A crash after this point requires review even after the
  // provider's 24-hour deduplication window expires.
  const { data: reserved, error: reserveError } = await admin.from('reminder_send_log')
    .update({ subject, body }).eq('id', row.id).eq('status', 'queued')
    .eq('body', '').is('sent_at', null).is('provider_message_id', null).select('id').maybeSingle();
  if (reserveError) throw new Error(reserveError.message);
  if (!reserved) return 'skipped';

  const key = createHash('sha256').update(JSON.stringify([
    reminder.company_id, reminder.item_id, reminder.recipient_email, reminder.scheduled_for
  ])).digest('hex');
  const payload = { from: senderEmail, to: reminder.recipient_email, subject, text: body, html };
  const providerId = await sendOnce(resend, payload, key);
  if (!providerId) return finishUnsent(admin, row.id, 'failed', 'Delivery unconfirmed. Verify with provider before resending.');

  // A database error is never a reason to issue another email request.
  const { error: updateError } = await admin.from('reminder_send_log')
    .update({ status: 'sent', sent_at: new Date().toISOString(), provider_message_id: providerId, failure_reason: null })
    .eq('id', row.id).is('sent_at', null).select('id').single();
  if (updateError) throw new Error(updateError.message);
  return 'sent';
}

async function sendOnce(resend: Resend, payload: { from: string; to: string; subject: string; text: string; html?: string }, key: string) {
  let providerId: string | undefined;
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt) await new Promise(resolve => setTimeout(resolve, 1000 * attempt));
    try {
      const result = await resend.emails.send(payload, { idempotencyKey: 'compliance/' + key });
      if (result.data?.id) {
        providerId = result.data.id;
        break;
      }
      if (result.error && !['rate_limit_exceeded', 'application_error', 'internal_server_error'].includes(result.error.name)) {
        break;
      }
    } catch {
      // Network outcome unknown. Retry only the identical request with the same key.
    }
  }
  return providerId;
}

async function sendSummary(admin: Admin, resend: Resend, companyId: string, timezone: string, includeWeekly: boolean) {
  const { data, error } = await admin.rpc('reserve_workspace_summary', { target_company_id: companyId, include_weekly: includeWeekly });
  if (error) throw new Error(error.message);
  if (!data?.length) return null;
  const { batch_id, destination, entries } = data[0];
  if (!destination || data.length !== 1 || !Array.isArray(entries) || !entries.length) {
    throw new Error('Inconsistent summary reservation');
  }
  const { subject, body } = buildSummary(entries as Parameters<typeof buildSummary>[0], workspaceToday(timezone), env.appBaseUrl);
  const providerId = await sendOnce(resend, { from: senderEmail, to: destination, subject, text: body }, 'summary/' + batch_id);
  // Never copy a multi-record digest into individual record logs.
  const updated = await admin.from('reminder_send_log').update({
    subject, body: 'Included in workspace summary', status: providerId ? 'sent' : 'failed',
    provider_message_id: providerId ?? null, sent_at: providerId ? new Date().toISOString() : null,
    failure_reason: providerId ? null : 'Summary delivery uncertain. Verify with provider before resending.'
  }).eq('company_id', companyId).eq('summary_id', batch_id).is('sent_at', null).select('id');
  if (updated.error || !updated.data?.length) throw new Error('Could not record summary outcome');
  return { accepted: Boolean(providerId), count: updated.data.length };
}

export async function sendQueuedRemindersForCompany(companyId: string, deadline = Date.now() + 240_000, includeWeekly = false) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error('Missing RESEND_API_KEY.');
  const admin = createAdminClient();
  const company = await admin.from('companies').select('timezone').eq('id', companyId).single();
  if (company.error) throw new Error(company.error.message);
  const timezone = company.data.timezone || 'America/Los_Angeles';
  const resend = new Resend(apiKey);
  const totals = { claimedCount: 0, sentCount: 0, failedCount: 0, skippedCount: 0, incomplete: false };
  while (Date.now() < deadline) {
    const summary = await sendSummary(admin, resend, companyId, timezone, includeWeekly);
    includeWeekly = false;
    if (!summary) break;
    totals.claimedCount += summary.count;
    if (summary.accepted) totals.sentCount++;
    else totals.failedCount++;
  }
  while (Date.now() < deadline) {
    const { data, error } = await admin.rpc('claim_due_reminders', {
      target_company_id: companyId, claim_limit: batchSize
    });
    if (error) throw new Error(error.message);
    const reminders = data ?? [];
    totals.claimedCount += reminders.length;
    for (const reminder of reminders) {
      if (Date.now() >= deadline) return { ...totals, incomplete: true };
      try {
        const outcome = await deliver(admin, resend, reminder, timezone);
        if (outcome === 'sent') totals.sentCount++;
        else if (outcome === 'failed') totals.failedCount++;
        else totals.skippedCount++;
      } catch {
        // Unfinished claims expire in 15 minutes. A reserved payload will be
        // held for reconciliation instead of being sent again.
        totals.failedCount++;
        console.error('Reminder processing failed', { logId: reminder.id });
      }
    }
    if (reminders.length < batchSize) return totals;
  }
  return { ...totals, incomplete: true };
}
