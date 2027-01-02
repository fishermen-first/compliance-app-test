import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import vm from 'node:vm';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const require = createRequire(import.meta.url);

function read(path) {
  return readFileSync(join(root, path), 'utf8');
}

function loadReminderEmailModule() {
  const ts = require('typescript');
  const source = read('lib/reminder-email.ts');
  const compiled = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2020
    }
  }).outputText;
  const module = { exports: {} };

  vm.runInNewContext(compiled, {
    exports: module.exports,
    Intl,
    module,
    require
  });

  return module.exports;
}

const reminder = {
  item_id: '00000000-0000-4000-8000-000000000001',
  item_name: 'External Drill Log',
  expiration_date: '2026-08-05',
  instructions: 'Send the signed drill log to the office.',
  vessel_name: 'Arctic Storm'
};

const appBaseUrl = 'https://compliance.fishermenfirst.org';

test('external reminder email is no-login while owner copy links back to the app', () => {
  const { buildReminderEmail } = loadReminderEmailModule();

  const external = buildReminderEmail(reminder, {
    recipientKind: 'external',
    ownerName: 'Emma Scalisi',
    ownerEmail: 'emma@example.com',
    today: '2026-08-02', appBaseUrl
  });

  assert.match(external.body, /No login or reply is needed/);
  assert.match(external.html, /No login or reply is needed/);
  assert.doesNotMatch(external.body, /Open in FF Compliance/);
  assert.doesNotMatch(external.html, /\/items\/00000000-0000-4000-8000-000000000001/);

  const ownerCopy = buildReminderEmail(reminder, {
    recipientKind: 'office',
    ownerName: 'Emma Scalisi',
    ownerEmail: 'emma@example.com',
    today: '2026-08-02', appBaseUrl
  });

  assert.match(ownerCopy.body, /Open in FF Compliance/);
  assert.match(ownerCopy.body, /\/items\/00000000-0000-4000-8000-000000000001/);
  assert.match(ownerCopy.html, /\/items\/00000000-0000-4000-8000-000000000001/);
  assert.doesNotMatch(ownerCopy.body, /No login or reply is needed/);
});

test('database reminder contract queues owner copy, external recipient, and send-log rows', () => {
  const meetingMigration = read('supabase/migrations/20260702000100_arctic_storm_meeting_fixes.sql');
  const initialReminderSchema = read('supabase/migrations/20260509233047_access_roles_and_invites.sql');
  const sender = read('lib/reminder-sender.ts');

  assert.match(meetingMigration, /rule\.audience/);
  assert.match(meetingMigration, /where due_rules\.audience in \('owner', 'external'\)/);
  assert.match(meetingMigration, /where due_rules\.audience = 'external'/);
  assert.match(meetingMigration, /insert into public\.reminder_send_log/);
  assert.match(meetingMigration, /reminder_rule_id,\s*recipient_email,\s*'Reminder: ' \|\| item_name/s);
  assert.match(meetingMigration, /on conflict do nothing/);

  assert.match(initialReminderSchema, /unique\(reminder_rule_id, recipient_email, scheduled_for\)/);

  assert.match(sender, /compliance_item_notification_recipients/);
  assert.match(sender, /recipient_type/);
  assert.match(sender, /externalRecipientActive/);
  assert.match(sender, /reminder_send_log'\)\s*[\s\S]*\.update\(\{\s*status: 'sent'/);
});

function loadServerFile(path, stubs) {
  const ts = require('typescript');
  const code = ts.transpileModule(read(path), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
  }).outputText;
  const exports = {};
  vm.runInNewContext(code, {
    exports, process: { env: { RESEND_API_KEY: 'fake', CRON_SECRET: 'fixture' } },
    console, setTimeout: callback => callback(),
    require(name) {
      if (!(name in stubs)) throw Error('Unexpected dependency: ' + name);
      return stubs[name];
    }
  });
  return exports;
}

