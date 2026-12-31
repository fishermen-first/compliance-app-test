import { notFound, redirect } from 'next/navigation';
import { AdminRecords } from '@/components/admin/admin-records';
import { displayState, itemIsOverdue, workspaceToday } from '@/lib/compliance';
import { getCustomerItems, itemVessel } from '@/lib/customer-data';
import { createClient } from '@/lib/supabase/server';

export default async function RecordsPage({ params }: { params: { customerId: string } }) {
  const supabase = createClient();
  const { data: isAdmin } = await supabase.rpc('is_app_admin');
  if (!isAdmin) redirect('/');

  const { customerId } = params;
  const { data: company, error } = await supabase.from('companies').select('timezone').eq('id', customerId).maybeSingle();
  if (error) throw new Error('Could not verify the company.');
  if (!company) notFound();

  const today = workspaceToday(company.timezone);
  const items = await getCustomerItems(customerId, { includeArchived: true });
  const records = items.map(item => ({
    id: item.id,
    name: item.item_name,
    number: item.item_number,
    vessel: itemVessel(item),
    expires: item.expiration_date,
    status: displayState(item, today),
    overdue: itemIsOverdue(item, today),
    archived: Boolean(item.archived_at)
  }));
  records.sort((a, b) => (a.expires ?? '9999').localeCompare(b.expires ?? '9999') || a.name.localeCompare(b.name));
  return <AdminRecords key={customerId} customerId={customerId} records={records} />;
}
