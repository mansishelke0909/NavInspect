-- Migration 11: one name per document type.
-- Needs migrations 1-4 (independent of 5-10).
--
-- Each service's required-document list is typed by hand, so the same document could be
-- written "CV" on one service and "1. CV" on another. Matching compared the whole text,
-- so a provider saw both as separate document types and one upload did not cover both.
-- From here on, document names are matched ignoring capital letters, extra spaces and
-- list numbering in front ("1. ", "2) ", "(3) "). The app applies the same rule
-- (cleanDocName in app/src/lib/checks.ts) and strips the numbering when admin saves a list.

create or replace function public.doc_name(t text)
returns text language sql immutable set search_path = public as $$
  select regexp_replace(regexp_replace(trim(t), '\s+', ' ', 'g'), '^\(?\d{1,2}[.)]\)?\s+', '')
$$;

create or replace function public.doc_key(t text)
returns text language sql immutable set search_path = public as $$
  select lower(public.doc_name(t))
$$;

-- Tidy the lists already saved: numbering removed, repeats dropped (first spelling kept, order kept).
with cleaned as (
  select st.id,
         coalesce((select array_agg(x.name order by x.pos)
                     from (select distinct on (public.doc_key(d.name)) public.doc_name(d.name) as name, d.pos
                             from unnest(st.required_documents) with ordinality as d(name, pos)
                            where public.doc_name(d.name) <> ''
                            order by public.doc_key(d.name), d.pos) x), '{}') as docs
    from public.service_types st
)
update public.service_types st
   set required_documents = c.docs
  from cleaned c
 where c.id = st.id and st.required_documents is distinct from c.docs;

-- Uploaded documents keep their file; only the numbering is taken off the type.
update public.provider_documents
   set doc_type = public.doc_name(doc_type)
 where doc_type <> public.doc_name(doc_type) and public.doc_name(doc_type) <> '';

-- Matching (as in migration 4) with the same name rule for required documents.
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
         array(select distinct on (public.doc_key(req)) public.doc_name(req) from r, unnest(r.required_documents) req
                where public.doc_name(req) <> ''
                  and not exists (select 1 from public.provider_documents d
                                   where d.provider_id = b.pid
                                     and public.doc_key(d.doc_type) = public.doc_key(req)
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

revoke execute on function public.doc_name(text) from public, anon, authenticated;
revoke execute on function public.doc_key(text) from public, anon, authenticated;
