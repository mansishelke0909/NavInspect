-- Navix phase 4: provider reports, Navium review and release, client invoice status, ratings.
-- Run once after migrations 1 to 4.

-- ---------------------------------------------------------------------------
-- Columns
-- ---------------------------------------------------------------------------
create type public.invoice_status as enum ('not_invoiced', 'invoiced', 'paid');

alter table public.reports
  add column provider_id        uuid references public.providers (id),
  add column provider_note      text,          -- provider to Navium; never shown to the client
  add column released_file_path text,          -- set when Navium releases a revised version
  add column release_note       text,          -- Navium to client, shown with the released report
  add column reviewed_by        uuid references public.profiles (id);

alter table public.billing
  add column client_invoice_status public.invoice_status not null default 'not_invoiced',
  add column client_invoice_ref    text,
  add column client_paid_at        timestamptz,
  add column updated_at            timestamptz not null default now();

alter table public.requests add column completed_at timestamptz;

-- ---------------------------------------------------------------------------
-- Read rules
-- ---------------------------------------------------------------------------
-- Clients read released reports only through client_reports(), which leaves out the provider's
-- note to Navium and the original file when Navium released a revised one.
drop policy if exists reports_read on public.reports;
create policy reports_read on public.reports for select to authenticated
  using (public.is_admin() or provider_id = auth.uid());

-- The client invoice is between Navium and the client; providers do not see it.
drop policy if exists billing_read on public.billing;
create policy billing_read on public.billing for select to authenticated
  using (public.is_admin() or exists (select 1 from public.requests r where r.id = request_id and r.client_id = auth.uid()));

-- Ratings: admin and the client who gave them. Providers see only their average (provider_rating_summary).
-- (ratings_read from migration 2 already says this.)

drop policy if exists request_events_read on public.request_events;
create policy request_events_read on public.request_events for select to authenticated
  using (public.is_admin() or (
    kind in ('submitted', 'cancelled', 'quoted', 'quote_accepted', 'quote_declined', 'closed', 'nominated', 'approved',
             'nominee_rejected', 'attending', 'report_submitted', 'report_released', 'completed', 'rated')
    and exists (select 1 from public.requests r where r.id = request_id and r.client_id = auth.uid())));

-- ---------------------------------------------------------------------------
-- Private storage for reports
-- Provider files:  "<request id>/<provider user id>/<file>"
-- Navium revisions: "<request id>/navium/<file>"
-- ---------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('reports', 'reports', false, 26214400, array['application/pdf'])
on conflict (id) do nothing;

-- The nominated provider of an approved job, while the job is open for a report.
create or replace function public.can_upload_report(p_request text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.requests r
                  where r.id::text = p_request and r.nominee_id = auth.uid()
                    and r.status in ('approved', 'attending'));
$$;

-- The client may open a report file only once Navium has released it, and only the released version.
create or replace function public.can_read_released_report(p_path text) returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from public.reports rp join public.requests r on r.id = rp.request_id
                  where rp.status = 'released' and r.client_id = auth.uid()
                    and coalesce(rp.released_file_path, rp.file_path) = p_path);
$$;

create policy "reports: nominated provider uploads"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'reports'
              and (storage.foldername(name))[2] = auth.uid()::text
              and public.can_upload_report((storage.foldername(name))[1]));

create policy "reports: admin uploads revisions"
  on storage.objects for insert to authenticated
  with check (bucket_id = 'reports' and (storage.foldername(name))[2] = 'navium' and public.is_admin());

create policy "reports: read"
  on storage.objects for select to authenticated
  using (bucket_id = 'reports'
         and (public.is_admin()
              or (storage.foldername(name))[2] = auth.uid()::text
              or public.can_read_released_report(name)));

-- A provider can remove a file only if it was never submitted (for example, a failed submission).
create policy "reports: provider removes unsubmitted file"
  on storage.objects for delete to authenticated
  using (bucket_id = 'reports'
         and (storage.foldername(name))[2] = auth.uid()::text
         and not exists (select 1 from public.reports rp where rp.file_path = name));

