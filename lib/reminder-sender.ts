import 'server-only';

import { createHash } from 'node:crypto';
import { Resend } from 'resend';
import { env } from '@/lib/env';
import { buildReminderEmail } from '@/lib/reminder-email';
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
  const [{ data: additionalRecipient }, { data: ownerCode }] = await Promise.all([
    admin
      .from('compliance_item_notification_recipients')
      .select('recipient_type')
      .eq('item_id', reminder.item_id)
      .eq('recipient_email', reminder.recipient_email)
      .maybeSingle(),
    reminder.owner_current
      ? admin
          .from('company_owner_codes')
          .select('display_name, profiles(full_name, email)')
          .eq('company_id', reminder.company_id)
          .eq('code', reminder.owner_current)
          .maybeSingle()
      : Promise.resolve({ data: null })
  ]);

  const profile = relation((ownerCode as any)?.profiles);
  const ownerName = (ownerCode as any)?.display_name ?? profile?.full_name ?? reminder.owner_current ?? 'Office';

  return {
    recipientKind: ['additional', 'external'].includes(additionalRecipient?.recipient_type ?? '') ? 'external' : 'office',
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

async function deliver(admin: Admin, resend: Resend, reminder: ClaimedReminder): Promise<Outcome> {
  // Multiple rules may land on the same date. The scheduler normalizes recipient
  // addresses and uses a single scheduled time per workspace day.
  const { data: siblings, error } = await admin.from('reminder_send_log')
    .select('id, status, sent_at, provider_message_id, body')
    .eq('company_id', reminder.company_id).eq('item_id', reminder.item_id)
    .eq('recipient_email', reminder.recipient_email).eq('scheduled_for', reminder.scheduled_for)
    .order('created_at').order('id');
  if (error) throw new Error(error.message);
  const row = siblings?.find(entry => entry.id === reminder.id);
  if (!row || row.status !== 'queued' || row.sent_at) return 'skipped';
  if (row.body || row.provider_message_id) {
    return finishUnsent(admin, row.id, 'failed', 'Prior delivery uncertain. Verify with provider before resending.');
  }
  if (siblings?.some(entry => entry.sent_at || entry.status === 'sent' || entry.provider_message_id)
      || siblings?.find(entry => entry.status !== 'skipped')?.id !== row.id) {
    return finishUnsent(admin, row.id, 'skipped', 'Duplicate reminder for this record, recipient and time');
  }

  const context = await reminderContext(admin, reminder);
  const { data: item, error: itemError } = await admin.from('compliance_items')
    .select('archived_at, awaiting_schedule, status').eq('company_id', reminder.company_id)
    .eq('id', reminder.item_id).single();
  if (itemError) throw new Error(itemError.message);
  if (item.archived_at || item.awaiting_schedule || ['complete', 'discontinued'].includes(item.status)) {
    return finishUnsent(admin, row.id, 'skipped', 'Record is no longer active');
  }

  const { subject, body, html } = buildReminderEmail(reminder, { ...context, appBaseUrl: env.appBaseUrl });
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
        return finishUnsent(admin, row.id, 'failed', 'Provider error: ' + result.error.name + '. Verify before resending.');
      }
    } catch {
      // Network outcome unknown. Retry only the identical request with the same key.
    }
  }
  if (!providerId) return finishUnsent(admin, row.id, 'failed', 'Delivery unconfirmed. Verify with provider before resending.');

  // A database error is never a reason to issue another email request.
  const { error: updateError } = await admin.from('reminder_send_log')
    .update({ status: 'sent', sent_at: new Date().toISOString(), provider_message_id: providerId, failure_reason: null })
    .eq('id', row.id).is('sent_at', null).select('id').single();
  if (updateError) throw new Error(updateError.message);
  return 'sent';
}

export async function sendQueuedRemindersForCompany(companyId: string, deadline = Date.now() + 240_000) {
  const apiKey = process.env.RESEND_API_KEY;
  if (!apiKey) throw new Error('Missing RESEND_API_KEY.');
  const admin = createAdminClient();
  const resend = new Resend(apiKey);
  const totals = { claimedCount: 0, sentCount: 0, failedCount: 0, skippedCount: 0, incomplete: false };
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
        const outcome = await deliver(admin, resend, reminder);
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
