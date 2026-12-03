-- Navix notifications (Spec F): in-app notices plus push, email and WhatsApp.
-- Run once after migrations 1 to 5.
--
-- How it works:
--   1. Every request_events row (and every vetting decision) fires a trigger that writes one
--      `notifications` row per recipient. The text is composed here, in SQL, so the
--      who-sees-what rules hold: a provider gets no client or vessel before approval, and a
--      client never sees a provider rate or a provider before nomination.
--   2. For each notice, one `notification_deliveries` row per channel the admin has switched
--      on and the user has not switched off.
--   3. The `send-notifications` Edge Function claims pending deliveries (service role only),
--      sends them and records the outcome. Nothing leaves the database until a channel is on.

-- ---------------------------------------------------------------------------
-- Types and tables
-- ---------------------------------------------------------------------------
create type public.notify_channel as enum ('push', 'email', 'whatsapp');
create type public.delivery_status as enum ('pending', 'sending', 'sent', 'failed', 'skipped');

-- Channel switches, set by admin. Email and WhatsApp start off: they need a sending account.
create table public.notify_channels (
  channel     public.notify_channel primary key,
  enabled     boolean not null default false,
  updated_at  timestamptz not null default now()
);
insert into public.notify_channels (channel, enabled) values ('push', true), ('email', false), ('whatsapp', false);

-- Every kind of notice, and whether it also goes by WhatsApp (Meta charges per message).
create table public.notify_kinds (
  kind      text primary key,
  audience  public.user_role not null,
  label     text not null,
  whatsapp  boolean not null default false,
  sort      integer not null default 0
);
insert into public.notify_kinds (kind, audience, label, whatsapp, sort) values
  ('new_request',        'admin',    'New request',                         false, 10),
  ('request_cancelled',  'admin',    'Request cancelled by client',         false, 11),
  ('quote_accepted',     'admin',    'Quote accepted',                      false, 12),
  ('quote_declined',     'admin',    'Quote declined',                      false, 13),
  ('provider_accepted',  'admin',    'Provider accepted offer',             false, 14),
  ('provider_declined',  'admin',    'Provider declined offer',             false, 15),
  ('nominee_approved',   'admin',    'Client approved nominee',             false, 16),
  ('nominee_rejected',   'admin',    'Client rejected nominee',             false, 17),
  ('provider_attending', 'admin',    'Provider attending',                  false, 18),
  ('report_submitted',   'admin',    'Report submitted for review',         false, 19),
  ('review_overdue',     'admin',    'Report review target passed',         false, 21),
  ('job_rated',          'admin',    'Client rated provider',               false, 20),
  ('quote_received',     'client',   'Quote received',                      true,  30),
  ('request_closed',     'client',   'Request closed by Navium',            false, 31),
  ('provider_nominated', 'client',   'Provider nominated for approval',     true,  32),
  ('report_released',    'client',   'Report released',                     true,  33),
  ('job_completed',      'client',   'Job completed',                       false, 34),
  ('approval_reminder',  'client',   'Reminder: approval deadline near',    false, 35),
  ('job_offer',          'provider', 'New job offer',                       true,  50),
  ('reply_reminder',     'provider', 'Reminder: offer reply window closing', false, 57),
  ('job_withdrawn',      'provider', 'Job withdrawn',                       false, 51),
  ('job_confirmed',      'provider', 'Client approved you (job confirmed)', true,  52),
  ('not_selected',       'provider', 'Client did not approve nomination',   false, 53),
  ('report_returned',    'provider', 'Report returned with comments',       true,  54),
  ('provider_job_completed', 'provider', 'Job completed',                   false, 55),
  ('vetting_result',     'provider', 'Profile vetting result',              false, 56);

-- Each user's own choices. No row means the defaults below.
create table public.notification_settings (
  user_id     uuid primary key references public.profiles (id) on delete cascade,
  push        boolean not null default true,
  email       boolean not null default true,
  whatsapp    boolean not null default true,
  updated_at  timestamptz not null default now()
);

-- Expo push tokens, one per installed app.
create table public.push_tokens (
  token       text primary key check (token ~ '^Expo(nent)?PushToken\[.+\]$'),
  user_id     uuid not null references public.profiles (id) on delete cascade,
  platform    text not null check (platform in ('ios', 'android')),
  updated_at  timestamptz not null default now()
);
create index push_tokens_user_idx on public.push_tokens (user_id);

