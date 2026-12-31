'use client';

import { useState } from 'react';
import { Menu, X } from 'lucide-react';

export function NavigationToggle() {
  const [open, setOpen] = useState(false);
  const Icon = open ? X : Menu;
  return (
    <button type="button" className="navigation-toggle" aria-expanded={open} aria-controls="workspace-nav" onClick={() => setOpen(!open)}>
      <Icon size={18} aria-hidden="true" /> {open ? 'Close' : 'Menu'}
    </button>
  );
}
