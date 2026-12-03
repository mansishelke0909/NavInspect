-- Navix phase 3: quotes, job offers, provider replies, nomination and client approval.
-- Every step is a function that checks who is calling and what state the request is in.
-- Safe to run once after migrations 1 to 3.

-- ---------------------------------------------------------------------------
-- Helpers
-- ---------------------------------------------------------------------------

-- Great-circle distance in nautical miles (Earth radius 3,440.065 nm).
create or replace function public.distance_nm(lat1 double precision, lon1 double precision, lat2 double precision, lon2 double precision)
returns double precision language sql immutable as $$
  select 2 * 3440.065 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2) +
    cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lon2 - lon1) / 2), 2)
  ));
$$;

-- "Nearby" radius agreed for routing (decision of 22 Oct 2026).
create or replace function public.nearby_radius_nm() returns integer language sql immutable as $$ select 1000 $$;

create or replace function public.log_event(p_request_id uuid, p_kind text, p_detail jsonb default '{}')
returns void language sql security definer set search_path = public as $$
  insert into public.request_events (request_id, actor_id, kind, detail) values (p_request_id, auth.uid(), p_kind, p_detail);
$$;

create or replace function public.require_admin() returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then raise exception 'Only Navium admin can do this.' using errcode = '42501'; end if;
end;
$$;

-- Checks that the caller is the client who owns the request (before revealing anything about it).
create or replace function public.require_owner(p_request_id uuid) returns void language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.requests where id = p_request_id and client_id = auth.uid()) then
    raise exception 'Request not found.' using errcode = '42501';
  end if;
end;
$$;

-- Locks a request row and checks its status. Raises a clear message when the step is out of order.
create or replace function public.lock_request(p_request_id uuid, p_allowed public.request_status[])
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  select * into r from public.requests where id = p_request_id for update;
  if r.id is null then raise exception 'Request not found.' using errcode = '22023'; end if;
  if not (r.status = any (p_allowed)) then
    raise exception 'This request is %, so that step is not available now.', replace(r.status::text, '_', ' ') using errcode = '22023';
  end if;
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- Quotes (Spec G): admin quotes, client accepts or declines
-- ---------------------------------------------------------------------------
create or replace function public.admin_send_quote(p_request_id uuid, p_currency public.currency_code, p_amount numeric)
returns public.quotes language plpgsql security definer set search_path = public as $$
declare r public.requests; q public.quotes;
begin
  perform public.require_admin();
  if p_amount is null or p_amount <= 0 then raise exception 'Enter a quote amount above zero.' using errcode = '22023'; end if;
  r := public.lock_request(p_request_id, array['submitted', 'quote_declined']::public.request_status[]);
  insert into public.quotes (request_id, currency, amount) values (r.id, p_currency, round(p_amount, 2)) returning * into q;
  update public.requests set status = 'quoted', updated_at = now() where id = r.id;
  perform public.log_event(r.id, 'quoted', jsonb_build_object('currency', q.currency, 'amount', q.amount));
  return q;
end;
$$;

create or replace function public.client_decide_quote(p_request_id uuid, p_accept boolean)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  perform public.require_owner(p_request_id);
  r := public.lock_request(p_request_id, array['quoted']::public.request_status[]);
  update public.quotes set decision = case when p_accept then 'accepted' else 'declined' end, decided_at = now()
   where id = (select id from public.quotes where request_id = r.id order by sent_at desc limit 1);
  update public.requests set status = case when p_accept then 'quote_accepted' else 'quote_declined' end::public.request_status, updated_at = now()
   where id = r.id returning * into r;
  perform public.log_event(r.id, case when p_accept then 'quote_accepted' else 'quote_declined' end);
  return r;
end;
$$;

