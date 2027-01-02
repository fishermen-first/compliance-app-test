'use client';

import { formatDate } from '@/lib/compliance';
import { SaveForm } from '@/components/save-form';
import { useRef, useState } from 'react';
import { completeComplianceItem } from '@/app/actions/items';

type CompleteItemModalProps = {
  stayInQueue?: boolean;
  itemId: string;
  itemName: string;
  itemPathPrefix: string;
  canEditCore: boolean;
  canCreateNext: boolean;
  nextStartWorkingOn: string | null;
  nextExpirationDate: string | null;
  completionDateDefault: string;
};

export function CompleteItemModal({ stayInQueue = false, itemId, itemName, itemPathPrefix, canEditCore, canCreateNext, nextStartWorkingOn, nextExpirationDate, completionDateDefault }: CompleteItemModalProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [proof, setProof] = useState('');
  const [mode, setMode] = useState(canCreateNext ? 'automatic' : 'none');
  const [nextStart, setNextStart] = useState(nextStartWorkingOn ?? '');
  return <>
    <button className="complete-trigger" type="button" onClick={() => dialog.current?.showModal()}><span>Complete</span><small>Review & confirm</small></button>
    <dialog ref={dialog} className="workflow-dialog" aria-labelledby={`complete-heading-${itemId}`}>
      <SaveForm action={stayInQueue ? async data => { await completeComplianceItem(data); dialog.current?.parentElement?.closest('dialog')?.close(); } : completeComplianceItem} success="Record completed.">
        <input type="hidden" name="itemId" value={itemId} />
        <input type="hidden" name="itemPathPrefix" value={itemPathPrefix} />
        <input type="hidden" name="createNext" value="on" />
        <header><h2 id={`complete-heading-${itemId}`}>Complete record</h2><button type="button" aria-label="Close complete record" onClick={() => dialog.current?.close()}>×</button></header>
        <p><strong>{itemName}</strong></p>
        <label>Completed on<input name="completionDate" type="date" defaultValue={completionDateDefault} required /></label>
        <label>Proof for this cycle (optional)<input type="url" pattern="https://.+" maxLength={2048} placeholder="https://" name="proofUrl" value={proof} onChange={event => setProof(event.target.value)} /></label>
        {!proof.trim() && <p className="form-note">No proof will be filed for this cycle. Reference links stay separate.</p>}
        <label>Final note<textarea name="finalNotes" rows={3} placeholder="Certificate filed, final confirmation, or document location." /></label>
        {canCreateNext || canEditCore ? <details className="renewal-options">
          <summary>{mode === 'automatic' ? 'Create next cycle' : mode === 'none' ? 'Complete only' : mode === 'dated' ? 'Set next dates' : 'Undated follow-up'} · Change options</summary>
          <fieldset className="workflow-choices"><legend>What should happen next?</legend>
            <label><input name="nextRecordMode" type="radio" value="none" checked={mode === 'none'} onChange={() => setMode('none')} /><span>Complete only<small>No follow-up record.</small></span></label>
            {canCreateNext ? <label><input name="nextRecordMode" type="radio" value="automatic" checked={mode === 'automatic'} onChange={() => setMode('automatic')} /><span>Create the next scheduled cycle<small>Use the saved recurrence dates.</small></span></label> : null}
            {canEditCore ? <>
              <label><input name="nextRecordMode" type="radio" value="undated" checked={mode === 'undated'} onChange={() => setMode('undated')} /><span>Create an undated follow-up<small>Keep it in Compliance records as Awaiting schedule until you set dates or start work.</small></span></label>
              <label><input name="nextRecordMode" type="radio" value="dated" checked={mode === 'dated'} onChange={() => setMode('dated')} /><span>Set the next dates<small>Schedule the next cycle now, including manually recurring work.</small></span></label>
            </> : null}
          </fieldset>
        </details> : <input type="hidden" name="nextRecordMode" value="none" />}
        {mode === 'automatic' ? <p className="form-note">Next start: {nextStartWorkingOn ? formatDate(nextStartWorkingOn) : 'Not set'} · Next expiration: {formatDate(nextExpirationDate)}</p> : null}
        {mode === 'dated' ? <div className="workflow-date-grid"><label>Next start<input name="nextStartWorkingOn" type="date" value={nextStart} onChange={(event) => setNextStart(event.target.value)} /></label><label>Next expiration<input name="nextExpirationDate" type="date" min={nextStart || undefined} defaultValue={nextExpirationDate ?? ''} required /></label></div> : null}
        {mode !== 'none' && <p className="form-note">Follow-ups carry over owners, standing instructions, recurring reminder rules, and recipients. One-off reminders stay with this completed record.</p>}
        <footer><button type="button" onClick={() => dialog.current?.close()}>Cancel</button><button className="workflow-primary" type="submit">{mode === 'none' ? 'Complete only' : mode === 'undated' ? 'Complete and create undated follow-up' : 'Complete & renew'}</button></footer>
      </SaveForm>
    </dialog>
  </>;
}
