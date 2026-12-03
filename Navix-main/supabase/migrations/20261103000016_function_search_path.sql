-- Navix: fixed search path for the remaining helper functions (Supabase Security Advisor, lint 0011).
-- Run once after migration 15. Changes no behaviour: these helpers (formatting, distance, triggers)
-- already name their tables in full; this only stops a caller's search path from reaching them.
do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig
      from pg_proc p
     where p.pronamespace = 'public'::regnamespace
       and p.proconfig is null
       and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('alter function %s set search_path = public, pg_temp', f.sig);
  end loop;
end $$;
