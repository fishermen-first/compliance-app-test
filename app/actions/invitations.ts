'use server';

import { getCustomerDetail, getCustomerUsers } from '@/lib/customer-detail';
import { setupState } from '@/lib/admin/customer-readiness';
import { resendInvitation } from '@/app/admin/customers/[customerId]/users/actions';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { assertOwnerEmailMappable, isOwnerCodeEmailRejectedError } from '@/lib/app-admins';
import { createAdminClient } from '@/lib/supabase/admin';
import { createClient } from '@/lib/supabase/server';

const companyRoles = ['owner', 'office_user'] as const;
const allowedRoles = ['app_admin', ...companyRoles] as const;
const ownerCodeRejectedMessage = 'This email cannot be used for a customer user.';
const crossCompanyMessage = 'This email is already tied to another workspace. Ask FF Admin to review access.';

function requiredString(formData: FormData, name: string) {
  const value = String(formData.get(name) ?? '').trim();

  if (!value) {
    throw new Error(`Missing required field: ${name}`);
  }

  return value;
}

function optionalString(formData: FormData, name: string) {
  const value = String(formData.get(name) ?? '').trim();
  return value || null;
}

function isExistingAuthUserError(message: string) {
  const normalized = message.toLowerCase();

  return normalized.includes('already') && (normalized.includes('registered') || normalized.includes('exists'));
}

function normalizeOwnerCode(value: string) {
  const code = value.trim();

  if (!code) return null;

  if (code.length > 48) {
    throw new Error('Owner codes must be 48 characters or fewer.');
  }

  if (/[\r\n\t]/.test(code)) {
    throw new Error('Owner codes cannot include tabs or line breaks.');
  }

  return code;
}

async function provisionAuthUser(email: string, supabaseAdmin: ReturnType<typeof createAdminClient>) {
  const { error } = await supabaseAdmin.auth.admin.createUser({
    email,
    email_confirm: true
  });

  if (!error) {
    return 'created';
  }

  if (isExistingAuthUserError(error.message)) {
    return 'existing';
  }

  throw new Error(`User access saved, but Supabase could not provision the auth user: ${error.message}`);
}

function parseOwnerCodes(formData: FormData) {
  const values = formData.getAll('ownerCodes');
  return Array.from(new Set(
    values
      .flatMap((value) => String(value ?? '').split(','))
      .map(normalizeOwnerCode)
      .filter((code): code is string => Boolean(code))
  ));
}

function safeRedirectPath(value: FormDataEntryValue | null) {
  const path = String(value ?? '').trim();
  if (path === '/admin') return path;
  if (/^\/admin\/companies\/[0-9a-f-]+$/i.test(path)) return path;
  if (/^\/admin\/customers\/[0-9a-f-]+\/(overview|setup|import|codes|users|diagnostics|danger)$/i.test(path)) return path;
  return '/admin';
}

function accessResultPath(path: string, message: string, hash?: string) {
  const safePath = safeRedirectPath(path);
  const params = new URLSearchParams();
  params.set('message', message);
  params.set('reset', String(Date.now()));
  return `${safePath}?${params.toString()}${hash ? `#${hash}` : ''}`;
}

async function assignPendingOwnerCodes(
  supabaseAdmin: ReturnType<typeof createAdminClient>,
  companyId: string,
  email: string,
  ownerCodes: string[]
) {
  if (ownerCodes.length === 0) return;

  let userId: string | null = null;

  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('id')
    .eq('email', email)
    .limit(1)
    .maybeSingle();

  if (profileError) {
    throw new Error(profileError.message);
  }

  if (profile?.id) {
    const { data: membership, error: membershipError } = await supabaseAdmin
      .from('company_memberships')
      .select('id')
      .eq('company_id', companyId)
      .eq('user_id', profile.id)
      .limit(1)
      .maybeSingle();

    if (membershipError) {
      throw new Error(membershipError.message);
    }

    if (membership) {
      userId = profile.id;
    }
  }

  for (const code of ownerCodes) {
    const { error } = await supabaseAdmin
      .from('company_owner_codes')
      .upsert(
        {
          company_id: companyId,
          code,
          user_id: userId,
          pending_email: userId ? null : email,
          handoff_exempt: false,
          handoff_exemption_reason: null,
          handoff_exempted_by: null,
          handoff_exempted_at: null,
          updated_at: new Date().toISOString()
        },
        { onConflict: 'company_id,code' }
      );

    if (error) {
      throw new Error(error.message);
    }
  }
}

async function assertNoActiveMembershipInAnotherCompany(
  supabaseAdmin: ReturnType<typeof createAdminClient>,
  companyId: string,
  email: string
) {
  const { data: profile, error: profileError } = await supabaseAdmin
    .from('profiles')
    .select('id')
    .eq('email', email)
    .limit(1)
    .maybeSingle();

  if (profileError) {
    throw new Error(profileError.message);
  }

  if (!profile?.id) {
    return;
  }

  const { data: memberships, error: membershipError } = await supabaseAdmin
    .from('company_memberships')
    .select('company_id')
    .eq('user_id', profile.id);

  if (membershipError) {
    throw new Error(membershipError.message);
  }

  if ((memberships ?? []).some((membership) => membership.company_id !== companyId)) {
    throw new Error(crossCompanyMessage);
  }
}

