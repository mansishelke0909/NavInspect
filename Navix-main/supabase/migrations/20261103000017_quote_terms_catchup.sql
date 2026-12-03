-- Navix: the quote part of migration 12, for databases that ran its first version (3 Nov 2026).
-- Migration 12 first shipped with the provider's fee inclusions only; the admin quote's included /
-- not included items and notes were added to the same file later. The live database has the first
-- version, so admin_send_quote still takes 3 parameters and quotes has no includes / excludes / notes.
-- Safe to run on any database with migrations 1 to 12: each step is skipped when already in place.

alter table public.quotes
  add column if not exists includes text[] not null default '{}',
  add column if not exists excludes text[] not null default '{}',
  add column if not exists notes text;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'quotes_notes_length') then
    alter table public.quotes add constraint quotes_notes_length check (notes is null or char_length(notes) <= 2000);
  end if;
end $$;

-- Checks a list of included and excluded items and notes; raises the error the user sees.
create or replace function public.check_fee_terms(p_includes text[], p_excludes text[], p_notes text)
returns void language plpgsql immutable set search_path = public, pg_temp as $$
begin
  if cardinality(p_includes) > 30 or cardinality(p_excludes) > 30 then raise exception 'List at most 30 items as included and 30 as excluded.' using errcode = '22023'; end if;
  if exists (select 1 from unnest(p_includes || p_excludes) i where char_length(i) > 80) then
    raise exception 'Keep each included or excluded item under 80 characters; use the notes for more detail.' using errcode = '22023';
  end if;
  if exists (select 1 from unnest(p_includes) a join unnest(p_excludes) b on lower(a) = lower(b)) then
    raise exception 'An item cannot be both included and excluded.' using errcode = '22023';
  end if;
  if char_length(p_notes) > 2000 then raise exception 'Keep the notes under 2,000 characters.' using errcode = '22023'; end if;
end;
$$;

-- Admin's quote with included / not included items and notes for the client (as in migration 12).
drop function if exists public.admin_send_quote(uuid, public.currency_code, numeric);
create or replace function public.admin_send_quote(p_request_id uuid, p_currency public.currency_code, p_amount numeric,
                                                   p_includes text[] default null, p_excludes text[] default null, p_notes text default null)
returns public.quotes language plpgsql security definer set search_path = public, pg_temp as $$
declare r public.requests; q public.quotes; inc text[]; exc text[]; notes text;
begin
  perform public.require_admin();
  if p_amount is null or p_amount <= 0 then raise exception 'Enter a quote amount above zero.' using errcode = '22023'; end if;
  inc := public.clean_fee_items(p_includes);
  exc := public.clean_fee_items(p_excludes);
  notes := nullif(trim(coalesce(p_notes, '')), '');
  perform public.check_fee_terms(inc, exc, notes);
  r := public.lock_request(p_request_id, array['submitted', 'offered', 'quote_declined']::public.request_status[]);
  if exists (select 1 from public.quotes where request_id = r.id and decision = 'accepted') then
    raise exception 'The client has already accepted a quote for this request.' using errcode = '22023';
  end if;
  insert into public.quotes (request_id, currency, amount, includes, excludes, notes)
    values (r.id, p_currency, round(p_amount, 2), inc, exc, notes) returning * into q;
  update public.requests set status = 'quoted', updated_at = now() where id = r.id;
  perform public.log_event(r.id, 'quoted', jsonb_build_object('currency', q.currency, 'amount', q.amount));
  return q;
end;
$$;

revoke execute on function public.admin_send_quote(uuid, public.currency_code, numeric, text[], text[], text) from public, anon;
grant execute on function public.admin_send_quote(uuid, public.currency_code, numeric, text[], text[], text) to authenticated;
revoke execute on function public.check_fee_terms(text[], text[], text) from public, anon, authenticated;
