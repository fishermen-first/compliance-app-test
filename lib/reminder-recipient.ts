import 'server-only';
import { createAdminClient } from '@/lib/supabase/admin';

// Only call after loading the authorized record. Profile RLS can hide another
// owner's email, so return only delivery availability to the record view.
export async function primaryReminderAvailable(companyId: string, code: string | null) {
  if (!code) return false;
  const { data, error } = await createAdminClient().from('company_owner_codes')
    .select('profiles!company_owner_codes_user_id_fkey(email)')
    .eq('company_id', companyId).eq('code', code).maybeSingle();
  if (error) return null;
  const profile = Array.isArray(data?.profiles) ? data.profiles[0] : data?.profiles;
  return Boolean(profile?.email?.trim());
}