-- The in-app list. One row per recipient per event.
create table public.notifications (
  id          bigint generated always as identity primary key,
  user_id     uuid not null references public.profiles (id) on delete cascade,
  kind        text not null references public.notify_kinds (kind),
  title       text not null,
  body        text not null,
  link        text,                         -- app route to open, e.g. /requests/<id>
  request_id  uuid references public.requests (id) on delete cascade,
  event_id    bigint references public.request_events (id) on delete cascade,
  created_at  timestamptz not null default now(),
  read_at     timestamptz
);
create index notifications_user_idx on public.notifications (user_id, created_at desc);

create table public.notification_deliveries (
  id               bigint generated always as identity primary key,
  notification_id  bigint not null references public.notifications (id) on delete cascade,
  channel          public.notify_channel not null,
  status           public.delivery_status not null default 'pending',
  attempts         integer not null default 0,
  next_attempt_at  timestamptz not null default now(),
  claimed_at       timestamptz,
  sent_at          timestamptz,
  last_error       text,
  created_at       timestamptz not null default now(),
  unique (notification_id, channel)
);
create index notification_deliveries_pending_idx on public.notification_deliveries (next_attempt_at) where status in ('pending', 'sending');

-- ---------------------------------------------------------------------------
-- Access
-- ---------------------------------------------------------------------------
alter table public.notify_channels         enable row level security;
alter table public.notify_kinds            enable row level security;
alter table public.notification_settings   enable row level security;
alter table public.push_tokens             enable row level security;
alter table public.notifications           enable row level security;
alter table public.notification_deliveries enable row level security;

revoke all on public.notify_channels, public.notify_kinds, public.notification_settings, public.push_tokens,
  public.notifications, public.notification_deliveries from anon;
revoke insert, update, delete on public.notify_channels, public.notify_kinds, public.notification_settings, public.push_tokens,
  public.notifications, public.notification_deliveries from authenticated;
grant select on public.notify_channels, public.notify_kinds, public.notification_settings, public.push_tokens,
  public.notifications, public.notification_deliveries to authenticated;

create policy notify_channels_read on public.notify_channels for select to authenticated using (true);
grant update (enabled, updated_at) on public.notify_channels to authenticated;
create policy notify_channels_admin_update on public.notify_channels for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy notify_kinds_read on public.notify_kinds for select to authenticated using (true);
grant update (whatsapp) on public.notify_kinds to authenticated;
create policy notify_kinds_admin_update on public.notify_kinds for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

create policy notification_settings_read on public.notification_settings for select to authenticated
  using (user_id = auth.uid() or public.is_admin());
create policy push_tokens_read on public.push_tokens for select to authenticated
  using (user_id = auth.uid());
create policy notifications_read on public.notifications for select to authenticated
  using (user_id = auth.uid());
create policy notification_deliveries_read on public.notification_deliveries for select to authenticated
  using (public.is_admin());

-- ---------------------------------------------------------------------------
-- Formatting helpers
-- ---------------------------------------------------------------------------
create or replace function public.nfmt_local(p timestamp) returns text language sql immutable as $$
  select to_char(p, 'DD Mon YYYY HH24:MI') || ' LT';
$$;
create or replace function public.nfmt_utc(p timestamptz) returns text language sql stable as $$
  select to_char(p at time zone 'UTC', 'DD Mon YYYY HH24:MI') || ' UTC';
$$;
create or replace function public.nfmt_money(p_currency text, p_amount numeric) returns text language sql immutable as $$
  select p_currency || ' ' || to_char(p_amount, 'FM999,999,999,990.00');
$$;

