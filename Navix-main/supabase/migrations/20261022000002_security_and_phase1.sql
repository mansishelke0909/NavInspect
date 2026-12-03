-- Navix: row-level security, column privileges and phase-1 actions.
-- Rule of thumb: people read their own rows; admin reads everything; every change to a
-- request goes through a function below, so status rules cannot be skipped from the app.

-- ---------------------------------------------------------------------------
-- Lock everything down first
-- ---------------------------------------------------------------------------
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from anon;
revoke execute on all functions in schema public from public;
-- Functions added by later migrations are not callable until granted explicitly.
alter default privileges in schema public revoke execute on functions from public;
alter default privileges in schema public revoke execute on functions from anon;

alter table public.companies          enable row level security;
alter table public.profiles           enable row level security;
alter table public.ports              enable row level security;
alter table public.service_types      enable row level security;
alter table public.rate_card          enable row level security;
alter table public.providers          enable row level security;
alter table public.provider_documents enable row level security;
alter table public.provider_ports     enable row level security;
alter table public.provider_services  enable row level security;
alter table public.requests           enable row level security;
alter table public.quotes             enable row level security;
alter table public.offers             enable row level security;
alter table public.reports            enable row level security;
alter table public.billing            enable row level security;
alter table public.ratings            enable row level security;
alter table public.request_events     enable row level security;

-- Signed-in users get read access by default; writes are granted table by table.
revoke insert, update, delete on all tables in schema public from authenticated;
grant select on all tables in schema public to authenticated;
grant execute on function public.is_admin(), public.my_role() to authenticated;

-- ---------------------------------------------------------------------------
-- profiles
-- ---------------------------------------------------------------------------
create policy profiles_read on public.profiles for select to authenticated
  using (id = auth.uid() or public.is_admin());
-- Users may edit their own name and contact numbers, never their role.
grant update (full_name, phone, whatsapp) on public.profiles to authenticated;
create policy profiles_update_own on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- ---------------------------------------------------------------------------
-- companies
-- ---------------------------------------------------------------------------
create policy companies_read on public.companies for select to authenticated
  using (public.is_admin() or id = (select company_id from public.profiles where id = auth.uid()));

-- ---------------------------------------------------------------------------
-- ports: everyone signed in reads; admin maintains major flags and coordinates
-- ---------------------------------------------------------------------------
create policy ports_read on public.ports for select to authenticated using (true);
grant update (is_major, lat, lon, time_zone, coords_source, updated_at) on public.ports to authenticated;
create policy ports_admin_update on public.ports for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- service_types and rate_card
-- ---------------------------------------------------------------------------
create policy service_types_read on public.service_types for select to authenticated
  using (active or public.is_admin());
grant insert, update on public.service_types to authenticated;
create policy service_types_admin_insert on public.service_types for insert to authenticated
  with check (public.is_admin());
create policy service_types_admin_update on public.service_types for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- The rate card is admin-only: clients see quotes, providers see offers.
create policy rate_card_admin_read on public.rate_card for select to authenticated using (public.is_admin());
grant insert, update, delete on public.rate_card to authenticated;
create policy rate_card_admin_insert on public.rate_card for insert to authenticated with check (public.is_admin());
create policy rate_card_admin_update on public.rate_card for update to authenticated using (public.is_admin()) with check (public.is_admin());
create policy rate_card_admin_delete on public.rate_card for delete to authenticated using (public.is_admin());

-- ---------------------------------------------------------------------------
-- providers and their profile data
-- ---------------------------------------------------------------------------
create policy providers_read on public.providers for select to authenticated
  using (id = auth.uid() or public.is_admin());
grant update (kind, experience) on public.providers to authenticated;
create policy providers_update_own on public.providers for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());

-- Editing an approved profile sends it back to admin for review (Spec A).
create or replace function public.providers_back_to_review()
returns trigger language plpgsql as $$
begin
  if not public.is_admin()
     and old.vetting_status = 'approved'
     and (new.kind is distinct from old.kind or new.experience is distinct from old.experience) then
    new.vetting_status := 'pending';
    new.vetted_at := null;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger providers_review_on_edit before update on public.providers
  for each row execute function public.providers_back_to_review();

create policy provider_documents_read on public.provider_documents for select to authenticated
  using (provider_id = auth.uid() or public.is_admin());
grant insert, delete on public.provider_documents to authenticated;
create policy provider_documents_insert_own on public.provider_documents for insert to authenticated
  with check (provider_id = auth.uid());
create policy provider_documents_delete_own on public.provider_documents for delete to authenticated
  using (provider_id = auth.uid());

create policy provider_ports_read on public.provider_ports for select to authenticated
  using (provider_id = auth.uid() or public.is_admin());
grant insert, delete on public.provider_ports to authenticated;
create policy provider_ports_insert_own on public.provider_ports for insert to authenticated
  with check (provider_id = auth.uid());
create policy provider_ports_delete_own on public.provider_ports for delete to authenticated
  using (provider_id = auth.uid());

create policy provider_services_read on public.provider_services for select to authenticated
  using (provider_id = auth.uid() or public.is_admin());
grant insert, delete on public.provider_services to authenticated;
create policy provider_services_insert_own on public.provider_services for insert to authenticated
  with check (provider_id = auth.uid());
