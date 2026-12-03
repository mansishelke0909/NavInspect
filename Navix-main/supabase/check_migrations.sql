-- Navix: which migrations are applied on this database? READ-ONLY, changes nothing.
-- Paste into Supabase > SQL Editor and Run. Each row checks an object that the migration creates.
-- Run the missing migrations in number order (lowest first), one file per run, and re-run this after each.
with checks(n, file, applied) as (values
  (1,  '20261022000001_core_schema.sql',                 to_regclass('public.request_events') is not null),
  (2,  '20261022000002_security_and_phase1.sql',         to_regprocedure('public.port_local_now(char)') is not null),
  (3,  '20261022000003_phase2_settings_providers.sql',   to_regprocedure('public.port_countries()') is not null),
  (4,  '20261022000004_phase3_quotes_offers.sql',        to_regprocedure('public.distance_nm(double precision,double precision,double precision,double precision)') is not null),
  (5,  '20261023000005_phase4_reports_billing_ratings.sql', exists (select 1 from information_schema.columns where table_schema='public' and table_name='reports'  and column_name='release_note')),
  (6,  '20261023000006_notifications.sql',               to_regclass('public.notifications') is not null),
  (7,  '20261023000007_request_agent.sql',               exists (select 1 from information_schema.columns where table_schema='public' and table_name='requests' and column_name='agent')),
  (8,  '20261023000008_fees_first_and_bin.sql',          exists (select 1 from information_schema.columns where table_schema='public' and table_name='requests' and column_name='deleted_at')),
  (9,  '20261029000009_account_deletion.sql',            exists (select 1 from information_schema.columns where table_schema='public' and table_name='profiles' and column_name='deleted_at')),
  (10, '20261029000010_admin_delete_provider.sql',       exists (select 1 from pg_proc where pronamespace='public'::regnamespace and proname='admin_delete_provider')),
  (11, '20261029000011_document_names.sql',              exists (select 1 from pg_proc where pronamespace='public'::regnamespace and proname='doc_key')),
  (12, '20261029000012_fee_inclusions.sql',              exists (select 1 from information_schema.columns where table_schema='public' and table_name='offers'   and column_name='fee_includes')),
  (13, '20261030000013_unmatched_providers.sql',         exists (select 1 from pg_proc where pronamespace='public'::regnamespace and proname='admin_unmatched_providers')),
  (14, '20261101000014_report_checklist.sql',            exists (select 1 from information_schema.columns where table_schema='public' and table_name='service_types' and column_name='report_checklist')),
  (15, '20261103000015_security_hardening.sql',          to_regclass('public.audit_log') is not null),
  (16, '20261103000016_function_search_path.sql',        not exists (select 1 from pg_proc p where p.pronamespace='public'::regnamespace and p.proconfig is null
                                                                       and not exists (select 1 from pg_depend d where d.objid=p.oid and d.deptype='e'))),
  (17, '20261103000017_quote_terms_catchup.sql',         exists (select 1 from information_schema.columns where table_schema='public' and table_name='quotes'   and column_name='includes')),
  (18, '20261103000018_provider_privacy_documents.sql',  exists (select 1 from information_schema.columns where table_schema='public' and table_name='provider_documents' and column_name='client_path')),
  (19, '20261103000019_contact_privacy_experience.sql',  exists (select 1 from information_schema.columns where table_schema='public' and table_name='providers' and column_name='client_experience')),
  (20, '20261105000020_admin_clients.sql',               exists (select 1 from pg_proc where pronamespace='public'::regnamespace and proname='admin_list_clients')),
  (21, '20261105000021_disembark_report_clock.sql',      exists (select 1 from information_schema.columns where table_schema='public' and table_name='requests' and column_name='disembarked_at'))
)
select n, file, case when applied then 'applied' else 'MISSING - run this' end as status
from checks order by n;