-- ---------------------------------------------------------------------------
-- Writing a notice and its deliveries
-- ---------------------------------------------------------------------------
create or replace function public.notify_user(
  p_user uuid, p_kind text, p_title text, p_body text, p_link text,
  p_request_id uuid default null, p_event_id bigint default null, p_actor uuid default null
) returns void language plpgsql security definer set search_path = public as $$
declare n_id bigint; s public.notification_settings; wa boolean; wa_number text; mail text;
begin
  if p_user is null or p_user = p_actor then return; end if;
  insert into public.notifications (user_id, kind, title, body, link, request_id, event_id)
  values (p_user, p_kind, p_title, p_body, p_link, p_request_id, p_event_id) returning id into n_id;

  select * into s from public.notification_settings where user_id = p_user;
  select whatsapp into wa from public.notify_kinds where kind = p_kind;
  select nullif(regexp_replace(coalesce(whatsapp, ''), '[^0-9]', '', 'g'), '') into wa_number from public.profiles where id = p_user;
  select email into mail from auth.users where id = p_user;

  insert into public.notification_deliveries (notification_id, channel)
  select n_id, c.channel from public.notify_channels c
   where c.enabled
     and case c.channel
           when 'push' then coalesce(s.push, true) and exists (select 1 from public.push_tokens t where t.user_id = p_user)
           when 'email' then coalesce(s.email, true) and mail is not null
           when 'whatsapp' then coalesce(s.whatsapp, true) and wa and wa_number is not null
         end;
end;
$$;

create or replace function public.notify_admins(
  p_kind text, p_title text, p_body text, p_link text, p_request_id uuid, p_event_id bigint, p_actor uuid
) returns void language plpgsql security definer set search_path = public as $$
declare a uuid;
begin
  for a in select id from public.profiles where role = 'admin' loop
    perform public.notify_user(a, p_kind, p_title, p_body, p_link, p_request_id, p_event_id, p_actor);
  end loop;
end;
$$;

-- The provider's own route to a job is by offer id.
create or replace function public.nlink_job(p_request_id uuid, p_provider_id uuid) returns text
language sql stable security definer set search_path = public as $$
  select '/jobs/' || id from public.offers where request_id = p_request_id and provider_id = p_provider_id;
$$;

-- ---------------------------------------------------------------------------
-- Who hears about each step (Spec F)
-- ---------------------------------------------------------------------------
create or replace function public.request_events_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r public.requests; svc text; port text; client text; pname text; pid uuid;
  agent text;      -- port agent (migration 7); read through jsonb so this works in either migration order
  job text;        -- what a provider may know before approval: service and port
  rlink text;      -- client and admin route
  o record;
