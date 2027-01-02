'use client';

import { type ReactNode, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ChevronRight } from 'lucide-react';

import { defaultReminderDates, platformDefaults } from '@/lib/reminder-preview';
import { formatDate } from '@/lib/compliance';

export function NewItemSchedulePreview({ formId, today, mappedCodes, defaults = platformDefaults }: {
  defaults: typeof platformDefaults;
  formId: string;
  today: string;
  mappedCodes: string[];
}) {
  const [values, setValues] = useState({ start: '', expiration: '', owner: '' });
  useEffect(() => {
    const form = document.getElementById(formId);
    if (!(form instanceof HTMLFormElement)) return;
    const read = () => {
      const data = new FormData(form);
      setValues({
        start: String(data.get('startWorkingOn') || ''),
        expiration: String(data.get('expirationDate') || ''),
        owner: String(data.get('ownerCurrent') || data.get('ownerCoOwnerCodes') || '')
      });
    };
    read();
    form.addEventListener('change', read);
    form.addEventListener('input', read);
    return () => {
      form.removeEventListener('change', read);
      form.removeEventListener('input', read);
    };
  }, [formId]);

  const dates = defaultReminderDates(values.start, values.expiration, defaults);
  const mapped = mappedCodes.includes(values.owner);
  const upcoming = dates.filter(([date]) => date >= today);
  return (
    <div className="new-item-schedule-preview" data-warning={!mapped} aria-live="polite">
      <span className="new-item-preview-mark" aria-hidden="true">{mapped ? upcoming.length : '!'}</span>
      <div>
        <h3>{mapped ? 'Primary reminder recipient · ' + values.owner : 'No reminder recipient'}</h3>
        {!mapped && <p>{values.owner ? values.owner + ' has no mapped email.' : 'Select a primary owner.'} No default email can be sent until an owner with an email is assigned.</p>}
        {!dates.length && <p>{defaults.on_start ? 'Add a start or expiration date to see reminders.' : 'Add an expiration date to see reminders.'}</p>}
        <div className="new-item-preview-dates">
          {dates.map(([date, label]) => (
            <span className="new-item-preview-date" key={date}>
              {formatDate(date)} · {label}{date < today ? ' · Past' : date === today ? ' · Today, if the scheduled run is still ahead' : ''}
            </span>
          ))}
        </div>
        <p>{defaults.daily_summary && 'Primary reminders are grouped in a daily summary. '}{defaults.weekly_overdue && 'Monday overdue summaries are enabled. '}Supporting owners do not automatically get emails. Submission stops repeating reminders only. Dates that coincide produce one email per recipient.</p>
      </div>
    </div>
  );
}

type NewItemNotesDisclosureProps = {
  children: ReactNode;
};

export function NewItemNotesDisclosure({ children }: NewItemNotesDisclosureProps) {
  const [open, setOpen] = useState(false);

  return (
    <section className={`new-item-disclosure${open ? ' is-open' : ''}`}>
      <button
        type="button"
        className="new-item-disclosure-button"
        aria-expanded={open}
        aria-controls="new-item-notes-panel"
        onClick={() => setOpen((current) => !current)}
      >
        <ChevronRight className="new-item-disclosure-icon" aria-hidden="true" />
        <span>Notes &amp; links</span>
        <strong>Optional</strong>
      </button>
      <div className="new-item-disclosure-body" id="new-item-notes-panel">
        {children}
      </div>
    </section>
  );
}

export function RefreshChoices() {
  const router = useRouter();
  return <button className="secondary-link" type="button" onClick={() => router.refresh()}>Refresh choices</button>;
}
