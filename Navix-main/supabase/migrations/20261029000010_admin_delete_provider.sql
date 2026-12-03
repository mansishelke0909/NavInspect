-- Navix: Navium admin deletes a provider from the system. Run once after migrations 1 to 9.
--
-- Same clean-up as a provider deleting their own account (migration 9): sign-in, contact details,
-- documents, services, ports, notices and push tokens are erased; job records stay under "Deleted user".
-- Fee requests the provider has not been chosen for are marked declined, so they leave the enquiry.
-- Refused while the provider is put forward as a nominee or is doing a job: nominate someone else
-- or close the request first.

-- Shared by delete_my_account and admin_delete_provider. Returns the document file paths for the
-- app to remove through the Storage API.
create or replace function public.erase_provider_data(p_user uuid) returns text[]
language plpgsql security definer set search_path = public as $$
declare paths text[];
begin
  select coalesce(array_agg(file_path), '{}') into paths from public.provider_documents where provider_id = p_user;
  delete from public.provider_documents where provider_id = p_user;
  delete from public.provider_services where provider_id = p_user;
  delete from public.provider_ports where provider_id = p_user;
  update public.providers
     set kind = null, experience = null, vetting_status = 'rejected', vetting_reason = 'Account deleted', vetted_at = null
   where id = p_user;
  return paths;
end;
$$;

create or replace function public.delete_my_account() returns text[]
language plpgsql security definer set search_path = public as $$
declare
  me uuid := auth.uid();
  open_refs text[];
  paths text[];
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if public.my_role() = 'admin' then
    raise exception 'An admin account cannot be deleted from the app. Ask another admin to change your role first.' using errcode = '42501';
  end if;
  open_refs := public.account_open_jobs(me);
  if cardinality(open_refs) > 0 then
    raise exception 'Your account still has jobs in progress (%). Cancel them, or wait until they are completed, then try again. For a fee you have sent, contact Navium.',
      array_to_string(open_refs, ', ') using errcode = 'P0001';
  end if;
  paths := public.erase_provider_data(me);
  delete from auth.users where id = me;   -- on_auth_user_deleted then removes or anonymises the profile
  return paths;
end;
$$;

create or replace function public.admin_delete_provider(p_provider_id uuid) returns text[]
language plpgsql security definer set search_path = public as $$
declare
  busy_refs text[];
  paths text[];
begin
  perform public.require_admin();
  if not exists (select 1 from public.profiles where id = p_provider_id and role = 'provider' and deleted_at is null) then
    raise exception 'Provider not found.' using errcode = 'P0002';
  end if;

  select coalesce(array_agg(distinct rq.ref order by rq.ref), '{}') into busy_refs
    from public.offers o
    join public.requests rq on rq.id = o.request_id
   where o.provider_id = p_provider_id and rq.deleted_at is null
     and ((rq.nominee_id = p_provider_id and rq.status in ('approved', 'attending', 'report_under_review', 'report_released'))
          or (rq.status = 'nominated' and o.nominated_at is not null and not o.rejected_by_client));
  if cardinality(busy_refs) > 0 then
    raise exception 'This provider is nominated for, or working on, %. Nominate someone else or close the request first.',
      array_to_string(busy_refs, ', ') using errcode = 'P0001';
  end if;

  -- Open fee requests and fees not yet chosen leave the enquiry.
  update public.offers o
     set reply = 'declined', replied_at = coalesce(o.replied_at, now())
    from public.requests rq
   where rq.id = o.request_id and o.provider_id = p_provider_id
     and rq.status = any (public.enquiry_open_statuses()) and o.reply <> 'declined';

  paths := public.erase_provider_data(p_provider_id);
  delete from auth.users where id = p_provider_id;   -- on_auth_user_deleted removes or anonymises the profile
  return paths;
end;
$$;

-- Admin removes the deleted provider's document files through the Storage API.
create policy "provider documents: admin deletes"
  on storage.objects for delete to authenticated
  using (bucket_id = 'provider-documents' and public.is_admin());

revoke execute on function public.erase_provider_data(uuid) from public, anon, authenticated;
revoke execute on function public.admin_delete_provider(uuid) from public, anon;
grant execute on function public.admin_delete_provider(uuid) to authenticated;
