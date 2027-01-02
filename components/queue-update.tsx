'use client';

import { useRef, useState } from 'react';
import { updateComplianceItemStatus } from '@/app/actions/items';
import { type ComplianceItem, formatDate, proposedNextDates } from '@/lib/compliance';
import { CompleteItemModal } from '@/components/complete-item-modal';
import { SaveForm } from '@/components/save-form';

export function QueueUpdate({ item, today, reminderDate }: { item: ComplianceItem; today: string; reminderDate?: string | null }) {
  const panel = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const next = proposedNextDates(item);
  return <>
    <button type="button" className="queue-update" aria-label={`Update ${item.item_name}`} onClick={() => panel.current?.showModal()}>Update</button>
    <dialog ref={panel} className="workflow-dialog queue-drawer" aria-labelledby={'update-' + item.id}>
      <header><h2 id={'update-' + item.id}>{item.item_name}</h2><button type="button" disabled={busy} onClick={() => panel.current?.close()}>Close</button></header>
      <p>{item.vessel_name || 'Company-wide'} · {item.owner_current || 'Unassigned'}</p>
      <strong>{item.expiration_date ? 'Expires ' + formatDate(item.expiration_date) : 'No expiration date'}</strong>
      <p>Next reminder date · {item.awaiting_schedule ? 'Awaiting schedule' : reminderDate === undefined ? 'Unavailable' : reminderDate ? formatDate(reminderDate) : 'None scheduled'}</p>
      {item.instructions && <p>{item.instructions}</p>}
      {item.status_notes && <p>Latest note · {item.status_notes}</p>}
      <SaveForm action={updateComplianceItemStatus} onPendingChange={setBusy} resetAfterSave success="Record updated.">
        <input type="hidden" name="itemId" value={item.id} />
        <label>Status<select name="status" defaultValue="">
          <option value="">Keep current status</option>
          <option value="in_progress">In progress</option>
          <option value="submitted">Submitted</option>
        </select></label>
        <label>Note<textarea name="notes" rows={3} /></label>
        <button type="submit" className="workflow-primary">Save update</button>
      </SaveForm>
      {!busy && <CompleteItemModal itemId={item.id} itemName={item.item_name} itemPathPrefix="/items" canEditCore
        canCreateNext={Boolean(next.nextExpirationDate)} {...next} completionDateDefault={today} stayInQueue />}
    </dialog>
  </>;
}
