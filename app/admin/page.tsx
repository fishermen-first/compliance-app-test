import { redirect } from 'next/navigation';
import { signOut } from '@/app/actions/auth';
import { getAppAdminClassification } from '@/lib/app-admins';
import { createClient } from '@/lib/supabase/server';
import { CustomersList } from '@/components/admin/customers-list';
import { setupState } from '@/lib/admin/customer-readiness';
import { getCustomerDetail } from '@/lib/customer-detail';

type AdminPageProps = {
  searchParams?: { message?: string };
};

export default async function AdminPage({ searchParams }: AdminPageProps) {
  const supabase = createClient();
  const { data: userData } = await supabase.auth.getUser();

  if (!userData.user) {
    redirect('/');
  }

  const classification = await getAppAdminClassification();
  const viewerEmail = userData.user.email?.trim().toLowerCase();

  if (classification.status === 'unverified' || !viewerEmail || !classification.appAdminEmails.has(viewerEmail)) {
    redirect('/');
  }

  const { data, error } = await supabase.from('companies').select('id').order('name');
  if (error) throw error;
  const rows = await Promise.all(
    data.map(async ({ id }) => {
      const company = await getCustomerDetail(id, 'summary');
      const { name, userCount, pendingInvitationCount } = company;
      return { id, name, userCount, pendingInvitationCount, ...setupState(company) };
    })
  );

  return (
    <main className="ff-admin ff-directory">
      <header className="ff-line ff-account">
        <strong>Fishermen First · Administration</strong>
        <form action={signOut}>
          <button>Log out</button>
        </form>
      </header>
      {searchParams?.message && <p role="status">{searchParams.message}</p>}
      <CustomersList rows={rows} />
    </main>
  );
}
