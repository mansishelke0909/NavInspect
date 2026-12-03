-- Port agent on a request (requested by the user, 23 Oct 2026).
-- The client may give the vessel's agent at the port of call when posting a request. Optional, free text
-- (name and contact). Navium admin and the client see it on the request; the provider sees it only once the
-- client has approved them, together with the vessel and client details.

alter table public.requests add column agent text;

drop function public.post_request(text, text, uuid, text, timestamp, timestamp, text);

create or replace function public.post_request(
  p_vessel_name text,
  p_imo text,
  p_service_type_id uuid,
  p_port_code text,
  p_eta_local timestamp,
  p_etd_local timestamp,
  p_remarks text default null,
  p_agent text default null
) returns public.requests
language plpgsql security definer set search_path = public as $$
declare
  me public.profiles;
  r public.requests;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null or me.role <> 'client' then
    raise exception 'Only clients can post requests.' using errcode = '42501';
  end if;
  if coalesce(trim(p_vessel_name), '') = '' then
    raise exception 'Enter the vessel name.' using errcode = '22023';
  end if;
  if p_imo !~ '^[0-9]{7}$' then
    raise exception 'IMO number must be exactly 7 digits.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.service_types where id = p_service_type_id and active) then
    raise exception 'Choose an inspection or service from the list.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.ports where code = upper(p_port_code)) then
    raise exception 'Choose the port of call from the list.' using errcode = '22023';
  end if;
  if p_eta_local <= public.port_local_now(upper(p_port_code)) then
    raise exception 'ETA must be in the future.' using errcode = '22023';
  end if;
  if p_etd_local <= p_eta_local then
    raise exception 'ETD must be after the ETA.' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_agent, ''))) > 500 then
    raise exception 'Keep the agent details under 500 characters.' using errcode = '22023';
  end if;

  insert into public.requests (client_id, company_id, vessel_name, imo, service_type_id, port_code, eta_local, etd_local, remarks, agent)
  values (me.id, me.company_id, trim(p_vessel_name), p_imo, p_service_type_id, upper(p_port_code), p_eta_local, p_etd_local, nullif(trim(p_remarks), ''), nullif(trim(p_agent), ''))
  returning * into r;

  insert into public.request_events (request_id, actor_id, kind, detail)
  values (r.id, me.id, 'submitted', jsonb_build_object('port', r.port_code));
  return r;
end;
$$;

-- provider_jobs gains the agent column, so it is dropped and created again (a return type cannot be changed in place).
drop function public.provider_jobs();

-- A provider's offers and jobs. Vessel, IMO, remarks, agent and client details appear only once the
-- client has approved this provider. The client quote is never included.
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
             when rq.nominee_id = o.provider_id and rq.status = 'nominated' then 'nominated'
             when rq.nominee_id = o.provider_id and rq.status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed') then 'confirmed'
             when rq.nominee_id is not null and rq.nominee_id <> o.provider_id and rq.status not in ('offered', 'nominated') then 'not_selected'
             when o.reply = 'declined' then 'declined'
             when o.reply = 'accepted' then 'accepted'
             when o.reply_by is not null and now() > o.reply_by then 'expired'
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
     where o.provider_id = auth.uid()
     order by o.created_at desc;
end;
$$;

grant execute on function
  public.post_request(text, text, uuid, text, timestamp, timestamp, text, text),
  public.provider_jobs()
to authenticated;
