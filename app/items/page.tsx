import { AssignmentNotice } from '@/components/assignment-notice';
import { RecordScope } from '@/components/record-scope';
import { columnParam, recordPage } from '@/lib/record-navigation';
import { summarizeAttention } from '@/lib/attention';
import { RecordLink } from '@/components/record-link';
import Link from 'next/link';
import { type ReactNode } from 'react';
import { ChevronDown, Columns3, Plus } from 'lucide-react';
import { ItemQueueControls } from '@/components/item-queue-controls';
import { CustomerSidebar as AppSidebar } from '@/components/customer-sidebar';
import { StatusBadge } from '@/components/status-badge';
import { type ComplianceItem, displayState, complianceStatusFilterOptions as statusFilterOptions, matchesComplianceStatus, formatDate, itemIsOverdue, itemIsSnoozed, matchesSearch, workspaceToday, itemHasAnyOwnerCode } from '@/lib/compliance';
import { getCompanyOwnerCodes, getCustomerContext, getCustomerItems, itemVessel } from '@/lib/customer-data';
import { accessRoleLabel, canCreateComplianceItems } from '@/lib/roles';

type ItemsPageProps = {
  searchParams?: {
    q?: string;
    view?: string;
    status?: string;
    owner?: string;
    vessel?: string;
    area?: string;
    sort?: string;
    dir?: string;
    columns?: string;
    card?: string;
    scope?: string;
    collection?: string;
    size?: string;
    page?: string;
  };
};

type ColumnKey = 'item' | 'vessel' | 'owner' | 'agency' | 'frequency' | 'start' | 'expiration' | 'status' | 'note' | 'itemNumber';
type SortKey = 'item' | 'vessel' | 'owner' | 'agency' | 'frequency' | 'start' | 'expiration' | 'status';



const columns: Array<{ key: ColumnKey; label: string }> = [
  { key: 'item', label: 'Record' },
  { key: 'vessel', label: 'Vessel' },
  { key: 'owner', label: 'Assigned to' },
  { key: 'agency', label: 'Agency' },
  { key: 'frequency', label: 'Frequency' },
  { key: 'start', label: 'Start' },
  { key: 'expiration', label: 'Expiration' },
  { key: 'status', label: 'Status' },
  { key: 'note', label: 'Latest note' },
  { key: 'itemNumber', label: 'Record #' }
];

const defaultColumns: ColumnKey[] = ['item', 'vessel', 'owner', 'expiration', 'status'];
const sortKeys = new Set<SortKey>(['item', 'vessel', 'owner', 'agency', 'frequency', 'start', 'expiration', 'status']);

function selectedColumns(value?: string) {
  const requested = (value ?? '')
    .split(',')
    .map((column) => column.trim())
    .filter((column): column is ColumnKey => columns.some((candidate) => candidate.key === column));
  const unique = Array.from(new Set(requested));
  return unique.length > 0 ? unique : defaultColumns;
}

function itemsHref(searchParams: ItemsPageProps['searchParams'], updates: Record<string, string | null | undefined>) {
  const params = new URLSearchParams();

  for (const key of ['q', 'view', 'status', 'owner', 'vessel', 'area', 'sort', 'dir', 'columns', 'card', 'scope', 'collection', 'size', 'page']) {
    const value = Object.prototype.hasOwnProperty.call(updates, key) ? updates[key] : searchParams?.[key as keyof NonNullable<ItemsPageProps['searchParams']>];
    if (value) params.set(key, value);
  }

  const query = params.toString();
  return query ? `/items?${query}` : '/items';
}

function sortValue(item: ComplianceItem, sort: SortKey, today: string) {
  if (sort === 'owner') return item.owner_current ?? '';
  if (sort === 'vessel') return itemVessel(item);
  if (sort === 'item') return item.item_name;
  if (sort === 'agency') return item.agency_type ?? '';
  if (sort === 'frequency') return item.frequency_label ?? '';
  if (sort === 'start') return item.start_working_on ?? '9999-12-31';
  if (sort === 'expiration') return item.expiration_date ?? '9999-12-31';
  return operationalStatusRank(item, today);
}

function operationalStatusRank(item: ComplianceItem, today: string) {
  if (itemIsOverdue(item, today)) return 0;
  if (displayState(item, today) === 'Due') return 1;
  if (item.status === 'in_progress') return 2;
  if (item.status === 'submitted') return 3;
  if (displayState(item, today) === 'Not due yet') return 4;
  if (item.status === 'complete') return 5;
  return 6;
}

