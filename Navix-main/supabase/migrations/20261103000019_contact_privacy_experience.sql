-- Navix migration 19: the client's contact details are hidden from providers too, and clients see only the
-- experience text Navium has checked. Needs 1–8, 12, 15 and 18. Run once.
--
-- * provider_jobs no longer returns the client's email, phone or WhatsApp (the columns stay, always empty, so
--   older app builds keep working). The approved provider still sees the vessel, IMO, remarks, port agent and the
--   client's name and company. The "job confirmed" message no longer says client contact details are in the job.
-- * A provider writes their experience in free text, which could hold an email address or phone number.
--   Clients now see providers.client_experience instead: the text admin checked and saved (admin can copy the
--   provider's text and remove any contact details). Until admin saves one, the client sees no experience text.

-- ---------------------------------------------------------------------------
-- 1. Providers: no client contact details
-- ---------------------------------------------------------------------------
create or replace function public.provider_jobs()
returns table (
  offer_id uuid, request_id uuid, ref text, service text, port_code char(5), port_name text, port_country text,
  eta_local timestamp, etd_local timestamp, currency public.currency_code, amount numeric,
  fee_includes text[], fee_excludes text[], fee_notes text,
  reply public.offer_reply, reply_by timestamptz, reply_window_closed boolean,
  request_status public.request_status, my_status text,
  vessel_name text, imo text, remarks text, agent text, client_name text, client_company text, client_email text, client_phone text, client_whatsapp text
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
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
           c.vessel_name, c.imo, c.remarks, c.agent, c.full_name, c.company, null::text, null::text, null::text
      from public.offers o
      join public.requests rq on rq.id = o.request_id
      join public.service_types st on st.id = rq.service_type_id
      join public.ports pt on pt.code = rq.port_code
      left join lateral (
        select rq.vessel_name, rq.imo::text as imo, rq.remarks, rq.agent, cp.full_name, co.name as company
          from public.profiles cp
          left join public.companies co on co.id = cp.company_id
         where cp.id = rq.client_id
           and rq.nominee_id = o.provider_id
           and rq.status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed')
      ) c on true
     where o.provider_id = auth.uid() and rq.deleted_at is null
     order by o.created_at desc;
end;
$$;

-- The confirmation message to the approved provider, in whichever version of the notification trigger is live.
do $do$
declare def text;
begin
  def := pg_get_functiondef('public.request_events_notify()'::regprocedure);
  if position(' Client contact details are in the job.' in def) > 0 then
    execute replace(def, ' Client contact details are in the job.', ' Navium will contact you about the attendance.');
  end if;
end;
$do$;

-- ---------------------------------------------------------------------------
-- 2. Experience text checked by Navium
-- ---------------------------------------------------------------------------
alter table public.providers
  add column if not exists client_experience text;
alter table public.providers
  add constraint providers_client_experience_length check (length(client_experience) <= 4000);

create or replace function public.admin_set_client_experience(p_provider_id uuid, p_text text)
returns public.providers
language plpgsql security definer set search_path = public, pg_temp as $$
declare p public.providers; t text := nullif(trim(coalesce(p_text, '')), '');
begin
  if not public.is_admin() then
    raise exception 'Only admin can edit what clients see.' using errcode = '42501';
  end if;
  if length(t) > 4000 then
    raise exception 'Keep the experience to 4,000 characters.' using errcode = '22023';
  end if;
  update public.providers set client_experience = t where id = p_provider_id returning * into p;
  if p.id is null then
    raise exception 'Provider not found.' using errcode = '22023';
  end if;
  insert into public.audit_log (actor_id, action, target_id, detail)
  values (auth.uid(), 'client_experience_set', p.id, jsonb_build_object('length', coalesce(length(t), 0)));
  return p;
end;
$$;

-- When a provider's account is deleted (migration 9 keeps a "Deleted user" profile when jobs refer to it),
-- the checked text goes with the rest of their details.
create or replace function public.forget_client_experience() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.deleted_at is not null and old.deleted_at is null then
    update public.providers set client_experience = null where id = new.id;
  end if;
  return new;
end;
$$;
create trigger profiles_forget_client_experience after update of deleted_at on public.profiles
  for each row execute function public.forget_client_experience();

-- Same as migration 18, with the checked experience text in place of the provider's own.
create or replace function public.client_nominee(p_request_id uuid)
returns table (
  provider_id uuid, full_name text, kind text, experience text,
  documents jsonb, avg_rating numeric, rating_count bigint,
  email text, phone text, whatsapp text
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r public.requests; ids uuid[];
begin
  select * into r from public.requests where id = p_request_id;
  if r.id is null or not ((r.client_id = auth.uid() and r.deleted_at is null) or public.is_admin()) then
    raise exception 'Request not found.' using errcode = '42501';
  end if;
  ids := case when r.status = 'nominated' then array(select public.current_nominees(r.id))
              when r.nominee_id is not null
                   and r.status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed')
                then array[r.nominee_id]
              else '{}'::uuid[] end;
  return query
    select pv.id, pf.full_name, pv.kind, pv.client_experience,
           coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'type', d.doc_type, 'expires_on', d.expires_on,
                                                         'path', d.client_path)
                                      order by d.doc_type)
                       from public.provider_documents d where d.provider_id = pv.id), '[]'::jsonb),
           (select round(avg(score)::numeric, 1) from public.ratings rt where rt.provider_id = pv.id),
           (select count(*) from public.ratings rt where rt.provider_id = pv.id),
           null::text, null::text, null::text
      from public.providers pv
      join public.profiles pf on pf.id = pv.id
     where pv.id = any (ids)
     order by pf.full_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. Rights (migration 15: nothing for anon; signed-in users only where the function checks the caller)
-- ---------------------------------------------------------------------------
revoke execute on function public.forget_client_experience() from public, anon, authenticated;
revoke execute on function public.admin_set_client_experience(uuid, text) from public, anon;
grant execute on function public.admin_set_client_experience(uuid, text) to authenticated;
revoke execute on function public.provider_jobs() from public, anon;
grant execute on function public.provider_jobs() to authenticated;
revoke execute on function public.client_nominee(uuid) from public, anon;
grant execute on function public.client_nominee(uuid) to authenticated;