test('queue-only jobs require authentication and never schedule new reminders', async () => {
  let sends = 0;
  const { runReminderJob } = loadServerFile('lib/reminder-job.ts', {
    'next/server': { NextResponse: { json: (data, options) => options.status } },
    '@/lib/supabase/admin': { createAdminClient: () => ({
      from: () => ({ select: () => ({ order: () => ({ data: [{ id: 'company' }] }) }) })
    }) },
    '@/lib/reminder-sender': { sendQueuedRemindersForCompany: () => { sends++; return { incomplete: true }; } }
  });
  assert.equal(await runReminderJob({ headers: new Headers() }, false), 401);
  assert.equal(sends, 0);
  assert.equal(await runReminderJob({ headers: new Headers({ authorization: 'Bearer fixture' }) }, false), 503);
  assert.equal(sends, 1);
});

test('isolated Postgres claims, overlapping batches and interrupted delivery', async t => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(read('scripts/fixtures/compliance-workflow.sql'));
  const migration = read('supabase/migrations/20261106004521_compliance_workflow_controls.sql');
  await db.exec(`alter table compliance_items add archived_at timestamptz, add awaiting_schedule boolean default false;
    alter table reminder_send_log add provider_message_id text, add created_at timestamptz default now();
    select set_config('request.jwt.claim.role','service_role',false);`);
  await db.exec(migration.slice(migration.indexOf('create or replace function public.claim_due_reminders('),
    migration.indexOf('revoke all on function public.claim_due_reminders(')));
  const company = '10000000-0000-0000-0000-000000000001';
  await db.query("insert into companies values ($1,'UTC')", [company]);
  const seed = count => db.query(`with items as (
    insert into compliance_items(company_id,item_name) select $1,'Permit '||n from generate_series(1,$2::int) n returning id
  ), recipients as (
    insert into compliance_item_notification_recipients(company_id,item_id,recipient_email)
      select $1,id,'owner@example.test' from items
  ), rules as (
    insert into compliance_item_reminder_rules(company_id,item_id,trigger_type,send_on,audience)
      select $1,id,'on_specific_date',(now()-interval '1 hour')::date,'external' from items returning id,item_id
  ) insert into reminder_send_log(company_id,item_id,reminder_rule_id,recipient_email,scheduled_for,body)
    select $1,item_id,id,'owner@example.test',now()-interval '1 hour','' from rules`, [company, count]);
  let failWrite = false;
  // Implement only the sender's PostgREST operations over the local database.
  const admin = {
    async rpc(name, args) {
      if (name === 'reserve_workspace_summary') return { data: [] };
      assert.equal(name, 'claim_due_reminders');
      const { rows } = await db.query('select * from claim_due_reminders($1,$2)', [args.target_company_id, args.claim_limit]);
      return { data: rows };
    },
    from(table) {
      const params = [], where = [], order = [];
      const bind = value => '$' + params.push(value);
      let update;
      async function execute(single) {
        if (table === 'company_owner_codes' && params.includes('ES')) {
          return { data: { profiles: { email: 'owner@example.test', full_name: 'Office' } } };
        }
        if (failWrite && update?.status === 'sent') return { error: Error('simulated write outage') };
        const statement = update ? 'update ' + table + ' set ' +
          Object.entries(update).map(([k,v]) => k + '=' + bind(v)).join(',') : 'select * from ' + table;
        const { rows } = await db.query(statement + ' where ' + where.join(' and ') +
          (order.length ? ' order by ' + order.join(',') : '') + (update ? ' returning *' : ''), params);
        for (const row of rows) {
          for (const key of ['send_on','start_working_on','expiration_date']) {
            if (row[key] instanceof Date) row[key] = row[key].toISOString().slice(0, 10);
          }
        }
        return { data: single ? rows[0] : rows };
      }
      return {
        select() { return this; },
        update(value) { update = value; return this; },
        eq(k,v) { where.push(k + '=' + bind(v)); return this; },
        is(k,v) { assert.equal(v,null); where.push(k + ' is null'); return this; },
        order(k) { order.push(k); return this; },
        then(resolve,reject) { return execute(false).then(resolve,reject); },
        single: () => execute(true), maybeSingle: () => execute(true)
      };
    }
  };
  const payloads = [];
  const requests = [], accepted = new Set();
  let dropResponse = true;
  const { sendQueuedRemindersForCompany: run } = loadServerFile('lib/reminder-sender.ts', {
    '@/lib/compliance': loadServerFile('lib/compliance.ts', {}), 'server-only': {}, 'node:crypto': require('node:crypto'),
    '@/lib/env': { env: { appBaseUrl } }, '@/lib/reminder-email': loadReminderEmailModule(),
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    resend: { Resend: class {
      emails = { send(payload, { idempotencyKey }) {
        payloads.push(payload);
        requests.push(idempotencyKey);
        accepted.add(idempotencyKey);
        if (dropResponse) { dropResponse = false; throw Error('lost response'); }
        return { data: { id: 'provider-id' } };
      } };
    } }
  });
  await seed(65);
  assert.equal((await run(company, 0)).incomplete, true);
  assert.equal((await run(company)).sentCount, 65);
  assert.equal(requests.length, 66);
  assert.equal(requests[0], requests[1]);
  assert.equal(accepted.size, 65);
  assert.equal((await run(company)).claimedCount, 0);

  await seed(30);
  await db.exec(`with duplicate_rules as (
    insert into compliance_item_reminder_rules(company_id,item_id,trigger_type,send_on,audience)
    select company_id,item_id,trigger_type,send_on,audience from compliance_item_reminder_rules returning id,item_id
  ) insert into reminder_send_log(company_id,item_id,reminder_rule_id,recipient_email,scheduled_for,body)
    select l.company_id,l.item_id,r.id,l.recipient_email,l.scheduled_for,'' from reminder_send_log l join duplicate_rules r on r.item_id=l.item_id`);
  const overlapping = await Promise.all([run(company), run(company)]);
  assert.equal(overlapping.reduce((n,r) => n+r.sentCount,0), 30);
  assert.equal(requests.length, 96);
  assert.equal(accepted.size, 95);

  await seed(1);
  failWrite = true;
  assert.equal((await run(company)).failedCount, 1);
  failWrite = false;
  await db.exec("update reminder_send_log set claimed_at=now()-interval '2 days' where status='queued'");
  assert.equal((await run(company)).failedCount, 1);
  assert.equal((await run(company)).claimedCount, 0);
  assert.equal(requests.length, 97);
  for (const change of [
    "update compliance_item_reminder_rules set active=false",
    "update compliance_item_reminder_rules set send_on=current_date+1",
    "delete from compliance_item_notification_recipients",
    "update compliance_item_reminder_rules set audience='owner'",
    "update compliance_items set status='submitted',start_working_on=current_date-1; update compliance_item_reminder_rules set trigger_type='repeat_after_start',repeat_every_days=1"
  ]) {
    await seed(1);
    await db.exec(change);
    assert.equal((await run(company)).skippedCount, 1, change);
  }
  assert.equal(requests.length, 97);
  await seed(1);
  await db.exec(`update compliance_items set owner_current='ES',status='submitted',expiration_date=(now()-interval '1 hour')::date+14;
    update compliance_item_reminder_rules set audience='owner', trigger_type='days_before_expiration', days_before=14;`);
  assert.equal((await run(company)).sentCount, 1);
  assert.match(payloads.at(-1).text, /Open in FF Compliance/);

  await seed(1);
  await db.exec(`update compliance_item_notification_recipients set recipient_type='group', contact_group_id='${company}';
    insert into contact_group_members values ('${company}','${company}','OWNER@example.test');`);
  assert.equal((await run(company)).sentCount, 1);
  assert.doesNotMatch(payloads.at(-1).text, /Open in FF Compliance/);
  await db.exec('delete from contact_group_members');
  await seed(1);
  await db.exec(`update compliance_item_notification_recipients set recipient_type='group', contact_group_id='${company}'`);
  assert.equal((await run(company)).skippedCount, 1);
});

