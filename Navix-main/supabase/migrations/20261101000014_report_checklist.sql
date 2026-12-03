-- Migration 14: report checklist per service (requested by the user, 1 Nov 2026). Needs migrations 1-5 and 11.
--
-- Admin keeps a short checklist on each service type (for example "Photos of the cargo holds",
-- "Draft survey figures"). When releasing a report, admin ticks the items checked; the ticked items
-- are stored on the report and the client sees them as "Checked by Navium". Free and rule-based.
--
-- Changes:
--   service_types.report_checklist  text[]   edited by admin through the existing update policy
--   reports.checked_items           text[]   items admin ticked at release, in checklist order
--   admin_release_report            gains an optional 4th parameter p_checked (replaces the 3-parameter version)
--   client_reports                  also returns checked_items

alter table public.service_types add column if not exists report_checklist text[] not null default '{}';
alter table public.reports add column if not exists checked_items text[] not null default '{}';

-- Keep each checklist tidy whatever writes it: spaces and list numbering dropped, blanks and repeats removed.
-- Security definer because doc_name/doc_key are not granted to app users; it only reads the new row.
create or replace function public.tidy_report_checklist() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.report_checklist := coalesce((
    select array_agg(x.name order by x.pos)
      from (select distinct on (public.doc_key(t)) public.doc_name(t) as name, pos
              from unnest(new.report_checklist) with ordinality as u(t, pos)
             where coalesce(public.doc_name(t), '') <> ''
             order by public.doc_key(t), pos) x
  ), '{}');
  return new;
end;
$$;

create trigger service_types_tidy_checklist before insert or update of report_checklist on public.service_types
  for each row execute function public.tidy_report_checklist();

-- Release, now with the checklist items admin ticked. Each ticked item must be on the service's
-- checklist (matched ignoring capitals, spaces and numbering); it is stored in the checklist's spelling.
drop function if exists public.admin_release_report(uuid, text, text);
create function public.admin_release_report(p_report_id uuid, p_revised_path text default null, p_note text default null,
                                            p_checked text[] default null)
returns public.reports language plpgsql security definer set search_path = public as $$
declare rep public.reports; r public.requests; list text[]; ticked text[]; stray text;
begin
  perform public.require_admin();
  rep := public.lock_report(p_report_id);
  r := public.lock_request(rep.request_id, array['report_under_review']::public.request_status[]);
  if p_revised_path is not null and p_revised_path not like r.id::text || '/navium/%' then
    raise exception 'Upload the revised report for this request first.' using errcode = '22023';
  end if;

  select st.report_checklist into list from public.service_types st where st.id = r.service_type_id;
  select t into stray
    from unnest(coalesce(p_checked, '{}')) t
   where coalesce(public.doc_name(t), '') <> ''
     and public.doc_key(t) not in (select public.doc_key(l) from unnest(coalesce(list, '{}')) l)
   limit 1;
  if stray is not null then
    raise exception '"%" is not on the report checklist for this service.', public.doc_name(stray) using errcode = '22023';
  end if;
  select coalesce(array_agg(l order by pos), '{}') into ticked
    from unnest(coalesce(list, '{}')) with ordinality as u(l, pos)
   where public.doc_key(l) in (select public.doc_key(t) from unnest(coalesce(p_checked, '{}')) t);

  update public.reports
     set status = 'released', released_file_path = p_revised_path, release_note = nullif(trim(p_note), ''),
         checked_items = ticked, reviewed_at = now(), reviewed_by = auth.uid()
   where id = rep.id returning * into rep;
  update public.requests set status = 'report_released', review_by = null, updated_at = now() where id = r.id;
  perform public.log_event(r.id, 'report_released');
  return rep;
end;
$$;

-- The released report, as the client sees it, with the items Navium checked.
drop function if exists public.client_reports(uuid);
create function public.client_reports(p_request_id uuid)
returns table (report_id uuid, file_path text, released_at timestamptz, release_note text, checked_items text[])
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_owner(p_request_id);
  return query
    select rp.id, coalesce(rp.released_file_path, rp.file_path), rp.reviewed_at, rp.release_note, rp.checked_items
      from public.reports rp
     where rp.request_id = p_request_id and rp.status = 'released'
     order by rp.reviewed_at desc;
end;
$$;

revoke execute on function public.admin_release_report(uuid, text, text, text[]) from public, anon;
revoke execute on function public.client_reports(uuid) from public, anon;
grant execute on function public.admin_release_report(uuid, text, text, text[]) to authenticated;
grant execute on function public.client_reports(uuid) to authenticated;
revoke execute on function public.tidy_report_checklist() from public, anon, authenticated;
