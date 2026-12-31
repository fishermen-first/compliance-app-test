import type { CustomerDetail } from '../customer-detail';

export function setupState(customer: Pick<CustomerDetail, 'id' | 'gates' | 'unresolvedCodeCount'>) {
  const next = customer.gates.find((gate) => !gate.done)?.id;
  // A verified customer can be operational while invitations are still blocked.
  const active = customer.gates.some((gate) => gate.id === 'verify' && gate.done);
  const count = customer.unresolvedCodeCount;
  const review = count ? (count === 1 ? '1 code needs review' : `${count} codes need review`) : '';
  const section = next === 'workbook' ? 'import' : next === 'codes' ? 'codes' : 'users';
  const reason =
    next === 'workbook'
      ? 'Import and review the workbook first.'
      : next === 'codes'
        ? 'Map or explicitly exempt every owner code first.'
        : '';
  const href = `/admin/customers/${customer.id}/${section}`;
  return {
    href,
    homeHref: active ? `/admin/customers/${customer.id}/users` : href,
    active,
    review,
    label: active ? 'Active' : next === 'verify' ? 'Awaiting login' : 'In setup',
    action:
      next === 'workbook'
        ? 'Review workbook'
        : next === 'codes'
          ? 'Map owner codes'
          : next === 'users'
            ? 'Add users'
            : 'Verify access',
    next,
    reason
  };
}

export type CompanyIndexRow = Pick<CustomerDetail, 'id' | 'name' | 'userCount' | 'pendingInvitationCount'> &
  ReturnType<typeof setupState>;
