'use client';

import { useEffect, useRef, type ReactNode } from 'react';

export function UserDialog({
  label,
  onClose,
  children
}: {
  label: string;
  onClose: () => void;
  children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    dialog?.querySelector<HTMLInputElement>('input:not([type=hidden])')?.focus();
  }, []);
  return (
    <dialog
      className="cd-drawer"
      ref={ref}
      aria-label={label}
      onClose={onClose}
      onClick={(event) => {
        if (event.target === ref.current && event.clientX < event.currentTarget.getBoundingClientRect().left)
          onClose();
      }}
    >
      {children}
    </dialog>
  );
}
