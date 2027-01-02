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
  const rows = [item('due', { expiration_date: '2026-12-02' }), item('overdue', { expiration_date: '2026-11-01' }),
    item('snoozed-overdue', { expiration_date: '2026-11-01', snoozed_until: '2026-12-10' }),
    item('submitted', { status: 'submitted' }), item('in-progress', { status: 'in_progress' }),
    item('future', { start_working_on: '2027-01-01' }), item('complete', { status: 'complete' }),
    item('discontinued', { status: 'discontinued' }), item('archived-due', { archived_at: '2026-11-01' }),
    item('undated', { awaiting_schedule: true })];
  const summary = summarizeAttention(rows, [{ status: 'open', due_date: '2026-01-01' }, { status: 'completed' }, { status: 'open', archived_at: '2026-11-01' }], today);
  assert.equal(summary.total, 5);
  assert.equal(summary.deadlines.overdue.length, 2);
  assert.equal(summary.deadlines.due.length, 1);
  assert.equal(summary.deferredCardCount, 1);
  assert.equal(summary.additionalWorkCount, 2);
  assert.equal(summary.deadlines.overdue.length + summary.deadlines.due.length + summary.deadlines.today.length - summary.deferredCardCount + summary.additionalWorkCount + summary.openTasks.length, summary.total);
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
  '@/lib/compliance': { ...compliance, workspaceToday: () => today },
  'next/navigation': { useRouter: () => ({}), usePathname: () => '/work', useSearchParams: () => new URLSearchParams('page=2') },
  'next/link': ({ href, children, ...props }) => React.createElement('a', { href, ...props }, children),
  '@/app/actions/tasks': {},
  '@/app/actions/items': {},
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

const navigation = load('@/lib/record-navigation');
test('record pages clamp safely and column order matters even at default length', () => {
  for (const invalid of [undefined, '-2', '1.5', 'Infinity', '2e1', ['9']]) {
    assert.equal(navigation.recordPage(invalid, 20), 1);
  }
  assert.equal(navigation.recordPage('9', 12), 9);
  assert.equal(navigation.recordPage('12', 3), 3);
  const defaults = ['item', 'owner', 'status'];
  assert.equal(navigation.columnParam(defaults, defaults), undefined);
  assert.equal(navigation.columnParam(['item', 'status', 'owner'], defaults), 'item,status,owner');
  assert.equal(navigation.columnParam(['item', 'status', 'itemNumber'], defaults), 'item,status,itemNumber');
});

test('record origins retain filters and anchors only on allowed workspace routes', () => {
  for (const path of ['/', '/items', '/work', '/calendar', '/completed', '/tasks']) {
    const href = path + '?page=9&q=two+words&columns=item%2Cnote#record-123';
    assert.equal(navigation.recordOrigin(href).href, href);
    assert.equal(navigation.recordOrigin(href).path, path);
  }
  for (const bad of ['//elsewhere', 'https://example.org', '/admin', '/items/../admin', '/%2Fother', '/\\other', ['/work']]) {
    assert.equal(navigation.recordOrigin(bad).href, '/items');
  }
  const link = renderToStaticMarkup(React.createElement(uiLoad('@/components/record-link').RecordLink, { href: '/items/123' }));
  assert.match(link, /from=%2Fwork%3Fpage%3D2%23record-123/);
});

async function renderRecords(rows, searchParams, role = 'owner', page = 'items', mapped = true) {
  const Page = loader({
    '@/lib/fetch-all-rows': { fetchAllRows: async () => [] },
    '@/lib/compliance': { ...compliance, workspaceToday: () => today },
    'next/navigation': { usePathname: () => '/' + page, useSearchParams: () => new URLSearchParams(searchParams) },
    'next/link': ({ href, children }) => React.createElement('a', { href }, children),
    '@/components/customer-sidebar': { CustomerSidebar: () => null },
    '@/components/item-queue-controls': { ItemQueueControls: () => null },
    '@/lib/customer-data': {
      getCustomerContext: () => ({ membership: { role, company_id: 'company' }, user: {} }),
      getCustomerItems: (_, options) => options?.includeArchived ? rows : rows.filter(row => !row.archived_at), itemVessel: () => 'Office',
      getCompanyOwnerCodes: () => [{ code: 'ES', is_assigned_to_current_user: mapped }]
    }
  })(`@/app/${page}/page`).default;
  return renderToStaticMarkup(await Page({ searchParams }));
}

