-- Optional starter list of inspection and service types.
-- Admin owns this list in the app (Settings > Services): names, required documents,
-- rate card and time limits. Documents, rates and hours are left blank on purpose.
insert into public.service_types (name) values
  ('SIRE 2.0 inspection'),
  ('CDI inspection'),
  ('Pre-vetting inspection'),
  ('P&I condition survey'),
  ('On/off-hire survey'),
  ('Draft survey'),
  ('Bunker survey'),
  ('Navigational audit'),
  ('ISM / ISPS / MLC internal audit'),
  ('VDR / ECDIS service')
on conflict (name) do nothing;
