-- Navix migration 22: who carries out each service (user's request, 4 Dec 2026).
-- Providers are Inspectors (stored as 'surveyor') or Service providers. Admin decides, per
-- service, which of the two carries it out; a provider can only offer services of their own type.
-- Needs migrations 1-4. Not re-runnable; a later change goes in a new file.

-- ---------------------------------------------------------------------------
-- Each service belongs to Inspectors or to Service providers. Existing services are inspections.
-- ---------------------------------------------------------------------------
alter table public.service_types
  add column provider_kind text not null default 'surveyor'
  constraint service_types_provider_kind_check check (provider_kind in ('surveyor', 'service_provider'));

comment on column public.service_types.provider_kind is
  'Who carries out the service: surveyor (shown as Inspector) or service_provider. Admin sets it.';

-- Services carried out by service providers (user's list, 4 Dec 2026). Documents, rates and
-- time limits are left blank for admin, as in seed.sql. A name that already exists is moved
-- to service providers.
insert into public.service_types (name, provider_kind) values
  ('Provisions', 'service_provider'),
  ('Stores', 'service_provider'),
  ('Spares', 'service_provider'),
  ('Marine Paints', 'service_provider'),
  ('Crew Change', 'service_provider'),
  ('Drug and Alcohol Test', 'service_provider'),
  ('Safety and Personal Protective Equipment (PPE)', 'service_provider'),
  ('Underwater Inspection and Cleaning', 'service_provider'),
  ('Calibration of Instruments and Equipment', 'service_provider'),
  ('LSA/FFA Inspection and Servicing', 'service_provider'),
  ('Ship Repairs and Maintenance', 'service_provider'),
  ('Waste Collection and Disposal', 'service_provider'),
  ('Cash to Master (CTM)', 'service_provider'),
  ('Cargo Hold Cleaning Inspection', 'service_provider'),
  ('Tank Cleaning Inspection', 'service_provider')
on conflict (name) do update set provider_kind = excluded.provider_kind;

-- ---------------------------------------------------------------------------
-- A provider may tick only services of their own type. A provider who has not chosen a
-- type yet may tick any; choosing a type then removes the ones that do not fit.
-- Matching (match_providers, admin_offer_job) reads provider_services, so it follows.
-- ---------------------------------------------------------------------------
create or replace function public.provider_service_kind_check()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
declare pk text; sk text; sname text;
begin
  select kind into pk from public.providers where id = new.provider_id;
  select provider_kind, name into sk, sname from public.service_types where id = new.service_type_id;
  if pk is not null and sk is not null and pk <> sk then
    raise exception '% is carried out by %, not by %.', sname,
      case sk when 'surveyor' then 'inspectors' else 'service providers' end,
      case pk when 'surveyor' then 'inspectors' else 'service providers' end
      using errcode = '22023';
  end if;
  return new;
end;
$$;

create trigger provider_services_kind before insert on public.provider_services
  for each row execute function public.provider_service_kind_check();

-- Changing type drops services of the other type. Removing them already sends an approved
-- profile back to review (provider_services_review), as changing the type itself does.
create or replace function public.provider_kind_changed()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if new.kind is not null and new.kind is distinct from old.kind then
    delete from public.provider_services ps
     using public.service_types st
     where ps.provider_id = new.id and st.id = ps.service_type_id and st.provider_kind <> new.kind;
  end if;
  return null;
end;
$$;

create trigger providers_kind_services after update of kind on public.providers
  for each row execute function public.provider_kind_changed();

-- Trigger functions are not called directly.
revoke all on function public.provider_service_kind_check() from public, anon, authenticated;
revoke all on function public.provider_kind_changed() from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Existing ticks that no longer fit (a service provider who ticked an inspection) are left
-- in place so nobody's profile changes silently; admin can list them with:
--   select pf.full_name, st.name from public.provider_services ps
--     join public.providers pv on pv.id = ps.provider_id join public.profiles pf on pf.id = pv.id
--     join public.service_types st on st.id = ps.service_type_id
--    where pv.kind is not null and pv.kind <> st.provider_kind;
-- ---------------------------------------------------------------------------
