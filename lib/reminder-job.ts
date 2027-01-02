import { NextResponse } from 'next/server';
import { sendQueuedRemindersForCompany } from '@/lib/reminder-sender';
import { createAdminClient } from '@/lib/supabase/admin';

function authorized(request: Request) {
  const secret = process.env.CRON_SECRET;
  const header = request.headers.get('authorization') ?? '';
  const token = header.replace(/^Bearer\s+/i, '').trim();

  return Boolean(secret && token && token === secret);
}

export async function runReminderJob(request: Request, schedule: boolean) {
  if (!authorized(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const deadline = Date.now() + 240_000;
  const admin = createAdminClient();
  let queuedCount = 0;
  const { data: companies, error: companiesError } = await admin
    .from('companies')
    .select('id')
    .order('created_at', { ascending: true });

  if (companiesError) {
    return NextResponse.json({ error: companiesError.message }, { status: 500 });
  }

  const results = [];

  for (const company of companies ?? []) {
    try {
      // Reconcile the same workspace day on the backup run. The database
      // deduplicates by rule, recipient and scheduled time, even after sending.
      if (schedule) {
        const scheduled = await admin.rpc('schedule_due_reminders_for_company', { target_company_id: company.id });
        if (scheduled.error) throw new Error(scheduled.error.message);
        queuedCount += scheduled.data ?? 0;
      }
      const result = await sendQueuedRemindersForCompany(company.id, deadline, schedule);
      results.push({ companyId: company.id, ...result });
    } catch (error) {
      results.push({
        companyId: company.id,
        claimedCount: 0,
        sentCount: 0,
        failedCount: 0,
        error: error instanceof Error ? error.message : 'Unknown reminder failure'
      });
    }
  }

  const incomplete = results.some(result => 'error' in result || result.failedCount || result.incomplete);
  if (incomplete) console.error('Reminder run requires review', { companies: results.length });
  return NextResponse.json({ queuedCount, results }, { status: incomplete ? 503 : 200 });
}