create policy provider_services_delete_own on public.provider_services for delete to authenticated
  using (provider_id = auth.uid());

-- ---------------------------------------------------------------------------
-- Requests and lifecycle tables: read-only from the app; changes go through functions
-- ---------------------------------------------------------------------------
create policy requests_read on public.requests for select to authenticated
  using (client_id = auth.uid() or public.is_admin());

create policy quotes_read on public.quotes for select to authenticated
  using (public.is_admin() or exists (select 1 from public.requests r where r.id = request_id and r.client_id = auth.uid()));

-- Providers see their own offers (the provider rate) and never the client quote.
create policy offers_read on public.offers for select to authenticated
  using (provider_id = auth.uid() or public.is_admin());

create policy reports_read on public.reports for select to authenticated
  using (
    public.is_admin()
    or exists (select 1 from public.requests r where r.id = request_id and r.nominee_id = auth.uid())
    or (status = 'released' and exists (select 1 from public.requests r where r.id = request_id and r.client_id = auth.uid()))
  );

create policy billing_read on public.billing for select to authenticated
  using (
    public.is_admin()
    or exists (select 1 from public.requests r where r.id = request_id and (r.client_id = auth.uid() or r.nominee_id = auth.uid()))
  );

create policy ratings_read on public.ratings for select to authenticated
  using (public.is_admin() or exists (select 1 from public.requests r where r.id = request_id and r.client_id = auth.uid()));

create policy request_events_read on public.request_events for select to authenticated
  using (public.is_admin() or exists (select 1 from public.requests r where r.id = request_id and r.client_id = auth.uid()));

-- ---------------------------------------------------------------------------
-- Phase-1 actions
-- ---------------------------------------------------------------------------

-- Earliest local time anywhere on Earth right now (UTC-12). Used when a port's time zone
-- is not yet known, so a genuinely future ETA is never rejected.
create or replace function public.port_local_now(p_port char(5))
returns timestamp language sql stable security definer set search_path = public as $$
  select coalesce(
    (select now() at time zone time_zone from public.ports where code = p_port and time_zone is not null),
    (now() at time zone 'UTC') - interval '12 hours'
  );
$$;

create or replace function public.post_request(
  p_vessel_name text,
  p_imo text,
  p_service_type_id uuid,
  p_port_code text,
  p_eta_local timestamp,
  p_etd_local timestamp,
  p_remarks text default null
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

  insert into public.requests (client_id, company_id, vessel_name, imo, service_type_id, port_code, eta_local, etd_local, remarks)
  values (me.id, me.company_id, trim(p_vessel_name), p_imo, p_service_type_id, upper(p_port_code), p_eta_local, p_etd_local, nullif(trim(p_remarks), ''))
  returning * into r;

  insert into public.request_events (request_id, actor_id, kind, detail)
  values (r.id, me.id, 'submitted', jsonb_build_object('port', r.port_code));
  return r;
end;
$$;

create or replace function public.cancel_request(p_request_id uuid)
returns public.requests
language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  select * into r from public.requests where id = p_request_id for update;
  if r.id is null or r.client_id <> auth.uid() then
    raise exception 'Request not found.' using errcode = '42501';
  end if;
  if r.status not in ('submitted', 'quoted', 'quote_accepted', 'quote_declined', 'offered', 'nominated') then
    raise exception 'This request can no longer be cancelled.' using errcode = '22023';
  end if;
  update public.requests set status = 'cancelled', updated_at = now() where id = r.id returning * into r;
  insert into public.request_events (request_id, actor_id, kind) values (r.id, auth.uid(), 'cancelled');
  return r;
end;
$$;

create or replace function public.set_my_company(p_name text)
returns public.companies
language plpgsql security definer set search_path = public as $$
declare c public.companies; me public.profiles;
begin
  select * into me from public.profiles where id = auth.uid();
  if me.id is null or me.role <> 'client' then
    raise exception 'Only clients belong to a shipping company.' using errcode = '42501';
  end if;
  if coalesce(trim(p_name), '') = '' then
    raise exception 'Enter the company name.' using errcode = '22023';
  end if;
  if me.company_id is not null then
    update public.companies set name = trim(p_name) where id = me.company_id returning * into c;
  else
    insert into public.companies (name) values (trim(p_name)) returning * into c;
    update public.profiles set company_id = c.id where id = me.id;
  end if;
  return c;
end;
$$;

create or replace function public.admin_set_role(p_user_id uuid, p_role public.user_role)
returns public.profiles
language plpgsql security definer set search_path = public as $$
declare p public.profiles;
begin
  if not public.is_admin() then
    raise exception 'Only admin can change roles.' using errcode = '42501';
  end if;
  update public.profiles set role = p_role where id = p_user_id returning * into p;
  if p.id is null then raise exception 'User not found.' using errcode = '22023'; end if;
  if p_role = 'provider' then
    insert into public.providers (id) values (p.id) on conflict do nothing;
  end if;
  return p;
end;
$$;

grant execute on function
  public.post_request(text, text, uuid, text, timestamp, timestamp, text),
  public.cancel_request(uuid),
  public.set_my_company(text),
  public.admin_set_role(uuid, public.user_role)
to authenticated;
