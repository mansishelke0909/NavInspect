-- Migration 21: disembarkation step, report clock and Navium's edited report (user's request, 5 Nov 2026).
-- Needs migrations 1-8 (6 for the notices). Run once; it is not re-runnable.
--
-- 1. After attending, the provider (or admin on their behalf) records when they disembarked from the vessel.
--    The request stays 'attending'; requests.disembarked_at marks the new step on the tracker.
-- 2. Disembarking starts the report clock: requests.report_due_at = disembarked_at + the service's
--    report_hours (admin setting per service, default 24). Admin can move the deadline. When admin returns a
--    report, the provider gets a fresh window of report_hours to send the corrected one.
--    Reminders: the provider 3 hours before the deadline; admin once the deadline passes.
-- 3. Admin can replace the copy the client sees after release with an edited PDF (download, edit offline,
--    upload). Before release this was already possible through admin_release_report's revised file.
--
-- Changes:
--   service_types.report_hours        integer, 1 to 720, default 24 (admin edits it with the existing update policy)
--   requests.disembarked_at           timestamptz
--   requests.report_due_at            timestamptz
--   provider_mark_disembarked(request, at)    nominee only, request approved or attending
--   admin_mark_disembarked(request, at)       admin, same rules
--   admin_set_report_due(request, due, reason) admin, after disembarkation, before the report is in
--   admin_replace_released_report(report, path, note)  admin, report released, request released or completed
--   provider_report_clocks()          the caller's confirmed jobs with their disembarkation and deadline
--   Events: disembarked (client-facing), report_due_changed, report_revised (client-facing)
--   Notices: provider_disembarked (admin), report_due_changed (provider), report_due_reminder (provider),
--            report_overdue (admin), report_revised (client)

alter table public.service_types add column report_hours integer not null default 24
  constraint service_types_report_hours_range check (report_hours between 1 and 720);

alter table public.requests
  add column disembarked_at timestamptz,
  add column report_due_at  timestamptz,
  add constraint requests_report_due_after_disembark check (report_due_at is null or (disembarked_at is not null and report_due_at > disembarked_at));

-- ---------------------------------------------------------------------------
-- Disembarkation
-- ---------------------------------------------------------------------------
-- Records the time of disembarkation and starts the report clock. p_at may be earlier than now (the provider
-- may have had no signal on board), but not in the future, not before the job was confirmed and not more than
-- 7 days back.
create function public.set_disembarked(p_request_id uuid, p_at timestamptz, p_by text) returns public.requests
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.requests; at timestamptz; confirmed timestamptz; hours integer;
begin
  r := public.lock_request(p_request_id, array['approved', 'attending']::public.request_status[]);
  if r.disembarked_at is not null then
    raise exception 'Disembarkation is already recorded for this job.' using errcode = '22023';
  end if;
  at := date_trunc('minute', coalesce(p_at, now()));
  if at > now() + interval '5 minutes' then
    raise exception 'The time of disembarkation cannot be in the future.' using errcode = '22023';
  end if;
  if at < now() - interval '7 days' then
    raise exception 'The time of disembarkation is more than 7 days ago. Ask Navium to record it.' using errcode = '22023';
  end if;
  select max(e.created_at) into confirmed from public.request_events e where e.request_id = r.id and e.kind = 'approved';
  if confirmed is not null and at < date_trunc('minute', confirmed) then
    raise exception 'The time of disembarkation is before the job was confirmed (%).', public.nfmt_utc(confirmed) using errcode = '22023';
  end if;
  select coalesce(st.report_hours, 24) into hours from public.service_types st where st.id = r.service_type_id;
  update public.requests
     set status = 'attending', disembarked_at = at, report_due_at = at + make_interval(hours => coalesce(hours, 24)), updated_at = now()
   where id = r.id returning * into r;
  perform public.log_event(r.id, 'disembarked', jsonb_build_object('at', r.disembarked_at, 'due', r.report_due_at, 'by', p_by));
  return r;
end;
$$;

create function public.provider_mark_disembarked(p_request_id uuid, p_at timestamptz default null)
returns public.requests language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.require_nominee(p_request_id);
  return public.set_disembarked(p_request_id, p_at, 'provider');
end;
$$;

create function public.admin_mark_disembarked(p_request_id uuid, p_at timestamptz default null)
returns public.requests language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform public.require_admin();
  return public.set_disembarked(p_request_id, p_at, 'navium');
end;
$$;

