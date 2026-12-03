-- Navix migration 18: clients never see a provider's contact details, and see the provider documents
-- Navium has checked. Needs 1–8 and 15. Run once.
--
-- * client_nominee no longer returns the provider's email, phone or WhatsApp at any stage (the columns stay,
--   always empty, so older app builds keep working). The client contacts Navium; Navium deals with the provider.
-- * Admin opens or downloads each provider document and either shares it with clients as it is or uploads
--   a Navium copy (for example a CV with the contact details removed). Clients see only what admin shared:
--   the Navium copy when there is one. Until then the client sees the document's name only.
-- * A client can open a shared document only while that provider is nominated for, or approved on,
--   one of the client's requests that is not in the bin.

-- ---------------------------------------------------------------------------
-- 1. What the client sees of each document
-- ---------------------------------------------------------------------------
alter table public.provider_documents
  add column if not exists client_path text,          -- null: not shared; = file_path: shared as is; navium/<provider>/...: Navium copy
  add column if not exists shared_at   timestamptz,
  add column if not exists shared_by   uuid;

alter table public.provider_documents
  add constraint provider_documents_client_path_check check (
    client_path is null
    or client_path = file_path
    or (client_path like 'navium/' || provider_id::text || '/%' and length(client_path) <= 500));

-- Providers write their own rows (insert only); they can never mark a document as shared.
create or replace function public.provider_documents_unshared() returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  if not public.is_admin() then
    new.client_path := null; new.shared_at := null; new.shared_by := null;
  end if;
  return new;
end;
$$;
create trigger provider_documents_unshared before insert on public.provider_documents
  for each row execute function public.provider_documents_unshared();

-- ---------------------------------------------------------------------------
-- 2. Navium copies in storage: provider-documents/navium/<provider id>/<file>
-- ---------------------------------------------------------------------------
create policy "provider documents: admin uploads Navium copies"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'provider-documents' and (storage.foldername(name))[1] = 'navium' and public.is_admin());

create policy "provider documents: admin deletes Navium copies"
  on storage.objects for delete to authenticated
  using (bucket_id = 'provider-documents' and (storage.foldername(name))[1] = 'navium' and public.is_admin());