test('subject, text and HTML describe the deadline on the actual workspace send day', () => {
  const { buildReminderEmail } = loadReminderEmailModule();
  for (const [expiration_date, label] of [
    ['2027-01-08', 'Due in 7 days'], ['2027-01-02', 'Due in 1 day'],
    ['2027-01-01', 'Due today'], ['2026-12-31', '1 day overdue'],
    ['2026-12-27', '5 days overdue'], [null, 'Compliance reminder']
  ]) {
    const email = buildReminderEmail({ ...reminder, expiration_date }, {
      today: '2027-01-01', recipientKind: 'office', ownerName: 'Office', appBaseUrl
    });
    for (const part of Object.values(email)) {
      assert.ok(part.includes(label));
      assert.doesNotMatch(part, /coming due soon/);
    }
  }
});

test('new record preview handles missing dates, leap days and coincident defaults', () => {
  const { defaultReminderDates } = loadServerFile('lib/reminder-preview.ts', {});
  const dates = (...args) => Array.from(defaultReminderDates(...args), ([date]) => date);
  assert.deepEqual(dates('', ''), []);
  assert.deepEqual(dates('2027-02-01', ''), ['2027-02-01']);
  assert.deepEqual(dates('', '2028-03-14'), ['2028-02-29']);
  assert.deepEqual(dates('2026-12-24', '2027-01-07'), ['2026-12-24']);
  assert.deepEqual(dates('2026-12-01', '2027-01-07'), ['2026-12-01', '2026-12-24']);
});

