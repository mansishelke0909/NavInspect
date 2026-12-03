-- Fees first, several nominees, and the admin bin (requested by the user, 23 Oct 2026).
-- Run once after migrations 1 to 7.
--
-- New order of steps:
--   1. Client posts a request.
--   2. Admin sends an enquiry to matching surveyors and service providers. They see the service, port,
--      ETA and ETD only: never the vessel name, IMO number, client or agent.
--   3. Each provider replies with their own fee (currency and amount) or declines.
--   4. Admin quotes the client (one currency per quote). The client accepts or declines.
--   5. Admin nominates one or more providers who sent a fee.
--   6. The client sees the nominees' credentials and approves one of them (or rejects them all, with a reason).
--   7. The approved provider then sees the vessel, IMO, agent and client contact, as before.
--
-- Admin can move any request to the bin at any stage. A binned request disappears for the client and the
-- providers at once and every step on it stops. Admin can restore it, or delete it permanently from the bin.
--
-- Requests already part-way through the old order (quote first, admin-set provider rate) carry on:
-- an offer that already has a rate keeps it, and a request offered after an accepted quote can be nominated.

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------

-- The fee now comes from the provider, so an enquiry starts without one.
alter table public.offers
  alter column currency drop not null,
  alter column amount drop not null,
  add column nominated_at timestamptz,
  add constraint offers_fee_when_accepted check (reply <> 'accepted' or (currency is not null and amount is not null));

alter table public.requests
  add column deleted_at timestamptz,
  add column deleted_by uuid references public.profiles (id) on delete set null;
create index requests_deleted_idx on public.requests (deleted_at) where deleted_at is not null;

-- Nominees are now marked on their offer. A request waiting for client approval keeps nominee_id empty until
-- the client approves one; existing nominations are carried over.
update public.offers o set nominated_at = coalesce(
    (select max(e.created_at) from public.request_events e where e.request_id = o.request_id and e.kind = 'nominated'), now())
  from public.requests r
 where r.id = o.request_id and r.nominee_id = o.provider_id;
update public.requests set nominee_id = null where status = 'nominated';

-- ---------------------------------------------------------------------------
-- The bin: what a binned request hides
-- ---------------------------------------------------------------------------

-- True when the request exists and is not in the bin.
create or replace function public.request_live(p_request_id uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.requests where id = p_request_id and deleted_at is null);
$$;

-- Clients no longer see a binned request; quotes, billing, ratings and history follow, because their
-- policies look the request up through this one.
drop policy if exists requests_read on public.requests;
create policy requests_read on public.requests for select to authenticated
  using (public.is_admin() or (client_id = auth.uid() and deleted_at is null));

drop policy if exists offers_read on public.offers;
create policy offers_read on public.offers for select to authenticated
  using (public.is_admin() or (provider_id = auth.uid() and public.request_live(request_id)));

drop policy if exists reports_read on public.reports;
create policy reports_read on public.reports for select to authenticated
  using (public.is_admin() or (provider_id = auth.uid() and public.request_live(request_id)));

drop policy if exists notifications_read on public.notifications;
create policy notifications_read on public.notifications for select to authenticated
  using (user_id = auth.uid() and (request_id is null or public.request_live(request_id)));

-- Admin may remove report files once their request is in the bin or gone (the permanent delete).
create policy "reports: admin removes files of deleted requests"
  on storage.objects for delete to authenticated
  using (bucket_id = 'reports' and public.is_admin()
         and not exists (select 1 from public.requests r where r.id::text = (storage.foldername(name))[1] and r.deleted_at is null));

-- Every step locks the request through this, so no step runs on a binned request.
create or replace function public.lock_request(p_request_id uuid, p_allowed public.request_status[])
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  select * into r from public.requests where id = p_request_id for update;
  if r.id is null then raise exception 'Request not found.' using errcode = '22023'; end if;
  if r.deleted_at is not null then raise exception 'This request is in the bin. Restore it first.' using errcode = '22023'; end if;
  if not (r.status = any (p_allowed)) then
    raise exception 'This request is %, so that step is not available now.', replace(r.status::text, '_', ' ') using errcode = '22023';
  end if;
  return r;