-- Admin moves the report deadline (for example, the provider asked for more time).
create function public.admin_set_report_due(p_request_id uuid, p_due timestamptz, p_reason text default null)
returns public.requests language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.requests;
begin
  perform public.require_admin();
  r := public.lock_request(p_request_id, array['attending']::public.request_status[]);
  if r.disembarked_at is null then
    raise exception 'Record the disembarkation first.' using errcode = '22023';
  end if;
  if p_due is null or p_due <= r.disembarked_at then
    raise exception 'The deadline must be after the time of disembarkation.' using errcode = '22023';
  end if;
  if p_due > r.disembarked_at + interval '60 days' then
    raise exception 'The deadline cannot be more than 60 days after disembarkation.' using errcode = '22023';
  end if;
  if length(p_reason) > 500 then raise exception 'Keep the reason under 500 characters.' using errcode = '22023'; end if;
  update public.requests set report_due_at = date_trunc('minute', p_due), updated_at = now() where id = r.id returning * into r;
  perform public.log_event(r.id, 'report_due_changed', jsonb_build_object('due', r.report_due_at, 'reason', nullif(trim(p_reason), '')));
  return r;
end;
$$;

-- A report sent without a recorded disembarkation means the provider has left the vessel: record it then.
create function public.reports_note_disembark() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.requests set disembarked_at = date_trunc('minute', new.uploaded_at)
   where id = new.request_id and disembarked_at is null;
  return null;
end;
$$;
create trigger reports_note_disembark after insert on public.reports
  for each row execute function public.reports_note_disembark();

-- A returned report gives the provider a fresh window of the service's report hours for the corrected one.
create function public.reports_restart_clock() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update public.requests rq
     set report_due_at = now() + make_interval(hours => coalesce(st.report_hours, 24))
    from public.service_types st
   where rq.id = new.request_id and st.id = rq.service_type_id and rq.disembarked_at is not null;
  return null;
end;
$$;
create trigger reports_restart_clock after update of status on public.reports
  for each row when (new.status = 'returned' and old.status is distinct from 'returned')
  execute function public.reports_restart_clock();

-- The caller's confirmed jobs with their report clock (provider_jobs is unchanged).
create function public.provider_report_clocks()
returns table (request_id uuid, disembarked_at timestamptz, report_due_at timestamptz, report_hours integer)
language sql stable security definer set search_path = public, pg_temp as $$
  select rq.id, rq.disembarked_at, rq.report_due_at, st.report_hours
    from public.requests rq join public.service_types st on st.id = rq.service_type_id
   where rq.nominee_id = auth.uid() and rq.deleted_at is null
     and rq.status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed');
$$;

-- ---------------------------------------------------------------------------
-- Navium's edited copy after release
-- ---------------------------------------------------------------------------
-- Admin uploads an edited PDF to "<request id>/navium/..." and it replaces the copy the client sees.
-- The provider's file and any earlier Navium copy stay in storage; the event keeps the earlier path.
create function public.admin_replace_released_report(p_report_id uuid, p_path text, p_note text default null)
returns public.reports language plpgsql security definer set search_path = public, pg_temp as $$
declare rep public.reports; r public.requests; before text;
begin
  perform public.require_admin();
  select * into rep from public.reports where id = p_report_id for update;
  if rep.id is null then raise exception 'Report not found.' using errcode = '22023'; end if;
  if rep.status <> 'released' then raise exception 'Only a released report can be replaced. Release it first.' using errcode = '22023'; end if;
  r := public.lock_request(rep.request_id, array['report_released', 'completed']::public.request_status[]);
  if p_path is null or p_path not like r.id::text || '/navium/%' or length(p_path) > 500 then
    raise exception 'Upload the edited report for this request first.' using errcode = '22023';
  end if;
  if not exists (select 1 from storage.objects o where o.bucket_id = 'reports' and o.name = p_path) then
    raise exception 'Upload the edited report for this request first.' using errcode = '22023';
  end if;
  if p_path in (rep.file_path, coalesce(rep.released_file_path, '')) then
    raise exception 'This file is already the released version.' using errcode = '22023';
  end if;
  if length(p_note) > 4000 then raise exception 'Keep the note under 4,000 characters.' using errcode = '22023'; end if;
  before := coalesce(rep.released_file_path, rep.file_path);
  update public.reports
     set released_file_path = p_path,
         release_note = case when p_note is null then release_note else nullif(trim(p_note), '') end
   where id = rep.id returning * into rep;
  perform public.log_event(r.id, 'report_revised', jsonb_build_object('previous', before));
  return rep;
end;
$$;

