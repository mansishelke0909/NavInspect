-- Migration 13: providers near a request's port who were left out of matching, and why
-- (requested by the user, 30 Oct 2026). Needs migrations 1-4 (and 9 for deleted profiles).
--
-- When "Ask providers for their fee" lists no one, admin could not tell why a provider who
-- covers the port was missing. Matching (match_providers) needs all of: vetting approved,
-- the request's service ticked, and the port of call or a major port within 1,000 nm covered.
-- This function lists the providers who cover the port of call or any port within 1,000 nm
-- but fail one of those, with the facts admin needs to fix it. Read-only; admin only.

create or replace function public.admin_unmatched_providers(p_request_id uuid)
returns table (
  provider_id uuid, full_name text, vetting_status public.vetting_status, offers_service boolean,
  port_code char(5), port_name text, port_major boolean, distance_nm integer, exact boolean
)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return query
  with r as (
    select rq.port_code, rq.service_type_id, pt.lat, pt.lon
      from public.requests rq
      join public.ports pt on pt.code = rq.port_code
     where rq.id = p_request_id
  ),
  cand as (
    select pp.provider_id as pid, q.code, q.name, q.is_major,
           case when q.code = r.port_code then 0
                else round(public.distance_nm(r.lat, r.lon, q.lat, q.lon))::integer end as dist,
           q.code = r.port_code as at_port
      from r
      join public.provider_ports pp on true
      join public.ports q on q.code = pp.port_code
     where q.code = r.port_code
        or (q.lat is not null and r.lat is not null
            and public.distance_nm(r.lat, r.lon, q.lat, q.lon) <= public.nearby_radius_nm())
  ),
  -- Each provider's best port: the port of call, then the nearest major port, then the nearest other port.
  best as (
    select distinct on (pid) pid, code, name, is_major, dist, at_port
      from cand
     order by pid, (at_port or is_major) desc, dist
  )
  select b.pid, pf.full_name, pv.vetting_status,
         exists (select 1 from public.provider_services ps, r
                  where ps.provider_id = b.pid and ps.service_type_id = r.service_type_id),
         b.code, b.name, b.is_major, b.dist, b.at_port
    from best b
    join public.providers pv on pv.id = b.pid
    join public.profiles pf on pf.id = b.pid and pf.deleted_at is null
   where not (pv.vetting_status = 'approved'
              and (b.at_port or b.is_major)
              and exists (select 1 from public.provider_services ps, r
                           where ps.provider_id = b.pid and ps.service_type_id = r.service_type_id))
   order by b.dist, pf.full_name;
end;
$$;

revoke execute on function public.admin_unmatched_providers(uuid) from public, anon;
grant execute on function public.admin_unmatched_providers(uuid) to authenticated;
