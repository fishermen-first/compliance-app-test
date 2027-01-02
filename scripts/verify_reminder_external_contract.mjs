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
    appBaseUrl
  });

  assert.match(external.body, /No login or reply is needed/);
  assert.match(external.html, /No login or reply is needed/);
  assert.doesNotMatch(external.body, /Open in FF Compliance/);
  assert.doesNotMatch(external.html, /\/items\/00000000-0000-4000-8000-000000000001/);

  const ownerCopy = buildReminderEmail(reminder, {
    recipientKind: 'office',
    ownerName: 'Emma Scalisi',
    ownerEmail: 'emma@example.com',
    appBaseUrl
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
  assert.match(sender, /recipientKind: \['additional', 'external'\]\.includes/);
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

test('follow-up jobs require authentication and never schedule new reminders', async () => {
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
  const seed = count => db.query(`with items as (
    insert into compliance_items(company_id,item_name) select $1,'Permit '||n from generate_series(1,$2::int) n returning id
  ) insert into reminder_send_log(company_id,item_id,recipient_email,scheduled_for,body)
    select $1,id,'owner@example.test',now()-interval '1 hour','' from items`, [company, count]);
  let failWrite = false;
  // Implement only the sender's PostgREST operations over the local database.
  const admin = {
    async rpc(name, args) {
      assert.equal(name, 'claim_due_reminders');
      const { rows } = await db.query('select * from claim_due_reminders($1,$2)', [args.target_company_id, args.claim_limit]);
      return { data: rows };
    },
    from(table) {
      const params = [], where = [], order = [];
      const bind = value => '$' + params.push(value);
      let update;
      async function execute(single) {
        if (failWrite && update?.status === 'sent') return { error: Error('simulated write outage') };
        const statement = update ? 'update ' + table + ' set ' +
          Object.entries(update).map(([k,v]) => k + '=' + bind(v)).join(',') : 'select * from ' + table;
        const { rows } = await db.query(statement + ' where ' + where.join(' and ') +
          (order.length ? ' order by ' + order.join(',') : '') + (update ? ' returning *' : ''), params);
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
  const requests = [], accepted = new Set();
  let dropResponse = true;
  const { sendQueuedRemindersForCompany: run } = loadServerFile('lib/reminder-sender.ts', {
    'server-only': {}, 'node:crypto': require('node:crypto'),
    '@/lib/env': { env: { appBaseUrl } }, '@/lib/reminder-email': loadReminderEmailModule(),
    '@/lib/supabase/admin': { createAdminClient: () => admin },
    resend: { Resend: class {
      emails = { send(payload, { idempotencyKey }) {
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
  await db.exec(`insert into reminder_send_log(company_id,item_id,recipient_email,scheduled_for,body)
    select company_id,item_id,recipient_email,scheduled_for,'' from reminder_send_log`);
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
});
