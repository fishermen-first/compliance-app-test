import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import ts from 'typescript';

// Load server actions with in-memory dependencies. No database or email connections.
function load(file, imports = {}) {
  const source = readFileSync(new URL('../' + file, import.meta.url), 'utf8');
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  });
  const exports = {};
  new Function('exports', 'require', 'process', outputText)(exports, name => {
    assert.ok(name in imports, 'Unexpected import ' + name);
    return imports[name];
  }, { env: { RESEND_API_KEY: 'mock' } });
  return exports;
}

const readiness = load('lib/admin/customer-readiness.ts');
function company(completed) {
  return {
    id: 'abc',
    gates: ['workbook', 'codes', 'users', 'verify'].map((id, i) => ({ id, done: i < completed })),
    ownerCodes: [{ code: 'SN/BJ', mappedEmail: 'someone@example.org' }]
  };
}

test('directory links resume setup and open Users for active companies', () => {
  ['import', 'codes', 'users', 'users', 'users'].forEach((section, i) => {
    const state = readiness.setupState(company(i));
    assert.equal(state.href, '/admin/customers/abc/' + section);
    assert.equal(Boolean(state.reason), i < 2);
    assert.equal(state.label === 'Active', i === 4);
  });
});

function fixture(completed, users = []) {
  const events = [];
  const viewer = { id: 'operator', email: 'operator@example.org' };
  const client = {
    auth: {
      getUser: async () => ({ data: { user: viewer } }),
      admin: { createUser: async () => { events.push('provision'); return {}; } }
    },
    rpc: async () => ({ data: true }),
    from: table => ({
      select() { return this; }, eq() { return this; }, limit() { return this; },
      upsert() { assert.equal(table, 'profiles'); return {}; },
      insert() { assert.equal(table, 'company_invitations'); events.push('insert'); return this; },
      single: async () => ({ data: { id: 'invite' } }),
      maybeSingle: async () => ({ data: table === 'profiles' ? null :
        { id: 'invite', company_id: 'abc', email: 'customer@example.org', accepted_at: null } })
    })
  };
  const shared = {
    'next/cache': { revalidatePath() {} },
    '@/lib/admin/customer-readiness': readiness,
    '@/lib/customer-detail': {
      getCustomerDetail: async () => company(completed), getCustomerUsers: async () => users,
      normalizedEmail: value => value?.toLowerCase() ?? ''
    },
    '@/lib/app-admins': {
      assertOwnerEmailMappable() {},
      getAppAdminClassification: async () => ({ status: 'verified', appAdminEmails: new Set([viewer.email]) })
    },
    '@/lib/supabase/admin': { createAdminClient: () => client },
    '@/lib/supabase/server': { createClient: () => client }
  };
  const actions = load('app/admin/customers/[customerId]/users/actions.ts', {
    ...shared,
    '@/lib/login-link': { createLoginLink: () => { events.push('link'); return ''; } },
    resend: { Resend: class { emails = { send: async () => { events.push('send'); return {}; } }; } }
  });
  const { createInvitation } = load('app/actions/invitations.ts', {
    ...shared,
    '@/app/admin/customers/[customerId]/users/actions': actions,
    'next/navigation': { redirect: url => { throw new Error(new URL(url, 'http://local').searchParams.get('message')); } }
  });
  function save(intent, code) {
    const form = new FormData();
    form.set('companyId', 'abc');
    form.set('role', 'office_user');
    form.set('email', 'customer@example.org');
    form.set('intent', intent);
    if (code) form.set('ownerCodes', code);
    return createInvitation(form);
  }
  return { events, save, ...actions };
}

test('missing workbook or mapping blocks provisioning and every delivery path', async () => {
  for (const stage of [0, 1]) {
    const f = fixture(stage);
    await assert.rejects(f.save('send'), /first/);
    await assert.rejects(f.resendInvitation('invite'), /first/);
    assert.match((await f.bulkResendInvitations(['invite'])).message, /0 sent/);
    assert.match((await f.handoffCustomer('abc')).message, /first/);
    assert.deepEqual(f.events, []);
  }
});

test('saving without email enables access without generating a link', async () => {
  const f = fixture(2);
  await assert.rejects(f.save('save'), /without email/);
  assert.deepEqual(f.events, ['insert', 'provision']);
});

test('an established company can send a new user exactly one invitation', async () => {
  const f = fixture(4);
  await assert.rejects(f.save('send'), /invitation sent/);
  assert.deepEqual(f.events, ['insert', 'provision', 'link', 'send']);
});

test('adding users cannot replace an existing user or take another email’s mapping', async () => {
  const duplicate = fixture(4, [{ email: 'customer@example.org' }]);
  await assert.rejects(duplicate.save('send'), /already exists/);
  const mapped = fixture(2);
  await assert.rejects(mapped.save('send', 'SN/BJ'), /Review/);
  assert.deepEqual([...duplicate.events, ...mapped.events], []);
});

test('directory and detail agree on exemptions, FF admin exclusions and login verification', async () => {
  const operator = 'operator@example.org';
  const customer = 'customer@example.org';
  const codes = [{ code: 'SN/BJ', handoff_exempt: true, handoff_exemption_reason: 'No queue' }];
  const tables = {
    companies: { id: 'abc', name: 'Example' },
    vessels: [],
    compliance_items: [{ owner_current: 'SN/BJ', compliance_item_owner_codes: [] }],
    company_owner_codes: codes,
    company_memberships: [{ user_id: 'ff', profiles: { email: operator } }],
    company_invitations: [{ email: operator }],
    audit_log: null
  };
  let login = null;
  const detail = load('lib/customer-detail.ts', {
    'server-only': {},
    react: { cache: fn => fn },
    '@/lib/app-admins': { getAppAdminClassification: () => ({ appAdminEmails: new Set([operator]) }) },
    '@/lib/supabase/admin': { createAdminClient: () => ({
      auth: { admin: { getUserById: id => ({ data: { user: { last_sign_in_at: id === 'ff' ? '2026-01-01' : login } } }) } },
      from: table => ({
        select(fields, options) {
          this.data = options?.head ? null : tables[table];
          this.count = tables[table]?.length;
          return this;
        },
        eq() { return this; }, order() { return this; }, limit() { return this; }, maybeSingle() { return this; }
      })
    }) }
  });
  for (const mode of ['summary', 'full']) {
    const state = async () => readiness.setupState(await detail.getCustomerDetail('abc', mode));
    codes[0].pending_email = operator;
    assert.equal((await state()).next, 'codes');
    codes[0].pending_email = null;
    assert.equal((await state()).next, 'users');
    tables.company_memberships.push({ user_id: 'member', profiles: { email: customer } });
    assert.equal((await state()).next, 'verify');
    login = '2026-01-02';
    assert.equal((await state()).label, 'Active');
    login = null;
    tables.company_memberships.pop();
  }
});

test('verified customers stay active while outstanding codes still block invitations', () => {
  const customer = company(4);
  customer.gates.find(gate => gate.id === 'codes').done = false;
  for (const [unresolvedCodeCount, expected] of [[1, '1 code needs review'], [3, '3 codes need review']]) {
    const state = readiness.setupState({ ...customer, unresolvedCodeCount });
    assert.equal(state.label, 'Active');
    assert.equal(state.review, expected);
    assert.equal(state.href, '/admin/customers/abc/codes');
    assert.equal(state.homeHref, '/admin/customers/abc/users');
    assert.match(state.reason, /exempt every owner code/);
  }
});
