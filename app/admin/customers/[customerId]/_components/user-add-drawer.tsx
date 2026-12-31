'use client';

import { useState } from 'react';
import { UserDialog } from './user-dialog';

import { X } from 'lucide-react';
import { createInvitation } from '@/app/actions/invitations';
import { type CustomerOwnerCode } from '@/lib/customer-detail';

export function UserAddDrawer({
  companyName,
  customerId,
  ownerCodes,
  onClose
}: {
  companyName: string;
  customerId: string;
  ownerCodes: CustomerOwnerCode[];
  onClose: () => void;
}) {
  const [email, setEmail] = useState('');
  return (
    <UserDialog onClose={onClose} label="Add customer user">
      <header className="drawer-head">
        <div className="top">
          <div className="avatar" style={{ background: '#0f6e63' }}>
            +
          </div>
          <div>
            <h2>Add user</h2>
            <div className="sub">{companyName}</div>
          </div>
        </div>
        <button className="close" type="button" onClick={onClose} aria-label="Close">
          <X aria-hidden="true" />
        </button>
      </header>

      <form action={createInvitation} className="drawer-form">
        <input type="hidden" name="companyId" value={customerId} />
        <input type="hidden" name="redirectTo" value={`/admin/customers/${customerId}/users`} />
        <div className="drawer-body">
          <div className="drawer-section">
            <div className="field">
              <label htmlFor="add-name">Full name (optional)</label>
              <input id="add-name" name="fullName" type="text" placeholder="Customer user name" />
            </div>
            <div className="field">
              <label htmlFor="add-email">Login email</label>
              <input
                id="add-email"
                name="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@customer.com"
                required
              />
              <span className="hint">Use the email mapped in Owner codes.</span>
            </div>
          </div>

          <div className="drawer-section">
            <div className="field">
              <label htmlFor="add-role">Workspace role</label>
              <select id="add-role" name="role" defaultValue="office_user">
                <option value="owner">Workspace owner</option>
                <option value="office_user">Office user</option>
              </select>
            </div>
          </div>

          <div className="drawer-section">
            <div className="section-head">
              <h3>Owner codes for the default queue</h3>
              <span className="meta">
                {ownerCodes.length} workbook code{ownerCodes.length === 1 ? '' : 's'}
              </span>
            </div>
            <small>Matching codes apply automatically. Change assignments in Owner codes.</small>
            <div className="codes-grid">
              {ownerCodes.map((owner) => (
                <label key={owner.code} className="code-check">
                  <input
                    type="checkbox"
                    disabled={!!owner.mappedEmail}
                    checked={
                      owner.mappedEmail
                        ? owner.mappedEmail.toLowerCase() === email.trim().toLowerCase()
                        : undefined
                    }
                    name="ownerCodes"
                    value={owner.code}
                  />
                  <div>
                    <div className="label">{owner.code}</div>
                    <div className="count">
                      {owner.mappedEmail ?? 'Unassigned'} · {owner.records} records
                    </div>
                  </div>
                </label>
              ))}
            </div>
          </div>
        </div>
        <footer className="drawer-foot">
          <span className="status-note">Both options enable login requests immediately.</span>
          <button type="button" className="secondary" onClick={onClose}>
            Cancel
          </button>
          <button type="submit" name="intent" value="save" className="secondary">
            Save without email
          </button>
          <button type="submit" name="intent" value="send" className="primary">
            Save and send invite
          </button>
        </footer>
      </form>
    </UserDialog>
  );
}