-- True when the signed-in client has this provider as a current nominee, or as the approved provider,
-- on one of their requests.
create or replace function public.client_sees_provider(p_provider_id uuid) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (
    select 1 from public.requests r
     where r.client_id = auth.uid() and r.deleted_at is null
       and ((r.status = 'nominated' and exists (
               select 1 from public.offers o
                where o.request_id = r.id and o.provider_id = p_provider_id
                  and o.nominated_at is not null and not o.rejected_by_client))
         or (r.nominee_id = p_provider_id
             and r.status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed'))));
$$;

-- Used by the storage policy below: may the signed-in user read this file as a client?
create or replace function public.client_can_read_document(p_path text) returns boolean
language sql stable security definer set search_path = public, pg_temp as $$
  select exists (select 1 from public.provider_documents d
                  where d.client_path = p_path and public.client_sees_provider(d.provider_id));
$$;

create policy "provider documents: client reads shared"
  on storage.objects for select to authenticated
  using (bucket_id = 'provider-documents' and public.client_can_read_document(name));

-- ---------------------------------------------------------------------------
-- 3. Admin shares a document: as it is (p_client_path = the provider's file), as a Navium copy
--    (a file admin uploaded under navium/<provider id>/), or stops sharing it (null).
--    The app removes the Navium copy it replaced through the Storage API.
-- ---------------------------------------------------------------------------
create or replace function public.admin_share_document(p_document_id uuid, p_client_path text)
returns public.provider_documents
language plpgsql security definer set search_path = public, pg_temp as $$
declare d public.provider_documents; how text;
begin
  if not public.is_admin() then
    raise exception 'Only admin can share provider documents.' using errcode = '42501';
  end if;
  select * into d from public.provider_documents where id = p_document_id for update;
  if d.id is null then
    raise exception 'Document not found.' using errcode = '22023';
  end if;
  if p_client_path is null then
    how := 'withdrawn';
  elsif p_client_path = d.file_path then
    how := 'original';
  elsif p_client_path like 'navium/' || d.provider_id::text || '/%' and length(p_client_path) <= 500
        and exists (select 1 from storage.objects o where o.bucket_id = 'provider-documents' and o.name = p_client_path) then
    how := 'navium_copy';
  else
    raise exception 'Upload the Navium copy first.' using errcode = '22023';
  end if;
  update public.provider_documents
     set client_path = p_client_path,
         shared_at = case when p_client_path is null then null else now() end,
         shared_by = case when p_client_path is null then null else auth.uid() end
   where id = d.id
  returning * into d;
  insert into public.audit_log (actor_id, action, target_id, detail)
  values (auth.uid(), 'document_shared', d.provider_id,
          jsonb_build_object('document', d.id, 'type', d.doc_type, 'shared', how));
  return d;
end;
$$;

-- Navium copies no document points to any more (the provider replaced or deleted the document, the copy was
-- replaced, or the provider was deleted). Files uploaded in the last hour are left alone, in case admin is
-- still sharing them. The app removes the returned files through the Storage API.
create or replace function public.admin_unused_document_copies() returns setof text
language plpgsql stable security definer set search_path = public, pg_temp as $$
begin
  if not public.is_admin() then
    raise exception 'Only admin can tidy provider documents.' using errcode = '42501';
  end if;
  return query
    select o.name from storage.objects o
     where o.bucket_id = 'provider-documents' and o.name like 'navium/%'
       and o.created_at < now() - interval '1 hour'
       and not exists (select 1 from public.provider_documents d where d.client_path = o.name);
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. What the client sees of nominees: credentials and shared documents, never contact details or fees.
--    Same columns as before; email, phone and WhatsApp are always empty.
-- ---------------------------------------------------------------------------
create or replace function public.client_nominee(p_request_id uuid)
returns table (
  provider_id uuid, full_name text, kind text, experience text,
  documents jsonb, avg_rating numeric, rating_count bigint,
  email text, phone text, whatsapp text
)
language plpgsql stable security definer set search_path = public, pg_temp as $$
declare r public.requests; ids uuid[];
begin
  select * into r from public.requests where id = p_request_id;
  if r.id is null or not ((r.client_id = auth.uid() and r.deleted_at is null) or public.is_admin()) then
    raise exception 'Request not found.' using errcode = '42501';
  end if;
  ids := case when r.status = 'nominated' then array(select public.current_nominees(r.id))
              when r.nominee_id is not null
                   and r.status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed')
                then array[r.nominee_id]
              else '{}'::uuid[] end;
  return query
    select pv.id, pf.full_name, pv.kind, pv.experience,
           coalesce((select jsonb_agg(jsonb_build_object('id', d.id, 'type', d.doc_type, 'expires_on', d.expires_on,
                                                         'path', d.client_path)
                                      order by d.doc_type)
                       from public.provider_documents d where d.provider_id = pv.id), '[]'::jsonb),
           (select round(avg(score)::numeric, 1) from public.ratings rt where rt.provider_id = pv.id),
           (select count(*) from public.ratings rt where rt.provider_id = pv.id),
           null::text, null::text, null::text
      from public.providers pv
      join public.profiles pf on pf.id = pv.id
     where pv.id = any (ids)
     order by pf.full_name;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. Rights (migration 15: nothing for anon; signed-in users only where the function checks the caller)
-- ---------------------------------------------------------------------------
revoke execute on function public.provider_documents_unshared() from public, anon, authenticated;
revoke execute on function public.client_sees_provider(uuid) from public, anon, authenticated;
revoke execute on function public.client_can_read_document(text) from public, anon;
grant execute on function public.client_can_read_document(text) to authenticated;   -- needed by the storage policy
revoke execute on function public.admin_share_document(uuid, text) from public, anon;
grant execute on function public.admin_share_document(uuid, text) to authenticated;
revoke execute on function public.admin_unused_document_copies() from public, anon;
grant execute on function public.admin_unused_document_copies() to authenticated;
revoke execute on function public.client_nominee(uuid) from public, anon;
grant execute on function public.client_nominee(uuid) to authenticated;
