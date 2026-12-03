-- Navix: security hardening (security review of 3 Nov 2026).
-- Run once, after migrations 1 to 9 (works whether or not 10 to 14 are applied). Fee and quote notes
-- already have limits from migration 12. No workflow rule changes; every app screen keeps working.
--
-- 1. Signed-out visitors (the "anon" role, which anyone holding the public key has) can no longer call
--    any database function. Postgres lets everyone run a new function unless told otherwise, and the
--    earlier "revoke ... in schema public" did not undo that, so anon could reach every app function.
--    Each function still refused to act without a sign-in, so nothing leaked; this closes the door itself.
--    Functions created from now on are not callable until granted, as the build already assumes.
-- 2. Table rights the app never uses (TRUNCATE, TRIGGER, REFERENCES) are taken away from the app roles.
-- 3. Every security-definer function searches public, then pg_temp last, so a temporary table can
--    never stand in for a real one.
-- 4. Providers no longer read the offers table directly. Their job list comes from provider_jobs(),
--    which already returns what they may see; the raw table carried the client's reason for rejecting
--    nominees.
-- 5. Length limits on free-text fields, and a format check on phone and WhatsApp numbers, so no one
--    can store megabytes of text or script-like content in a contact field. Added NOT VALID: rows
--    already saved are not checked, new and edited rows are.
-- 6. An audit log of role changes and provider vetting decisions (admin reads it), and a guard so the
--    last Navium admin cannot be demoted by mistake.

-- ---------------------------------------------------------------------------
-- 1. Function rights
-- ---------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid, p.oid::regprocedure as sig
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')  -- skip extension functions
  loop
    -- Keep what signed-in users and the sender have today, as explicit grants, before removing the
    -- everyone-may-run default.
    if has_function_privilege('authenticated', f.oid, 'execute') then
      execute format('grant execute on function %s to authenticated', f.sig);
    end if;
    if has_function_privilege('service_role', f.oid, 'execute') then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
    execute format('revoke execute on function %s from public', f.sig);
    execute format('revoke execute on function %s from anon', f.sig);
  end loop;
end $$;

-- Trigger functions are run by the database, never called by the app.
revoke execute on function
  public.handle_new_user(),
  public.providers_back_to_review(),
  public.provider_credentials_changed(),
  public.ports_before_update()
from authenticated;

-- New functions: nobody may run them until a migration grants it (all schemas, this owner).
alter default privileges revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon;

-- ---------------------------------------------------------------------------
-- 2. Table and sequence rights
-- ---------------------------------------------------------------------------
revoke truncate, trigger, references on all tables in schema public from anon, authenticated;
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke truncate, trigger, references on tables from authenticated;

-- ---------------------------------------------------------------------------
-- 3. Search path of security-definer functions
-- ---------------------------------------------------------------------------
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace and p.prosecdef
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('alter function %s set search_path = public, pg_temp', f.sig);
  end loop;
end $$;

-- ---------------------------------------------------------------------------
-- 4. Offers: admin only, providers use provider_jobs()
-- ---------------------------------------------------------------------------
drop policy if exists offers_read on public.offers;
create policy offers_read on public.offers for select to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- 5. Input limits
-- ---------------------------------------------------------------------------
alter table public.profiles
  add constraint profiles_full_name_length check (length(full_name) <= 120) not valid,
  add constraint profiles_phone_format check (phone ~ '^[0-9+ ().-]{6,32}$') not valid,
  add constraint profiles_whatsapp_format check (whatsapp ~ '^[0-9+ ().-]{6,32}$') not valid;
alter table public.companies
  add constraint companies_name_length check (length(name) <= 200) not valid;
alter table public.providers
  add constraint providers_experience_length check (length(experience) <= 4000) not valid,
  add constraint providers_vetting_reason_length check (length(vetting_reason) <= 2000) not valid;
alter table public.provider_documents
  add constraint provider_documents_doc_type_length check (length(doc_type) <= 200) not valid,
  add constraint provider_documents_file_path_length check (length(file_path) <= 500) not valid;
alter table public.requests
  add constraint requests_vessel_name_length check (length(vessel_name) <= 100) not valid,
  add constraint requests_remarks_length check (length(remarks) <= 4000) not valid,
  add constraint requests_agent_length check (length(agent) <= 500) not valid;
alter table public.offers
  add constraint offers_rejection_reason_length check (length(rejection_reason) <= 2000) not valid;
alter table public.reports
  add constraint reports_provider_note_length check (length(provider_note) <= 4000) not valid,
  add constraint reports_release_note_length check (length(release_note) <= 4000) not valid,
  add constraint reports_admin_comment_length check (length(admin_comment) <= 4000) not valid,
  add constraint reports_file_path_length check (length(file_path) <= 500 and length(released_file_path) <= 500) not valid;
alter table public.ratings
  add constraint ratings_comment_length check (length(comment) <= 2000) not valid;
alter table public.billing
  add constraint billing_client_invoice_ref_length check (length(client_invoice_ref) <= 100) not valid;
alter table public.service_types
  add constraint service_types_name_length check (length(name) <= 200) not valid;
alter table public.push_tokens
  add constraint push_tokens_token_length check (length(token) <= 200) not valid;

-- ---------------------------------------------------------------------------
-- 6. Audit log and last-admin guard
-- ---------------------------------------------------------------------------
create table public.audit_log (
  id         bigint generated always as identity primary key,
  at         timestamptz not null default now(),
  actor_id   uuid,                 -- who made the change (null: database console or service)
  action     text not null,        -- role_changed, vetting_changed
  target_id  uuid not null,        -- whose account
  detail     jsonb not null default '{}'
);
create index audit_log_target_idx on public.audit_log (target_id, at desc);
alter table public.audit_log enable row level security;
revoke all on public.audit_log from anon, authenticated;
grant select on public.audit_log to authenticated;
create policy audit_log_admin_read on public.audit_log for select to authenticated using (public.is_admin());

create or replace function public.audit_role_change() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.role is distinct from old.role then
    if old.role = 'admin' and not exists (
         select 1 from public.profiles where role = 'admin' and deleted_at is null and id <> old.id) then
      raise exception 'This is the only Navium admin. Make another account admin first.' using errcode = '22023';
    end if;
    insert into public.audit_log (actor_id, action, target_id, detail)
    values (auth.uid(), 'role_changed', new.id, jsonb_build_object('from', old.role, 'to', new.role));
  end if;
  return new;
end;
$$;

create or replace function public.audit_vetting_change() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.vetting_status is distinct from old.vetting_status then
    insert into public.audit_log (actor_id, action, target_id, detail)
    values (auth.uid(), 'vetting_changed', new.id,
            jsonb_build_object('from', old.vetting_status, 'to', new.vetting_status, 'reason', new.vetting_reason));
  end if;
  return new;
end;
$$;
revoke execute on function public.audit_role_change(), public.audit_vetting_change() from public, anon, authenticated;

create trigger profiles_audit after update of role on public.profiles
  for each row execute function public.audit_role_change();
create trigger providers_audit after update of vetting_status on public.providers
  for each row execute function public.audit_vetting_change();
