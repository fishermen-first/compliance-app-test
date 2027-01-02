'use server';

import { redirect } from 'next/navigation';
import { revalidatePath } from 'next/cache';
import { getCustomerContext } from '@/lib/customer-data';

export async function saveWorkspaceReminders(form: FormData) {
  const { supabase, membership } = await getCustomerContext({ requireWritable: true });
  if (membership.role !== 'owner' || form.get('workspace') !== membership.company_id) throw Error('Workspace owner required');
  const days = String(form.get('days') ?? '').split(',').map(value => value.trim());
  if (days.length > 12 || days.some(value => !/^\d{1,3}$/.test(value) || Number(value)>365)) {
    redirect('/settings?message=Enter+1+to+12+whole+numbers+from+0+to+365#email-settings');
  }
  const { error } = await supabase.from('workspace_reminder_settings').upsert({
    company_id: membership.company_id, on_start: form.has('start'),
    lead_days: [...new Set(days.map(Number))].sort((a,b) => b-a),
    daily_summary: form.has('daily'), weekly_overdue: form.has('weekly')
  });
  if (error) throw Error('Could not save reminder preferences');
  revalidatePath('/settings');
  revalidatePath('/items/new');
  redirect('/settings?message=Reminder+preferences+saved#email-settings');
}
