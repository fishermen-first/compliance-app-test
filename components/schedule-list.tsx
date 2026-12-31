'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';

export function ScheduleList({ children, count }: { children: ReactNode; count: number }) {
  const list = useRef<HTMLDivElement>(null);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    // Return links can point to a row beyond the first ten in a closed section.
    function reveal() {
      const target = document.getElementById(location.hash.slice(1));
      const group = target?.closest('details');
      if (!target || !group || !list.current?.contains(group)) return;
      group.open = true;
      if (target !== group) group.classList.add('show-all');
      target.scrollIntoView();
    }
    function followLink(event: MouseEvent) {
      const link = event.target instanceof Element && event.target.closest('a');
      if (link && link.hash && link.hash === location.hash) reveal();
    }
    reveal();
    document.addEventListener('click', followLink);
    window.addEventListener('hashchange', reveal);
    return () => {
      window.removeEventListener('hashchange', reveal);
      document.removeEventListener('click', followLink);
    };
  }, []);

  function toggleAll() {
    list.current?.querySelectorAll('details').forEach((section) => {
      section.open = !expanded;
      section.classList.toggle('show-all', !expanded);
    });
    setExpanded(!expanded);
  }

  return (
    <div ref={list} className="planning-list owner-schedule">
      <div className="schedule-count">
        <strong>{count} open items</strong>
        <button type="button" onClick={toggleAll}>{expanded ? 'Collapse all' : 'Expand all'}</button>
      </div>
      {children}
    </div>
  );
}

export function ShowRows({ count }: { count: number }) {
  if (count <= 10) return null;
  return (
    <button type="button" className="schedule-more" onClick={(event) => {
      const section = event.currentTarget.closest('details');
      if (!section?.classList.toggle('show-all')) section?.scrollIntoView();
    }}>
      <span>View all {count}</span><span>Show first 10</span>
    </button>
  );
}