-- ---------------------------------------------------------------------------
-- Who sees the new steps in the history: the client sees disembarkation and a revised report.
-- ---------------------------------------------------------------------------
drop policy if exists request_events_read on public.request_events;
create policy request_events_read on public.request_events for select to authenticated
  using (public.is_admin() or (
    kind in ('submitted', 'cancelled', 'quoted', 'quote_accepted', 'quote_declined', 'closed', 'nominated', 'approved',
             'nominee_rejected', 'attending', 'disembarked', 'report_submitted', 'report_released', 'report_revised',
             'completed', 'rated')
    and exists (select 1 from public.requests r where r.id = request_id and r.client_id = auth.uid())));

-- ---------------------------------------------------------------------------
-- Notices
-- ---------------------------------------------------------------------------
insert into public.notify_kinds (kind, audience, label, whatsapp, sort) values
  ('provider_disembarked', 'admin',    'Provider disembarked (report clock started)', false, 18),
  ('report_overdue',       'admin',    'Provider report deadline passed',             false, 19),
  ('report_revised',       'client',   'Revised report released',                     true,  33),
  ('report_due_changed',   'provider', 'Report deadline changed',                     false, 54),
  ('report_due_reminder',  'provider', 'Reminder: report deadline near',              false, 54)
on conflict (kind) do nothing;

-- The new events get their own trigger, so the main request_events_notify stays as it is on live.
create function public.request_events_notify_report_clock() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.requests; port text; pname text; job text; rlink text;
begin
  select * into r from public.requests where id = new.request_id;
  if r.id is null or r.deleted_at is not null then return null; end if;
  select name || ' (' || code || ')' into port from public.ports where code = r.port_code;
  select (select name from public.service_types where id = r.service_type_id) || ' at ' || coalesce(port, r.port_code) into job;
  rlink := '/requests/' || r.id;

  case new.kind
  when 'disembarked' then
    select coalesce(full_name, 'The provider') into pname from public.profiles where id = r.nominee_id;
    perform public.notify_admins('provider_disembarked', 'Disembarked: ' || r.ref,
      pname || ' disembarked from ' || r.vessel_name || ' at ' || public.nfmt_utc(r.disembarked_at)
        || '. Report due by ' || public.nfmt_utc(r.report_due_at) || '.',
      rlink, r.id, new.id, new.actor_id);
  when 'report_due_changed' then
    perform public.notify_user(r.nominee_id, 'report_due_changed', 'Report deadline: ' || r.ref,
      'Navium set the deadline for your report on ' || r.vessel_name || ', ' || job || ', to ' || public.nfmt_utc(r.report_due_at) || '.'
        || coalesce(' ' || (new.detail ->> 'reason'), ''),
      public.nlink_job(r.id, r.nominee_id), r.id, new.id, new.actor_id);
  when 'report_revised' then
    perform public.notify_user(r.client_id, 'report_revised', 'Revised report: ' || r.ref,
      'Navium released a revised report for ' || r.vessel_name || ', ' || job || '. Open the request to download it.',
      rlink, r.id, new.id, new.actor_id);
  else
    null;
  end case;
  return null;
exception when others then
  raise warning 'Navix notification for event % (%) failed: %', new.id, new.kind, sqlerrm;
  return null;
end;
$$;
create trigger request_events_notify_report_clock after insert on public.request_events
  for each row when (new.kind in ('disembarked', 'report_due_changed', 'report_revised'))
  execute function public.request_events_notify_report_clock();

