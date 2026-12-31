'use client';

import { useRef, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';

export function TaskDrawer({ children, related }: { children: ReactNode; related?: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="primary-action" onClick={() => dialog.current?.showModal()}>
        <Plus size={17} aria-hidden="true" /> {related ? 'Add related task' : 'Add task'}
      </button>
      <dialog ref={dialog} className="owner-drawer" aria-labelledby="add-task-title">
        <div className="owner-drawer-head">
          <h2 id="add-task-title">{related ? 'Add related task' : 'Add task'}</h2>
          <button type="button" aria-label="Close task form" onClick={() => dialog.current?.close()}><X /></button>
        </div>
        {children}
      </dialog>
    </>
  );
}
