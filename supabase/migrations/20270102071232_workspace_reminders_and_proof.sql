-- No existing records, schedules or send logs are rewritten.
create table public.workspace_reminder_settings (
  company_id uuid primary key references public.companies(id) on delete cascade,
  on_start boolean not null default true,
  lead_days integer[] not null default '{14}',
  daily_summary boolean not null default false,
  weekly_overdue boolean not null default false,
  check (cardinality(lead_days) between 1 and 12 and array_ndims(lead_days)=1
    and array_position(lead_days,null) is null and 0 <= all(lead_days) and 365 >= all(lead_days))
);
alter table public.workspace_reminder_settings enable row level security;
revoke all on public.workspace_reminder_settings from public, anon, authenticated;
grant select,insert,update on public.workspace_reminder_settings to authenticated;
grant select on public.workspace_reminder_settings to service_role;
create policy read_workspace_schedule on public.workspace_reminder_settings for select to authenticated
using (exists (select from public.company_memberships m where m.company_id=workspace_reminder_settings.company_id
  and m.user_id=(select auth.uid()) and m.role in ('owner','office_user')));
create policy owner_workspace_schedule on public.workspace_reminder_settings for all to authenticated
using (not (select public.is_app_admin()) and exists (select from public.company_memberships m
  where m.company_id=workspace_reminder_settings.company_id and m.user_id=(select auth.uid()) and m.role='owner'));

alter table public.compliance_items add column completion_proof_url text
  check (completion_proof_url is null or (status='complete' and length(completion_proof_url)<=2048
    and completion_proof_url ~ '^https://[A-Za-z0-9.-]+(:[0-9]+)?([/?#][^[:space:]]*)?$'));
alter table public.compliance_item_reminder_rules add column workspace_default boolean not null default false;
alter table public.reminder_send_log add column summary_id uuid;
create index reminder_summary_idx on public.reminder_send_log(summary_id) where summary_id is not null;

-- Reuse all existing completion permission, locking and recurrence checks.
-- sharepoint_url remains a reference. Only this completed row receives proof.
create function public.complete_with_proof(target_item_id uuid, completion_date date, final_notes text,
  should_create_next boolean, next_start_working_on date, next_expiration_date date, next_record_mode text, proof_url text)
returns uuid language plpgsql security definer set search_path = public, pg_temp as $$
declare next_id uuid;
begin
  next_id := public.complete_compliance_item_v2(target_item_id,completion_date,final_notes,should_create_next,
    next_start_working_on,next_expiration_date,next_record_mode);
  if nullif(trim(proof_url),'') is not null then
    update public.compliance_items set completion_proof_url=trim(proof_url) where id=target_item_id and status='complete';
    if not found then raise exception 'Could not attach completion proof'; end if;
  end if;
  return next_id;
end;
$$;
revoke all on function public.complete_with_proof(uuid,date,text,boolean,date,date,text,text) from public, anon, authenticated;
grant execute on function public.complete_with_proof(uuid,date,text,boolean,date,date,text,text) to authenticated;

-- Called at creation by both interactive and workbook paths. Manual edits
-- replace the rules and never receive the workspace_default marker.
create or replace function public.create_default_reminder_rules(target_item_id uuid)
returns void language plpgsql security definer set search_path = public, pg_temp as $$
declare cid uuid; schedule public.workspace_reminder_settings%rowtype;
begin
  select company_id into strict cid from public.compliance_items where id=target_item_id for update;
  if auth.uid() is not null and not public.can_edit_compliance_item_core(target_item_id) then
    raise exception 'You do not have permission to manage reminders for this item';
  end if;
  if exists(select from public.compliance_item_reminder_rules where item_id=target_item_id) then return; end if;
  select * into schedule from public.workspace_reminder_settings where company_id=cid;
  if coalesce(schedule.on_start,true) then
    insert into public.compliance_item_reminder_rules(item_id,company_id,label,trigger_type,workspace_default)
      values(target_item_id,cid,'Start working reminder','on_start_date',true);
  end if;
  insert into public.compliance_item_reminder_rules(item_id,company_id,label,trigger_type,days_before,workspace_default)
    select distinct target_item_id,cid,n::text||' days before expiration','days_before_expiration',n,true
    from unnest(coalesce(schedule.lead_days,array[14])) n;
end;
$$;
revoke execute on function public.create_default_reminder_rules(uuid) from public,anon,authenticated;

create or replace function public.compliance_item_has_customer_activity(target_item_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.compliance_items item
    where item.id = target_item_id
      and (
        item.last_non_import_activity_at is not null
        or item.completed_at is not null
        or item.discontinued_at is not null
      )
  )
  or exists (
    select 1
    from public.compliance_item_status_history history
    where history.item_id = target_item_id
      and history.event_type not in ('snooze', 'unsnooze')
  )
  or exists (
    select 1
    from public.compliance_item_notification_recipients recipient
    where recipient.item_id = target_item_id
  )
  or exists (
    select 1
    from public.compliance_item_reminder_rules rule
    where rule.item_id = target_item_id
      and (
        rule.trigger_type = 'repeat_after_start'
        or rule.active = false
        or (rule.trigger_type = 'days_before_expiration' and not rule.workspace_default and rule.days_before is distinct from 14)
      )
  );
$$;

