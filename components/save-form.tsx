'use client';

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';

export function SaveNotice() {
  const [message, setMessage] = useState('');
  useEffect(() => {
    let timer: number;
    function notify(event: Event) {
      setMessage((event as CustomEvent<string>).detail);
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setMessage(''), 4500);
    }
    window.addEventListener('workspace-save', notify);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('workspace-save', notify);
    };
  }, []);
  return <div role="status" className="save-notice">{message}</div>;
}

type Props = {
  action: (data: FormData) => Promise<void | string | null>;
  children: ReactNode;
  id?: string;
  className?: string;
  success?: string;
  resetAfterSave?: boolean;
  onPendingChange?: (pending: boolean) => void;
  onSaved?: () => void;
};

export function SaveForm({ action, success = 'Changes saved.', resetAfterSave, onSaved, onPendingChange, children, ...props }: Props) {
  const router = useRouter();
  const busy = useRef(false);
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy.current) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    // form.elements also includes the external status/note controls.
    const controls = Array.from(form.elements).filter(
      (el): el is HTMLButtonElement | HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement =>
        (el instanceof HTMLButtonElement || el instanceof HTMLInputElement ||
          el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement) && !el.disabled
    );
    const dialog = form.closest('dialog');
    const preventClose = (event: Event) => event.preventDefault();
    dialog?.addEventListener('cancel', preventClose);
    busy.current = true;
    controls.forEach((control) => { control.disabled = true; });
    setPending(true);
    onPendingChange?.(true);
    setFailed(false);
    try {
      const nextId = await action(data);
      if (resetAfterSave) form.reset();
      dialog?.close();
      onSaved?.();
      window.dispatchEvent(new CustomEvent('workspace-save', { detail: success }));
      if (nextId) {
        const params = new URLSearchParams(window.location.search);
        params.set('completed', '1');
        params.set('nextItem', nextId);
        router.replace('?' + params.toString(), { scroll: false });
      }
    } catch {
      setFailed(true);
    } finally {
      dialog?.removeEventListener('cancel', preventClose);
      busy.current = false;
      controls.forEach((control) => { control.disabled = false; });
      setPending(false);
      onPendingChange?.(false);
    }
  }

  return <form {...props} method="post" onSubmit={submit} aria-busy={pending}>
    {children}
    {pending && <span role="status" className="save-progress">Saving…</span>}
    {failed && <span role="alert" className="save-error">Couldn’t confirm the save. Check your entries and connection, then try again.</span>}
  </form>;
}
