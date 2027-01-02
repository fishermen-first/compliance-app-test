import { AssignmentNotice } from '@/components/assignment-notice';
import { RecordScope } from '@/components/record-scope';
import { RecordLink } from '@/components/record-link';
import Link from 'next/link';
import { fetchAllRows } from '@/lib/fetch-all-rows';
import { Download } from 'lucide-react';
import { CustomerSidebar as AppSidebar } from '@/components/customer-sidebar';
import { formatDate, itemHasAnyOwnerCode } from '@/lib/compliance';
import { getCompanyOwnerCodes, getCustomerContext, getCustomerItems, itemVessel } from '@/lib/customer-data';
import { accessRoleLabel } from '@/lib/roles';

type CompletedPageProps = {
  searchParams?: { collection?: string; year?: string; owner?: string; vessel?: string; sort?: string; dir?: string };
};

type CompleteHistoryRow = {
  item_id: string;
  changed_at: string;
  notes: string | null;
  profiles?: { full_name: string | null; email: string | null } | { full_name: string | null; email: string | null }[] | null;
};

type SortKey = 'item' | 'vessel' | 'owner' | 'completed' | 'by';

const sortKeys = new Set<SortKey>(['item', 'vessel', 'owner', 'completed', 'by']);

function relation<T>(value: T | T[] | null | undefined) {
  return Array.isArray(value) ? value[0] : value;
}

function actorLabel(row: CompleteHistoryRow | undefined) {
  const profile = relation(row?.profiles);
  return profile?.full_name ?? profile?.email ?? '-';
}

function completedHref(searchParams: CompletedPageProps['searchParams'], updates: Record<string, string | null | undefined>) {
  const params = new URLSearchParams();

  for (const key of ['year', 'owner', 'vessel', 'sort', 'dir', 'collection']) {
    const value = Object.prototype.hasOwnProperty.call(updates, key) ? updates[key] : searchParams?.[key as keyof NonNullable<CompletedPageProps['searchParams']>];
    if (value) params.set(key, value);
  }

  const query = params.toString();
  return query ? `/completed?${query}` : '/completed';
}

function csvEscape(value: string | null | undefined) {
  return `"${String(value ?? '').replaceAll('"', '""')}"`;
}

function SortHeader({ label, sortKey, searchParams, sort, dir }: { label: string; sortKey: SortKey; searchParams: CompletedPageProps['searchParams']; sort: SortKey; dir: 'asc' | 'desc' }) {
  const active = sort === sortKey;
  const nextDir = active && dir === 'asc' ? 'desc' : 'asc';

  return (
    <Link className="th-sort" data-sorted={active ? 'true' : undefined} href={completedHref(searchParams, { sort: sortKey, dir: nextDir })} scroll={false}>
      <span>{label}</span>
      <span className="arr">{active ? (dir === 'asc' ? '▲' : '▼') : '↕'}</span>
    </Link>
  );
}

