-- Navix migration 23: inspections carried out by inspectors (user's list, 5 Dec 2026).
-- Needs migration 22 (service_types.provider_kind). Documents, rates and time limits are left
-- blank for admin, as in seed.sql. A name that already exists is kept and marked as an inspection.
-- Admin can add more inspections or services in Admin > Services.

insert into public.service_types (name, provider_kind) values
  ('Accident Investigation and Analysis', 'surveyor'),
  ('Condition survey', 'surveyor'),
  ('ISM / ISPS / MLC internal audit', 'surveyor'),
  ('Navigational audit', 'surveyor'),
  ('On/off-hire survey', 'surveyor'),
  ('Pre PSC Inspection', 'surveyor'),
  ('Pre RightShip 3.2 Inspection', 'surveyor'),
  ('Pre-CDI inspection', 'surveyor'),
  ('Pre-SIRE 2.0 inspection', 'surveyor'),
  ('PSC Attendance Service', 'surveyor'),
  ('Remote Navigational Audit', 'surveyor'),
  ('RISQ 3.2 Attendance Service', 'surveyor')
on conflict (name) do update set provider_kind = excluded.provider_kind;

-- Fresh Water Supply was added by admin before migration 22 and so counts as an inspection;
-- it is a supply, carried out by service providers.
update public.service_types set provider_kind = 'service_provider' where name = 'Fresh Water Supply';
