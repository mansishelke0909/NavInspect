-- Navix phase 2: admin settings, provider onboarding and vetting.
-- Safe to run once after migrations 1 and 2.

-- ---------------------------------------------------------------------------
-- Private storage for provider documents (CVs, certificates)
-- Files live under "<provider user id>/<file>", so each provider has one folder.
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('provider-documents', 'provider-documents', false, 10485760,
        array['application/pdf', 'image/jpeg', 'image/png'])
on conflict (id) do nothing;

create policy "provider documents: provider uploads to own folder"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'provider-documents'
              and (storage.foldername(name))[1] = auth.uid()::text
              and public.my_role() = 'provider');

create policy "provider documents: provider or admin reads"
  on storage.objects for select to authenticated
  using (bucket_id = 'provider-documents'
         and ((storage.foldername(name))[1] = auth.uid()::text or public.is_admin()));

create policy "provider documents: provider deletes own"
  on storage.objects for delete to authenticated
  using (bucket_id = 'provider-documents'
         and (storage.foldername(name))[1] = auth.uid()::text);

-- A document record must point into the provider's own folder.
drop policy provider_documents_insert_own on public.provider_documents;
create policy provider_documents_insert_own on public.provider_documents for insert to authenticated
  with check (provider_id = auth.uid() and split_part(file_path, '/', 1) = auth.uid()::text);

alter table public.provider_documents
  add constraint provider_documents_doc_type_check check (length(trim(doc_type)) > 0);

-- ---------------------------------------------------------------------------
-- Changing documents or services after approval sends the profile back to review
-- (Spec A). Ports covered can change without review.
-- ---------------------------------------------------------------------------
create or replace function public.provider_credentials_changed()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if not public.is_admin() then
    update public.providers
       set vetting_status = 'pending', vetted_at = null
     where id = coalesce(new.provider_id, old.provider_id) and vetting_status = 'approved';
  end if;
  return null;
end;
$$;

create trigger provider_documents_review after insert or delete on public.provider_documents
  for each row execute function public.provider_credentials_changed();
create trigger provider_services_review after insert or delete on public.provider_services
  for each row execute function public.provider_credentials_changed();

-- ---------------------------------------------------------------------------
-- Vetting (admin only)
-- ---------------------------------------------------------------------------
create or replace function public.vet_provider(p_provider_id uuid, p_status public.vetting_status, p_reason text default null)
returns public.providers
language plpgsql security definer set search_path = public as $$
declare p public.providers;
begin
  if not public.is_admin() then
    raise exception 'Only admin can vet providers.' using errcode = '42501';
  end if;
  if p_status in ('rejected', 'more_info') and coalesce(trim(p_reason), '') = '' then
    raise exception 'Give a reason so the provider knows what to fix.' using errcode = '22023';
  end if;
  update public.providers
     set vetting_status = p_status,
         vetting_reason = case when p_status = 'approved' then null else nullif(trim(p_reason), '') end,
         vetted_at = now()
   where id = p_provider_id
  returning * into p;
  if p.id is null then
    raise exception 'Provider not found.' using errcode = '22023';
  end if;
  return p;
end;
$$;

-- Admin's provider list, including the sign-in email (which lives in auth.users).
create or replace function public.admin_list_providers()
returns table (
  id uuid, full_name text, email text, phone text, whatsapp text, kind text, experience text,
  vetting_status public.vetting_status, vetting_reason text, vetted_at timestamptz, updated_at timestamptz,
  port_count bigint, service_count bigint, document_count bigint
)
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.is_admin() then
    raise exception 'Only admin can list providers.' using errcode = '42501';
  end if;
  return query
    select pr.id, pf.full_name, u.email::text, pf.phone, pf.whatsapp, pr.kind, pr.experience,
           pr.vetting_status, pr.vetting_reason, pr.vetted_at, pr.updated_at,
           (select count(*) from public.provider_ports x where x.provider_id = pr.id),
           (select count(*) from public.provider_services x where x.provider_id = pr.id),
           (select count(*) from public.provider_documents x where x.provider_id = pr.id)
      from public.providers pr
      join public.profiles pf on pf.id = pr.id
      join auth.users u on u.id = pr.id
     order by case pr.vetting_status when 'pending' then 0 when 'more_info' then 1 else 2 end, pr.updated_at desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Ports: valid time zones; admin edits to coordinates are marked so imports keep them
-- ---------------------------------------------------------------------------
create or replace function public.ports_before_update()
returns trigger language plpgsql as $$
begin
  if new.time_zone is not null and new.time_zone is distinct from old.time_zone
     and not exists (select 1 from pg_timezone_names where name = new.time_zone) then
    raise exception 'Unknown time zone "%". Use a name such as Asia/Singapore.', new.time_zone using errcode = '22023';
  end if;
  if public.is_admin() and (new.lat is distinct from old.lat or new.lon is distinct from old.lon) then
    new.coords_source := 'admin';
  end if;
  new.updated_at := now();
  return new;
end;
$$;
create trigger ports_before_update before update on public.ports
  for each row execute function public.ports_before_update();

-- Country list for the major-ports screen.
create or replace function public.port_countries()
returns table (country_code char(2), country text, ports bigint, major_ports bigint, without_coordinates bigint)
language sql stable security invoker set search_path = public as $$
  select country_code, min(country), count(*), count(*) filter (where is_major), count(*) filter (where lat is null)
    from public.ports group by country_code order by min(country);
$$;

grant execute on function
  public.vet_provider(uuid, public.vetting_status, text),
  public.admin_list_providers(),
  public.port_countries()
to authenticated;