export default async function CompletedPage({ searchParams }: CompletedPageProps) {
  const { membership, company, profile, user, supabase } = await getCustomerContext();
  const [items, ownerCodes] = await Promise.all([getCustomerItems(membership.company_id, { includeArchived: true }), getCompanyOwnerCodes(membership.company_id)]);
  const ownerNames = new Map(ownerCodes.map((owner) => [owner.code, owner.display_name ?? owner.code]));
  const assignedTo = (item: (typeof items)[number]) => item.owner_current ? ownerNames.get(item.owner_current) ?? item.owner_current : 'Unassigned';
  const isUser = membership.role === 'office_user';
  const mine = isUser && searchParams?.collection !== 'all';
  const allScope = isUser && !mine;
  const mapped = ownerCodes.filter(owner => owner.is_assigned_to_current_user).map(owner => owner.code);
  const completedItems = items.filter(item => item.status === 'complete' && (!mine || itemHasAnyOwnerCode(item, mapped)));
  const completeHistory = completedItems.length > 0
    ? await fetchAllRows((from, to) => supabase
        .from('compliance_item_status_history')
        .select('item_id, changed_at, notes, profiles(full_name, email)', { count: 'exact' })
        .eq('company_id', membership.company_id)
        .eq('to_status', 'complete')
        .eq('event_type', 'status_change')
        .order('changed_at', { ascending: false }).order('id')
        .range(from, to))
    : [] as CompleteHistoryRow[];
  const historyByItem = new Map<string, CompleteHistoryRow>();
  ((completeHistory ?? []) as CompleteHistoryRow[]).forEach((row) => {
    if (!historyByItem.has(row.item_id)) historyByItem.set(row.item_id, row);
  });
  const years = Array.from(new Set(completedItems.map((item) => item.completed_at?.slice(0, 4)).filter(Boolean) as string[])).sort((a, b) => b.localeCompare(a));
  const owners = ownerCodes.map((owner) => owner.code).sort();
  const vessels = Array.from(new Set(completedItems.map(itemVessel))).sort();
  const sort = sortKeys.has(searchParams?.sort as SortKey) ? searchParams?.sort as SortKey : 'completed';
  const dir = searchParams?.dir === 'asc' ? 'asc' : 'desc';

  const filtered = completedItems.filter((item) => {
    if (searchParams?.year && item.completed_at?.slice(0, 4) !== searchParams.year) return false;
    if (!mine && searchParams?.owner && item.owner_current !== searchParams.owner) return false;
    if (searchParams?.vessel && itemVessel(item) !== searchParams.vessel) return false;
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    const multiplier = dir === 'desc' ? -1 : 1;
    const aHistory = historyByItem.get(a.id);
    const bHistory = historyByItem.get(b.id);
    const values: Record<SortKey, [string, string]> = {
      item: [a.item_name, b.item_name],
      vessel: [itemVessel(a), itemVessel(b)],
      owner: [assignedTo(a), assignedTo(b)],
      completed: [a.completed_at ?? '', b.completed_at ?? ''],
      by: [actorLabel(aHistory), actorLabel(bHistory)]
    };
    const compared = values[sort][0].localeCompare(values[sort][1]);
    return compared === 0 ? a.item_name.localeCompare(b.item_name) : compared * multiplier;
  });

  const csv = [
    ['Item', 'Vessel', 'Assigned to', 'Completed', 'By', 'Final note', 'Cycle proof', 'Reference link (unverified)', 'Archived', 'Archive reason'].map(csvEscape).join(','),
    ...sorted.map((item) => [
      item.item_name,
      itemVessel(item),
      assignedTo(item),
      item.completed_at ?? '',
      actorLabel(historyByItem.get(item.id)),
      item.status_notes ?? '',
      item.completion_proof_url ?? '',
      item.sharepoint_url ?? '',
      item.archived_at ? 'Yes' : 'No',
      item.archive_reason ?? ''
    ].map(csvEscape).join(','))
  ].join('\n');
  const csvHref = `data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`;
  const userName = profile?.full_name ?? user.email ?? 'User';

  return (
    <div className="app-shell">
      <AppSidebar
        companyName={company?.name ?? 'FF Compliance'}
        userRole={accessRoleLabel(membership.role)}
        userName={userName}
        userEmail={user.email}
        activePath="/completed"
      />
      <main className="workspace list-workspace">
        <header className="list-header">
          <div>
            <h1>Records</h1>
            <p>Completion history and proof, including archived records.</p>
          </div>
          <a className="primary-action" href={csvHref} download="completed-compliance-items.csv">
            <Download aria-hidden="true" />
            <span>Export CSV</span>
          </a>
        </header>

        {isUser && <RecordScope mine={mine}
          personalHref={completedHref(searchParams, { collection: undefined, owner: undefined })}
          allHref={completedHref(searchParams, { collection: 'all', owner: undefined })} />}
        {mine && !mapped.length && <AssignmentNotice />}
        <nav className="work-scope" aria-label="Record view">
          <Link href={allScope ? '/items?collection=all' : '/items'}>Current records</Link>
          <Link className="active" aria-current="page" href={allScope ? '/completed?collection=all' : '/completed'}>Completion history</Link>
          <Link href={allScope ? '/items?view=archived&collection=all' : '/items?view=archived'}>Archived</Link>
        </nav>
        <section className="panel queue-filter-panel" aria-label="Completed filters">
          <details className="owner-fold" open={Boolean(searchParams?.year || searchParams?.owner || searchParams?.vessel)}>
            <summary>Filters</summary>
            <form className="completed-filter-bar" action="/completed">
              {allScope && <input type="hidden" name="collection" value="all" />}
              <input type="hidden" name="sort" value={sort} />
              <input type="hidden" name="dir" value={dir} />
              <label>Year<select name="year" defaultValue={searchParams?.year ?? ''}>
                <option value="">All years</option>
                {years.map(year => <option key={year}>{year}</option>)}
              </select></label>
              {!mine && <label>Owner<select name="owner" defaultValue={searchParams?.owner ?? ''}>
                <option value="">All owners</option>
                {owners.map(owner => <option key={owner} value={owner}>{ownerNames.get(owner) ?? owner}</option>)}
              </select></label>}
              <label>Vessel<select name="vessel" defaultValue={searchParams?.vessel ?? ''}>
                <option value="">All vessels</option>
                {vessels.map(vessel => <option key={vessel}>{vessel}</option>)}
              </select></label>
              <button className="secondary-action" type="submit">Apply</button>
              <Link href={allScope ? '/completed?collection=all' : '/completed'}>Clear</Link>
            </form>
          </details>
        </section>

        <section className="panel list-panel">
          <div className="panel-heading">
            <div>
              <span>{sorted.length} records</span>
              <h2>Completion history</h2>
            </div>
          </div>

          <div className="redesign-table-wrap">
            <table className="redesign-table owner-records" aria-label="Completed compliance records">
              <thead>
                <tr>
                  <th><SortHeader dir={dir} label="Record" searchParams={searchParams} sort={sort} sortKey="item" /></th>
                  <th><SortHeader dir={dir} label="Vessel" searchParams={searchParams} sort={sort} sortKey="vessel" /></th>
                  {!mine && <th><SortHeader dir={dir} label="Assigned to" searchParams={searchParams} sort={sort} sortKey="owner" /></th>}
                  <th><SortHeader dir={dir} label="Completed" searchParams={searchParams} sort={sort} sortKey="completed" /></th>
                  <th><SortHeader dir={dir} label="By" searchParams={searchParams} sort={sort} sortKey="by" /></th>
                  <th>Final note</th>
                  <th>Proof</th>
                </tr>
              </thead>
              <tbody>
                {sorted.length === 0 ? (
                  <tr><td colSpan={mine ? 6 : 7}><div className="empty-state"><h3>No completed records in this view</h3><p>Completed items will appear here once work is marked complete.</p></div></td></tr>
                ) : sorted.map((item) => {
                  const history = historyByItem.get(item.id);
                  return (
                    <tr key={item.id}>
                      <td><RecordLink className="item-link" href={`/items/${item.id}`}>{item.item_name}</RecordLink>{item.archived_at ? <small className="workflow-row-note">Archived · {item.archive_reason}</small> : null}</td>
                      <td data-label="Vessel">{itemVessel(item)}</td>
                      {!mine && <td data-label="Assigned to"><span className="own-chip">{assignedTo(item)}</span></td>}
                      <td data-label="Completed">{formatDate(item.completed_at)}</td>
                      <td data-label="By">{actorLabel(history)}</td>
                      <td data-label="Final note"><span className="cell-note">{item.status_notes ?? history?.notes ?? 'No final note'}</span></td>
                      <td data-label="Proof">{item.completion_proof_url ? <a className="proof-chip" href={item.completion_proof_url}>Cycle proof</a> : <span className="proof-chip is-empty">{item.sharepoint_url ? 'Reference only · verify' : 'None filed'}</span>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </main>
    </div>
  );
}
