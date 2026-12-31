'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

const tabs = [
  ['users', 'Users'],
  ['codes', 'Owner codes'],
  ['import', 'Workbook'],
  ['records', 'Records'],
  ['settings', 'Settings']
];

export function CustomerNav({ id }: { id: string }) {
  const section = usePathname().split('/').pop() ?? '';
  const active =
    section === 'lists' ? 'import' : ['diagnostics', 'danger'].includes(section) ? 'settings' : section;
  return (
    <nav className="ff-tabs" aria-label="Company">
      {tabs.map(([slug, label]) => (
        <Link
          key={slug}
          aria-current={active === slug ? 'page' : undefined}
          href={`/admin/customers/${id}/${slug}`}
        >
          {label}
        </Link>
      ))}
    </nav>
  );
}

export function SetupAction({ href, label }: { href: string; label: string }) {
  const current = usePathname();
  if (href.split('?')[0] === current) return null;
  return <Link href={href}>{label} →</Link>;
}