function compareSortValues(left: string | number, right: string | number) {
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  return String(left).localeCompare(String(right));
}

function sortItems(items: ComplianceItem[], sort: SortKey, dir: 'asc' | 'desc', today: string) {
  const multiplier = dir === 'desc' ? -1 : 1;
  return [...items].sort((a, b) => {
    const compared = compareSortValues(sortValue(a, sort, today), sortValue(b, sort, today));
    if (compared !== 0) return compared * multiplier;

    const startCompared = String(a.start_working_on ?? '9999-12-31').localeCompare(String(b.start_working_on ?? '9999-12-31'));
    if (startCompared !== 0) return startCompared;

    const expirationCompared = String(a.expiration_date ?? '9999-12-31').localeCompare(String(b.expiration_date ?? '9999-12-31'));
    return expirationCompared === 0 ? a.item_name.localeCompare(b.item_name) : expirationCompared;
  });
}

function SortHeader({ column, searchParams, sort, dir }: { column: { key: ColumnKey; label: string }; searchParams: ItemsPageProps['searchParams']; sort: SortKey; dir: 'asc' | 'desc' }) {
  if (!sortKeys.has(column.key as SortKey)) return <span>{column.label}</span>;

  const key = column.key as SortKey;
  const active = sort === key;
  const nextDir = active && dir === 'asc' ? 'desc' : 'asc';

  return (
    <Link className="th-sort" data-sorted={active ? 'true' : undefined} href={itemsHref(searchParams, { sort: key, dir: nextDir, page: undefined })} scroll={false}>
      <span>{column.label}</span>
      <span className="arr">{active ? (dir === 'asc' ? '▲' : '▼') : '↕'}</span>
    </Link>
  );
}

function ColumnChooser({ searchParams, visibleColumns, mine }: { mine: boolean; searchParams: ItemsPageProps['searchParams']; visibleColumns: ColumnKey[] }) {
  return (
    <details className="column-menu">
      <summary><Columns3 aria-hidden="true" /> Columns</summary>
      <div className="colpop">
        {columns.filter(column => !mine || column.key !== 'owner').map((column) => {
          const nextColumns = visibleColumns.includes(column.key)
            ? visibleColumns.filter((key) => key !== column.key)
            : [...visibleColumns, column.key];
          const safeColumns = nextColumns.length > 0 ? nextColumns : visibleColumns;
          const value = columnParam(safeColumns, defaultColumns);

          return (
            <Link className={visibleColumns.includes(column.key) ? 'active' : ''} href={itemsHref(searchParams, { columns: value, page: undefined })} key={column.key} scroll={false}>
              <span>{column.label}</span>
              <span>{visibleColumns.includes(column.key) ? '✓' : ''}</span>
            </Link>
          );
        })}
      </div>
    </details>
  );
}

function FilterMenu({ label, selectedLabel, children }: { label: string; selectedLabel: string; children: ReactNode }) {
  return (
    <details className="filter-chip-menu">
      <summary>{label}: {selectedLabel}<ChevronDown aria-hidden="true" size={16} /></summary>
      <div className="filter-pop">{children}</div>
    </details>
  );
}

function ItemCell({ item, column, today }: { item: ComplianceItem; column: ColumnKey; today: string }) {
  if (column === 'item') {
    return (
      <td data-column="item">
        <RecordLink className="item-link" href={`/items/${item.id}`}>
          <span>{item.item_name}</span>
          <small className="subline">{item.compliance_area ?? 'Other'}</small>
          {itemIsSnoozed(item, today) ? <small className="subline">Snoozed until {formatDate(item.snoozed_until ?? null)}</small> : null}
          {item.archived_at ? <small className="subline">Archived · {item.archive_reason}</small> : null}
        </RecordLink>
      </td>
    );
  }
  if (column === 'vessel') return <td data-column="vessel" data-label="Vessel">{itemVessel(item)}</td>;
  if (column === 'owner') return <td data-column="owner" data-label="Assigned to"><span className="own-chip">{item.owner_current ?? '—'}</span></td>;
  if (column === 'agency') return <td data-column="agency" data-label="Agency">{item.agency_type ?? '-'}</td>;
  if (column === 'frequency') return <td data-column="frequency" data-label="Frequency">{item.frequency_label ?? '-'}</td>;
  if (column === 'start') return <td data-column="start" data-label="Start">{formatDate(item.start_working_on)}</td>;
  if (column === 'expiration') return <td data-column="expiration" data-label="Expiration">{formatDate(item.expiration_date)}</td>;
  if (column === 'status') return <td data-column="status" data-label="Status"><StatusBadge item={item} today={today} /></td>;
  if (column === 'note') return <td data-column="note" data-label="Latest note"><span className="cell-note">{item.status_notes || 'No note yet'}</span></td>;
  return <td data-column="itemNumber" data-label="Record #">{item.item_number ?? '-'}</td>;
}

