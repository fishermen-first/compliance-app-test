'use client';

import { useRef, type ReactNode } from 'react';
import { Plus, X } from 'lucide-react';

export function TaskDrawer({ children }: { children: ReactNode }) {
  const dialog = useRef<HTMLDialogElement>(null);
  return (
    <>
      <button type="button" className="primary-action" onClick={() => dialog.current?.showModal()}>
        <Plus size={17} aria-hidden="true" /> Add task
      </button>
      <dialog ref={dialog} className="owner-drawer" aria-labelledby="add-task-title">
        <div className="owner-drawer-head">
          <h2 id="add-task-title">Add task</h2>
          <button type="button" aria-label="Close task form" onClick={() => dialog.current?.close()}><X /></button>
        </div>
        {children}
      </dialog>
    </>
  );
}
