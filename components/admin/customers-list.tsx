'use client';

import Link from 'next/link';
import { useState } from 'react';
import { Plus } from 'lucide-react';
import { AddCustomerDrawer } from './add-customer-drawer';
import type { CompanyIndexRow } from '@/lib/admin/customer-readiness';

export function CustomersList({ rows }: { rows: CompanyIndexRow[] }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const visible = rows.filter((row) => row.name.toLowerCase().includes(query.trim().toLowerCase()));
  return (
    <>
      <div className="ff-line">
        <h1>Companies</h1>
        <button className="cd-button primary" onClick={() => setOpen(true)}>
          <Plus size={16} /> Add company
        </button>
      </div>
      {rows.length > 1 && (
        <input
          className="ff-search"
          type="search"
          aria-label="Search companies"
          placeholder="Search companies"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      <ul className="ff-companies">
        {visible.map((row) => (
          <li key={row.id}>
            <div>
              <Link className="ff-name" href={row.homeHref}>
                {row.name}
              </Link>
              <small>
                {row.userCount - row.pendingInvitationCount} active · {row.pendingInvitationCount} pending
              </small>
            </div>
            <span className={row.active ? 'ff-live' : 'ff-wait'}>{row.label}</span>
            <div className="ff-actions">
              {row.next && row.next !== 'users' && (
                <Link href={row.href}>{row.next === 'codes' && row.review ? row.review : row.action}</Link>
              )}
              {row.reason ? (
                <button className="cd-button" disabled title={row.reason}>
                  + User
                </button>
              ) : (
                <Link
                  className="cd-button"
                  aria-label={`Add user to ${row.name}`}
                  href={`/admin/customers/${row.id}/users?add=1`}
                >
                  + User
                </Link>
              )}
            </div>
          </li>
        ))}
      </ul>
      {!visible.length && (
        <p role="status">
          {rows.length
            ? 'No companies match your search.'
            : 'Add your first company to start importing a workbook.'}
        </p>
      )}
      {open && <AddCustomerDrawer onClose={() => setOpen(false)} />}
    </>
  );
}
