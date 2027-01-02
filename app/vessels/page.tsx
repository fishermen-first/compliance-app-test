import Link from 'next/link';
import { CustomerSidebar as AppSidebar } from '@/components/customer-sidebar';
import { workspaceToday, formatDate, expirationBucket, itemHasAnyOwnerCode } from '@/lib/compliance';
import { getCompanyOwnerCodes, getCustomerContext, getCustomerItems } from '@/lib/customer-data';
import { accessRoleLabel, canCreateComplianceItems } from '@/lib/roles';

type VesselRow = {
  id: string;
  name: string;
  active: boolean;
};

export default async function VesselsPage() {
  const { supabase, membership, company, profile, user } = await getCustomerContext();
  const today = workspaceToday(company?.timezone || 'America/Los_Angeles');
  const [{ data: vessels, error }, all, codes] = await Promise.all([
    supabase.from('vessels').select('id, name, active').eq('company_id', membership.company_id).order('name'),
    getCustomerItems(membership.company_id), getCompanyOwnerCodes(membership.company_id)
  ]);

  if (error) throw Error('Vessels could not be loaded');
  const personal = membership.role === 'office_user';
  const mine = codes.filter(code => code.is_assigned_to_current_user).map(code => code.code);
  const items = personal ? all.filter(item => itemHasAnyOwnerCode(item, mine)) : all;
  const vesselRows: VesselRow[] = (vessels ?? []).filter(vessel => !personal || items.some(item => item.vessel_id === vessel.id));
  const open = items.filter(item => !['complete', 'discontinued'].includes(item.status));
  const groups = [...vesselRows, { id: null, name: 'Company-wide', active: true }].map(vessel => {
    const records = open.filter(item => item.vessel_id === vessel.id);
    const overdue = records.filter(item => expirationBucket(item, today) === 'overdue').length;
    const soon = records.filter(item => ['today', 'due'].includes(expirationBucket(item, today) ?? '')).length;
    const next = records.filter(item => item.expiration_date).sort((a,b) => a.expiration_date!.localeCompare(b.expiration_date!))[0];
    return { ...vessel, overdue, soon, next, count: records.length };
  }).sort((a,b) => b.overdue-a.overdue || (a.next?.expiration_date ?? '9999').localeCompare(b.next?.expiration_date ?? '9999'));

  return (
    <div className="app-shell">
      <AppSidebar
        companyName={company?.name ?? 'FF Compliance'}
        userRole={accessRoleLabel(membership.role)}
        userName={profile?.full_name ?? user.email}
        userEmail={user.email}
        activePath="/vessels"
      />
      <main className="workspace list-workspace">
        <header className="list-header">
          <div>
            <p className="eyebrow">Vessels</p>
            <h1>Compliance by vessel</h1>
            <p>{personal ? 'Your assigned records' : 'Workspace records'} · Includes snoozed deadlines.</p>
          </div>
          {canCreateComplianceItems(membership.role) && <Link className="primary-action" href="/items/new">New item</Link>}
        </header>

        <section className="customer-summary-grid" aria-label="Vessel summary">
          <article>
            <span>Active vessels</span>
            <strong>{vesselRows.filter((vessel) => vessel.active).length}</strong>
            <p>{vesselRows.length} total vessel records</p>
          </article>
          <article>
            <span>Open items</span>
            <strong>{open.length}</strong>
            <p>Across vessel and company work</p>
          </article>
          <article>
            <span>Company-wide</span>
            <strong>{open.filter(item => !item.vessel_id).length}</strong>
            <p>Open company records</p>
          </article>
        </section>

        <section className="vessel-card-grid">
          {groups.map(group => (
            <article className="panel vessel-summary-card" key={group.id ?? 'office'}>
              <div>
                <span>{group.id ? group.active ? 'Active vessel' : 'Inactive vessel' : 'Office'}</span>
                <h2>{group.name}</h2>
              </div>
              <dl>
                <div><dt>Open</dt><dd>{group.count}</dd></div>
                <div><dt>Overdue</dt><dd>{group.overdue}</dd></div>
                <div><dt>Today through +30 days</dt><dd>{group.soon}</dd></div>
              </dl>
              <p>{group.next ? group.next.item_name + ' · ' + formatDate(group.next.expiration_date) : 'No open expiration dates'}</p>
              <Link className="secondary-link" href={`/items?vessel=${encodeURIComponent(group.name)}`}>View records</Link>
            </article>
          ))}
        </section>
      </main>
    </div>
  );
}