test('records reach page 10 and retain query, sort and columns across page 9', async () => {
  const rows = Array.from({ length: 95 }, (_, i) => item('Permit ' + i));
  const html = await renderRecords(rows, { page: '9', q: 'Permit', sort: 'item', dir: 'desc', columns: 'item,note' });
  assert.match(html, /Page 9 of 10/);
  assert.match(html, /q=Permit&amp;sort=item&amp;dir=desc&amp;columns=item%2Cnote&amp;page=10">Next/);
  assert.match(html, /page=8">Previous/);
  assert.match(html, /Showing 81-90 of 95/);
});

test('dashboard links preserve scope and deadline results include deferred records without broadening access', async () => {
  const rows = [item('Deferred', { expiration_date: '2000-01-01', snoozed_until: '2099-12-31' }),
    item('Other', { expiration_date: '2000-01-01', owner_current: 'MA', owner_codes: ['MA'] }),
    item('Due', { expiration_date: '2026-12-31', snoozed_until: '2099-12-31' }),
    item('Today', { expiration_date: today, status: 'submitted' })];
  for (const scope of ['mine', 'all']) {
    const html = renderToStaticMarkup(React.createElement(CombinedDashboard, {
      ...props, fullQueue: false, showEveryone: scope === 'all', complianceItems: scope === 'all' ? rows : [rows[0], rows[2], rows[3]]
    }));
    for (const card of ['due', 'today', 'overdue']) {
      assert.ok(html.includes('/items?card=' + card + '&amp;scope=' + scope));
      const result = await renderRecords(rows, { card, scope });
      assert.ok(result.includes('/items/' + (card === 'due' ? 'Due' : card === 'today' ? 'Today' : 'Deferred') + '?'));
      assert.equal(result.includes('/items/Other?'), card === 'overdue' && scope === 'all');
    }
    assert.ok(html.includes('/tasks?view=' + scope + '&amp;status=open&amp;due=overdue'));
    assert.ok(html.includes('/tasks?view=' + scope + '&amp;status=open&amp;task=task#task-task'));
  }
  assert.doesNotMatch(await renderRecords(rows, { card: 'overdue', scope: 'all' }, 'office_user'), /items\/Other/);
});

test('reminder totals use scoped exact counts, hide restricted data and report failures', async () => {
  async function render(role, fail = false) {
    const client = {
      auth: { getUser: () => ({ data: { user: { id: 'me' } } }) },
      rpc: () => ({ data: false }),
      from(table) {
        let exact = false, company, statuses;
        return {
          select(_, options) { exact = options?.head && options.count === 'exact'; return this; },
          eq(key, value) { if (key === 'company_id') company = value; return this; },
          order() { return this; }, limit() { return this; },
          single: () => ({ data: {} }),
          maybeSingle: () => ({ data: { role, company_id: 'workspace' } }),
          in(_, values) { statuses = values.join(','); return this; },
          then(resolve) {
            assert.equal(role, 'owner');
            assert.equal(company, 'workspace');
            resolve(exact ? { count: statuses === 'sent' ? 132 : 5, error: fail ? {} : null } : { data: [] });
          }
        };
      }
    };
    const Page = loader({
      '@/lib/supabase/server': { createClient: () => client },
      '@/components/customer-sidebar': { CustomerSidebar: () => null },
      '@/app/actions/reminders': {}
    })('@/app/reminders/page').default;
    return renderToStaticMarkup(await Page());
  }
  const owner = await render('owner');
  assert.match(owner, /132/);
  assert.match(owner, /All time/);
  assert.match(owner, /up to 50/);
  const restricted = await render('office_user');
  assert.match(restricted, /owner access required/);
  assert.doesNotMatch(restricted, /Reminder summary|Queue today|Reminder send log/);
  const error = await render('owner', true);
  assert.match(error, /role="alert"/);
  assert.doesNotMatch(error, /Reminder summary|No reminders queued/);
});

test('task saves reject zero affected rows before reporting success or refreshing', async () => {
  const refreshed = [];
  let visible = false;
  const client = {
    auth: { getUser: async () => ({ data: { user: { id: 'me' } } }) },
    from(table) {
      const query = {
        select: () => query, eq: () => query, is: () => query, limit: () => query,
        maybeSingle: () => ({ data: { company_id: 'demo', role: 'office_user' } }),
        update() { assert.equal(table, 'workspace_tasks'); return query; },
        single: () => visible ? { data: { id: 'task' } } : { error: { message: 'No matching task' } }
      };
      return query;
    }
  };
  const actions = loader({
    '@/lib/supabase/server': { createClient: () => client },
    'next/cache': { revalidatePath: (path) => refreshed.push(path) }
  })('@/app/actions/tasks');
  const data = new FormData();
  data.set('taskId', 'task');
  data.set('title', 'Permit review');
  for (const save of [
    actions.updateWorkspaceTask, actions.setWorkspaceTaskCompletion, actions.setWorkspaceTaskArchived,
    actions.snoozeWorkspaceTaskReminder, actions.dismissWorkspaceTaskReminder
  ]) {
    await assert.rejects(save(data), /No matching task/);
  }
  assert.deepEqual(refreshed, []);
  visible = true;
  await actions.updateWorkspaceTask(data);
  assert.ok(refreshed.includes('/tasks'));
});

test('schedule counts queue records once and separates deferred work from future starts', async () => {
  const rows = [
    item('Returned', { snoozed_until: today }),
    item('Deferred', { expiration_date: '2026-11-01', snoozed_until: '2026-12-05' }),
    item('Future', { start_working_on: '2026-12-03', snoozed_until: '2026-12-10' })
  ];
  const html = await renderRecords(rows, { scope: 'all' }, 'owner', 'calendar');
  assert.match(html, /href="#now" aria-label="Needs work now: 1">1<\/a>/);
  assert.match(html, /1 deferred/);
  assert.match(html, /href="\/work\?owner=all"/);
  const sections = html.split('<h3>');
  assert.match(sections[1], /Returned/);
  assert.match(sections[2], /Future.*Snoozed until Dec 10, 2026/);
  assert.match(sections[4], /Deferred.*Snoozed until Dec 5, 2026/);
  assert.equal(html.match(/Snoozed until/g).length, 2);
});

test('workspace totals include archived records while each tab only lists its own rows', async () => {
  const rows = [item('Current'), item('Finished', { status: 'complete' }), item('Retired', { archived_at: today })];
  const current = await renderRecords(rows, {});
  const archived = await renderRecords(rows, { view: 'archived' });
  for (const html of [current, archived]) assert.match(html, /Workspace total: 3 · 2 current · 1 archived/);
  assert.match(current, /Finished/);
  assert.doesNotMatch(current, /Retired/);
  assert.match(archived, /Retired/);
  assert.doesNotMatch(archived, /Finished/);
});

test('customer navigation groups history under Records and tools under Settings', () => {
  const { AppSidebar } = uiLoad('@/components/app-sidebar');
  for (const [activePath, parent] of [['/completed', '/items'], ['/reminders', '/settings'], ['/settings/import', '/settings']]) {
    const html = renderToStaticMarkup(React.createElement(AppSidebar, { companyName: 'Sample', userRole: 'Owner', activePath }));
    const nav = html.split('<nav')[1].split('</nav>')[0];
    assert.equal(nav.match(/<a /g).length, 7);
    assert.match(nav, /href="\/vessels"/);
    const current = nav.match(/<a [^>]*aria-current="page"[^>]*>/g);
    assert.equal(current?.length, 1);
    assert.ok(current[0].includes(`href="${parent}"`));
    assert.doesNotMatch(nav, /href="\/(completed|reminders|settings\/import)"/);
  }
});

test('dashboard previews five urgent rows, retains team links and keeps task entry in a drawer', () => {
  const html = renderToStaticMarkup(React.createElement(CombinedDashboard, {
    ...props, showEveryone: true, fullQueue: false, tasks: [],
    complianceItems: Array.from({ length: 8 }, (_, i) => item(String(i), { status: 'in_progress' }))
  }));
  assert.match(html, /<strong>8<\/strong> items need/);
  assert.equal(html.match(/class="cdash-work-row"/g).length, 5);
  assert.equal(html.match(/<article>/g).length, 4);
  assert.match(html, /href="\/calendar\?scope=all"/);
  assert.match(html, /href="\/work\?owner=all"/);
  assert.match(html, /<dialog[^>]*>.*name="title".*<\/dialog>/);
});

test('schedule keeps owner filters out of personal-only views and preserves compound codes', async () => {
  const rows = [item('Assigned'), item('Shared', { owner_current: 'AB/CD', owner_codes: ['AB/CD'] })];
  const personal = await renderRecords(rows, { owner: 'AB/CD' }, 'office_user', 'calendar');
  assert.doesNotMatch(personal, /name="owner"|Shared|scope=all/);
  assert.match(personal, /Assigned/);
  const team = await renderRecords(rows, { owner: 'AB/CD' }, 'owner', 'calendar');
  assert.match(team, /value="AB\/CD" selected=""/);
  assert.match(team, /Shared/);
  assert.doesNotMatch(team, /href="\/items\/Assigned/);
  assert.match(team, /<details class="planning-section" open="" id="now"/);
});

test('records default to five data columns and keep the completed proof view reachable', async () => {
  const html = await renderRecords([item('Sample')], {});
  assert.deepEqual([...html.matchAll(/<th data-column="(.*?)"/g)].map(match => match[1]),
    ['item', 'vessel', 'owner', 'expiration', 'status']);
  assert.match(html, /href="\/completed">Completion history/);
  assert.match(html, /view=archived/);
});

test('User record scope respects supporting assignments, archive state and dashboard scope', async () => {
  const rows = [
    item('Primary'), item('Shared', { owner_current: 'XX', owner_codes: ['XX', 'ES'] }),
    item('Elsewhere', { owner_current: 'XX', owner_codes: ['XX'] }),
    item('Old', { archived_at: today })
  ];
  const mine = await renderRecords(rows, {}, 'office_user');
  assert.match(mine, /Assigned to me: 3 · 2 current · 1 archived/);
  assert.match(mine, /Primary/);
  assert.match(mine, /Shared/);
  assert.doesNotMatch(mine, /Elsewhere|data-column="owner"|Assigned to:/);
  assert.match(await renderRecords(rows, { view: 'archived' }, 'office_user'), /Old/);
  const all = await renderRecords(rows, { collection: 'all' }, 'office_user');
  assert.match(all, /Elsewhere/);
  assert.match(all, /Read only/);
  assert.match(all, /completed\?collection=all/);
  assert.match(all, /view=archived&amp;collection=all/);
  assert.doesNotMatch(await renderRecords(rows, {}, 'owner'), /My records/);
});

test('User completed history and CSV retain the selected assignment scope', async () => {
  const rows = [item('PersonalProof', {status:'complete',completion_proof_url:'https://example.test/current'}), item('Legacy',{status:'complete',sharepoint_url:'https://example.test/reference'}), item('TeamProof', {status:'complete',owner_codes:['XX'],owner_current:'XX'})];
  const mine = await renderRecords(rows, {}, 'office_user', 'completed');
  assert.match(mine, /PersonalProof/);
  assert.ok(mine.includes('href="https://example.test/current"'));
  assert.match(mine, /Reference only · verify/);
  assert.equal((mine.match(/class="proof-chip" /g) ?? []).length, 1);
  assert.doesNotMatch(mine, /TeamProof|data-label="Assigned to"/);
  const all = await renderRecords(rows, {collection:'all'}, 'office_user', 'completed');
  assert.match(all, /TeamProof/);
  assert.match(all, /items\?collection=all/);
});

test('missing mappings preserve tasks and distinguish setup from a quiet queue', async () => {
  const render = (tasks, missingAssignments) => renderToStaticMarkup(React.createElement(CombinedDashboard,
    { ...props, fullQueue: false, canViewEveryone: false, complianceItems: [], tasks, missingAssignments }));
  assert.match(render(props.tasks, true), /Unrelated task/);
  assert.match(render([], true), /assignments haven’t been configured/);
  assert.doesNotMatch(render([], true), /all caught up|Everyone/);
  assert.match(render([], false), /all caught up/);
  for (const page of ['calendar', 'items', 'completed']) {
    const html = await renderRecords([item('PrivateRow')], {}, 'office_user', page, false);
    assert.match(html, /assignments haven’t been configured/);
    assert.doesNotMatch(html, /PrivateRow/);
  }
});

test('personal work removes redundant identity controls while owner navigation remains available', () => {
  const { AppSidebar } = uiLoad('@/components/app-sidebar');
  const nav = userRole => renderToStaticMarkup(React.createElement(AppSidebar, { companyName:'Sample', userRole }));
  assert.match(nav('User'), /My tasks.*My schedule.*Reference lists/);
  assert.match(nav('Owner'), /Tasks.*Schedule.*Settings/);
  const html = renderToStaticMarkup(React.createElement(CombinedDashboard, { ...props, canViewEveryone:false, ownerNames:{ES:'Repeated Name'}, complianceItems:[item('Permit',{status:'submitted'})] }));
  assert.match(html, /My work queue/);
  assert.doesNotMatch(html, /Repeated Name|Everyone/);
});

test('workspace work uses explicit mappings, including a supporting code, without losing personal tasks', async () => {
  let mapped = false;
  const { getWorkspaceWork } = loader({
    '@/lib/supabase/server': { createClient: () => ({}) },
    '@/lib/customer-data': {
      getCustomerItems: () => [item('Elsewhere'), item('Shared', { owner_codes: ['ES', 'KT'] })],
      getCompanyOwnerCodes: () => [{ code: 'KT', is_assigned_to_current_user: mapped }]
    },
    '@/lib/fetch-all-rows': { fetchAllRows: () => props.tasks }
  })('@/lib/workspace-work');
  const options = { role: 'office_user', userId: 'me', companyId: 'sample', requestedOwner: 'all' };
  const before = await getWorkspaceWork(options);
  assert.equal(before.missingAssignments, true);
  assert.equal(before.showEveryone, false);
  assert.equal(before.tasks.length, 1);
  assert.deepEqual(before.complianceItems, []);
  mapped = true;
  const after = await getWorkspaceWork(options);
  assert.equal(after.missingAssignments, false);
  assert.deepEqual(after.manageableItemIds, ['Shared']);
});

test('shared task form keeps personal assignment fixed and prelinks related records', () => {
  const { AddTask } = uiLoad('@/components/add-task');
  const form = (canManageAll, recordId) => renderToStaticMarkup(React.createElement(AddTask, {
    currentUserId: 'me', members: [{ user_id: 'me', full_name: 'Me' }, { user_id: 'team', full_name: 'Team member' }],
    complianceRecords: [item('Permit')], canManageAll, timeZone: 'America/Los_Angeles', recordId
  }));
  const related = form(false, 'Permit');
  assert.match(related, /Linked to Permit/);
  assert.match(related, /type="hidden" name="complianceItemId" value="Permit"/);
  assert.match(related, /type="hidden" name="assignedTo" value="me"/);
  assert.doesNotMatch(related, /Team member/);
  assert.match(related, /name="reminderAt"/);
  const owner = form(true);
  assert.match(owner, /Team member/);
  assert.match(owner, /No record linked/);
});

test('schedule scopes dated tasks by login even without mappings and keeps code filters record-only', async () => {
  async function render(role, searchParams) {
    const filters = {};
    const query = {
      select() { return this; },
      eq(key, value) { filters[key] = value; return this; },
      is(key, value) { filters[key] = value; return this; },
      not(key, op, value) { filters[key] = [op, value]; return this; },
      order() { return this; },
      range() { return { data: [{ id: 'abc', title: 'Check permit', due_date: today }], count: 1 }; }
    };
    const Page = loader({
      'next/link': 'a',
      'next/navigation': { usePathname: () => '/calendar', useSearchParams: () => new URLSearchParams() },
      '@/lib/compliance': { ...compliance, workspaceToday: () => today },
      '@/components/customer-sidebar': { CustomerSidebar: () => null },
      '@/lib/customer-data': {
        getCustomerContext: () => ({
          membership: { role, company_id: 'fleet' }, user: { id: 'me' },
          supabase: { from(table) { assert.equal(table, 'workspace_tasks'); return query; } }
        }),
        getCustomerItems: () => [item('Inspection')],
        getCompanyOwnerCodes: () => [{ code: 'ES', is_assigned_to_current_user: false }],
        itemVessel: () => 'Office'
      }
    })('@/app/calendar/page').default;
    return { html: renderToStaticMarkup(await Page({ searchParams })), filters };
  }
  const personal = await render('office_user', { scope: 'all', owner: 'ES', kind: 'tasks' });
  assert.deepEqual(personal.filters, { company_id: 'fleet', status: 'open', archived_at: null, due_date: ['is', null], assigned_to: 'me' });
  assert.match(personal.html, /tasks\?view=mine.*#task-abc/);
  assert.doesNotMatch(personal.html, /Inspection|Everyone/);
  const team = await render('owner', { scope: 'all' });
  assert.equal(team.filters.assigned_to, undefined);
  assert.match(team.html, /tasks\?view=all.*#task-abc/);
  assert.match(team.html, /Inspection/);
  for (const params of [{ kind: 'compliance' }, { owner: 'ES' }]) {
    const records = await render('owner', params);
    assert.deepEqual(records.filters, {});
    assert.doesNotMatch(records.html, /Check permit/);
  }
});

test('FF Admin records require admin access and keep search and archives within the selected company', async () => {
  let admin = false;
  let reads = 0;
  let query = '';
  const client = {
    rpc(name) { assert.equal(name, 'is_app_admin'); return { data: admin }; },
    from(table) {
      assert.equal(table, 'companies');
      return { select: () => ({ eq(key, id) {
        assert.deepEqual([key, id], ['id', 'fleet']);
        return { maybeSingle: () => ({ data: { timezone: 'UTC' } }) };
      } }) };
    }
  };
  const Page = loader({
    '@/lib/supabase/server': { createClient: () => client },
    'next/navigation': { redirect: () => { throw Error('denied'); }, useSearchParams: () => new URLSearchParams(query) },
    'next/link': ({ href, children }) => React.createElement('a', { href }, children),
    '@/lib/customer-data': {
      getCustomerItems(id, options) {
        reads++;
        assert.equal(id, 'fleet');
        assert.equal(options.includeArchived, true);
        return [item('Permit', { item_number: 'HP-123', expiration_date: '2020-01-01' }),
          item('Safety'), item('Retired', { archived_at: today })];
      },
      itemVessel: () => 'North Star'
    }
  })('@/app/admin/customers/[customerId]/records/page').default;
  const render = async () => renderToStaticMarkup(await Page({ params: { customerId: 'fleet' } }));
  await assert.rejects(render, /denied/);
  assert.equal(reads, 0);
  admin = true;
  query = 'q=north+123';
  const filtered = await render();
  assert.match(filtered, /\/admin\/companies\/fleet\/items\/Permit\?q=north\+123/);
  assert.match(filtered, /Overdue/);
  assert.doesNotMatch(filtered, /Safety|Retired/);
  query = 'view=archived';
  const archived = await render();
  assert.match(archived, /Retired\?view=archived/);
  assert.doesNotMatch(archived, /Permit|Safety/);
  query = 'q=missing';
  assert.match(await render(), /No matching records/);
});

test('expiration windows ignore workflow state, exclude closed work and preserve missing dates', () => {
  const rows = [
    item('past', { expiration_date: '2026-11-30', status: 'submitted' }),
    item('now', { expiration_date: today }),
    item('next', { expiration_date: '2026-12-02', status: 'in_progress' }),
    item('edge', { expiration_date: '2026-12-31', start_working_on: '2026-12-24' }),
    item('later', { expiration_date: '2027-01-01', start_working_on: null }),
    item('undated', { start_working_on: null }),
    item('done', { expiration_date: today, status: 'complete' }),
    item('closed', { expiration_date: today, status: 'discontinued' }),
    item('archived', { expiration_date: today, archived_at: today })
  ];
  const { deadlines, complianceWork, deferredCardCount } = summarizeAttention(rows, [], today);
  const ids = entries => entries.map(entry => entry.id);
  assert.deepEqual(ids(deadlines.overdue), ['past']);
  assert.deepEqual(ids(deadlines.today), ['now']);
  assert.deepEqual(ids(deadlines.due), ['next', 'edge']);
  assert.deepEqual(ids(complianceWork), ['past', 'now', 'next', 'later', 'undated']);
  assert.equal(deferredCardCount, 1);
});

test('76 mixed entries sort by deadline across dashboard and queue pages, then high priority and stable ID', () => {
  const complianceItems = [
    ...Array.from({ length: 71 }, (_, i) => item('Later' + String(i).padStart(2, '0'), { expiration_date: '2027-01-02' })).reverse(),
    item('Tomorrow', { status: 'in_progress', expiration_date: '2026-12-02' }),
    item('Past', { status: 'submitted', expiration_date: '2026-11-30' })
  ];
  const tasks = [props.tasks[0], { ...props.tasks[0], id: 'urgent', title: 'Urgent', due_date: '2026-12-02', priority: 'high' },
    { ...props.tasks[0], id: 'now', title: 'Today', due_date: today }];
  const render = page => renderToStaticMarkup(React.createElement(CombinedDashboard, {
    ...props, complianceItems, tasks, fullQueue: Boolean(page), page: page || 1
  }));
  const titles = html => html.split('class="cdash-work-row"').slice(1).map(row => row.match(/<h3><a [^>]*>([^<]+)/)[1]);
  const dashboard = render(0);
  const first = ['Past', 'Today', 'Urgent', 'Tomorrow', 'Later00'];
  assert.deepEqual(titles(dashboard), first);
  assert.match(dashboard, /Submitted/);
  assert.match(dashboard, /In progress/);
  assert.match(dashboard, /Ready to start/);
  assert.match(dashboard, /Task due today/);
  const all = [1,2,3,4].flatMap(page => titles(render(page)));
  assert.deepEqual(all.slice(0, 5), first);
  assert.equal(all.length, 76);
  assert.equal(new Set(all).size, 76);
  assert.equal(all.at(-1), 'Unrelated task');
});

test('upcoming dates distinguish starts from expirations, with expiration winning a tie', () => {
  const html = renderToStaticMarkup(React.createElement(CombinedDashboard, {
    ...props, tasks: [], fullQueue: false, complianceItems: [
      item('Start work', { start_working_on: '2026-12-02', expiration_date: '2027-06-19' }),
      item('Renew', { start_working_on: '2026-12-02', expiration_date: '2026-12-02' })
    ]
  }));
  assert.match(html, /Start tomorrow/);
  assert.match(html, /Expires tomorrow/);
  assert.doesNotMatch(html, /Due tomorrow/);
});

test('a vessel filter keeps scoped records and paging, with update controls only for manageable work', async () => {
  const rows = Array.from({length: 51}, (_, n) => item('Permit' + n, { vessel_name: 'North Star' }));
  const queue = renderToStaticMarkup(React.createElement(CombinedDashboard, {
    ...props, complianceItems: [...rows, item('Other vessel')], vessel: 'North Star', size: '25', manageableItemIds: ['Permit0'], reminderDates: { Permit0: '2027-01-12' }
  }));
  assert.equal(queue.match(/class="cdash-work-row"/g).length, 25);
  assert.match(queue, /Next reminder date · [^<]*2027/);
  assert.equal(queue.match(/class="queue-update"/g).length, 1);
  assert.match(queue, /vessel=North\+Star&amp;size=25&amp;page=2/);
  assert.doesNotMatch(queue, /Unrelated task|Other vessel/);
  assert.match(await renderRecords(rows,{size:'50'}), /Showing 1-50 of 51/);
});

test('vessel page scopes office work and links to the exact company-wide filter', async () => {
  const Page = loader({
    'next/link': ({ href, children }) => React.createElement('a', {href},children),
    '@/components/customer-sidebar': { CustomerSidebar: () => null },
    '@/lib/customer-data': {
      getCustomerContext: () => ({ user: {}, membership: { company_id: 'one', role:'office_user' },
        supabase: { from: () => ({ select: () => ({ eq: () => ({ order: () => ({data:[{id:'a',name:'Mine'},{id:'b',name:'Private'}]}) }) }) }) } }),
      getCompanyOwnerCodes: () => [{code:'ES',is_assigned_to_current_user:true}],
      getCustomerItems: () => [item('Office',{vessel_id:null}), item('A',{vessel_id:'a'}), item('B',{vessel_id:'b',owner_codes:['MA'],owner_current:'MA'})]
    }
  })('@/app/vessels/page').default;
  const html = renderToStaticMarkup(await Page());
  assert.match(html,/vessel=Company-wide/);
  assert.match(html,/vessel=Mine/);
  assert.doesNotMatch(html,/Private/);
});