export async function createInvitation(formData: FormData) {
  const companyId = String(formData.get('companyId') ?? '').trim();
  const email = requiredString(formData, 'email').toLowerCase();
  const displayName = optionalString(formData, 'fullName') ?? optionalString(formData, 'displayName');
  const role = requiredString(formData, 'role');
  const ownerCodes = parseOwnerCodes(formData);
  const redirectTo = safeRedirectPath(formData.get('redirectTo'));
  const supabase = createClient();

  if (!allowedRoles.includes(role as (typeof allowedRoles)[number])) {
    redirect('/admin?message=Choose%20a%20valid%20role.');
  }

  const { data: userData } = await supabase.auth.getUser();

  if (!userData.user) {
    redirect('/');
  }

  const { data: isAppAdmin } = await supabase.rpc('is_app_admin');

  if (!isAppAdmin) {
    throw new Error('Only FF admins can add customer users right now.');
  }

  if (role === 'app_admin') {
    const supabaseAdmin = createAdminClient();
    const { error } = await supabaseAdmin
      .from('app_admins')
      .upsert({ email }, { onConflict: 'email' });

    if (error) {
      throw new Error(error.message);
    }

    const authUserStatus = await provisionAuthUser(email, supabaseAdmin);

    revalidatePath('/admin');
    const message =
      authUserStatus === 'created'
        ? 'FF admin created. User can request a login link.'
        : 'FF admin saved. Existing user can request a login link.';
    redirect(`/admin?message=${encodeURIComponent(message)}`);
  }

  if (!companyId) {
    redirect('/admin?message=Choose%20a%20company%20for%20company%20roles.');
  }

  try {
    await assertOwnerEmailMappable(email);
  } catch (error) {
    if (isOwnerCodeEmailRejectedError(error)) {
      redirect(accessResultPath(redirectTo, ownerCodeRejectedMessage, redirectTo === '/admin' ? undefined : 'access'));
    }

    throw error;
  }

  const supabaseAdmin = createAdminClient();
  try {
    await assertNoActiveMembershipInAnotherCompany(supabaseAdmin, companyId, email);
  } catch (error) {
    if (error instanceof Error && error.message === crossCompanyMessage) {
      redirect(accessResultPath(redirectTo, crossCompanyMessage, redirectTo === '/admin' ? undefined : 'access'));
    }

    throw error;
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    redirect(accessResultPath(redirectTo, 'Enter a valid customer email address.'));
  }
  const customer = await getCustomerDetail(companyId, 'summary');
  const { reason } = setupState(customer);
  if (reason) redirect(accessResultPath(redirectTo, reason));
  const users = await getCustomerUsers(companyId);
  if (users.some(user => user.email?.toLowerCase() === email)) {
    redirect(accessResultPath(redirectTo, 'This user already exists. Edit their access or resend their invitation.'));
  }
  if (ownerCodes.some(code => !customer.ownerCodes.some(owner => owner.code === code && (!owner.mappedEmail || owner.mappedEmail.toLowerCase() === email)))) {
    redirect(accessResultPath(redirectTo, 'Review the selected codes in Owner codes first.'));
  }
  const invitationPayload: {
    company_id: string;
    email: string;
    display_name?: string;
    role: (typeof companyRoles)[number];
    invited_by: string;
    accepted_at: null;
  } = {
    company_id: companyId,
    email,
    role: role as (typeof companyRoles)[number],
    invited_by: userData.user.id,
    accepted_at: null
  };

  if (displayName) {
    invitationPayload.display_name = displayName;
  }

  const { data: invitation, error } = await supabaseAdmin
    .from('company_invitations')
    .insert(invitationPayload).select('id').single();

  if (error?.code === '23505') {
    redirect(accessResultPath(redirectTo, 'An invitation already exists for this email. Review existing access.'));
  }
  if (error) throw new Error(error.message);

  await provisionAuthUser(email, supabaseAdmin);
  await assignPendingOwnerCodes(supabaseAdmin, companyId, email, ownerCodes);

  revalidatePath('/admin');
  revalidatePath(`/admin/companies/${companyId}`);
  revalidatePath(`/admin/customers/${companyId}`);
  revalidatePath(`/admin/customers/${companyId}/overview`);
  revalidatePath(`/admin/customers/${companyId}/codes`);
  revalidatePath(`/admin/customers/${companyId}/users`);
  let message = 'User saved without email. They can request a login link.';
  if (formData.get('intent') === 'send') {
    try {
      await resendInvitation(invitation.id);
      message = 'User saved and invitation sent.';
    } catch {
      message = 'User saved. Invitation delivery could not be confirmed. Review access before resending.';
    }
  }
  redirect(accessResultPath(redirectTo, message));
}