create or replace function public.admin_close_request(p_request_id uuid, p_reason text default null)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  perform public.require_admin();
  r := public.lock_request(p_request_id, array['submitted', 'quoted', 'quote_declined', 'quote_accepted', 'offered']::public.request_status[]);
  update public.requests set status = 'closed', updated_at = now() where id = r.id returning * into r;
  perform public.log_event(r.id, 'closed', jsonb_build_object('reason', nullif(trim(p_reason), '')));
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- Matching (Spec C): approved providers offering the service, at the port of call or at a
-- major port within the nearby radius; flagged when required documents are not valid on the ETA date.
-- ---------------------------------------------------------------------------
create or replace function public.match_providers(p_request_id uuid)
returns table (
  provider_id uuid, full_name text, kind text, matched_port char(5), matched_port_name text,
  distance_nm integer, exact boolean, missing_documents text[], avg_rating numeric, rating_count bigint, offer_reply public.offer_reply
)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return query
  with r as (
    select rq.id, rq.port_code, rq.service_type_id, rq.eta_local::date as eta_date, pt.lat, pt.lon, st.required_documents
      from public.requests rq
      join public.ports pt on pt.code = rq.port_code
      join public.service_types st on st.id = rq.service_type_id
     where rq.id = p_request_id
  ),
  cand as (
    select pv.id as pid, pp.port_code, q.name as port_name,
           case when pp.port_code = r.port_code then 0
                else round(public.distance_nm(r.lat, r.lon, q.lat, q.lon))::integer end as dist
      from r
      join public.provider_services ps on ps.service_type_id = r.service_type_id
      join public.providers pv on pv.id = ps.provider_id and pv.vetting_status = 'approved'
      join public.provider_ports pp on pp.provider_id = pv.id
      join public.ports q on q.code = pp.port_code
     where pp.port_code = r.port_code
        or (q.is_major and q.lat is not null and r.lat is not null
            and public.distance_nm(r.lat, r.lon, q.lat, q.lon) <= public.nearby_radius_nm())
  ),
  best as (select distinct on (pid) pid, port_code, port_name, dist from cand order by pid, dist)
  select b.pid, pf.full_name, pv.kind, b.port_code, b.port_name, b.dist, b.dist = 0,
         array(select req from r, unnest(r.required_documents) req
                where not exists (select 1 from public.provider_documents d
                                   where d.provider_id = b.pid
                                     and lower(trim(d.doc_type)) = lower(trim(req))
                                     and (d.expires_on is null or d.expires_on >= r.eta_date))),
         (select round(avg(score)::numeric, 1) from public.ratings rt where rt.provider_id = b.pid),
         (select count(*) from public.ratings rt where rt.provider_id = b.pid),
         (select o.reply from public.offers o where o.request_id = p_request_id and o.provider_id = b.pid)
    from best b
    join public.providers pv on pv.id = b.pid
    join public.profiles pf on pf.id = b.pid
   order by b.dist, pf.full_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- Offers (Spec C): admin offers the job and a provider rate; providers accept or decline
-- ---------------------------------------------------------------------------
create or replace function public.admin_offer_job(p_request_id uuid, p_provider_ids uuid[], p_currency public.currency_code, p_amount numeric)
returns integer language plpgsql security definer set search_path = public as $$
declare r public.requests; hours integer; reply_deadline timestamptz; added integer := 0; pid uuid;
begin
  perform public.require_admin();
  if p_amount is null or p_amount <= 0 then raise exception 'Enter a provider rate above zero.' using errcode = '22023'; end if;
  if coalesce(array_length(p_provider_ids, 1), 0) = 0 then raise exception 'Choose at least one provider.' using errcode = '22023'; end if;
  r := public.lock_request(p_request_id, array['quote_accepted', 'offered']::public.request_status[]);
  select reply_hours into hours from public.service_types where id = r.service_type_id;
  reply_deadline := case when hours is null then null else now() + make_interval(hours => hours) end;
  foreach pid in array p_provider_ids loop
    if not exists (select 1 from public.providers p join public.provider_services s on s.provider_id = p.id
                    where p.id = pid and p.vetting_status = 'approved' and s.service_type_id = r.service_type_id) then
      raise exception 'Every provider must be approved and offer this service.' using errcode = '22023';
    end if;
    insert into public.offers (request_id, provider_id, currency, amount, reply_by)
    values (r.id, pid, p_currency, round(p_amount, 2), reply_deadline)
    on conflict (request_id, provider_id) do nothing;
    if found then added := added + 1; end if;
  end loop;
  update public.requests set status = 'offered', reply_by = coalesce(reply_deadline, reply_by), updated_at = now() where id = r.id;
  perform public.log_event(r.id, 'offered', jsonb_build_object('providers', added));
  return added;
end;
$$;