test('same-day backup runs the actual scheduler after a missed run and does not replay sent rules', async t => {
  const { PGlite } = await import('@electric-sql/pglite');
  const db = new PGlite();
  t.after(() => db.close());
  const company = '10000000-0000-0000-0000-000000000001';
  const person = '20000000-0000-0000-0000-000000000001';
  await db.exec(read('scripts/fixtures/compliance-workflow.sql'));
  const migration = read('supabase/migrations/20261106004521_compliance_workflow_controls.sql');
  const defaults = read('supabase/migrations/20260514234951_harden_item_permissions_reminder_cron.sql');
  await db.exec(`alter table compliance_items add archived_at timestamptz, add awaiting_schedule boolean default false;
    create function can_edit_compliance_item_core(uuid) returns boolean language sql as $$select false$$;
    insert into companies values ('${company}', 'America/Los_Angeles');
    insert into profiles values ('${person}', 'primary@example.test');
    insert into company_owner_codes values ('${company}', 'ES', '${person}');
    insert into compliance_items(company_id,item_name,owner_current,status,start_working_on,expiration_date)
      select '${company}', 'Permit', code, 'submitted', d, d+14
      from (values ('ES'), ('Unmapped')) codes(code),
      (select (now() at time zone 'America/Los_Angeles')::date d) dates;`);
  await db.exec(defaults.slice(defaults.indexOf('create or replace function public.create_default_reminder_rules('),
    defaults.indexOf('create or replace function public.save_compliance_item_reminders(')));
  await db.exec(migration.slice(migration.indexOf('create or replace function public.schedule_due_reminders_for_company('),
    migration.indexOf('comment on function public.schedule_due_reminders_for_company')));
  await db.exec(`select create_default_reminder_rules(id) from compliance_items;
    insert into compliance_item_reminder_rules(company_id,item_id,trigger_type,repeat_every_days)
      select company_id,id,'repeat_after_start',1 from compliance_items;`);
  const cron = JSON.parse(read('vercel.json')).crons;
  assert.equal(cron.find(c => c.path === '/api/cron/reminders').schedule, '0,25 17 * * *');
  const { runReminderJob } = loadServerFile('lib/reminder-job.ts', {
    'next/server': { NextResponse: { json: (data, options) => ({ ...data, status: options.status }) } },
    '@/lib/supabase/admin': { createAdminClient: () => ({
      from: () => ({ select: () => ({ order: () => ({ data: [{ id: company }] }) }) }),
      async rpc(name, args) {
        assert.equal(name, 'schedule_due_reminders_for_company');
        assert.deepEqual(Object.keys(args), ['target_company_id']);
        const { rows } = await db.query('select schedule_due_reminders_for_company($1) n', [args.target_company_id]);
        return { data: rows[0].n };
      }
    }) },
    '@/lib/reminder-sender': { sendQueuedRemindersForCompany: async () => ({ failedCount: 0 }) }
  });
  const run = () => runReminderJob({ headers: new Headers({ authorization: 'Bearer fixture' }) }, true);
  assert.equal((await run()).queuedCount, 2);
  const { rows } = await db.query('select distinct recipient_email from reminder_send_log');
  assert.deepEqual(rows, [{ recipient_email: 'primary@example.test' }]);
  await db.exec("update reminder_send_log set status='sent',sent_at=now()");
  assert.equal((await run()).queuedCount, 0);
  assert.equal((await db.query('select count(*) n from reminder_send_log')).rows[0].n, 2);
});