-- Reserve one primary recipient at a time. Never include the item list in a
-- per-record log body. An interrupted reservation must be reviewed, not replayed.
create function public.reserve_workspace_summary(target_company_id uuid, include_weekly boolean default false)
returns table(batch_id uuid, destination text, entries jsonb)
language plpgsql security definer set search_path=public,pg_temp as $$
declare
  cfg public.workspace_reminder_settings%rowtype;
  tz text;
  today date;
  slot timestamptz;
  batch uuid := gen_random_uuid();
begin
  if auth.role() is distinct from 'service_role' then raise exception 'Service role required'; end if;
  select * into cfg from public.workspace_reminder_settings where company_id=target_company_id for update;
  if not found or not (cfg.daily_summary or cfg.weekly_overdue) then return; end if;
  select coalesce(timezone,'America/Los_Angeles') into strict tz from public.companies where id=target_company_id;
  today := (now() at time zone tz)::date;
  slot := (today + time '08:00') at time zone tz;
  if slot>now() then return; end if;

  -- Overdue summaries exclude submitted records and records already scheduled
  -- for the same recipient today. Only active member mappings are eligible.
  if include_weekly and cfg.weekly_overdue and extract(isodow from today)=1 then
    insert into public.reminder_send_log(company_id,item_id,recipient_email,scheduled_for,subject,body)
    select distinct i.company_id,i.id,lower(trim(p.email)),slot,'Weekly overdue summary',''
    from public.compliance_items i
    join public.company_owner_codes o on o.company_id=i.company_id and o.code=i.owner_current
    join public.company_memberships m on m.company_id=i.company_id and m.user_id=o.user_id and m.role in ('owner','office_user')
    join public.profiles p on p.id=m.user_id
    where i.company_id=target_company_id and i.expiration_date<today and i.archived_at is null
      and not i.awaiting_schedule and i.status in ('not_started','in_progress') and nullif(trim(p.email),'') is not null
      and not exists(select from public.reminder_send_log l where l.company_id=i.company_id and l.item_id=i.id
        and l.recipient_email=lower(trim(p.email)) and l.scheduled_for=slot)
      and not exists(select from public.reminder_send_log l where l.company_id=i.company_id and l.summary_id is not null
        and l.recipient_email=lower(trim(p.email)) and l.scheduled_for=slot);
  end if;

  return query
  with candidates as (
    select l.id,l.recipient_email from public.reminder_send_log l
    join public.compliance_items i on i.id=l.item_id and i.company_id=l.company_id
    join public.company_owner_codes o on o.company_id=i.company_id and o.code=i.owner_current
    join public.company_memberships m on m.company_id=i.company_id and m.user_id=o.user_id and m.role in ('owner','office_user')
    join public.profiles p on p.id=m.user_id and lower(trim(p.email))=l.recipient_email
    left join public.compliance_item_reminder_rules r on r.id=l.reminder_rule_id and r.company_id=i.company_id and r.item_id=i.id
    where l.company_id=target_company_id and l.status='scheduled' and l.sent_at is null and l.body='' and l.scheduled_for=slot
      and l.provider_message_id is null and l.summary_id is null and i.archived_at is null and not i.awaiting_schedule
      and i.status not in ('complete','discontinued')
      and not exists(select from public.reminder_send_log x where x.company_id=l.company_id and x.scheduled_for=slot
        and x.recipient_email=l.recipient_email and (x.summary_id is not null or
          (x.item_id=l.item_id and (x.sent_at is not null or x.provider_message_id is not null or x.body<>'' or x.status='queued'))))
      and ((cfg.weekly_overdue and l.subject='Weekly overdue summary' and l.reminder_rule_id is null
         and i.expiration_date<today and i.status<>'submitted' and extract(isodow from today)=1)
        or (cfg.daily_summary and r.active and r.audience in ('owner','external') and (
          (r.trigger_type='on_start_date' and i.start_working_on=today)
          or (r.trigger_type='days_before_expiration' and i.expiration_date-coalesce(r.days_before,0)=today)
          or (r.trigger_type='on_specific_date' and r.send_on=today)
          or (r.trigger_type='repeat_after_start' and i.status<>'submitted' and i.start_working_on<=today
            and r.repeat_every_days>0 and mod(today-i.start_working_on,nullif(r.repeat_every_days,0))=0))))
    for update of l skip locked
  ), chosen as (
    select c.recipient_email from candidates c group by c.recipient_email
    order by c.recipient_email limit 1
  ), reserved as (
    update public.reminder_send_log l set summary_id=batch,body='Summary reserved',claimed_at=now(),status='queued',
      send_attempts=l.send_attempts+1
    from candidates c where c.id=l.id and c.recipient_email=(select z.recipient_email from chosen z)
    returning l.recipient_email,l.item_id
  )
  -- Return one document for the whole reservation so API pagination cannot truncate it.
  select batch,b.recipient_email,jsonb_agg(distinct jsonb_build_object(
    'item_id',i.id,'item_name',i.item_name,'vessel_name',v.name,'expiration_date',i.expiration_date))
    from reserved b join public.compliance_items i on i.id=b.item_id and i.company_id=target_company_id
    left join public.vessels v on v.id=i.vessel_id group by b.recipient_email;
end;
$$;
revoke all on function public.reserve_workspace_summary(uuid,boolean) from public,anon,authenticated;
grant execute on function public.reserve_workspace_summary(uuid,boolean) to service_role;
