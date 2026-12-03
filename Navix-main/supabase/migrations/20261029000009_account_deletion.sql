-- Navix: users delete their own account from the app (required by Google Play and the App Store).
-- Run once after migrations 1 to 8.
--
-- What happens:
--   * The sign-in is deleted (auth.users), so the email can sign up again as a new account.
--   * Contact details, push tokens, notification choices and notices are erased.
--   * A provider's documents, services and ports are erased, and the profile can no longer be offered work.
--     The app removes the document files through the Storage API, using the paths returned.
--   * Navium's job records (requests, quotes, fees, reports, ratings, invoice status, history) are kept
--     for its business records, under the name "Deleted user". An account with no job records is
--     removed completely.
-- Refused while the account has a job in progress, and for admin accounts.

alter table public.profiles add column deleted_at timestamptz;

-- The profile must be able to outlive the sign-in when job records point at it.
do $$
declare c text;
begin
  select conname into c from pg_constraint
   where conrelid = 'public.profiles'::regclass and contype = 'f'
     and confrelid = 'auth.users'::regclass;
  if c is not null then
    execute format('alter table public.profiles drop constraint %I', c);
  end if;
end $$;

-- A deleted account has no role, so a sign-in token issued before the deletion can take no step.
create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin' and deleted_at is null);
$$;

create or replace function public.my_role()
returns public.user_role
language sql stable security definer set search_path = public
as $$
  select role from public.profiles where id = auth.uid() and deleted_at is null;
$$;

-- post_request and profile edits read the profile row directly, so guard them too.
create or replace function public.refuse_deleted_account() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if tg_table_name = 'requests' then
    if exists (select 1 from public.profiles where id = new.client_id and deleted_at is not null) then
      raise exception 'Only clients can post requests.' using errcode = '42501';
    end if;
  elsif old.deleted_at is not null then
    raise exception 'This account has been deleted.' using errcode = '42501';
  end if;
  return new;
end;
$$;

create trigger requests_refuse_deleted_client before insert on public.requests
  for each row execute function public.refuse_deleted_account();
create trigger profiles_refuse_deleted before update on public.profiles
  for each row execute function public.refuse_deleted_account();

-- Removes the profile, or keeps it under "Deleted user" when job records refer to it.
-- Runs whenever a sign-in is deleted: from the app, or by Navium in the Supabase dashboard.
create or replace function public.forget_profile() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  delete from public.notification_settings where user_id = old.id;
  delete from public.push_tokens where user_id = old.id;
  delete from public.notifications where user_id = old.id;
  begin
    delete from public.profiles where id = old.id;
  exception when foreign_key_violation then
    update public.profiles
       set full_name = 'Deleted user', phone = null, whatsapp = null, deleted_at = now()
     where id = old.id;
  end;
  return old;
end;
$$;

create trigger on_auth_user_deleted
  after delete on auth.users
  for each row execute function public.forget_profile();

-- Lists what still ties this account to a job in progress; empty means it can be deleted.
create or replace function public.account_open_jobs(p_user uuid) returns text[]
language sql stable security definer set search_path = public as $$
  select coalesce(array_agg(distinct ref order by ref), '{}') from (
    -- The client's own requests that are not finished.
    select rq.ref::text as ref
      from public.requests rq
     where rq.client_id = p_user and rq.deleted_at is null
       and rq.status not in ('completed', 'cancelled', 'closed')
    union
    -- Jobs where the provider is still involved: approved for the job, put forward as a nominee,
    -- holding a fee that may still be chosen, or asked for a fee that is still open.
    select rq.ref::text
      from public.offers o
      join public.requests rq on rq.id = o.request_id
     where o.provider_id = p_user and rq.deleted_at is null
       and rq.status not in ('completed', 'cancelled', 'closed')
       and (rq.nominee_id = p_user
            or (rq.status = 'nominated' and o.nominated_at is not null and not o.rejected_by_client)
            or (rq.status = any (public.enquiry_open_statuses())
                and (o.reply = 'accepted'
                     or (o.reply = 'awaiting' and (o.reply_by is null or o.reply_by > now())))))
  ) open_jobs;
$$;

-- Called by the signed-in user. Returns the provider document file paths for the app to remove.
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

  select coalesce(array_agg(file_path), '{}') into paths from public.provider_documents where provider_id = me;
  delete from public.provider_documents where provider_id = me;
  delete from public.provider_services where provider_id = me;
  delete from public.provider_ports where provider_id = me;
  update public.providers
     set kind = null, experience = null, vetting_status = 'rejected', vetting_reason = 'Account deleted', vetted_at = null
   where id = me;

  delete from auth.users where id = me;   -- on_auth_user_deleted then removes or anonymises the profile
  return paths;
end;
$$;

revoke execute on function public.forget_profile(), public.refuse_deleted_account(), public.account_open_jobs(uuid) from public, anon, authenticated;
revoke execute on function public.delete_my_account() from public, anon;
grant execute on function public.delete_my_account() to authenticated;