create or replace function public.provider_reply_offer(p_offer_id uuid, p_accept boolean)
returns public.offers language plpgsql security definer set search_path = public as $$
declare o public.offers; r public.requests;
begin
  select * into o from public.offers where id = p_offer_id for update;
  if o.id is null or o.provider_id <> auth.uid() then raise exception 'Offer not found.' using errcode = '42501'; end if;
  if o.reply <> 'awaiting' then raise exception 'You have already replied to this offer.' using errcode = '22023'; end if;
  if o.reply_by is not null and now() > o.reply_by then raise exception 'The reply window for this offer has closed.' using errcode = '22023'; end if;
  select * into r from public.requests where id = o.request_id;
  if r.status <> 'offered' then raise exception 'This job is no longer open for replies.' using errcode = '22023'; end if;
  update public.offers set reply = case when p_accept then 'accepted' else 'declined' end::public.offer_reply, replied_at = now()
   where id = o.id returning * into o;
  perform public.log_event(o.request_id, case when p_accept then 'provider_accepted' else 'provider_declined' end, jsonb_build_object('provider', o.provider_id));
  return o;
end;
$$;

-- ---------------------------------------------------------------------------
-- Nomination and client approval (Spec D)
-- ---------------------------------------------------------------------------
create or replace function public.admin_nominate(p_request_id uuid, p_provider_id uuid)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests; hours integer;
begin
  perform public.require_admin();
  r := public.lock_request(p_request_id, array['offered']::public.request_status[]);
  if not exists (select 1 from public.offers where request_id = r.id and provider_id = p_provider_id and reply = 'accepted' and not rejected_by_client) then
    raise exception 'Only a provider who accepted the job, and was not rejected by the client, can be nominated.' using errcode = '22023';
  end if;
  select approval_hours into hours from public.service_types where id = r.service_type_id;
  update public.requests
     set status = 'nominated', nominee_id = p_provider_id,
         approve_by = case when hours is null then null else now() + make_interval(hours => hours) end, updated_at = now()
   where id = r.id returning * into r;
  perform public.log_event(r.id, 'nominated', jsonb_build_object('provider', p_provider_id));
  return r;
end;
$$;

create or replace function public.client_decide_nominee(p_request_id uuid, p_approve boolean, p_reason text default null)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  perform public.require_owner(p_request_id);
  r := public.lock_request(p_request_id, array['nominated']::public.request_status[]);
  if p_approve then
    update public.requests set status = 'approved', updated_at = now() where id = r.id returning * into r;
    insert into public.billing (request_id) values (r.id) on conflict do nothing;
    perform public.log_event(r.id, 'approved');
  else
    if coalesce(trim(p_reason), '') = '' then raise exception 'Give a reason so Navium can nominate a better match.' using errcode = '22023'; end if;
    update public.offers set rejected_by_client = true, rejection_reason = trim(p_reason)
     where request_id = r.id and provider_id = r.nominee_id;
    update public.requests set status = 'offered', nominee_id = null, approve_by = null, updated_at = now()
     where id = r.id returning * into r;
    perform public.log_event(r.id, 'nominee_rejected', jsonb_build_object('reason', trim(p_reason)));
  end if;
  return r;
end;
$$;

-- ---------------------------------------------------------------------------
-- Restricted views
-- ---------------------------------------------------------------------------

-- What the client sees about the nominee: credentials before approval, contact details after.
create or replace function public.client_nominee(p_request_id uuid)
returns table (
  provider_id uuid, full_name text, kind text, experience text,
  documents jsonb, avg_rating numeric, rating_count bigint,
  email text, phone text, whatsapp text
)
language plpgsql stable security definer set search_path = public as $$
declare r public.requests; show_contact boolean;
begin
  select * into r from public.requests where id = p_request_id;
  if r.id is null or (r.client_id <> auth.uid() and not public.is_admin()) then
    raise exception 'Request not found.' using errcode = '42501';
  end if;
  if r.nominee_id is null then return; end if;
  show_contact := r.status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed');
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
     where pv.id = r.nominee_id;
end;
$$;