end;
$$;

create or replace function public.require_owner(p_request_id uuid) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.requests where id = p_request_id and client_id = auth.uid() and deleted_at is null) then
    raise exception 'Request not found.' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.require_nominee(p_request_id uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.requests where id = p_request_id and nominee_id = auth.uid() and deleted_at is null
                  and status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed')) then
    raise exception 'Job not found.' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.can_upload_report(p_request text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.requests r
                  where r.id::text = p_request and r.nominee_id = auth.uid() and r.deleted_at is null
                    and r.status in ('approved', 'attending'));
$$;

create or replace function public.can_read_released_report(p_path text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.reports rp join public.requests r on r.id = rp.request_id
                  where rp.status = 'released' and r.client_id = auth.uid() and r.deleted_at is null
                    and coalesce(rp.released_file_path, rp.file_path) = p_path);
$$;

create or replace function public.cancel_request(p_request_id uuid)
returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  select * into r from public.requests where id = p_request_id for update;
  if r.id is null or r.client_id <> auth.uid() or r.deleted_at is not null then
    raise exception 'Request not found.' using errcode = '42501';
  end if;
  if r.status not in ('submitted', 'quoted', 'quote_accepted', 'quote_declined', 'offered', 'nominated') then
    raise exception 'This request can no longer be cancelled.' using errcode = '22023';
  end if;
  update public.requests set status = 'cancelled', updated_at = now() where id = r.id returning * into r;
  insert into public.request_events (request_id, actor_id, kind) values (r.id, auth.uid(), 'cancelled');
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- Admin: bin, restore, delete permanently
-- ---------------------------------------------------------------------------
create or replace function public.admin_delete_request(p_request_id uuid, p_reason text default null)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  perform public.require_admin();
  select * into r from public.requests where id = p_request_id for update;
  if r.id is null then raise exception 'Request not found.' using errcode = '22023'; end if;
  if r.deleted_at is not null then raise exception 'This request is already in the bin.' using errcode = '22023'; end if;
  update public.requests set deleted_at = now(), deleted_by = auth.uid(), updated_at = now() where id = r.id returning * into r;
  perform public.log_event(r.id, 'deleted', jsonb_build_object('reason', nullif(trim(p_reason), '')));
  return r;
end;
$$;

create or replace function public.admin_restore_request(p_request_id uuid)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  perform public.require_admin();
  select * into r from public.requests where id = p_request_id for update;
  if r.id is null then raise exception 'Request not found.' using errcode = '22023'; end if;
  if r.deleted_at is null then raise exception 'This request is not in the bin.' using errcode = '22023'; end if;
  update public.requests set deleted_at = null, deleted_by = null, updated_at = now() where id = r.id returning * into r;
  perform public.log_event(r.id, 'restored');
  return r;
end;
$$;

-- Erases a binned request with its quotes, offers, reports, billing, rating, history and notices.
-- Returns the report files in storage, which the app then removes (Supabase only lets the Storage API delete files).
create or replace function public.admin_purge_request(p_request_id uuid)
returns text[] language plpgsql security definer set search_path = public as $$
declare r public.requests; files text[];
begin
  perform public.require_admin();
  select * into r from public.requests where id = p_request_id for update;
  if r.id is null then raise exception 'Request not found.' using errcode = '22023'; end if;
  if r.deleted_at is null then raise exception 'Move the request to the bin first.' using errcode = '22023'; end if;
  select coalesce(array_agg(o.name order by o.name), '{}') into files
    from storage.objects o where o.bucket_id = 'reports' and o.name like r.id::text || '/%';
  delete from public.requests where id = r.id;
  return files;
end;
$$;

-- ---------------------------------------------------------------------------
-- Enquiry: admin asks providers for their fee (no rate from Navium)
-- ---------------------------------------------------------------------------
drop function public.admin_offer_job(uuid, uuid[], public.currency_code, numeric);

-- Statuses in which providers can still be asked, and can still reply: from the request until nomination.
create or replace function public.enquiry_open_statuses() returns public.request_status[] language sql immutable as $$
  select array['submitted', 'offered', 'quoted', 'quote_declined', 'quote_accepted']::public.request_status[];
$$;

create or replace function public.admin_offer_job(p_request_id uuid, p_provider_ids uuid[])
returns integer language plpgsql security definer set search_path = public as $$
declare r public.requests; hours integer; reply_deadline timestamptz; added integer := 0; pid uuid;
begin
  perform public.require_admin();
  if coalesce(array_length(p_provider_ids, 1), 0) = 0 then raise exception 'Choose at least one provider.' using errcode = '22023'; end if;
  r := public.lock_request(p_request_id, public.enquiry_open_statuses());
  select reply_hours into hours from public.service_types where id = r.service_type_id;
  reply_deadline := case when hours is null then null else now() + make_interval(hours => hours) end;
  foreach pid in array p_provider_ids loop
    if not exists (select 1 from public.providers p join public.provider_services s on s.provider_id = p.id
                    where p.id = pid and p.vetting_status = 'approved' and s.service_type_id = r.service_type_id) then
      raise exception 'Every provider must be approved and offer this service.' using errcode = '22023';
    end if;
    insert into public.offers (request_id, provider_id, reply_by)
    values (r.id, pid, reply_deadline)
    on conflict (request_id, provider_id) do nothing;
    if found then added := added + 1; end if;
  end loop;
  update public.requests
     set status = case when status = 'submitted' then 'offered'::public.request_status else status end,
         reply_by = coalesce(reply_deadline, reply_by), updated_at = now()
   where id = r.id;
  perform public.log_event(r.id, 'offered', jsonb_build_object('providers', added));
  return added;
end;
$$;

drop function public.provider_reply_offer(uuid, boolean);

-- The provider sends a fee (accept) or declines. An offer from the old order that already has a rate keeps it
-- when no fee is given.
create or replace function public.provider_reply_offer(p_offer_id uuid, p_accept boolean,
                                                       p_currency public.currency_code default null, p_amount numeric default null)
returns public.offers language plpgsql security definer set search_path = public as $$
declare o public.offers; r public.requests;
begin
  select * into o from public.offers where id = p_offer_id for update;
  if o.id is null or o.provider_id <> auth.uid() then raise exception 'Offer not found.' using errcode = '42501'; end if;
  select * into r from public.requests where id = o.request_id;
  if r.deleted_at is not null then raise exception 'Offer not found.' using errcode = '42501'; end if;
  if o.reply <> 'awaiting' then raise exception 'You have already replied to this enquiry.' using errcode = '22023'; end if;
  if o.reply_by is not null and now() > o.reply_by then raise exception 'The reply window for this enquiry has closed.' using errcode = '22023'; end if;
  if not (r.status = any (public.enquiry_open_statuses())) then raise exception 'This job is no longer open for replies.' using errcode = '22023'; end if;
  if p_accept then
    if p_amount is not null and p_amount <= 0 then raise exception 'Enter your fee above zero.' using errcode = '22023'; end if;
    if (p_amount is null) <> (p_currency is null) then raise exception 'Give both the currency and the amount of your fee.' using errcode = '22023'; end if;
    if p_amount is null and o.amount is null then raise exception 'Enter your fee for this job.' using errcode = '22023'; end if;
    update public.offers
       set reply = 'accepted', replied_at = now(),
           currency = coalesce(p_currency, currency), amount = coalesce(round(p_amount, 2), amount)
     where id = o.id returning * into o;
    perform public.log_event(o.request_id, 'provider_accepted',
      jsonb_build_object('provider', o.provider_id, 'currency', o.currency, 'amount', o.amount));
  else
    update public.offers set reply = 'declined', replied_at = now() where id = o.id returning * into o;
    perform public.log_event(o.request_id, 'provider_declined', jsonb_build_object('provider', o.provider_id));
  end if;
  return o;
end;
$$;

-- ---------------------------------------------------------------------------
-- Quote: now possible while providers are still being asked
-- ---------------------------------------------------------------------------
create or replace function public.admin_send_quote(p_request_id uuid, p_currency public.currency_code, p_amount numeric)
returns public.quotes language plpgsql security definer set search_path = public as $$
declare r public.requests; q public.quotes;
begin
  perform public.require_admin();
  if p_amount is null or p_amount <= 0 then raise exception 'Enter a quote amount above zero.' using errcode = '22023'; end if;
  r := public.lock_request(p_request_id, array['submitted', 'offered', 'quote_declined']::public.request_status[]);
  if exists (select 1 from public.quotes where request_id = r.id and decision = 'accepted') then
    raise exception 'The client has already accepted a quote for this request.' using errcode = '22023';
  end if;
  insert into public.quotes (request_id, currency, amount) values (r.id, p_currency, round(p_amount, 2)) returning * into q;
  update public.requests set status = 'quoted', updated_at = now() where id = r.id;
  perform public.log_event(r.id, 'quoted', jsonb_build_object('currency', q.currency, 'amount', q.amount));
  return q;
end;
$$;

create or replace function public.admin_close_request(p_request_id uuid, p_reason text default null)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  perform public.require_admin();
  r := public.lock_request(p_request_id, array['submitted', 'quoted', 'quote_declined', 'quote_accepted', 'offered', 'nominated']::public.request_status[]);
  update public.requests set status = 'closed', nominee_id = null, approve_by = null, updated_at = now() where id = r.id returning * into r;
  perform public.log_event(r.id, 'closed', jsonb_build_object('reason', nullif(trim(p_reason), '')));
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- Nomination: one or more providers who sent a fee, after the client accepted the quote
-- ---------------------------------------------------------------------------
drop function public.admin_nominate(uuid, uuid);

create or replace function public.admin_nominate(p_request_id uuid, p_provider_ids uuid[])
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests; hours integer; pid uuid; ids uuid[];
begin
  perform public.require_admin();
  ids := array(select distinct x from unnest(p_provider_ids) x where x is not null);
  if coalesce(array_length(ids, 1), 0) = 0 then raise exception 'Choose at least one provider to nominate.' using errcode = '22023'; end if;
  r := public.lock_request(p_request_id, array['quote_accepted', 'offered', 'nominated']::public.request_status[]);
  if not exists (select 1 from public.quotes where request_id = r.id and decision = 'accepted') then
    raise exception 'The client must accept the quote before Navium nominates.' using errcode = '22023';
  end if;
  foreach pid in array ids loop
    if not exists (select 1 from public.offers where request_id = r.id and provider_id = pid and reply = 'accepted' and not rejected_by_client) then
      raise exception 'Only a provider who sent a fee, and was not rejected by the client, can be nominated.' using errcode = '22023';
    end if;
  end loop;
  update public.offers set nominated_at = now()
   where request_id = r.id and provider_id = any (ids) and nominated_at is null;
  select approval_hours into hours from public.service_types where id = r.service_type_id;
  update public.requests
     set status = 'nominated', nominee_id = null,
         approve_by = case when hours is null then null else now() + make_interval(hours => hours) end, updated_at = now()
   where id = r.id returning * into r;
  perform public.log_event(r.id, 'nominated', jsonb_build_object('providers', to_jsonb(ids)));
  return r;
end;
$$;

-- The providers now waiting for the client's decision on a request.
create or replace function public.current_nominees(p_request_id uuid) returns setof uuid
language sql stable security definer set search_path = public as $$
  select o.provider_id from public.offers o join public.requests r on r.id = o.request_id
   where o.request_id = p_request_id and r.status = 'nominated' and o.nominated_at is not null and not o.rejected_by_client;
$$;

create or replace function public.client_choose_nominee(p_request_id uuid, p_provider_id uuid)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  perform public.require_owner(p_request_id);
  r := public.lock_request(p_request_id, array['nominated']::public.request_status[]);
  if p_provider_id is null or not exists (select 1 from public.current_nominees(r.id) n where n = p_provider_id) then
    raise exception 'Choose one of the nominated providers.' using errcode = '22023';
  end if;
  update public.requests set status = 'approved', nominee_id = p_provider_id, approve_by = null, updated_at = now()
   where id = r.id returning * into r;
  insert into public.billing (request_id) values (r.id) on conflict do nothing;
  perform public.log_event(r.id, 'approved', jsonb_build_object('provider', p_provider_id));
  return r;
end;
$$;

create or replace function public.client_reject_nominees(p_request_id uuid, p_reason text)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests; ids uuid[];
begin
  perform public.require_owner(p_request_id);
  r := public.lock_request(p_request_id, array['nominated']::public.request_status[]);
  if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason so Navium can nominate a better match.' using errcode = '22023'; end if;
  ids := array(select public.current_nominees(r.id));
  update public.offers set rejected_by_client = true, rejection_reason = trim(p_reason)
   where request_id = r.id and provider_id = any (ids);
  update public.requests set status = 'quote_accepted', nominee_id = null, approve_by = null, updated_at = now()
   where id = r.id returning * into r;
  perform public.log_event(r.id, 'nominee_rejected', jsonb_build_object('reason', trim(p_reason), 'providers', to_jsonb(ids)));
  return r;
end;
$$;

-- Kept for older copies of the app: approve works when exactly one provider is nominated; reject rejects them all.
create or replace function public.client_decide_nominee(p_request_id uuid, p_approve boolean, p_reason text default null)
returns public.requests language plpgsql security definer set search_path = public as $$
declare ids uuid[];
begin
  perform public.require_owner(p_request_id);
  if not p_approve then return public.client_reject_nominees(p_request_id, p_reason); end if;
  ids := array(select public.current_nominees(p_request_id));
  if coalesce(array_length(ids, 1), 0) <> 1 then
    raise exception 'Choose which of the nominated providers you approve.' using errcode = '22023';
  end if;
  return public.client_choose_nominee(p_request_id, ids[1]);
end;
$$;

-- ---------------------------------------------------------------------------
-- Restricted views
-- ---------------------------------------------------------------------------

-- What the client sees: every current nominee's credentials while deciding, then the approved provider
-- with contact details. Never a provider's fee.
create or replace function public.client_nominee(p_request_id uuid)
returns table (
  provider_id uuid, full_name text, kind text, experience text,
  documents jsonb, avg_rating numeric, rating_count bigint,
  email text, phone text, whatsapp text
)
language plpgsql stable security definer set search_path = public as $$
declare r public.requests; show_contact boolean; ids uuid[];
begin
  select * into r from public.requests where id = p_request_id;
  if r.id is null or not ((r.client_id = auth.uid() and r.deleted_at is null) or public.is_admin()) then
    raise exception 'Request not found.' using errcode = '42501';
  end if;
  show_contact := r.status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed');
  ids := case when r.status = 'nominated' then array(select public.current_nominees(r.id))
              when r.nominee_id is not null and show_contact then array[r.nominee_id]
              else '{}'::uuid[] end;
  return query
    select pv.id, pf.full_name, pv.kind, pv.experience,
           coalesce((select jsonb_agg(jsonb_build_object('type', d.doc_type, 'expires_on', d.expires_on) order by d.doc_type)
                       from public.provider_documents d where d.provider_id = pv.id), '[]'::jsonb),
           (select round(avg(score)::numeric, 1) from public.ratings rt where rt.provider_id = pv.id),
           (select count(*) from public.ratings rt where rt.provider_id = pv.id),
           case when show_contact then u.email::text end,
           case when show_contact then pf.phone end,
           case when show_contact then pf.whatsapp end
      from public.providers pv
      join public.profiles pf on pf.id = pv.id
      join auth.users u on u.id = pv.id
     where pv.id = any (ids)
     order by pf.full_name;
end;
$$;

-- A provider's enquiries and jobs. Vessel, IMO, remarks, agent and client details appear only once the
-- client has approved this provider. Amount is the provider's own fee. The client quote is never included.
create or replace function public.provider_jobs()
returns table (
  offer_id uuid, request_id uuid, ref text, service text, port_code char(5), port_name text, port_country text,
  eta_local timestamp, etd_local timestamp, currency public.currency_code, amount numeric,
  reply public.offer_reply, reply_by timestamptz, reply_window_closed boolean,
  request_status public.request_status, my_status text,
  vessel_name text, imo text, remarks text, agent text, client_name text, client_company text, client_email text, client_phone text, client_whatsapp text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if public.my_role() <> 'provider' then raise exception 'Only providers have job offers.' using errcode = '42501'; end if;
  return query
    select o.id, rq.id, rq.ref, st.name, rq.port_code, pt.name, pt.country, rq.eta_local, rq.etd_local, o.currency, o.amount,
           o.reply, o.reply_by, (o.reply = 'awaiting' and o.reply_by is not null and now() > o.reply_by),
           rq.status,
           case
             when rq.status in ('cancelled', 'closed') then 'cancelled'
             when o.rejected_by_client then 'not_selected'
             when rq.status = 'nominated' and o.nominated_at is not null then 'nominated'
             when rq.nominee_id = o.provider_id and rq.status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed') then 'confirmed'
             when rq.status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed') and o.reply <> 'declined' then 'not_selected'
             when o.reply = 'declined' then 'declined'
             when o.reply = 'accepted' then 'accepted'
             when o.reply_by is not null and now() > o.reply_by then 'expired'
             when not (rq.status = any (public.enquiry_open_statuses())) then 'expired'   -- nominees chosen; fees closed
             else 'awaiting'
           end,
           c.vessel_name, c.imo, c.remarks, c.agent, c.full_name, c.company, c.email, c.phone, c.whatsapp
      from public.offers o
      join public.requests rq on rq.id = o.request_id
      join public.service_types st on st.id = rq.service_type_id
      join public.ports pt on pt.code = rq.port_code
      left join lateral (
        select rq.vessel_name, rq.imo::text as imo, rq.remarks, rq.agent, cp.full_name, co.name as company, cu.email::text as email, cp.phone, cp.whatsapp
          from public.profiles cp
          left join public.companies co on co.id = cp.company_id
          join auth.users cu on cu.id = cp.id
         where cp.id = rq.client_id
           and rq.nominee_id = o.provider_id
           and rq.status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed')
      ) c on true
     where o.provider_id = auth.uid() and rq.deleted_at is null
     order by o.created_at desc;
end;
$$;

-- Admin view of the enquiries on a request: each provider's fee, reply and nomination.
drop function public.admin_request_offers(uuid);
create or replace function public.admin_request_offers(p_request_id uuid)
returns table (offer_id uuid, provider_id uuid, full_name text, currency public.currency_code, amount numeric,
               reply public.offer_reply, reply_by timestamptz, replied_at timestamptz, rejected_by_client boolean, rejection_reason text,
               avg_rating numeric, nominated_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return query
    select o.id, o.provider_id, pf.full_name, o.currency, o.amount, o.reply, o.reply_by, o.replied_at, o.rejected_by_client, o.rejection_reason,
           (select round(avg(score)::numeric, 1) from public.ratings rt where rt.provider_id = o.provider_id),
           o.nominated_at
      from public.offers o join public.profiles pf on pf.id = o.provider_id
     where o.request_id = p_request_id
     order by (o.reply = 'accepted') desc, o.amount nulls last, o.replied_at nulls last, pf.full_name;
end;
$$;

-- Billing leaves out binned requests.
create or replace function public.admin_billing_list()
returns table (request_id uuid, ref text, vessel_name text, client_name text, service text, request_status public.request_status,
               quote_currency public.currency_code, quote_amount numeric, invoice_status public.invoice_status,
               invoice_ref text, invoiced_at timestamptz, paid_at timestamptz, approved_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return query
    select rq.id, rq.ref, rq.vessel_name, pf.full_name, st.name, rq.status, q.currency, q.amount,
           coalesce(b.client_invoice_status, 'not_invoiced'), b.client_invoice_ref, b.client_invoiced_at, b.client_paid_at,
           (select max(e.created_at) from public.request_events e where e.request_id = rq.id and e.kind = 'approved')
      from public.requests rq
      join public.service_types st on st.id = rq.service_type_id
      left join public.profiles pf on pf.id = rq.client_id
      left join public.billing b on b.request_id = rq.id
      left join lateral (select qq.currency, qq.amount from public.quotes qq
                          where qq.request_id = rq.id and qq.decision = 'accepted' order by qq.sent_at desc limit 1) q on true
     where rq.status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed') and rq.deleted_at is null
     order by (coalesce(b.client_invoice_status, 'not_invoiced') = 'paid'), rq.created_at desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Notifications for the new order
-- ---------------------------------------------------------------------------
update public.notify_kinds set label = 'Provider sent a fee'               where kind = 'provider_accepted';
update public.notify_kinds set label = 'Provider declined an enquiry'      where kind = 'provider_declined';
update public.notify_kinds set label = 'Client approved a nominee'         where kind = 'nominee_approved';
update public.notify_kinds set label = 'Client rejected the nominees'      where kind = 'nominee_rejected';
update public.notify_kinds set label = 'Providers nominated for approval'  where kind = 'provider_nominated';
update public.notify_kinds set label = 'New job enquiry (send your fee)'   where kind = 'job_offer';
update public.notify_kinds set label = 'Reminder: enquiry reply window closing' where kind = 'reply_reminder';
update public.notify_kinds set label = 'Not selected for a job'            where kind = 'not_selected';

create or replace function public.request_events_notify() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  r public.requests; svc text; port text; client text; pname text; pid uuid; n integer;
  agent text;      -- port agent (migration 7)
  job text;        -- what a provider may know before approval: service and port
  rlink text;      -- client and admin route
  o record;
begin
  select * into r from public.requests where id = new.request_id;
  if r.deleted_at is not null then return null; end if;   -- nothing is announced about a binned request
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
        || coalesce(' Agent: ' || agent || '.', '') || ' Next: ask providers for their fee.',
      rlink, r.id, new.id, new.actor_id);

  when 'quoted' then
    perform public.notify_user(r.client_id, 'quote_received', 'Quote for ' || r.ref,
      job || ' for ' || r.vessel_name || ': ' || nfmt_money(new.detail ->> 'currency', (new.detail ->> 'amount')::numeric)
        || '. Open the request to accept or decline.',
      rlink, r.id, new.id, new.actor_id);

  when 'quote_accepted', 'quote_declined' then
    perform public.notify_admins(new.kind, 'Quote ' || case when new.kind = 'quote_accepted' then 'accepted' else 'declined' end || ': ' || r.ref,
      client || case when new.kind = 'quote_accepted' then ' accepted the quote for ' else ' declined the quote for ' end || job || '.'
        || case when new.kind = 'quote_accepted' then ' Next: nominate one or more providers who sent a fee.' else '' end,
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
    for o in select id, provider_id from public.offers
              where request_id = r.id and reply <> 'declined' and not rejected_by_client loop
      perform public.notify_user(o.provider_id, 'job_withdrawn', 'Job withdrawn: ' || r.ref,
        job || ' is no longer required.', '/jobs/' || o.id, r.id, new.id, new.actor_id);
    end loop;

  when 'offered' then
    -- Only the providers asked in this step (their rows were created in this same transaction).
    for o in select id, provider_id, reply_by from public.offers
              where request_id = r.id and created_at = new.created_at loop
      perform public.notify_user(o.provider_id, 'job_offer', 'Fee request ' || r.ref,
        job || ', ETA ' || nfmt_local(r.eta_local) || ', ETD ' || nfmt_local(r.etd_local) || '. Navium asks for your fee.'
          || coalesce(' Reply by ' || nfmt_utc(o.reply_by) || '.', ''),
        '/jobs/' || o.id, r.id, new.id, new.actor_id);
    end loop;

  when 'provider_accepted', 'provider_declined' then
    pid := (new.detail ->> 'provider')::uuid;
    select coalesce(full_name, 'A provider') into pname from public.profiles where id = pid;
    if new.kind = 'provider_accepted' then
      perform public.notify_admins(new.kind, 'Fee received: ' || r.ref,
        pname || ' sent a fee of ' || coalesce(nfmt_money(new.detail ->> 'currency', (new.detail ->> 'amount')::numeric), '-') || ' for ' || job || '.',
        rlink, r.id, new.id, new.actor_id);
    else
      perform public.notify_admins(new.kind, 'Enquiry declined: ' || r.ref,
        pname || ' declined ' || job || '.', rlink, r.id, new.id, new.actor_id);
    end if;

  when 'nominated' then
    n := coalesce(jsonb_array_length(new.detail -> 'providers'), 1);
    perform public.notify_user(r.client_id, 'provider_nominated', 'Providers nominated for ' || r.ref,
      'Navium has nominated ' || case when n = 1 then 'a provider' else n || ' providers' end || ' for ' || job
        || '. Review the credentials and approve ' || case when n = 1 then 'the nominee' else 'one of them' end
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
    -- Everyone else who sent a fee is told the job went to another provider.
    for o in select id, provider_id from public.offers
              where request_id = r.id and reply = 'accepted' and provider_id <> r.nominee_id and not rejected_by_client loop
      perform public.notify_user(o.provider_id, 'not_selected', 'Not selected: ' || r.ref,
        'The client chose another provider for ' || job || '. Thank you for sending your fee.',
        '/jobs/' || o.id, r.id, new.id, new.actor_id);
    end loop;

  when 'nominee_rejected' then
    select string_agg(coalesce(pf.full_name, 'a provider'), ', ' order by pf.full_name) into pname
      from jsonb_array_elements_text(coalesce(new.detail -> 'providers', '[]'::jsonb)) x join public.profiles pf on pf.id = x::uuid;
    perform public.notify_admins('nominee_rejected', 'Nominees rejected: ' || r.ref,
      client || ' did not approve ' || coalesce(pname, 'the nominated providers') || ' for ' || job || '. Reason: ' || coalesce(new.detail ->> 'reason', '-')
        || '. Nominate another provider.',
      rlink, r.id, new.id, new.actor_id);
    for pid in select x::uuid from jsonb_array_elements_text(coalesce(new.detail -> 'providers', '[]'::jsonb)) x loop
      perform public.notify_user(pid, 'not_selected', 'Not selected: ' || r.ref,
        'The client chose another option for ' || job || '. Thank you for sending your fee.',
        public.nlink_job(r.id, pid), r.id, new.id, new.actor_id);
    end loop;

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
    null;  -- provider-internal, billing, bin and restore steps: no notice
  end case;
  return null;
exception when others then
  raise warning 'Navix notification for event % (%) failed: %', new.id, new.kind, sqlerrm;
  return null;
end;
$$;

create or replace function public.queue_reminders()
returns integer language plpgsql security definer set search_path = public as $$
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
  return n;
end;
$$;

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------
grant execute on function
  public.request_live(uuid),
  public.admin_delete_request(uuid, text),
  public.admin_restore_request(uuid),
  public.admin_purge_request(uuid),
  public.admin_offer_job(uuid, uuid[]),
  public.provider_reply_offer(uuid, boolean, public.currency_code, numeric),
  public.admin_nominate(uuid, uuid[]),
  public.client_choose_nominee(uuid, uuid),
  public.client_reject_nominees(uuid, text),
  public.admin_request_offers(uuid)
to authenticated;

revoke execute on function public.current_nominees(uuid), public.enquiry_open_statuses() from public, anon, authenticated;
