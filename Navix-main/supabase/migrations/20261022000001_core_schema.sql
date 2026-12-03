-- Navix core schema
-- Source of truth: "Navix — Feature Map & Specs" (22 Oct 2026).
-- Runs on Supabase (Postgres 15+). Relies on Supabase's auth.users, auth.uid() and the
-- anon / authenticated roles.

create extension if not exists pgcrypto;

-- ---------------------------------------------------------------------------
-- Enumerations
-- ---------------------------------------------------------------------------
create type public.user_role as enum ('client', 'provider', 'admin');
create type public.vetting_status as enum ('pending', 'approved', 'rejected', 'more_info');
create type public.currency_code as enum ('USD', 'SGD', 'EUR', 'INR');
create type public.request_status as enum (
  'submitted', 'quoted', 'quote_accepted', 'quote_declined', 'offered', 'nominated',
  'approved', 'attending', 'report_under_review', 'report_released', 'completed',
  'cancelled', 'closed'
);
create type public.offer_reply as enum ('awaiting', 'accepted', 'declined');
create type public.report_status as enum ('under_review', 'returned', 'released');

-- ---------------------------------------------------------------------------
-- People and companies
-- ---------------------------------------------------------------------------
create table public.companies (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (length(trim(name)) > 0),
  created_at  timestamptz not null default now()
);

create table public.profiles (
  id          uuid primary key references auth.users (id) on delete cascade,
  role        public.user_role not null default 'client',
  full_name   text,
  company_id  uuid references public.companies (id),
  phone       text,
  whatsapp    text,
  created_at  timestamptz not null default now()
);

-- Admin check used by row-level security. SECURITY DEFINER so it can read profiles
-- without being blocked by the profiles policies themselves.
create or replace function public.is_admin()
returns boolean
language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.profiles where id = auth.uid() and role = 'admin');
$$;

create or replace function public.my_role()
returns public.user_role
language sql stable security definer set search_path = public
as $$
  select role from public.profiles where id = auth.uid();
$$;

-- New sign-ups become a client or a provider (from sign-up metadata). Never admin:
-- admins are promoted by an existing admin or from the database console.
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  wanted text := coalesce(new.raw_user_meta_data ->> 'role', 'client');
  r public.user_role := case when wanted = 'provider' then 'provider'::public.user_role else 'client'::public.user_role end;
begin
  insert into public.profiles (id, role, full_name)
  values (new.id, r, nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''));
  if r = 'provider' then
    insert into public.providers (id) values (new.id);
  end if;
  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- Reference data set by admin
-- ---------------------------------------------------------------------------
create table public.ports (
  code          char(5) primary key check (code ~ '^[A-Z]{2}[A-Z2-9]{3}$'),
  country_code  char(2) not null,
  country       text not null,
  name          text not null,
  name_ascii    text not null,
  alt_names     text[] not null default '{}',   -- other-language names for the same code
  subdivision   text,
  function      text,
  status        text,
  time_zone     text,                  -- IANA name, filled by admin where known
  lat           double precision check (lat between -90 and 90),
  lon           double precision check (lon between -180 and 180),
  is_major      boolean not null default false,
  coords_source text not null default 'unlocode' check (coords_source in ('unlocode', 'admin')),
  updated_at    timestamptz not null default now(),
  check ((lat is null) = (lon is null))
);
create index ports_country_idx on public.ports (country_code);
create index ports_major_idx on public.ports (is_major) where is_major;
create index ports_search_idx on public.ports (lower(name_ascii) text_pattern_ops);

create table public.service_types (
  id                  uuid primary key default gen_random_uuid(),
  name                text not null unique check (length(trim(name)) > 0),
  required_documents  text[] not null default '{}',
  reply_hours         integer check (reply_hours > 0),
  approval_hours      integer check (approval_hours > 0),
  review_hours        integer check (review_hours > 0),
  active              boolean not null default true,
  created_at          timestamptz not null default now()
);

create table public.rate_card (
  service_type_id uuid not null references public.service_types (id) on delete cascade,
  currency        public.currency_code not null,
  client_price    numeric(12, 2) check (client_price > 0),
  provider_rate   numeric(12, 2) check (provider_rate > 0),
  valid_from      date not null default current_date,
  primary key (service_type_id, currency, valid_from)
);