-- ---------------------------------------------------------------------------
-- Provider: attending and report submission
-- ---------------------------------------------------------------------------
create or replace function public.require_nominee(p_request_id uuid) returns void
language plpgsql stable security definer set search_path = public as $$
begin
  if not exists (select 1 from public.requests where id = p_request_id and nominee_id = auth.uid()
                  and status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed')) then
    raise exception 'Job not found.' using errcode = '42501';
  end if;
end;
$$;

create or replace function public.provider_mark_attending(p_request_id uuid)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  perform public.require_nominee(p_request_id);
  r := public.lock_request(p_request_id, array['approved']::public.request_status[]);
  update public.requests set status = 'attending', updated_at = now() where id = r.id returning * into r;
  perform public.log_event(r.id, 'attending');
  return r;
end;
$$;

create or replace function public.provider_submit_report(p_request_id uuid, p_file_path text, p_note text default null)
returns public.reports language plpgsql security definer set search_path = public as $$
declare r public.requests; rep public.reports; hours integer;
begin
  perform public.require_nominee(p_request_id);
  r := public.lock_request(p_request_id, array['approved', 'attending']::public.request_status[]);
  if p_file_path is null or p_file_path not like p_request_id::text || '/' || auth.uid()::text || '/%' then
    raise exception 'Upload the report file for this job first.' using errcode = '22023';
  end if;
  if exists (select 1 from public.reports where file_path = p_file_path) then
    raise exception 'This file was already submitted.' using errcode = '22023';
  end if;
  insert into public.reports (request_id, provider_id, file_path, provider_note)
  values (r.id, auth.uid(), p_file_path, nullif(trim(p_note), '')) returning * into rep;
  select review_hours into hours from public.service_types where id = r.service_type_id;
  update public.requests
     set status = 'report_under_review', updated_at = now(),
         review_by = case when hours is null then null else now() + make_interval(hours => hours) end
   where id = r.id;
  perform public.log_event(r.id, 'report_submitted');
  return rep;
end;
$$;

-- ---------------------------------------------------------------------------
-- Navium review: return to the provider, or release to the client
-- ---------------------------------------------------------------------------
create or replace function public.lock_report(p_report_id uuid) returns public.reports
language plpgsql security definer set search_path = public as $$
declare rep public.reports;
begin
  select * into rep from public.reports where id = p_report_id for update;
  if rep.id is null then raise exception 'Report not found.' using errcode = '22023'; end if;
  if rep.status <> 'under_review' then raise exception 'This report has already been reviewed.' using errcode = '22023'; end if;
  return rep;
end;
$$;

create or replace function public.admin_return_report(p_report_id uuid, p_comment text)
returns public.reports language plpgsql security definer set search_path = public as $$
declare rep public.reports; r public.requests;
begin
  perform public.require_admin();
  if coalesce(trim(p_comment), '') = '' then raise exception 'Tell the provider what to correct.' using errcode = '22023'; end if;
  rep := public.lock_report(p_report_id);
  r := public.lock_request(rep.request_id, array['report_under_review']::public.request_status[]);
  update public.reports set status = 'returned', admin_comment = trim(p_comment), reviewed_at = now(), reviewed_by = auth.uid()
   where id = rep.id returning * into rep;
  update public.requests set status = 'attending', review_by = null, updated_at = now() where id = r.id;
  perform public.log_event(r.id, 'report_returned', jsonb_build_object('comment', trim(p_comment)));
  return rep;
end;
$$;

create or replace function public.admin_release_report(p_report_id uuid, p_revised_path text default null, p_note text default null)
returns public.reports language plpgsql security definer set search_path = public as $$
declare rep public.reports; r public.requests;
begin
  perform public.require_admin();
  rep := public.lock_report(p_report_id);
  r := public.lock_request(rep.request_id, array['report_under_review']::public.request_status[]);
  if p_revised_path is not null and p_revised_path not like r.id::text || '/navium/%' then
    raise exception 'Upload the revised report for this request first.' using errcode = '22023';
  end if;
  update public.reports
     set status = 'released', released_file_path = p_revised_path, release_note = nullif(trim(p_note), ''),
         reviewed_at = now(), reviewed_by = auth.uid()
   where id = rep.id returning * into rep;
  update public.requests set status = 'report_released', review_by = null, updated_at = now() where id = r.id;
  perform public.log_event(r.id, 'report_released');
  return rep;
end;
$$;

-- The released report, as the client sees it.
create or replace function public.client_reports(p_request_id uuid)
returns table (report_id uuid, file_path text, released_at timestamptz, release_note text)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_owner(p_request_id);
  return query
    select rp.id, coalesce(rp.released_file_path, rp.file_path), rp.reviewed_at, rp.release_note
      from public.reports rp
     where rp.request_id = p_request_id and rp.status = 'released'
     order by rp.reviewed_at desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Completion and the client invoice (status only; invoices are made outside the app)
-- ---------------------------------------------------------------------------
create or replace function public.admin_complete_request(p_request_id uuid)
returns public.requests language plpgsql security definer set search_path = public as $$
declare r public.requests;
begin
  perform public.require_admin();
  r := public.lock_request(p_request_id, array['report_released']::public.request_status[]);
  update public.requests set status = 'completed', completed_at = now(), updated_at = now() where id = r.id returning * into r;
  perform public.log_event(r.id, 'completed');
  return r;
end;
$$;

create or replace function public.admin_set_client_invoice(p_request_id uuid, p_status public.invoice_status, p_ref text default null)
returns public.billing language plpgsql security definer set search_path = public as $$
declare r public.requests; b public.billing;
begin
  perform public.require_admin();
  r := public.lock_request(p_request_id, array['approved', 'attending', 'report_under_review', 'report_released', 'completed']::public.request_status[]);
  if p_status <> 'not_invoiced' and coalesce(trim(p_ref), '') = '' then
    raise exception 'Enter the invoice number.' using errcode = '22023';
  end if;
  insert into public.billing (request_id) values (r.id) on conflict do nothing;
  update public.billing
     set client_invoice_status = p_status,
         client_invoice_ref = case when p_status = 'not_invoiced' then null else trim(p_ref) end,
         client_invoiced_at = case when p_status = 'not_invoiced' then null else coalesce(client_invoiced_at, now()) end,
         client_paid_at = case when p_status = 'paid' then coalesce(client_paid_at, now()) else null end,
         updated_at = now()
   where request_id = r.id returning * into b;
  perform public.log_event(r.id, 'invoice_' || p_status::text, jsonb_build_object('ref', b.client_invoice_ref));
  return b;
end;
$$;

-- Admin's billing list: every approved job with its quote and invoice status.
create or replace function public.admin_billing_list()
returns table (request_id uuid, ref text, vessel_name text, client_name text, service text, request_status public.request_status,
               quote_currency public.currency_code, quote_amount numeric, invoice_status public.invoice_status,
               invoice_ref text, invoiced_at timestamptz, paid_at timestamptz, approved_at timestamptz)
language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return query
    select rq.id, rq.ref, rq.vessel_name, pf.full_name, st.name, rq.status, q.currency, q.amount,
           coalesce(b.client_invoice_status, 'not_invoiced'), b.client_invoice_ref, b.client_invoiced_at, b.client_paid_at,
           (select max(e.created_at) from public.request_events e where e.request_id = rq.id and e.kind = 'approved')
      from public.requests rq
      join public.service_types st on st.id = rq.service_type_id
      left join public.profiles pf on pf.id = rq.client_id
      left join public.billing b on b.request_id = rq.id
      left join lateral (select qq.currency, qq.amount from public.quotes qq
                          where qq.request_id = rq.id and qq.decision = 'accepted' order by qq.sent_at desc limit 1) q on true
     where rq.status in ('approved', 'attending', 'report_under_review', 'report_released', 'completed')
     order by (coalesce(b.client_invoice_status, 'not_invoiced') = 'paid'), rq.created_at desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- Ratings: the client rates the provider once the report is released
-- ---------------------------------------------------------------------------
create or replace function public.client_rate_provider(p_request_id uuid, p_score integer, p_comment text default null)
returns public.ratings language plpgsql security definer set search_path = public as $$
declare r public.requests; rt public.ratings;
begin
  perform public.require_owner(p_request_id);
  if p_score is null or p_score < 1 or p_score > 5 then raise exception 'Choose 1 to 5 stars.' using errcode = '22023'; end if;
  r := public.lock_request(p_request_id, array['report_released', 'completed']::public.request_status[]);
  if exists (select 1 from public.ratings where request_id = r.id) then
    raise exception 'You have already rated this job.' using errcode = '22023';
  end if;
  insert into public.ratings (request_id, provider_id, score, comment)
  values (r.id, r.nominee_id, p_score, nullif(trim(p_comment), '')) returning * into rt;
  perform public.log_event(r.id, 'rated', jsonb_build_object('score', p_score));
  return rt;
end;
$$;

-- What a provider sees of their own ratings: the average and count, not individual comments.
create or replace function public.provider_rating_summary()
returns table (avg_rating numeric, rating_count bigint)
language sql stable security definer set search_path = public as $$
  select round(avg(score)::numeric, 1), count(*) from public.ratings where provider_id = auth.uid();
$$;

-- Admin view of a request's reports, with the provider's note.
create or replace function public.admin_request_reports(p_request_id uuid)
returns setof public.reports language plpgsql stable security definer set search_path = public as $$
begin
  perform public.require_admin();
  return query select * from public.reports where request_id = p_request_id order by uploaded_at desc;
end;
$$;

grant execute on function
  public.provider_mark_attending(uuid),
  public.provider_submit_report(uuid, text, text),
  public.admin_return_report(uuid, text),
  public.admin_release_report(uuid, text, text),
  public.client_reports(uuid),
  public.admin_complete_request(uuid),
  public.admin_set_client_invoice(uuid, public.invoice_status, text),
  public.admin_billing_list(),
  public.client_rate_provider(uuid, integer, text),
  public.provider_rating_summary(),
  public.admin_request_reports(uuid),
  public.can_upload_report(text),
  public.can_read_released_report(text)
to authenticated;

revoke execute on function public.require_nominee(uuid), public.lock_report(uuid) from public, anon, authenticated;