begin
  select * into r from public.requests where id = new.request_id;
  select name into svc from public.service_types where id = r.service_type_id;
  select name || ' (' || code || ')' into port from public.ports where code = r.port_code;
  select coalesce(co.name, pf.full_name, 'The client') into client
    from public.profiles pf left join public.companies co on co.id = pf.company_id where pf.id = r.client_id;
  job := svc || ' at ' || port;
  agent := nullif(trim(to_jsonb(r) ->> 'agent'), '');
  rlink := '/requests/' || r.id;

  case new.kind
  when 'submitted' then
    perform public.notify_admins('new_request', 'New request ' || r.ref,
      job || ' for ' || r.vessel_name || ' (IMO ' || r.imo || '), ETA ' || nfmt_local(r.eta_local) || '. From ' || client || '.'
        || coalesce(' Agent: ' || agent || '.', ''),
      rlink, r.id, new.id, new.actor_id);

  when 'quoted' then
    perform public.notify_user(r.client_id, 'quote_received', 'Quote for ' || r.ref,
      job || ' for ' || r.vessel_name || ': ' || nfmt_money(new.detail ->> 'currency', (new.detail ->> 'amount')::numeric)
        || '. Open the request to accept or decline.',
      rlink, r.id, new.id, new.actor_id);

  when 'quote_accepted', 'quote_declined' then
    perform public.notify_admins(new.kind, 'Quote ' || case when new.kind = 'quote_accepted' then 'accepted' else 'declined' end || ': ' || r.ref,
      client || case when new.kind = 'quote_accepted' then ' accepted the quote for ' else ' declined the quote for ' end || job || '.'
        || case when new.kind = 'quote_accepted' then ' Next: offer the job to providers.' else '' end,
      rlink, r.id, new.id, new.actor_id);

  when 'cancelled', 'closed' then
    if new.kind = 'cancelled' then
      perform public.notify_admins('request_cancelled', 'Request cancelled: ' || r.ref,
        client || ' cancelled ' || job || ' for ' || r.vessel_name || '.', rlink, r.id, new.id, new.actor_id);
    else
      perform public.notify_user(r.client_id, 'request_closed', 'Request closed: ' || r.ref,
        'Navium closed the request for ' || job || '.' || coalesce(' Reason: ' || (new.detail ->> 'reason'), ''),
        rlink, r.id, new.id, new.actor_id);
    end if;
    -- Providers still waiting on this job are told it is withdrawn.
    for o in select id, provider_id from public.offers
              where request_id = r.id and reply <> 'declined' and not rejected_by_client loop
      perform public.notify_user(o.provider_id, 'job_withdrawn', 'Job withdrawn: ' || r.ref,
        job || ' is no longer required.', '/jobs/' || o.id, r.id, new.id, new.actor_id);
    end loop;

  when 'offered' then
    -- Only the providers added by this offer (their rows were created in this same transaction).
    for o in select id, provider_id, currency, amount, reply_by from public.offers
              where request_id = r.id and created_at = new.created_at loop
      perform public.notify_user(o.provider_id, 'job_offer', 'New job offer ' || r.ref,
        job || ', ETA ' || nfmt_local(r.eta_local) || ', ETD ' || nfmt_local(r.etd_local) || '. Rate ' || nfmt_money(o.currency::text, o.amount) || '.'
          || coalesce(' Reply by ' || nfmt_utc(o.reply_by) || '.', ''),
        '/jobs/' || o.id, r.id, new.id, new.actor_id);
    end loop;

  when 'provider_accepted', 'provider_declined' then
    pid := (new.detail ->> 'provider')::uuid;
    select coalesce(full_name, 'A provider') into pname from public.profiles where id = pid;
    perform public.notify_admins(new.kind, 'Offer ' || case when new.kind = 'provider_accepted' then 'accepted' else 'declined' end || ': ' || r.ref,
      pname || case when new.kind = 'provider_accepted' then ' accepted ' else ' declined ' end || job || '.',
      rlink, r.id, new.id, new.actor_id);

  when 'nominated' then
    perform public.notify_user(r.client_id, 'provider_nominated', 'Provider nominated for ' || r.ref,
      'Navium has nominated a provider for ' || job || '. Review the credentials and approve'
        || coalesce(' by ' || nfmt_utc(r.approve_by), '') || '.',
      rlink, r.id, new.id, new.actor_id);

  when 'approved' then
    select coalesce(full_name, 'the nominee') into pname from public.profiles where id = r.nominee_id;
    perform public.notify_admins('nominee_approved', 'Nominee approved: ' || r.ref,
      client || ' approved ' || pname || ' for ' || job || '.', rlink, r.id, new.id, new.actor_id);
    perform public.notify_user(r.nominee_id, 'job_confirmed', 'Job confirmed: ' || r.ref,
      'The client approved you for ' || job || '. Vessel ' || r.vessel_name || ' (IMO ' || r.imo || '), ETA '
        || nfmt_local(r.eta_local) || '.' || coalesce(' Agent: ' || agent || '.', '') || ' Client contact details are in the job.',
      public.nlink_job(r.id, r.nominee_id), r.id, new.id, new.actor_id);

  when 'nominee_rejected' then
    select (e.detail ->> 'provider')::uuid into pid from public.request_events e
     where e.request_id = r.id and e.kind = 'nominated' and e.id < new.id order by e.id desc limit 1;
    select coalesce(full_name, 'the nominee') into pname from public.profiles where id = pid;
    perform public.notify_admins('nominee_rejected', 'Nominee rejected: ' || r.ref,
      client || ' did not approve ' || pname || ' for ' || job || '. Reason: ' || coalesce(new.detail ->> 'reason', '-') || '. Nominate another provider.',
      rlink, r.id, new.id, new.actor_id);
    perform public.notify_user(pid, 'not_selected', 'Not selected: ' || r.ref,
      'The client chose another option for ' || job || '. Thank you for accepting the offer.',
      public.nlink_job(r.id, pid), r.id, new.id, new.actor_id);

  when 'attending' then
    select coalesce(full_name, 'The provider') into pname from public.profiles where id = r.nominee_id;
    perform public.notify_admins('provider_attending', 'Attending: ' || r.ref,
      pname || ' is attending ' || r.vessel_name || ' at ' || port || '.', rlink, r.id, new.id, new.actor_id);

  when 'report_submitted' then
    select coalesce(full_name, 'The provider') into pname from public.profiles where id = r.nominee_id;
    perform public.notify_admins('report_submitted', 'Report to review: ' || r.ref,
      pname || ' submitted the report for ' || r.vessel_name || ', ' || job || '.'
        || coalesce(' Review target ' || nfmt_utc(r.review_by) || '.', ''),
      rlink, r.id, new.id, new.actor_id);

  when 'report_returned' then
    perform public.notify_user(r.nominee_id, 'report_returned', 'Report returned: ' || r.ref,
      'Navium returned your report for ' || r.vessel_name || ' with comments: ' || coalesce(new.detail ->> 'comment', '-'),
      public.nlink_job(r.id, r.nominee_id), r.id, new.id, new.actor_id);

  when 'report_released' then
    perform public.notify_user(r.client_id, 'report_released', 'Report ready: ' || r.ref,
      'The report for ' || r.vessel_name || ', ' || job || ', has been reviewed and released. Open the request to download it and rate the provider.',
      rlink, r.id, new.id, new.actor_id);

  when 'completed' then
    perform public.notify_user(r.client_id, 'job_completed', 'Job completed: ' || r.ref,
      job || ' for ' || r.vessel_name || ' is completed.'
        || case when exists (select 1 from public.ratings where request_id = r.id) then ''
                else ' Please rate the provider if you have not done so.' end,
      rlink, r.id, new.id, new.actor_id);
    perform public.notify_user(r.nominee_id, 'provider_job_completed', 'Job completed: ' || r.ref,
      job || ' for ' || r.vessel_name || ' is completed.', public.nlink_job(r.id, r.nominee_id), r.id, new.id, new.actor_id);

  when 'rated' then
    select coalesce(full_name, 'the provider') into pname from public.profiles where id = r.nominee_id;
    perform public.notify_admins('job_rated', 'Rating for ' || r.ref,
      client || ' rated ' || pname || ' ' || (new.detail ->> 'score') || ' of 5.', rlink, r.id, new.id, new.actor_id);

  else
    null;  -- provider-internal or billing steps: no notice
  end case;
  return null;
