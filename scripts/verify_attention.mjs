import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import ts from 'typescript';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
function loader(stubs = {}) {
  const modules = new Map();
  function load(name) {
    if (Object.hasOwn(stubs, name)) return stubs[name];
    if (!name.startsWith('@/')) return require(name);
    if (modules.has(name)) return modules.get(name).exports;
    const base = path.join(root, name.slice(2));
    const filename = ['.ts', '.tsx'].map((ext) => base + ext).find(fs.existsSync);
    const mod = { exports: {} };
    modules.set(name, mod);
    const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true }
    }).outputText;
    new Function('require', 'module', 'exports', code)(load, mod, mod.exports);
    return mod.exports;
  }
  return load;
}
const load = loader();
const compliance = load('@/lib/compliance');
const { summarizeAttention } = load('@/lib/attention');
const { matchesWorkView, workFilterHref } = load('@/lib/work-filters');
const today = '2026-12-01';
const item = (id, extra = {}) => ({ id, item_name: id, status: 'not_started', owner_current: 'ES', owner_codes: ['ES'], start_working_on: today, expiration_date: null, archived_at: null, awaiting_schedule: false, ...extra });

test('attention reconciles deadlines, deferred work, active statuses, and tasks exactly once', () => {
  const rows = [item('due'), item('overdue', { expiration_date: '2026-11-01' }),
    item('snoozed-overdue', { expiration_date: '2026-11-01', snoozed_until: '2026-12-10' }),
    item('submitted', { status: 'submitted' }), item('in-progress', { status: 'in_progress' }),
    item('future', { start_working_on: '2027-01-01' }), item('complete', { status: 'complete' }),
    item('discontinued', { status: 'discontinued' }), item('archived-due', { archived_at: '2026-11-01' }),
    item('undated', { awaiting_schedule: true })];
  const summary = summarizeAttention(rows, [{ status: 'open', due_date: '2026-01-01' }, { status: 'completed' }, { status: 'open', archived_at: '2026-11-01' }], today);
  assert.equal(summary.total, 5);
  assert.equal(summary.overdueCompliance.length, 2);
  assert.equal(summary.dueSoonCompliance.length, 1);
  assert.equal(summary.deferredCardCount, 1);
  assert.equal(summary.additionalWorkCount, 2);
  assert.equal(summary.overdueCompliance.length + summary.dueSoonCompliance.length - summary.deferredCardCount + summary.additionalWorkCount + summary.openTasks.length, summary.total);
  assert.equal(summarizeAttention([rows[2]], [], '2026-12-10').total, 1);
});

test('workflow status is preserved when overdue; view boundaries still exclude snoozed/archived work', () => {
  const submitted = item('submitted', { status: 'submitted', expiration_date: '2026-11-01' });
  assert.equal(matchesWorkView(submitted, 'active', 'submitted', today), true);
  assert.equal(matchesWorkView(submitted, 'active', 'overdue', today), true);
  assert.equal(matchesWorkView(submitted, 'active', 'in_progress', today), false);
  const snoozed = { ...submitted, snoozed_until: '2026-12-10' };
  assert.equal(matchesWorkView(snoozed, 'active', 'submitted', today), false);
  assert.equal(matchesWorkView(snoozed, 'snoozed', 'submitted', today), true);
  const archived = { ...submitted, archived_at: '2026-11-01' };
  assert.equal(matchesWorkView(archived, 'active', 'submitted', today), false);
  assert.equal(matchesWorkView(archived, 'archived', 'submitted', today), true);
  assert.equal(matchesWorkView(item('awaiting', { awaiting_schedule: true }), 'awaiting', 'awaiting_schedule', today), true);
  assert.equal(compliance.normalizeComplianceStatus('invalid'), '');
});

test('work navigation retains status/search/scope, resets pagination, and can clear empty values', () => {
  const current = { owner: 'mine', view: 'active', q: 'annual report', status: 'submitted' };
  const params = (updates) => new URL(workFilterHref(current, updates), 'https://example.test').searchParams;
  assert.equal(params({ page: '2' }).get('status'), 'submitted');
  assert.equal(params({ page: '2' }).get('q'), 'annual report');
  assert.equal(params({ owner: 'all' }).get('owner'), 'all');
  assert.equal(params({ owner: 'all' }).has('page'), false);
  assert.equal(params({ view: 'snoozed' }).get('status'), 'submitted');
  assert.equal(params({ q: '', status: '' }).has('q'), false);
  assert.equal(params({ q: '', status: '' }).has('status'), false);
});

