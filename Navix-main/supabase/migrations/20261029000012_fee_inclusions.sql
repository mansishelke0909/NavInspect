-- Migration 12: what a provider's fee includes and excludes (requested by the user, 29 Oct 2026).
-- Needs migrations 1-8.
--
-- With their fee, a surveyor or service provider can now say what it covers (airfare, taxi, visa ...)
-- and what it does not (launch / boat fees, port charges ...), and add notes in their own words.
-- Admin sees these beside each fee when comparing replies. The client never sees them, as with the fee.
-- Admin's quote to the client can carry its own included / not included items and notes, which the client sees.

alter table public.offers
  add column fee_includes text[] not null default '{}',
  add column fee_excludes text[] not null default '{}',
  add column fee_notes text,
  add constraint offers_fee_notes_length check (fee_notes is null or char_length(fee_notes) <= 2000);

alter table public.quotes
  add column includes text[] not null default '{}',
  add column excludes text[] not null default '{}',
  add column notes text,
  add constraint quotes_notes_length check (notes is null or char_length(notes) <= 2000);

-- Trims each item, drops blanks and repeats (ignoring capital letters), keeps the order given.
create or replace function public.clean_fee_items(p_items text[])
returns text[] language sql immutable set search_path = public as $$
  select coalesce(array_agg(x.item order by x.pos), '{}')
    from (select distinct on (lower(regexp_replace(trim(i), '\s+', ' ', 'g')))
                 regexp_replace(trim(i), '\s+', ' ', 'g') as item, pos
            from unnest(coalesce(p_items, '{}')) with ordinality as t(i, pos)
           where trim(coalesce(i, '')) <> ''
           order by lower(regexp_replace(trim(i), '\s+', ' ', 'g')), pos) x
$$;

-- Checks a list of included and excluded items and notes; raises the error the user sees.
create or replace function public.check_fee_terms(p_includes text[], p_excludes text[], p_notes text)
returns void language plpgsql immutable set search_path = public as $$
begin
  if cardinality(p_includes) > 30 or cardinality(p_excludes) > 30 then raise exception 'List at most 30 items as included and 30 as excluded.' using errcode = '22023'; end if;
  if exists (select 1 from unnest(p_includes || p_excludes) i where char_length(i) > 80) then
    raise exception 'Keep each included or excluded item under 80 characters; use the notes for more detail.' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_includes) a join unnest(p_excludes) b on lower(a) = lower(b)) then
    raise exception 'An item cannot be both included and excluded.' using errcode = '22023';
  end if;
  if char_length(p_notes) > 2000 then raise exception 'Keep the notes under 2,000 characters.' using errcode = '22023'; end if;
end;
$$;

-- The reply gains the inclusions, exclusions and notes. Calls without them work as before.
drop function public.provider_reply_offer(uuid, boolean, public.currency_code, numeric);

create or replace function public.provider_reply_offer(p_offer_id uuid, p_accept boolean,
                                                       p_currency public.currency_code default null, p_amount numeric default null,
                                                       p_includes text[] default null, p_excludes text[] default null,
                                                       p_fee_notes text default null)
returns public.offers language plpgsql security definer set search_path = public as $$
declare o public.offers; r public.requests; inc text[]; exc text[]; notes text;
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
    inc := public.clean_fee_items(p_includes);
    exc := public.clean_fee_items(p_excludes);
    notes := nullif(trim(coalesce(p_fee_notes, '')), '');
    perform public.check_fee_terms(inc, exc, notes);
    update public.offers
       set reply = 'accepted', replied_at = now(),
           currency = coalesce(p_currency, currency), amount = coalesce(round(p_amount, 2), amount),
           fee_includes = inc, fee_excludes = exc, fee_notes = notes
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