test('workspace choices include expiration day, allow disabling the start, and preserve ordering', () => {
  const { defaultReminderDates } = loadServerFile('lib/reminder-preview.ts', {});
  const entries = defaultReminderDates('2027-01-01', '2027-01-21', {on_start:false,lead_days:[7,0,14,3]});
  assert.deepEqual(Array.from(entries, ([date]) => date), ['2027-01-07','2027-01-14','2027-01-18','2027-01-21']);
  assert.equal(entries.at(-1)[1], 'Expiration day');
});

test('summary uses one link per record and separates overdue from upcoming work', () => {
  const { buildSummary } = loadReminderEmailModule();
  const { body } = buildSummary([reminder,{...reminder,item_id:'expired',expiration_date:'2026-08-01'}], '2026-08-02', appBaseUrl);
  assert.match(body, /Overdue[\s\S]*items\/expired[\s\S]*Due in 1–7 days/);
  assert.equal(body.match(/https:\/\//g).length, 2);
  assert.doesNotMatch(body,/Send the signed/);
});

for (const rejected of [false, true]) test('summary transport handles ' + (rejected ? 'provider rejection' : 'lost response'), async () => {
  const calls = [], flags = [];
  let update;
  const admin = {
    rpc(name, args) {
      if (name === 'claim_due_reminders') return { data: [] };
      assert.equal(name, 'reserve_workspace_summary');
      flags.push(args.include_weekly);
      return { data: flags.length === 1 ? [{batch_id:'batch', destination:'primary@example.test',
        entries:[reminder,{...reminder,item_id:'second',item_name:'Permit'}]}] : [] };
    },
    from(table) {
      return {
        update(value) { assert.equal(table,'reminder_send_log'); update=value; return this; },
        eq(key,value) { if (key==='summary_id') assert.equal(value,'batch'); return this; },
        is() { return this; },
        select() { return update ? {data:[{},{}]} : this; },
        single() { return {data:{timezone:'UTC'}}; }
      };
    }
  };
  const { sendQueuedRemindersForCompany } = loadServerFile('lib/reminder-sender.ts', {
    '@/lib/compliance': loadServerFile('lib/compliance.ts', {}), 'server-only': {}, 'node:crypto': require('node:crypto'),
    '@/lib/env': { env: { appBaseUrl } }, '@/lib/reminder-email': loadReminderEmailModule(),
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    resend: { Resend: class {
      emails = { send(payload, {idempotencyKey}) {
        calls.push({payload,idempotencyKey});
        if (rejected) return {error:{name:'validation_error'}};
        if (calls.length===1) throw Error('lost response');
        return {data:{id:'accepted'}};
      } };
    } }
  });
  const result = await sendQueuedRemindersForCompany('company',undefined,true);
  assert.deepEqual(flags,[true,false]);
  assert.equal(result.claimedCount,2);
  assert.equal(result.sentCount,rejected?0:1);
  assert.equal(result.failedCount,rejected?1:0);
  assert.equal(calls.length,rejected?1:2);
  if (!rejected) assert.deepEqual(calls[0],calls[1]);
  assert.equal(calls[0].payload.to,'primary@example.test');
  assert.match(calls[0].payload.text,/Permit/);
  assert.doesNotMatch(update.body,/Permit/);
  assert.equal(update.status,rejected?'failed':'sent');
  if (rejected) assert.match(update.failure_reason,/Verify/);
});