-- ---------------------------------------------------------------------------
-- Providers
-- ---------------------------------------------------------------------------
create table public.providers (
  id              uuid primary key references public.profiles (id) on delete cascade,
  kind            text check (kind in ('surveyor', 'service_provider')),
  experience      text,
  vetting_status  public.vetting_status not null default 'pending',
  vetting_reason  text,
  vetted_at       timestamptz,
  updated_at      timestamptz not null default now()
);

create table public.provider_documents (
  id               uuid primary key default gen_random_uuid(),
  provider_id      uuid not null references public.providers (id) on delete cascade,
  doc_type         text not null,
  file_path        text not null,          -- path in the private "provider-documents" bucket
  expires_on       date,
  service_type_id  uuid references public.service_types (id),
  uploaded_at      timestamptz not null default now()
);

create table public.provider_ports (
  provider_id uuid not null references public.providers (id) on delete cascade,
  port_code   char(5) not null references public.ports (code),
  primary key (provider_id, port_code)
);

create table public.provider_services (
  provider_id     uuid not null references public.providers (id) on delete cascade,
  service_type_id uuid not null references public.service_types (id),
  primary key (provider_id, service_type_id)
);

-- ---------------------------------------------------------------------------
-- Requests and their lifecycle
-- ---------------------------------------------------------------------------
create sequence public.request_ref_seq start 101;

create table public.requests (
  id               uuid primary key default gen_random_uuid(),
  ref              text not null unique default ('NVX-' || lpad(nextval('public.request_ref_seq')::text, 6, '0')),
  client_id        uuid not null references public.profiles (id),
  company_id       uuid references public.companies (id),
  vessel_name      text not null check (length(trim(vessel_name)) > 0),
  imo              char(7) not null check (imo ~ '^[0-9]{7}$'),
  service_type_id  uuid not null references public.service_types (id),
  port_code        char(5) not null references public.ports (code),
  eta_local        timestamp not null,     -- port local time, as entered
  etd_local        timestamp not null,
  remarks          text,
  status           public.request_status not null default 'submitted',
  nominee_id       uuid references public.providers (id),
  reply_by         timestamptz,
  approve_by       timestamptz,
  review_by        timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  check (etd_local > eta_local)
);
create index requests_client_idx on public.requests (client_id, created_at desc);
create index requests_status_idx on public.requests (status);

create table public.quotes (
  id          uuid primary key default gen_random_uuid(),
  request_id  uuid not null references public.requests (id) on delete cascade,
  currency    public.currency_code not null,
  amount      numeric(12, 2) not null check (amount > 0),
  sent_at     timestamptz not null default now(),
  decision    text check (decision in ('accepted', 'declined')),
  decided_at  timestamptz
);

create table public.offers (
  id           uuid primary key default gen_random_uuid(),
  request_id   uuid not null references public.requests (id) on delete cascade,
  provider_id  uuid not null references public.providers (id),
  currency     public.currency_code not null,
  amount       numeric(12, 2) not null check (amount > 0),
  reply_by     timestamptz,
  reply        public.offer_reply not null default 'awaiting',
  replied_at   timestamptz,
  rejected_by_client boolean not null default false,
  rejection_reason   text,
  created_at   timestamptz not null default now(),
  unique (request_id, provider_id)
);

create table public.reports (
  id             uuid primary key default gen_random_uuid(),
  request_id     uuid not null references public.requests (id) on delete cascade,
  file_path      text not null,            -- path in the private "reports" bucket
  status         public.report_status not null default 'under_review',
  admin_comment  text,
  uploaded_at    timestamptz not null default now(),
  reviewed_at    timestamptz
);

create table public.billing (
  request_id             uuid primary key references public.requests (id) on delete cascade,
  client_invoiced_at     timestamptz,     -- status only; the invoice itself is not stored
  provider_invoice_path  text,
  provider_paid_at       timestamptz
);

create table public.ratings (
  request_id   uuid primary key references public.requests (id) on delete cascade,
  provider_id  uuid not null references public.providers (id),
  score        smallint not null check (score between 1 and 5),
  comment      text,
  created_at   timestamptz not null default now()
);

create table public.request_events (
  id          bigint generated always as identity primary key,
  request_id  uuid not null references public.requests (id) on delete cascade,
  actor_id    uuid references public.profiles (id),
  kind        text not null,
  detail      jsonb not null default '{}',
  created_at  timestamptz not null default now()
);
create index request_events_request_idx on public.request_events (request_id, created_at);

-- The trigger is created after providers exists.
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();
