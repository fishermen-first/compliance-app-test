'use client';

import { useRef } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { ChevronRight, Search } from 'lucide-react';
import { formatDate, matchesSearch } from '@/lib/compliance';
import { recordPage } from '@/lib/record-navigation';

type Row = {
  id: string;
  name: string;
  number: string | null;
  vessel: string;
  expires: string | null;
  status: string;
  overdue: boolean;
  archived: boolean;
};

const pageSize = 25;

export function AdminRecords({ customerId, records }: { customerId: string; records: Row[] }) {
  const tools = useRef<HTMLDivElement>(null);
  const params = useSearchParams();
  const q = params.get('q') ?? '';
  const archived = params.get('view') === 'archived';
  const archiveCount = records.filter(row => row.archived).length;
  const matches = records.filter(row => row.archived === archived &&
    matchesSearch(q, [row.name, row.number, row.vessel, row.status, row.overdue ? 'overdue' : '']));
  const pages = Math.ceil(matches.length / pageSize);
  const page = recordPage(params.get('page'), pages);
  const start = (page - 1) * pageSize;

  function query(text: string, archive: boolean, index: number) {
    const next = new URLSearchParams();
    if (text) next.set('q', text);
    if (archive) next.set('view', 'archived');
    if (index > 1) next.set('page', String(index));
    return next.size ? '?' + next : '';
  }

  function show(text: string, archive: boolean, index = 1) {
    window.history.replaceState(null, '', window.location.pathname + query(text, archive, index));
  }

  function goToPage(index: number) {
    show(q, archived, index);
    tools.current?.focus({ preventScroll: true });
    tools.current?.scrollIntoView({ block: 'start' });
  }

  return (
    <section className="ff-records" aria-label="Company records">
      <div className="fr-tools" ref={tools} tabIndex={-1}>
        <div className="fr-switch" role="group" aria-label="Record view">
          <button aria-pressed={!archived} onClick={() => show(q, false)}>Current <span>{records.length - archiveCount}</span></button>
          <button aria-pressed={archived} onClick={() => show(q, true)}>Archived <span>{archiveCount}</span></button>
        </div>
        <label className="fr-search">
          <Search size={18} aria-hidden="true" />
          <input type="search" aria-label="Search records by name, number, vessel or status"
            placeholder="Search records, vessels or status" value={q} onChange={e => show(e.target.value, archived)} />
        </label>
      </div>
      <div className="fr-list">
        {matches.length ? <table>
          <thead><tr><th>Record</th><th>Vessel</th><th>Expiration</th><th>Status</th></tr></thead>
          <tbody>{matches.slice(start, start + pageSize).map(row => (
            <tr key={row.id} id={'record-' + row.id}>
              <td><Link prefetch={false} href={`/admin/companies/${customerId}/items/${row.id}${query(q, archived, page)}`}>
                {row.name}{row.number && <small>{row.number}</small>}<ChevronRight size={17} aria-hidden="true" />
              </Link></td>
              <td>{row.vessel}</td>
              <td className={row.overdue ? 'fr-late' : ''}>{formatDate(row.expires)}{row.overdue && <small>Overdue</small>}</td>
              <td><span className="fr-status" data-complete={row.status === 'Complete'}>{row.status}</span></td>
            </tr>
          ))}</tbody>
        </table> : <div className="fr-empty">
          {q ? <>No matching records. <button onClick={() => show('', archived)}>Clear search</button></>
            : archived ? 'No archived records.' : 'No current records.'}
        </div>}
        <footer>
          <span role="status">{matches.length ? `${start + 1}–${Math.min(start + pageSize, matches.length)} of ` : ''}{matches.length} {matches.length === 1 ? 'record' : 'records'}</span>
          {pages > 1 && <div>
            <button disabled={page === 1} onClick={() => goToPage(page - 1)}>Previous</button>
            <button disabled={page === pages} onClick={() => goToPage(page + 1)}>Next</button>
          </div>}
        </footer>
      </div>
    </section>
  );
}
