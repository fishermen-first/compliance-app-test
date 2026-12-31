'use client';

import { useEffect, useRef } from 'react';
import { createCompany } from '@/app/actions/companies';

export function AddCustomerDrawer({ onClose }: { onClose: () => void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog className="ff-dialog" ref={ref} onClose={onClose} aria-labelledby="company-title">
      <h2 id="company-title">Add company</h2>
      <form action={createCompany} className="admin-create-form">
        <label>
          Company name
          <input name="companyName" required pattern=".*\S.*" />
        </label>
        <label>
          Time zone
          <select name="timezone" defaultValue="America/Los_Angeles">
            <option value="America/Los_Angeles">Pacific Time</option>
            <option value="America/Anchorage">Alaska Time</option>
            <option value="America/New_York">Eastern Time</option>
          </select>
        </label>
        <div className="ff-actions">
          <button type="button" className="cd-button" onClick={() => ref.current?.close()}>
            Cancel
          </button>
          <button type="submit" className="cd-button primary">
            Create company
          </button>
        </div>
      </form>
    </dialog>
  );
}