-- The provider's own list shows what they sent. Same as migration 8 plus the three new columns.
drop function public.provider_jobs();
create or replace function public.provider_jobs()
returns table (
  offer_id uuid, request_id uuid, ref text, service text, port_code char(5), port_name text, port_country text,
  eta_local timestamp, etd_local timestamp, currency public.currency_code, amount numeric,
  fee_includes text[], fee_excludes text[], fee_notes text,
  reply public.offer_reply, reply_by timestamptz, reply_window_closed boolean,
  request_status public.request_status, my_status text,
  vessel_name text, imo text, remarks text, agent text, client_name text, client_company text, client_email text, client_phone text, client_whatsapp text
)
language plpgsql stable security definer set search_path = public as $$
begin
  if public.my_role() <> 'provider' then raise exception 'Only providers have job offers.' using errcode = '42501'; end if;
  return query
    select o.id, rq.id, rq.ref, st.name, rq.port_code, pt.name, pt.country, rq.eta_local, rq.etd_local, o.currency, o.amount,
           o.fee_includes, o.fee_excludes, o.fee_notes,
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

-- Admin's comparison of fees shows what each one covers.
drop function public.admin_request_offers(uuid);
create or replace function public.admin_request_offers(p_request_id uuid)
returns table (offer_id uuid, provider_id uuid, full_name text, currency public.currency_code, amount numeric,
               fee_includes text[], fee_excludes text[], fee_notes text,
               reply public.offer_reply, reply_by timestamptz, replied_at timestamptz, rejected_by_client boolean, rejection_reason text,
               avg_rating numeric, nominated_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return query
    select o.id, o.provider_id, pf.full_name, o.currency, o.amount, o.fee_includes, o.fee_excludes, o.fee_notes,
           o.reply, o.reply_by, o.replied_at, o.rejected_by_client, o.rejection_reason,
           (select round(avg(score)::numeric, 1) from public.ratings rt where rt.provider_id = o.provider_id),
           o.nominated_at
      from public.offers o join public.profiles pf on pf.id = o.provider_id
     where o.request_id = p_request_id
     order by (o.reply = 'accepted') desc, o.amount nulls last, o.replied_at nulls last, pf.full_name;
end;
$$;

-- Admin's quote gains included / not included items and notes for the client. Same as migration 8 otherwise.
drop function public.admin_send_quote(uuid, public.currency_code, numeric);
create or replace function public.admin_send_quote(p_request_id uuid, p_currency public.currency_code, p_amount numeric,
                                                   p_includes text[] default null, p_excludes text[] default null, p_notes text default null)
returns public.quotes language plpgsql security definer set search_path = public as $$
declare r public.requests; q public.quotes; inc text[]; exc text[]; notes text;
begin
  perform public.require_admin();
  if p_amount is null or p_amount <= 0 then raise exception 'Enter a quote amount above zero.' using errcode = '22023'; end if;
  inc := public.clean_fee_items(p_includes);
  exc := public.clean_fee_items(p_excludes);
  notes := nullif(trim(coalesce(p_notes, '')), '');
  perform public.check_fee_terms(inc, exc, notes);
  r := public.lock_request(p_request_id, array['submitted', 'offered', 'quote_declined']::public.request_status[]);
  if exists (select 1 from public.quotes where request_id = r.id and decision = 'accepted') then
    raise exception 'The client has already accepted a quote for this request.' using errcode = '22023';
  end if;
  insert into public.quotes (request_id, currency, amount, includes, excludes, notes)
    values (r.id, p_currency, round(p_amount, 2), inc, exc, notes) returning * into q;
  update public.requests set status = 'quoted', updated_at = now() where id = r.id;
  perform public.log_event(r.id, 'quoted', jsonb_build_object('currency', q.currency, 'amount', q.amount));
  return q;
end;
$$;

grant execute on function
  public.admin_send_quote(uuid, public.currency_code, numeric, text[], text[], text),
  public.provider_reply_offer(uuid, boolean, public.currency_code, numeric, text[], text[], text),
  public.provider_jobs(),
  public.admin_request_offers(uuid)
to authenticated;

revoke execute on function public.clean_fee_items(text[]), public.check_fee_terms(text[], text[], text) from public, anon, authenticated;