exception when others then
  -- A notice must never block the step itself. The step is kept and the problem is logged.
  raise warning 'Navix notification for event % (%) failed: %', new.id, new.kind, sqlerrm;
  return null;
end;
$$;

create trigger request_events_notify after insert on public.request_events
  for each row execute function public.request_events_notify();

-- Vetting decisions (vet_provider stamps vetted_at; edits that send a profile back to review clear it).
create or replace function public.providers_vetting_notify() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if new.vetted_at is not null and new.vetted_at is distinct from old.vetted_at and new.vetting_status <> 'pending' then
    perform public.notify_user(new.id, 'vetting_result',
      case new.vetting_status when 'approved' then 'Profile approved'
                              when 'more_info' then 'More information needed'
                              else 'Profile not approved' end,
      case new.vetting_status when 'approved' then 'Navium has approved your provider profile. You can now receive job offers.'
                              else coalesce(new.vetting_reason, 'Open your profile for details.') end,
      '/provider/profile', null, null, auth.uid());
  end if;
  return null;
exception when others then
  raise warning 'Navix vetting notification for % failed: %', new.id, sqlerrm;
  return null;
end;
$$;

create trigger providers_vetting_notify after update of vetting_status, vetted_at on public.providers
  for each row execute function public.providers_vetting_notify();

-- ---------------------------------------------------------------------------
-- What users call from the app
-- ---------------------------------------------------------------------------
create or replace function public.register_push_token(p_token text, p_platform text)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if p_token !~ '^Expo(nent)?PushToken\[.+\]$' then raise exception 'Not an Expo push token.' using errcode = '22023'; end if;
  if p_platform not in ('ios', 'android') then raise exception 'Push is for the iOS and Android apps.' using errcode = '22023'; end if;
  -- A phone belongs to whoever signed in last on it.
  insert into public.push_tokens (token, user_id, platform) values (p_token, auth.uid(), p_platform)
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, updated_at = now();
end;
$$;

create or replace function public.unregister_push_token(p_token text)
returns void language sql security definer set search_path = public as $$
  delete from public.push_tokens where token = p_token and user_id = auth.uid();
$$;

create or replace function public.set_my_notification_settings(p_push boolean, p_email boolean, p_whatsapp boolean)
returns public.notification_settings language plpgsql security definer set search_path = public as $$
declare s public.notification_settings;
begin
  if auth.uid() is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  insert into public.notification_settings (user_id, push, email, whatsapp)
  values (auth.uid(), coalesce(p_push, true), coalesce(p_email, true), coalesce(p_whatsapp, true))
  on conflict (user_id) do update set push = excluded.push, email = excluded.email, whatsapp = excluded.whatsapp, updated_at = now()
  returning * into s;
  return s;
