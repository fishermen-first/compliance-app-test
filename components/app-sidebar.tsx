import { NavigationToggle } from '@/components/navigation-toggle';
import Link from 'next/link';
import { LayoutDashboard, Ship, CalendarDays, ClipboardList, HelpCircle, ListChecks, ListTodo, LogOut, Settings, ShieldCheck } from 'lucide-react';
import { signOut } from '@/app/actions/auth';

const userLabels: Record<string, string> = {
  '/tasks': 'My tasks',
  '/calendar': 'My schedule',
  '/settings': 'Reference lists'
};

const navSections = [
  { label: 'Overview', items: [{ label: 'Dashboard', icon: LayoutDashboard, href: '/' }] },
  { label: 'Your work', items: [
    { label: 'Work queue', icon: ClipboardList, href: '/work' },
    { label: 'Tasks', icon: ListTodo, href: '/tasks' }
  ] },
  { label: 'Compliance', items: [
    { label: 'Records', icon: ListChecks, href: '/items' },
    { label: 'Vessels', icon: Ship, href: '/vessels' },
    { label: 'Schedule', icon: CalendarDays, href: '/calendar' }
  ] },
  { label: 'Workspace', items: [{ label: 'Settings', icon: Settings, href: '/settings' }] }
];

function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('') || 'FF';
}

export function AppSidebar({
  companyName,
  userRole,
  userName,
  userEmail,
  personalAttentionCount,
  isAppAdmin = false,
  activePath = '/'
}: {
  companyName: string;
  userRole?: string;
  userName?: string | null;
  userEmail?: string | null;
  personalAttentionCount?: number;
  isAppAdmin?: boolean;
  activePath?: string;
}) {
  const current = activePath === '/completed' ? '/items'
    : activePath === '/reminders' || activePath.startsWith('/settings/') ? '/settings' : activePath;
  const displayName = userName || userEmail || 'Workspace user';

  return (
    <aside className="app-sidebar">
      <div className="brand-block">
        <div className="brand-mark">{initials(companyName)}</div>
        <div>
          <p>FF Compliance</p>
          <strong>{companyName}</strong>
          {userRole ? <small>{userRole.replaceAll('_', ' ')}</small> : null}
        </div>
        <NavigationToggle key={activePath} />
      </div>

      <nav id="workspace-nav" className="side-nav" aria-label="Application navigation">
        {navSections.map((section) => (
          <section className="side-nav-section" aria-labelledby={`side-nav-${section.label.toLowerCase().replaceAll(' ', '-')}`} key={section.label}>
            <h2 id={`side-nav-${section.label.toLowerCase().replaceAll(' ', '-')}`}>{userRole === 'User' && section.label === 'Your work' ? 'My work' : section.label}</h2>
            {section.items.map((item) => {
              const Icon = item.icon;
              const isDashboard = item.href === '/';
              return (
                <Link aria-current={current === item.href ? 'page' : undefined} className={current === item.href ? 'active' : ''} href={isDashboard ? '/?owner=mine' : item.href} key={item.label}>
                  <Icon aria-hidden="true" />
                  <span className="side-nav-copy">
                    <strong>{userRole === 'User' ? userLabels[item.href] ?? item.label : item.label}</strong>
                  </span>
                  {item.href === '/work' && typeof personalAttentionCount === 'number' ? <b aria-label={`${personalAttentionCount} items needing your attention`} title={`${personalAttentionCount} items needing your attention`}>{personalAttentionCount}</b> : null}
                </Link>
              );
            })}
          </section>
        ))}
        {isAppAdmin ? (
          <section className="side-nav-section" aria-labelledby="side-nav-platform">
            <h2 id="side-nav-platform">Platform</h2>
            <Link className={activePath === '/admin' ? 'active' : ''} href="/admin">
              <ShieldCheck aria-hidden="true" />
              <span className="side-nav-copy"><strong>FF Admin</strong><small>Manage customer workspaces</small></span>
            </Link>
          </section>
        ) : null}
      </nav>

      <div className="sidebar-user-block">
        <span className="avatar">{initials(displayName)}</span>
        <div>
          <strong>{displayName}</strong>
          <small>{userRole?.replaceAll('_', ' ') ?? 'Workspace access'}</small>
        </div>
        <a href="mailto:support@fishermenfirst.org">
          <HelpCircle aria-hidden="true" />
          <span>Help &amp; support</span>
        </a>
      </div>
      <form action={signOut}>
        <button className="sidebar-logout" type="submit">
          <LogOut aria-hidden="true" />
          <span>Log out</span>
        </button>
      </form>
    </aside>
  );
}
