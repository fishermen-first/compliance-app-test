import { getCustomerDetail, getCustomerUsers } from '@/lib/customer-detail';
import { setupState } from '@/lib/admin/customer-readiness';
import { HandoffButton } from '../_components/handoff-button';
import { UsersTable } from '../_components/users-table';

type CustomerUsersPageProps = {
  params: { customerId: string };
  searchParams?: { message?: string; add?: string; reset?: string };
};

export default async function CustomerUsersPage({ params, searchParams }: CustomerUsersPageProps) {
  const [customer, users] = await Promise.all([
    getCustomerDetail(params.customerId),
    getCustomerUsers(params.customerId)
  ]);

  const { reason, next } = setupState(customer);
  return (
    <section className="cd-body">
      {searchParams?.message && (
        <div className="cd-inline-message" role="status">
          {searchParams.message}
        </div>
      )}
      {reason && <p>{reason} Adding users and sending invitations are paused.</p>}
      {next === 'verify' && <p>Verify access by checking the first customer sign-in in Last login.</p>}
      {customer.pendingInvitationCount > 0 && !reason && (
        <HandoffButton
          customerId={customer.id}
          disabled={false}
          label={`Send all pending invites (${customer.pendingInvitationCount})`}
          title="Includes users who have already received a link but have not signed in."
        />
      )}
      <UsersTable
        key={searchParams?.reset ?? searchParams?.message ?? searchParams?.add ?? 'list'}
        customerId={customer.id}
        companyName={customer.name}
        blocked={reason}
        openAdd={searchParams?.add === '1'}
        ownerCodes={customer.ownerCodes}
        users={users}
      />
    </section>
  );
}
