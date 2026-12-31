import type { CustomerDetail } from '../customer-detail';

export function setupState(customer: Pick<CustomerDetail, 'id' | 'gates'>) {
  const next = customer.gates.find((gate) => !gate.done)?.id;
  const section = next === 'workbook' ? 'import' : next === 'codes' ? 'codes' : 'users';
  const reason =
    next === 'workbook'
      ? 'Import and review the workbook first.'
      : next === 'codes'
        ? 'Map or explicitly exempt every owner code first.'
        : '';
  return {
    href: `/admin/customers/${customer.id}/${section}`,
    label: !next ? 'Active' : next === 'verify' ? 'Awaiting login' : 'In setup',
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