-- A provider's offers and jobs. Vessel, IMO, remarks and client details appear only once the
-- client has approved this provider (Spec C / D). The client quote is never included.
create or replace function public.provider_jobs()
returns table (
  offer_id uuid, request_id uuid, ref text, service text, port_code char(5), port_name text, port_country text,
  eta_local timestamp, etd_local timestamp, currency public.currency_code, amount numeric,
  reply public.offer_reply, reply_by timestamptz, reply_window_closed boolean,
  request_status public.request_status, my_status text,
  vessel_name text, imo text, remarks text, client_name text, client_company text, client_email text, client_phone text, client_whatsapp text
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
             when rq.nominee_id = o.provider_id and rq.status = 'nominated' then 'nominated'
             when rq.nominee_id = o.provider_id and rq.status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed') then 'confirmed'
             when rq.nominee_id is not null and rq.nominee_id <> o.provider_id and rq.status not in ('offered', 'nominated') then 'not_selected'
             when o.reply = 'declined' then 'declined'
             when o.reply = 'accepted' then 'accepted'
             when o.reply_by is not null and now() > o.reply_by then 'expired'
             else 'awaiting'
           end,
           c.vessel_name, c.imo, c.remarks, c.full_name, c.company, c.email, c.phone, c.whatsapp
      from public.offers o
      join public.requests rq on rq.id = o.request_id
      join public.service_types st on st.id = rq.service_type_id
      join public.ports pt on pt.code = rq.port_code
      left join lateral (
        select rq.vessel_name, rq.imo::text as imo, rq.remarks, cp.full_name, co.name as company, cu.email::text as email, cp.phone, cp.whatsapp
          from public.profiles cp
          left join public.companies co on co.id = cp.company_id
          join auth.users cu on cu.id = cp.id
         where cp.id = rq.client_id
           and rq.nominee_id = o.provider_id
           and rq.status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed')
      ) c on true
     where o.provider_id = auth.uid()
     order by o.created_at desc;
end;
$$;

-- Admin view of offers on a request, with provider names.
create or replace function public.admin_request_offers(p_request_id uuid)
returns table (offer_id uuid, provider_id uuid, full_name text, currency public.currency_code, amount numeric,
               reply public.offer_reply, reply_by timestamptz, replied_at timestamptz, rejected_by_client boolean, rejection_reason text,
               avg_rating numeric)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return query
    select o.id, o.provider_id, pf.full_name, o.currency, o.amount, o.reply, o.reply_by, o.replied_at, o.rejected_by_client, o.rejection_reason,
           (select round(avg(score)::numeric, 1) from public.ratings rt where rt.provider_id = o.provider_id)
      from public.offers o join public.profiles pf on pf.id = o.provider_id
     where o.request_id = p_request_id
     order by (o.reply = 'accepted') desc, o.replied_at nulls last, pf.full_name;
end;
$$;

-- Latest rate-card figure for pre-filling a quote or an offer (admin only via rate_card policy).
create or replace function public.current_rate(p_service_type_id uuid, p_currency public.currency_code)
returns table (client_price numeric, provider_rate numeric, valid_from date)
language sql stable security invoker set search_path = public as $$
  select client_price, provider_rate, valid_from from public.rate_card
   where service_type_id = p_service_type_id and currency = p_currency
   order by valid_from desc limit 1;
$$;

grant execute on function
  public.admin_send_quote(uuid, public.currency_code, numeric),
  public.client_decide_quote(uuid, boolean),
  public.admin_close_request(uuid, text),
  public.match_providers(uuid),
  public.admin_offer_job(uuid, uuid[], public.currency_code, numeric),
  public.provider_reply_offer(uuid, boolean),
  public.admin_nominate(uuid, uuid),
  public.client_decide_nominee(uuid, boolean, text),
  public.client_nominee(uuid),
  public.provider_jobs(),
  public.admin_request_offers(uuid),
  public.current_rate(uuid, public.currency_code),
  public.distance_nm(double precision, double precision, double precision, double precision),
  public.nearby_radius_nm()
to authenticated;

-- Clients see only the steps that concern them. Offers and provider replies are Navium's internal
-- routing, and their entries name providers, so they stay admin-only (client sees no provider before nomination).
drop policy if exists request_events_read on public.request_events;
create policy request_events_read on public.request_events for select to authenticated
  using (public.is_admin() or (
    kind in ('submitted', 'cancelled', 'quoted', 'quote_accepted', 'quote_declined', 'closed', 'nominated', 'approved', 'nominee_rejected')
    and exists (select 1 from public.requests r where r.id = request_id and r.client_id = auth.uid())));

-- Internal helpers are used only inside the functions above, never called from the app.
revoke execute on function public.log_event(uuid, text, jsonb), public.require_admin(), public.require_owner(uuid),
  public.lock_request(uuid, public.request_status[]) from public, anon, authenticated;