end;
$$;

-- Marks the given notices read, or all of them when no ids are given. Returns how many changed.
create or replace function public.mark_notifications_read(p_ids bigint[] default null)
returns integer language plpgsql security definer set search_path = public as $$
declare n integer;
begin
  update public.notifications set read_at = now()
   where user_id = auth.uid() and read_at is null and (p_ids is null or id = any (p_ids));
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Admin's delivery log: the latest deliveries with recipient and outcome.
create or replace function public.admin_notification_log(p_limit integer default 100)
returns table (delivery_id bigint, created_at timestamptz, channel public.notify_channel, status public.delivery_status,
               attempts integer, last_error text, sent_at timestamptz, recipient text, title text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return query
    select d.id, d.created_at, d.channel, d.status, d.attempts, d.last_error, d.sent_at,
           coalesce(pf.full_name, u.email::text), n.title
      from public.notification_deliveries d
      join public.notifications n on n.id = d.notification_id
      join public.profiles pf on pf.id = n.user_id
      left join auth.users u on u.id = n.user_id
     order by d.id desc
     limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;

-- ---------------------------------------------------------------------------
-- What the sender (Edge Function, service role) calls
-- ---------------------------------------------------------------------------

-- Hands out up to p_limit deliveries that are due, with the addresses to send to.
-- Deliveries whose channel was switched off, or whose address is gone, are skipped.
create or replace function public.claim_deliveries(p_limit integer default 50)
returns table (delivery_id bigint, channel public.notify_channel, kind text, title text, body text, link text, addresses text[])
language plpgsql security definer set search_path = public as $$
declare d record; addr text[];
begin
  -- A sender that stopped mid-batch leaves rows in "sending"; retry them after 10 minutes.
  update public.notification_deliveries set status = 'pending'
   where status = 'sending' and claimed_at < now() - interval '10 minutes';

  for d in
    select nd.id, nd.channel, n.kind, n.title, n.body, n.link, n.user_id
      from public.notification_deliveries nd
      join public.notifications n on n.id = nd.notification_id
     where nd.status = 'pending' and nd.next_attempt_at <= now()
     order by nd.id
     limit least(greatest(coalesce(p_limit, 50), 1), 200)
     for update of nd skip locked
  loop
    addr := case d.channel
      when 'push' then (select array_agg(t.token order by t.updated_at desc) from public.push_tokens t where t.user_id = d.user_id)
      when 'email' then (select array[u.email::text] from auth.users u where u.id = d.user_id and u.email is not null)
      when 'whatsapp' then (select array[w] from (select nullif(regexp_replace(coalesce(p.whatsapp, ''), '[^0-9]', '', 'g'), '') as w
                                                    from public.profiles p where p.id = d.user_id) x where w is not null)
    end;
    if addr is null or not (select enabled from public.notify_channels c where c.channel = d.channel) then
      update public.notification_deliveries set status = 'skipped', last_error = 'Channel off or no address' where id = d.id;
      continue;
    end if;
    update public.notification_deliveries set status = 'sending', attempts = attempts + 1, claimed_at = now() where id = d.id;
    delivery_id := d.id; channel := d.channel; kind := d.kind; title := d.title; body := d.body; link := d.link; addresses := addr;
    return next;
  end loop;
end;
$$;

-- Deadline reminders, sent once each: providers 2 hours before an offer's reply window closes,
-- clients 4 hours before the approval deadline, admins when a report review target has passed.
-- The sender calls this before each batch. Returns how many reminders were queued.
create or replace function public.queue_reminders()
returns integer language plpgsql security definer set search_path = public as $$
declare x record; n integer := 0;
begin
  for x in
    select o.id, o.provider_id, o.reply_by, rq.id as rid, rq.ref, st.name as svc, rq.port_code
      from public.offers o join public.requests rq on rq.id = o.request_id join public.service_types st on st.id = rq.service_type_id
     where o.reply = 'awaiting' and rq.status = 'offered' and o.reply_by > now() and o.reply_by <= now() + interval '2 hours'
       and not exists (select 1 from public.notifications n where n.kind = 'reply_reminder' and n.request_id = rq.id and n.user_id = o.provider_id)
  loop
    perform public.notify_user(x.provider_id, 'reply_reminder', 'Reply needed: ' || x.ref,
      'The reply window for ' || x.svc || ' at ' || x.port_code || ' closes ' || nfmt_utc(x.reply_by) || '. Accept or decline in the app.',
      '/jobs/' || x.id, x.rid, null, null);
    n := n + 1;
  end loop;

  for x in
    select rq.id as rid, rq.client_id, rq.ref, rq.approve_by, st.name as svc, rq.port_code
      from public.requests rq join public.service_types st on st.id = rq.service_type_id
     where rq.status = 'nominated' and rq.approve_by > now() and rq.approve_by <= now() + interval '4 hours'
       and not exists (select 1 from public.notifications n where n.kind = 'approval_reminder' and n.request_id = rq.id
                        and n.created_at > (select max(e.created_at) from public.request_events e where e.request_id = rq.id and e.kind = 'nominated'))
  loop
    perform public.notify_user(x.client_id, 'approval_reminder', 'Approval needed: ' || x.ref,
      'Please approve or reject the nominated provider for ' || x.svc || ' at ' || x.port_code || ' by ' || nfmt_utc(x.approve_by) || '.',
      '/requests/' || x.rid, x.rid, null, null);
    n := n + 1;
  end loop;

  for x in
    select rq.id as rid, rq.ref, rq.review_by, rq.vessel_name
      from public.requests rq
     where rq.status = 'report_under_review' and rq.review_by < now()
       and not exists (select 1 from public.notifications n where n.kind = 'review_overdue' and n.request_id = rq.id
                        and n.created_at > (select max(e.created_at) from public.request_events e where e.request_id = rq.id and e.kind = 'report_submitted'))
  loop
    perform public.notify_admins('review_overdue', 'Review overdue: ' || x.ref,
      'The report for ' || x.vessel_name || ' passed its review target at ' || nfmt_utc(x.review_by) || '. Release or return it.',
      '/requests/' || x.rid, x.rid, null, null);
    n := n + 1;
  end loop;
  return n;
end;
$$;

-- Records the outcome. A failure is retried up to 5 attempts (after 1, 4, 9, 16 minutes)
-- unless p_retry is false. Push tokens the push service reports as gone are removed.
create or replace function public.finish_delivery(p_id bigint, p_ok boolean, p_error text default null,
                                                  p_retry boolean default true, p_dead_tokens text[] default null)
returns public.delivery_status language plpgsql security definer set search_path = public as $$
declare d public.notification_deliveries;
begin
  if p_dead_tokens is not null then delete from public.push_tokens where token = any (p_dead_tokens); end if;
  select * into d from public.notification_deliveries where id = p_id for update;
  if d.id is null then raise exception 'Delivery not found.' using errcode = '22023'; end if;
  if p_ok then
    update public.notification_deliveries set status = 'sent', sent_at = now(), last_error = null where id = p_id returning * into d;
  elsif p_retry and d.attempts < 5 then
    update public.notification_deliveries
       set status = 'pending', next_attempt_at = now() + make_interval(mins => d.attempts * d.attempts), last_error = left(p_error, 500)
     where id = p_id returning * into d;
  else
    update public.notification_deliveries set status = 'failed', last_error = left(p_error, 500) where id = p_id returning * into d;
  end if;
  return d.status;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
grant execute on function
  public.register_push_token(text, text),
  public.unregister_push_token(text),
  public.set_my_notification_settings(boolean, boolean, boolean),
  public.mark_notifications_read(bigint[]),
  public.admin_notification_log(integer)
to authenticated;

revoke execute on function
  public.queue_reminders(),
  public.claim_deliveries(integer),
  public.finish_delivery(bigint, boolean, text, boolean, text[]),
  public.notify_user(uuid, text, text, text, text, uuid, bigint, uuid),
  public.notify_admins(text, text, text, text, uuid, bigint, uuid),
  public.nlink_job(uuid, uuid),
  public.request_events_notify(),
  public.providers_vetting_notify(),
  public.nfmt_local(timestamp), public.nfmt_utc(timestamptz), public.nfmt_money(text, numeric)
from public, anon, authenticated;

grant execute on function
  public.queue_reminders(),
  public.claim_deliveries(integer),
  public.finish_delivery(bigint, boolean, text, boolean, text[])
to service_role;
