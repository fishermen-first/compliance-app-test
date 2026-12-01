import 'server-only';
import { cache } from 'react';
import { summarizeAttention } from '@/lib/attention';
import { itemHasAnyOwnerCode, workspaceToday } from '@/lib/compliance';
import { getCompanyOwnerCodes, getCustomerItems } from '@/lib/customer-data';
import { createClient } from '@/lib/supabase/server';

// React cache is request-scoped. Never cache an authenticated count across users.
export const getPersonalAttentionCount = cache(async (): Promise<number | undefined> => {
  const supabase = createClient();
  const { data: { user }, error: userError } = await supabase.auth.getUser();
  if (userError) throw new Error(userError.message);
  if (!user) return undefined;
  const { data: isAppAdmin, error: adminError } = await supabase.rpc('is_app_admin');
  if (adminError) throw new Error(adminError.message);
  if (isAppAdmin) return undefined;
  const { data: memberships, error: membershipError } = await supabase.from('company_memberships')
    .select('company_id, role').eq('user_id', user.id).limit(2);
  if (membershipError) throw new Error(membershipError.message);
  if (memberships?.length !== 1 || !['owner', 'office_admin', 'office_user'].includes(memberships[0].role)) return undefined;
  const companyId = memberships[0].company_id;
  const [items, codes, companyResult, taskResult] = await Promise.all([
    getCustomerItems(companyId), getCompanyOwnerCodes(companyId),
    supabase.from('companies').select('timezone').eq('id', companyId).single(),
    supabase.from('workspace_tasks').select('id', { count: 'exact', head: true })
      .eq('company_id', companyId).eq('assigned_to', user.id).eq('status', 'open').is('archived_at', null)
  ]);
  if (companyResult.error) throw new Error(companyResult.error.message);
  if (taskResult.error) throw new Error(taskResult.error.message);
  if (taskResult.count === null) throw new Error('Personal task count unavailable');
  const mappedCodes = codes.filter((code) => code.is_assigned_to_current_user).map((code) => code.code);
  const mine = items.filter((item) => itemHasAnyOwnerCode(item, mappedCodes));
  return summarizeAttention(mine, [], workspaceToday(companyResult.data?.timezone || 'America/Los_Angeles')).total + taskResult.count;
});
