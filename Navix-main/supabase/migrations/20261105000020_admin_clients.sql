-- Navix: Navium admin sees the registered clients and can delete one. Run once after migrations 1 to 9 and 15.
--
-- admin_list_clients: every client account that is not deleted, with sign-in email, contact details,
-- company, when they registered and last signed in, and how many requests they have (open and in total).
--
-- admin_delete_client: the same clean-up as a client deleting their own account (migration 9).
-- The sign-in, contact details, notices and push tokens are erased; requests, quotes, reports, ratings
-- and invoice status stay in Navium's records under "Deleted user".
--   * Requests not yet approved (submitted to nominated) are closed first, with the reason
--     "Client account deleted", so providers asked for a fee are told the job is withdrawn.
--   * Refused while a provider is booked on one of the client's requests (approved to report released):
--     complete the job, or move the request to the bin, first.
--   * Written to audit_log as client_deleted.

create or replace function public.admin_list_clients()
returns table (
  id uuid, full_name text, email text, phone text, whatsapp text, company text,
  registered_at timestamptz, last_sign_in_at timestamptz, email_confirmed boolean,
  request_count bigint, open_count bigint, last_request_at timestamptz
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  perform public.require_admin();
  return query
    select pf.id, pf.full_name, u.email::text, pf.phone, pf.whatsapp, co.name,
           pf.created_at, u.last_sign_in_at, u.email_confirmed_at is not null,
           (select count(*) from public.requests rq where rq.client_id = pf.id and rq.deleted_at is null),
           (select count(*) from public.requests rq where rq.client_id = pf.id and rq.deleted_at is null
                and rq.status not in ('completed', 'cancelled', 'closed')),
           (select max(rq.created_at) from public.requests rq where rq.client_id = pf.id and rq.deleted_at is null)
      from public.profiles pf
      join auth.users u on u.id = pf.id
      left join public.companies co on co.id = pf.company_id
     where pf.role = 'client' and pf.deleted_at is null
     order by pf.created_at desc;
end;
$$;

create or replace function public.admin_delete_client(p_client_id uuid) returns text[]
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  who record;
  busy_refs text[];
  closed_refs text[] := '{}';
  r record;
begin
  perform public.require_admin();
  select pf.full_name, u.email::text as email into who
    from public.profiles pf join auth.users u on u.id = pf.id
   where pf.id = p_client_id and pf.role = 'client' and pf.deleted_at is null;
  if not found then raise exception 'Client not found.' using errcode = 'P0002'; end if;

  select coalesce(array_agg(rq.ref::text order by rq.ref), '{}') into busy_refs
    from public.requests rq
   where rq.client_id = p_client_id and rq.deleted_at is null
     and rq.status in ('approved', 'attending', 'report_under_review', 'report_released');
  if cardinality(busy_refs) > 0 then
    raise exception 'A provider is booked on this client''s %. Complete the job, or move the request to the bin, first.',
      array_to_string(busy_refs, ', ') using errcode = 'P0001';
  end if;

  -- Requests not yet approved are closed, so providers asked for a fee hear that the job is withdrawn.
  for r in select rq.id, rq.ref from public.requests rq
            where rq.client_id = p_client_id and rq.deleted_at is null
              and rq.status in ('submitted', 'offered', 'quoted', 'quote_declined', 'quote_accepted', 'nominated')
            order by rq.ref for update loop
    update public.requests set status = 'closed', nominee_id = null, approve_by = null, updated_at = now() where id = r.id;
    perform public.log_event(r.id, 'closed', jsonb_build_object('reason', 'Client account deleted'));
    closed_refs := closed_refs || r.ref::text;
  end loop;

  insert into public.audit_log (actor_id, action, target_id, detail)
  values (auth.uid(), 'client_deleted', p_client_id,
          jsonb_build_object('name', who.full_name, 'email', who.email, 'closed', to_jsonb(closed_refs)));

  delete from auth.users where id = p_client_id;   -- on_auth_user_deleted removes or anonymises the profile
  return closed_refs;
end;
$$;

revoke execute on function public.admin_list_clients(), public.admin_delete_client(uuid) from public, anon;
grant execute on function public.admin_list_clients(), public.admin_delete_client(uuid) to authenticated;