-- Reminders: the earlier ones from migration 8, plus the report clock.
create or replace function public.queue_reminders()
returns integer language plpgsql security definer set search_path = public, pg_temp as $$
declare x record; n integer := 0;
begin
  for x in
    select o.id, o.provider_id, o.reply_by, rq.id as rid, rq.ref, st.name as svc, rq.port_code
      from public.offers o join public.requests rq on rq.id = o.request_id join public.service_types st on st.id = rq.service_type_id
     where o.reply = 'awaiting' and rq.status = any (public.enquiry_open_statuses()) and rq.deleted_at is null
       and o.reply_by > now() and o.reply_by <= now() + interval '2 hours'
       and not exists (select 1 from public.notifications n where n.kind = 'reply_reminder' and n.request_id = rq.id and n.user_id = o.provider_id)
  loop
    perform public.notify_user(x.provider_id, 'reply_reminder', 'Reply needed: ' || x.ref,
      'The reply window for ' || x.svc || ' at ' || x.port_code || ' closes ' || nfmt_utc(x.reply_by) || '. Send your fee or decline in the app.',
      '/jobs/' || x.id, x.rid, null, null);
    n := n + 1;
  end loop;

  for x in
    select rq.id as rid, rq.client_id, rq.ref, rq.approve_by, st.name as svc, rq.port_code
      from public.requests rq join public.service_types st on st.id = rq.service_type_id
     where rq.status = 'nominated' and rq.deleted_at is null and rq.approve_by > now() and rq.approve_by <= now() + interval '4 hours'
       and not exists (select 1 from public.notifications n where n.kind = 'approval_reminder' and n.request_id = rq.id
                        and n.created_at > (select max(e.created_at) from public.request_events e where e.request_id = rq.id and e.kind = 'nominated'))
  loop
    perform public.notify_user(x.client_id, 'approval_reminder', 'Approval needed: ' || x.ref,
      'Please approve a nominated provider, or reject the nominees, for ' || x.svc || ' at ' || x.port_code || ' by ' || nfmt_utc(x.approve_by) || '.',
      '/requests/' || x.rid, x.rid, null, null);
    n := n + 1;
  end loop;

  for x in
    select rq.id as rid, rq.ref, rq.review_by, rq.vessel_name
      from public.requests rq
     where rq.status = 'report_under_review' and rq.deleted_at is null and rq.review_by < now()
       and not exists (select 1 from public.notifications n where n.kind = 'review_overdue' and n.request_id = rq.id
                        and n.created_at > (select max(e.created_at) from public.request_events e where e.request_id = rq.id and e.kind = 'report_submitted'))
  loop
    perform public.notify_admins('review_overdue', 'Review overdue: ' || x.ref,
      'The report for ' || x.vessel_name || ' passed its review target at ' || nfmt_utc(x.review_by) || '. Release or return it.',
      '/requests/' || x.rid, x.rid, null, null);
    n := n + 1;
  end loop;

  -- Report clock (migration 21): once per deadline, counted from the latest disembarkation, deadline change or return.
  for x in
    select rq.id as rid, rq.ref, rq.vessel_name, rq.nominee_id, rq.report_due_at,
           (select max(e.created_at) from public.request_events e
             where e.request_id = rq.id and e.kind in ('disembarked', 'report_due_changed', 'report_returned')) as since
      from public.requests rq
     where rq.status = 'attending' and rq.deleted_at is null and rq.report_due_at is not null
       and rq.report_due_at > now() and rq.report_due_at <= now() + interval '3 hours'
  loop
    if not exists (select 1 from public.notifications n where n.kind = 'report_due_reminder' and n.request_id = x.rid
                    and n.created_at > coalesce(x.since, '-infinity')) then
      perform public.notify_user(x.nominee_id, 'report_due_reminder', 'Report due: ' || x.ref,
        'Your report for ' || x.vessel_name || ' is due by ' || nfmt_utc(x.report_due_at) || '. Upload it in the app.',
        public.nlink_job(x.rid, x.nominee_id), x.rid, null, null);
      n := n + 1;
    end if;
  end loop;

  for x in
    select rq.id as rid, rq.ref, rq.vessel_name, rq.nominee_id, rq.report_due_at,
           (select max(e.created_at) from public.request_events e
             where e.request_id = rq.id and e.kind in ('disembarked', 'report_due_changed', 'report_returned')) as since
      from public.requests rq
     where rq.status = 'attending' and rq.deleted_at is null and rq.report_due_at is not null and rq.report_due_at < now()
  loop
    if not exists (select 1 from public.notifications n where n.kind = 'report_overdue' and n.request_id = x.rid
                    and n.created_at > coalesce(x.since, '-infinity')) then
      perform public.notify_admins('report_overdue', 'Report overdue: ' || x.ref,
        'The provider''s report for ' || x.vessel_name || ' was due by ' || nfmt_utc(x.report_due_at) || ' and has not been sent.',
        '/requests/' || x.rid, x.rid, null, null);
      n := n + 1;
    end if;
  end loop;
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants (migration 15: nothing is callable by anon; helpers are not callable by app users)
-- ---------------------------------------------------------------------------
revoke execute on function
  public.provider_mark_disembarked(uuid, timestamptz),
  public.admin_mark_disembarked(uuid, timestamptz),
  public.admin_set_report_due(uuid, timestamptz, text),
  public.admin_replace_released_report(uuid, text, text),
  public.provider_report_clocks()
from public, anon;
grant execute on function
  public.provider_mark_disembarked(uuid, timestamptz),
  public.admin_mark_disembarked(uuid, timestamptz),
  public.admin_set_report_due(uuid, timestamptz, text),
  public.admin_replace_released_report(uuid, text, text),
  public.provider_report_clocks()
to authenticated;
revoke execute on function
  public.set_disembarked(uuid, timestamptz, text),
  public.reports_note_disembark(),
  public.reports_restart_clock(),
  public.request_events_notify_report_clock()
from public, anon, authenticated;