function personalLoader({ mappedCodes = ['ES'], appAdmin = false, taskError = null, memberships = [{ company_id: 'customer', role: 'office_user' }] } = {}) {
  const tables = {
    company_memberships: memberships.map((row) => ({ ...row, user_id: 'me' })),
    companies: [{ id: 'customer', timezone: 'America/Los_Angeles' }],
    workspace_tasks: [
      { id: 'mine', assigned_to: 'me', company_id: 'customer', status: 'open', archived_at: null },
      { id: 'other-person', assigned_to: 'other', company_id: 'customer', status: 'open', archived_at: null },
      { id: 'other-company', assigned_to: 'me', company_id: 'other', status: 'open', archived_at: null },
      { id: 'archived', assigned_to: 'me', company_id: 'customer', status: 'open', archived_at: '2026-01-01' },
      { id: 'completed', assigned_to: 'me', company_id: 'customer', status: 'completed', archived_at: null }
    ]
  };
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'me' } }, error: null }) },
    rpc: async () => ({ data: appAdmin, error: null }),
    from: (table) => {
      let rows = [...tables[table]], single = false;
      const query = {
        select: () => query,
        eq: (key, value) => { rows = rows.filter((row) => row[key] === value); return query; },
        is: (key, value) => { rows = rows.filter((row) => row[key] === value); return query; },
        limit: (n) => { rows = rows.slice(0, n); return query; },
        single: () => { single = true; return query; },
        then: (resolve) => resolve({ data: single ? rows[0] : rows, count: rows.length, error: table === 'workspace_tasks' ? taskError : null })
      };
      return query;
    }
  };
  return loader({
    'server-only': {},
    // Plain Node uses React 18's client entry; Next supplies cache in the RSC entry.
    react: { ...React, cache: (fn) => fn },
    '@/lib/supabase/server': { createClient: () => client },
    '@/lib/customer-data': {
      getCompanyOwnerCodes: async () => mappedCodes.map((code) => ({ code, is_assigned_to_current_user: true })),
      getCustomerItems: async () => [item('mine', { status: 'in_progress' }), item('multi-owner', { status: 'submitted', owner_codes: ['ES', 'SN'] }), item('other', { status: 'in_progress', owner_codes: ['SN'] }), item('snoozed', { snoozed_until: '2099-01-01' }), item('complete', { status: 'complete' })]
    }
  })('@/lib/personal-attention').getPersonalAttentionCount;
}

test('personal badge uses explicit mappings and only personal open tasks, regardless of role', async () => {
  for (const role of ['office_user', 'office_admin', 'owner']) {
    assert.equal(await personalLoader({ memberships: [{ company_id: 'customer', role }] })(), 3);
  }
  assert.equal(await personalLoader({ mappedCodes: [] })(), 1, 'unmapped users still see their task, never team compliance');
  assert.equal(await personalLoader({ mappedCodes: ['ES', 'SN'] })(), 4, 'multi-owner record counted once');
});

test('personal badge does not impersonate admins or guess a workspace; failures do not become zero', async () => {
  assert.equal(await personalLoader({ appAdmin: true })(), undefined);
  assert.equal(await personalLoader({ memberships: [] })(), undefined);
  assert.equal(await personalLoader({ memberships: [{ company_id: 'customer', role: 'owner' }, { company_id: 'other', role: 'owner' }] })(), undefined);
  await assert.rejects(personalLoader({ taskError: { message: 'count unavailable' } }), /count unavailable/);
});

const uiLoad = loader({
  'next/link': ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children),
  '@/app/actions/tasks': {},
  '@/app/actions/auth': {},
  '@/components/item-queue-controls': { ItemQueueControls: ({ returnTo }) => React.createElement('span', { 'data-return-to': returnTo }) },
  '@/lib/customer-data': { itemVessel: (row) => row.vessel_name || 'Company-wide' }
});
const { CombinedDashboard } = uiLoad('@/components/combined-dashboard');
const props = { greeting: 'Hello', currentUserId: 'me', currentUserName: 'Local user', tasks: [{ id: 'task', title: 'Unrelated task', status: 'open', assigned_to: 'me', due_date: null }], members: [], ownerNames: {}, canViewEveryone: true, showEveryone: false, timeZone: 'America/Los_Angeles', fullQueue: true };

test('rendered work status filter excludes tasks and unrelated statuses, paginates and preserves return links', () => {
  const records = Array.from({ length: 23 }, (_, n) => item(`Submitted ${n}`, { status: 'submitted' }));
  const markup = renderToStaticMarkup(React.createElement(CombinedDashboard, { ...props, complianceItems: [...records, item('Other work', { status: 'in_progress' })], manageableItemIds: records.map((row) => row.id), statusFilter: 'submitted', query: 'Submitted', page: 2 }));
  assert.match(markup, /23 records in this view/);
  assert.equal((markup.match(/class="cdash-work-row"/g) ?? []).length, 3);
  assert.doesNotMatch(markup, /Unrelated task|Other work/);
  assert.match(markup, /status=submitted/);
  assert.match(markup, /data-return-to="[^\"]*status=submitted[^\"]*page=2/);
  assert.match(markup, /name="status"/);
  assert.match(markup, /value="submitted" selected=""/);
});

test('rendered sidebar explicitly labels personal count and links to Mine; team dashboard explains scope', () => {
  const { AppSidebar } = uiLoad('@/components/app-sidebar');
  const sidebar = renderToStaticMarkup(React.createElement(AppSidebar, { companyName: 'Synthetic', personalAttentionCount: 3, activePath: '/items' }));
  assert.match(sidebar, /3 items needing your attention/);
  assert.match(sidebar, /href="\/\?owner=mine"/);
  const dashboard = renderToStaticMarkup(React.createElement(CombinedDashboard, { ...props, fullQueue: false, showEveryone: true, complianceItems: [item('Ready', { status: 'in_progress' })] }));
  assert.match(dashboard, /Team dashboard/);
  assert.match(dashboard, /sidebar badge always shows your personal work/);
  assert.match(dashboard, /How these counts relate/);
});
