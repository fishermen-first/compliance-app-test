import { redirect } from 'next/navigation';
import { getAppAdminClassification } from '@/lib/app-admins';
import Link from 'next/link';
import { signOut } from '@/app/actions/auth';
import { setupState } from '@/lib/admin/customer-readiness';
import { getCustomerDetail } from '@/lib/customer-detail';
import { createClient } from '@/lib/supabase/server';
import { CustomerNav, SetupAction } from './_components/customer-nav';
type CustomerLayoutProps = {
  children: React.ReactNode;
  params: { customerId: string };
};

async function requireFfAdminViewer() {
  const supabase = createClient();
  const { data: userData } = await supabase.auth.getUser();

  if (!userData.user) redirect('/');

  const classification = await getAppAdminClassification();
  const email = userData.user.email?.trim().toLowerCase();

  if (classification.status === 'unverified' || !email || !classification.appAdminEmails.has(email)) {
    redirect('/');
  }

  return userData.user;
}

export default async function CustomerLayout({ children, params }: CustomerLayoutProps) {
  await requireFfAdminViewer();
  const customer = await getCustomerDetail(params.customerId);
  const state = setupState(customer);
  const steps = ['Company', 'Workbook review', 'Owner codes', 'Users', 'First login'];
  const current = customer.gates.findIndex((g) => g.current) + 1;
  return (
    <main className="ff-admin">
      <header className="ff-line ff-account">
        <Link href="/admin">← All companies</Link>
        <form action={signOut}>
          <button>Log out</button>
        </form>
      </header>
      <div className="ff-line">
        <h1>{customer.name}</h1>
        <span className={state.active ? 'ff-live' : 'ff-wait'}>{state.label}</span>
      </div>
      {state.active && state.next === 'codes' && (
        <p className="ff-review-note">
          <Link href={state.href}>{state.review || 'Review owner codes'}</Link>
          {' · '}Invitations paused
        </p>
      )}
      {state.next && !(state.active && state.next === 'codes') && (
        <section className="ff-setup" aria-label="Setup progress">
          <ol>
            {steps.map((step, i) => (
              <li key={step} aria-current={i === current ? 'step' : undefined}>
                {i === 0 || customer.gates[i - 1]?.done ? '✓' : i + 1} {step}
              </li>
            ))}
          </ol>
          <SetupAction href={state.next === 'users' ? state.href + '?add=1' : state.href} label={state.action} />
        </section>
      )}
      <CustomerNav id={customer.id} />
      {children}
    </main>
  );
}