export default async function ItemsPage({ searchParams }: ItemsPageProps) {
  const { membership, company, profile, user } = await getCustomerContext();
  const [workspaceItems, ownerCodes] = await Promise.all([
    getCustomerItems(membership.company_id, { includeArchived: true }),
    getCompanyOwnerCodes(membership.company_id)
  ]);
  const isUser = membership.role === 'office_user';
  const mine = isUser && (searchParams?.collection !== 'all' || Boolean(searchParams?.card));
  const mappedCodes = ownerCodes.filter((owner) => owner.is_assigned_to_current_user).map((owner) => owner.code);
  const collection = mine ? workspaceItems.filter(item => itemHasAnyOwnerCode(item, mappedCodes)) : workspaceItems;
  const nonArchived = collection.filter(item => !item.archived_at);
  const today = workspaceToday(company?.timezone || 'America/Los_Angeles');
  const view = ['snoozed', 'awaiting', 'archived'].includes(searchParams?.view ?? '') ? searchParams!.view! : 'all';
  const allItems = view === 'archived' ? collection : nonArchived;
  const switchScope = (collection?: string) => itemsHref(searchParams, {
    collection, scope: undefined, card: undefined, owner: undefined, page: undefined
  });
  const canManageItem = (item: ComplianceItem) => membership.role === 'owner' || (membership.role === 'office_user' && itemHasAnyOwnerCode(item, mappedCodes));
  const canCreateItems = canCreateComplianceItems(membership.role);
  const owners = ownerCodes.map((owner) => owner.code).sort();
  const vessels = Array.from(new Set(allItems.map(itemVessel))).sort();
  const card = searchParams?.card;
  const deadlineFilter = card === 'overdue' || card === 'today' || card === 'due';
  const sort = sortKeys.has(searchParams?.sort as SortKey) ? searchParams?.sort as SortKey : deadlineFilter ? 'expiration' : 'status';
  const dir = searchParams?.dir === 'desc' ? 'desc' : 'asc';
  const chosen = selectedColumns(searchParams?.columns);
  const personalColumns = chosen.filter(column => column !== 'owner');
  const visibleColumns: ColumnKey[] = mine ? (personalColumns.length ? personalColumns : ['item']) : chosen;
  const q = (searchParams?.q ?? '').trim().toLowerCase();
  const everyone = searchParams?.scope === 'all' && ['owner', 'office_admin'].includes(membership.role);
  let records = allItems;
  if (deadlineFilter) {
    const scoped = everyone ? allItems : allItems.filter((item) => itemHasAnyOwnerCode(item, mappedCodes));
    const summary = summarizeAttention(scoped, [], today);
    records = summary.deadlines[card];
  }

  const filteredItems = sortItems(records.filter((item) => {
    if (view === 'archived' ? !item.archived_at : Boolean(item.archived_at)) return false;
    if (view === 'snoozed' && !itemIsSnoozed(item, today)) return false;
    if (view === 'awaiting' && !item.awaiting_schedule) return false;
    if (q) {
      if (!matchesSearch(q, [item.item_name, itemVessel(item), item.item_number])) return false;
    }
    if (!matchesComplianceStatus(item, searchParams?.status, today)) return false;
    if (!mine && searchParams?.owner && !itemHasAnyOwnerCode(item, [searchParams.owner])) return false;
    if (searchParams?.vessel && itemVessel(item) !== searchParams.vessel) return false;
    return true;
  }), sort, dir, today);

  const pageSize = searchParams?.size === '50' ? 50 : searchParams?.size === '25' ? 25 : 10;
  const totalPages = Math.max(1, Math.ceil(filteredItems.length / pageSize));
  const page = recordPage(searchParams?.page, totalPages);
  const startIndex = (page - 1) * pageSize;
  const pagedItems = filteredItems.slice(startIndex, startIndex + pageSize);
  const showingStart = filteredItems.length === 0 ? 0 : startIndex + 1;
  const showingEnd = Math.min(startIndex + pageSize, filteredItems.length);
  const userName = profile?.full_name ?? user.email ?? 'User';
  const statusLabel = statusFilterOptions.find((option) => option.value === searchParams?.status)?.label ?? 'All';
  const vesselLabel = searchParams?.vessel ?? 'All';
  const ownerLabel = searchParams?.owner ?? 'All';

  return (
    <div className="app-shell">
      <AppSidebar
        companyName={company?.name ?? 'FF Compliance'}
        userRole={accessRoleLabel(membership.role)}
        userName={userName}
        userEmail={user.email}
        activePath="/items"
      />
      <main className="workspace list-workspace">
        <header className="list-header">
          <div>
            <h1>Records</h1>
            <p>{mine ? 'Assigned to me' : 'Workspace total'}: {collection.length} · {nonArchived.length} current · {collection.length - nonArchived.length} archived</p>
          </div>
          <div className="header-action-row">
            {canCreateItems ? (
              <Link className="primary-action" href="/items/new">
                <Plus aria-hidden="true" />
                <span>Add record</span>
              </Link>
            ) : null}
          </div>
        </header>

        {isUser && <RecordScope mine={mine} personalHref={switchScope()} allHref={switchScope('all')} />}
        {mine && !mappedCodes.length && <AssignmentNotice />}
        {records !== allItems && <p>{card === 'due' ? 'Expires in 1–30 days' : card === 'today' ? 'Expires today' : 'Overdue compliance'} · {everyone ? 'Everyone' : 'Mine'} · Includes snoozed records. <Link href={itemsHref(searchParams, { card: undefined, scope: undefined, page: undefined })}>Clear dashboard filter</Link></p>}
        <nav className="work-scope" aria-label="Record view">
          <Link aria-current={view !== 'archived' ? 'page' : undefined} className={view !== 'archived' ? 'active' : ''} href={itemsHref(searchParams, { card: undefined, scope: undefined, view: undefined, page: undefined })}>Current records</Link>
          <Link href={isUser && !mine ? '/completed?collection=all' : '/completed'}>Completion history</Link>
          <Link aria-current={view === 'archived' ? 'page' : undefined} className={view === 'archived' ? 'active' : ''} href={itemsHref(searchParams, { card: undefined, scope: undefined, view: 'archived', page: undefined })}>Archived</Link>
        </nav>
        <section className="panel queue-filter-panel" aria-label="Record filters">
          <div className="queue-tools">
            <form action="/items" className="search-form">
              {(['view', 'owner', 'vessel', 'status', 'sort', 'dir', 'columns', 'card', 'scope', 'collection', 'size'] as const).map((key) => searchParams?.[key] ? <input key={key} name={key} type="hidden" value={searchParams[key]} /> : null)}
              <input name="q" defaultValue={searchParams?.q ?? ''} aria-label="Search compliance records" placeholder="Search records" />
              <button className="secondary-action" type="submit">Search</button>
            </form>
            <details className="owner-fold" open={Boolean(searchParams?.owner || searchParams?.vessel || searchParams?.status || ['snoozed', 'awaiting'].includes(view))}>
              <summary>Filters</summary>
              <div className="filter-chip-bar">
                {view !== 'archived' && <FilterMenu label="Schedule" selectedLabel={view === 'snoozed' ? 'Snoozed' : view === 'awaiting' ? 'Awaiting schedule' : 'All'}>
                  {['all', 'snoozed', 'awaiting'].map((key) => <Link key={key} className={view === key ? 'active' : ''} href={itemsHref(searchParams, { view: key === 'all' ? undefined : key, page: undefined })}>{key === 'all' ? 'All' : key === 'snoozed' ? 'Snoozed' : 'Awaiting schedule'}</Link>)}
                </FilterMenu>}

                {!mine && <FilterMenu label="Assigned to" selectedLabel={ownerLabel}>
                  <Link className={!searchParams?.owner ? 'active' : ''} href={itemsHref(searchParams, { owner: undefined, page: undefined })} scroll={false}>All owners</Link>
                  {owners.map((owner) => <Link className={searchParams?.owner === owner ? 'active' : ''} href={itemsHref(searchParams, { owner, page: undefined })} key={owner} scroll={false}>{owner}</Link>)}
                </FilterMenu>}
                <FilterMenu label="Vessel" selectedLabel={vesselLabel}>
                  <Link className={!searchParams?.vessel ? 'active' : ''} href={itemsHref(searchParams, { vessel: undefined, page: undefined })} scroll={false}>All vessels</Link>
                  {vessels.map((vessel) => <Link className={searchParams?.vessel === vessel ? 'active' : ''} href={itemsHref(searchParams, { vessel, page: undefined })} key={vessel} scroll={false}>{vessel}</Link>)}
                </FilterMenu>
                <FilterMenu label="Status" selectedLabel={statusLabel}>
                  <Link className={!searchParams?.status ? 'active' : ''} href={itemsHref(searchParams, { status: undefined, page: undefined })} scroll={false}>All statuses</Link>
                  {statusFilterOptions.map((status) => <Link className={searchParams?.status === status.value ? 'active' : ''} href={itemsHref(searchParams, { status: status.value, page: undefined })} key={status.value} scroll={false}>{status.label}</Link>)}
                </FilterMenu>
              </div>
            </details>
            <div className="table-tools">
              {(searchParams?.q || searchParams?.owner || searchParams?.vessel || searchParams?.status || view === 'snoozed' || view === 'awaiting') ? <Link className="secondary-link" href={itemsHref(searchParams, { q: undefined, view: view === 'archived' ? 'archived' : undefined, owner: undefined, vessel: undefined, status: undefined, page: undefined })} scroll={false}>Clear filters</Link> : null}
              <ColumnChooser mine={mine} searchParams={searchParams} visibleColumns={visibleColumns} />
            </div>
          </div>
        </section>

        <section className="panel list-panel">
          <div className="panel-heading">
            <div>
              <span>{filteredItems.length} records</span>
              <nav className="rows-links" aria-label="Records per page">Rows {[10,25,50].map(n =>
                <Link key={n} aria-current={pageSize === n ? 'true' : undefined} href={itemsHref(searchParams, { size: String(n), page: undefined })} scroll={false}>{n}</Link>)}</nav>
            </div>
          </div>

          <div className="redesign-table-wrap">
            <table className={`redesign-table owner-records items-records-table${visibleColumns.length <= 5 ? ' compact-records' : ''}`} aria-label="Compliance records">
              <thead>
                <tr>
                  {visibleColumns.map((columnKey) => {
                    const column = columns.find((candidate) => candidate.key === columnKey)!;
                    return <th data-column={column.key} key={column.key}><SortHeader column={column} dir={dir} searchParams={searchParams} sort={sort} /></th>;
                  })}
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {pagedItems.length === 0 ? (
                  <tr>
                    <td colSpan={visibleColumns.length + 1}>
                      <div className="empty-state">
                        <h3>No items match this view</h3>
                        <p>Adjust the search or filters to bring more compliance records back into view.</p>
                      </div>
                    </td>
                  </tr>
                ) : pagedItems.map((item) => (
                  <tr key={item.id}>
                    {visibleColumns.map((column) => <ItemCell column={column} item={item} today={today} key={column} />)}
                      <td>{canManageItem(item) ? <ItemQueueControls secondaryArchive={isUser} returnTo={itemsHref(searchParams, {})} itemId={item.id} itemName={item.item_name} archivedAt={item.archived_at} snoozedUntil={item.snoozed_until} snoozeReason={item.snooze_reason} isOpenItem={!['complete', 'discontinued'].includes(item.status)} today={today} /> : isUser ? <span className="read-only-tag">Read only</span> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="tbl-foot">
            <span>Showing {showingStart}-{showingEnd} of {filteredItems.length}</span>
            <nav className="pagination-links" aria-label="Record pages">
              {page > 1 && <Link href={itemsHref(searchParams, { page: String(page - 1) })}>Previous</Link>}
              <span>Page {page} of {totalPages}</span>
              {page < totalPages && <Link href={itemsHref(searchParams, { page: String(page + 1) })}>Next</Link>}
            </nav>
          </div>
        </section>
      </main>
    </div>
  );
}
