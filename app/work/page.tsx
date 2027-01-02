import { CustomerSidebar as AppSidebar } from '@/components/customer-sidebar';
import { CombinedDashboard } from '@/components/combined-dashboard';
import { getCustomerContext } from '@/lib/customer-data';
import { accessRoleLabel } from '@/lib/roles';
import { nextExpectedReminder, workspaceToday } from '@/lib/compliance';
import { fetchAllRows } from '@/lib/fetch-all-rows';
import { getWorkspaceWork } from '@/lib/workspace-work';

type Props = { searchParams?: { owner?: string; view?: string; q?: string; size?: string; vessel?: string; status?: string; page?: string } };

export default async function WorkPage({ searchParams }: Props) {
  const { supabase, user, membership, company, profile } = await getCustomerContext();
  const view = ['snoozed', 'archived', 'awaiting'].includes(searchParams?.view ?? '') ? searchParams!.view! : 'active';
  const work = await getWorkspaceWork({ companyId: membership.company_id, userId: user.id, role: membership.role,
    requestedOwner: searchParams?.owner, includeArchived: view === 'archived', fullName: profile?.full_name, email: profile?.email ?? user.email });
  const today = workspaceToday(company?.timezone || 'America/Los_Angeles');
  const reminderDates: Record<string, string | null> = {};
  if (view === 'active' || view === 'snoozed') {
    try {
      const rules = await fetchAllRows((from, to) => supabase.from('compliance_item_reminder_rules')
        .select('item_id, active, trigger_type, days_before, repeat_every_days, send_on', { count: 'exact' })
        .eq('company_id', membership.company_id).eq('active', true).order('id').range(from, to));
      const byItem = new Map<string, typeof rules>();
      for (const rule of rules) {
        if (!byItem.has(rule.item_id)) byItem.set(rule.item_id, []);
        byItem.get(rule.item_id)!.push(rule);
      }
      for (const item of work.complianceItems) {
        reminderDates[item.id] = nextExpectedReminder(item, byItem.get(item.id) ?? [], today);
      }
    } catch {
      // Keep the queue usable when schedules can't be loaded.
      console.error('Queue reminder dates unavailable');
    }
  }
  const userName = profile?.full_name ?? user.email ?? 'User';
  return <div className="app-shell">
    <AppSidebar companyName={company?.name ?? 'FF Compliance'} userRole={accessRoleLabel(membership.role)} userName={userName} userEmail={user.email} activePath="/work" />
    <CombinedDashboard reminderDates={reminderDates} currentUserId={user.id} {...work}
      ownerNames={Object.fromEntries(work.ownerCodes.map((owner) => [owner.code, owner.display_name ?? owner.code]))}
      timeZone={company?.timezone || 'America/Los_Angeles'} fullQueue vessel={searchParams?.vessel} size={searchParams?.size} queueView={view} query={searchParams?.q ?? ''} statusFilter={searchParams?.status} page={Math.max(1, Number(searchParams?.page) || 1)} />
  </div>;
}
