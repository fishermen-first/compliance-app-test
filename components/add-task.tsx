import { TaskDrawer } from '@/components/task-drawer';
import { SaveForm } from '@/components/save-form';
import { createWorkspaceTask } from '@/app/actions/tasks';

export function AddTask({ currentUserId, members, canManageAll, complianceRecords, timeZone, recordId = '' }: {
  currentUserId: string;
  members: Array<{ user_id: string; full_name: string | null; email: string | null }>;
  canManageAll: boolean;
  complianceRecords: Array<{ id: string; item_name: string; vessel_name?: string | null }>;
  timeZone: string;
  recordId?: string;
}) {
  const optionalTaskFields = (
    <>
      {recordId ? <input type="hidden" name="complianceItemId" value={recordId} /> : <label className="task-field task-full-field">
        <span>Related compliance record <small>Optional</small></span>
        <select name="complianceItemId" defaultValue={recordId}>
          <option value="">No record linked</option>
          {complianceRecords.map((record) => <option value={record.id} key={record.id}>{record.item_name} · {record.vessel_name ?? 'Company-wide'}</option>)}
        </select>
      </label>}
      <label className="task-field task-full-field">
        <span>In-app reminder <small>Optional · {timeZone.replaceAll('_', ' ')}</small></span>
        <input type="datetime-local" name="reminderAt" />
      </label>
    </>
  );

  return (
    <TaskDrawer related={!!recordId}>
      <SaveForm action={createWorkspaceTask} resetAfterSave success="Task created." className="task-add-form">
        {!canManageAll ? <input type="hidden" name="assignedTo" value={currentUserId} /> : null}
        {recordId && <p className="task-context">Linked to {complianceRecords.find(record => record.id === recordId)?.item_name}</p>}
        <label className="task-field task-title-field">
          <span>Task</span>
          <input name="title" maxLength={240} placeholder="What needs to be done?" autoFocus required />
        </label>
        <label className="task-field">
          <span>Due date</span>
          <input type="date" name="dueDate" />
        </label>
        <label className="task-field">
          <span>Priority</span>
          <select name="priority" defaultValue="normal">
            <option value="low">Low</option>
            <option value="normal">Normal</option>
            <option value="high">High</option>
          </select>
        </label>
        {canManageAll ? (
          <label className="task-field task-full-field">
            <span>Assigned to</span>
            <select name="assignedTo" defaultValue={currentUserId}>
              {members.map((member) => <option value={member.user_id} key={member.user_id}>{member.full_name ?? member.email ?? 'Workspace user'}</option>)}
            </select>
          </label>
        ) : null}
        <details className="owner-fold task-options">
          <summary>{recordId ? 'Details and reminder' : 'Details, record and reminder'}</summary>
          <label className="task-field task-full-field">
            <span>Details</span>
            <textarea name="details" maxLength={5000} rows={3} placeholder="Add details (optional)" />
          </label>
          {optionalTaskFields}
        </details>
        <div className="task-add-actions"><button className="primary-action" type="submit">Add task</button></div>
      </SaveForm>
    </TaskDrawer>
  );
}
