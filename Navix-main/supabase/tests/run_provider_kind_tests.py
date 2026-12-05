"""Migration 22 tests: each service belongs to Inspectors (surveyor) or Service providers,
and a provider can only offer services of their own type.
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_provider_kind_tests.py "<psql connection args>"
"""
import subprocess, sys, uuid

PSQL = sys.argv[1] if len(sys.argv) > 1 else "-h /home/claude/.pgtest -p 54329 -U postgres -d navix"
results = []

def run(sql, uid=None, role="authenticated"):
    prefix, claims = "", None
    if role:
        claims = '{"sub":"%s","role":"%s"}' % (uid, role) if uid else '{"role":"%s"}' % role
        prefix = f"set role {role}; select set_config('request.jwt.claims', '{claims}', false);\n"
    p = subprocess.run(["psql", *PSQL.split(), "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-c", prefix + sql], capture_output=True, text=True)
    out = [l for l in p.stdout.strip().splitlines() if l != "" and l != claims]
    return p.returncode == 0, (out[-1] if out else ""), p.stderr.strip()

def admin_sql(sql):
    ok, val, err = run(sql, role=None)
    if not ok: raise SystemExit("setup failed: " + err)
    return val

def check(name, ok, detail=""):
    results.append(ok)
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  -> {detail}"))

def expect(name, sql, want, uid=None, role="authenticated"):
    ok, val, err = run(sql, uid, role)
    check(name, ok and val == str(want), err or f"got {val!r}, want {want!r}")

def expect_error(name, sql, uid, contains):
    ok, val, err = run(sql, uid)
    check(name, (not ok) and contains.lower() in err.lower(), err or f"no error, got {val!r}")

U = {k: str(uuid.uuid4()) for k in ["client", "admin", "insp", "sp", "newbie"]}
for k, v in U.items():
    role = "client" if k in ("client", "admin") else "provider"
    admin_sql(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{k}\"}}')")
admin_sql(f"update public.profiles set role = 'admin' where id = '{U['admin']}'")
admin_sql(f"update public.providers set kind = 'surveyor' where id = '{U['insp']}'")
admin_sql(f"update public.providers set kind = 'service_provider' where id = '{U['sp']}'")
INSP = admin_sql("select id from public.service_types where name = 'SIRE 2.0 inspection'")
CTM = admin_sql("select id from public.service_types where name = 'Cash to Master (CTM)'")
PAINT = admin_sql("select id from public.service_types where name = 'Marine Paints'")
ADM = U["admin"]

# The service list
expect("Existing services are carried out by inspectors",
       "select provider_kind from public.service_types where name = 'SIRE 2.0 inspection'", "surveyor", ADM)
expect("The 15 service-provider services are added",
       "select count(*) from public.service_types where provider_kind = 'service_provider'", "15", ADM)
expect("New service-provider services start offered, with no documents or rates",
       "select bool_and(active) and bool_and(required_documents = '{}') from public.service_types where provider_kind = 'service_provider'", "t", ADM)
expect("Clients see which type carries out each service",
       f"select provider_kind from public.service_types where id = '{CTM}'", "service_provider", U["client"])
expect("A service added without a type is for inspectors",
       "insert into public.service_types (name) values ('Cargo hold inspection') returning provider_kind", "surveyor", ADM)
expect("Admin adds a service for service providers",
       "insert into public.service_types (name, provider_kind) values ('Fresh water supply', 'service_provider') returning provider_kind", "service_provider", ADM)
expect("Admin changes a service's type",
       "update public.service_types set provider_kind = 'surveyor' where name = 'Fresh water supply' returning provider_kind", "surveyor", ADM)
expect_error("An unknown type is refused",
             "update public.service_types set provider_kind = 'pilot' where name = 'Fresh water supply'", ADM, "check constraint")
expect("Providers cannot change a service's type (no row updated)",
       f"with u as (update public.service_types set provider_kind = 'surveyor' where id = '{CTM}' returning id) select count(*) from u", "0", U["sp"])
expect("...and the type is unchanged", f"select provider_kind from public.service_types where id = '{CTM}'", "service_provider", ADM)

# Ticking services
expect("Inspector ticks an inspection",
       f"insert into public.provider_services values (auth.uid(), '{INSP}'); select count(*) from public.provider_services where provider_id = auth.uid()", "1", U["insp"])
expect_error("Inspector cannot tick a service-provider service",
             f"insert into public.provider_services values (auth.uid(), '{CTM}')", U["insp"], "carried out by service providers")
expect("Service provider ticks Cash to Master",
       f"insert into public.provider_services values (auth.uid(), '{CTM}'); select count(*) from public.provider_services where provider_id = auth.uid()", "1", U["sp"])
expect_error("Service provider cannot tick an inspection",
             f"insert into public.provider_services values (auth.uid(), '{INSP}')", U["sp"], "carried out by inspectors")
expect("Provider with no type yet may tick either kind",
       f"insert into public.provider_services values (auth.uid(), '{INSP}'), (auth.uid(), '{PAINT}'); select count(*) from public.provider_services where provider_id = auth.uid()", "2", U["newbie"])
expect("Choosing a type removes the services of the other type",
       f"update public.providers set kind = 'service_provider' where id = auth.uid(); select string_agg(st.name, ',') from public.provider_services ps join public.service_types st on st.id = ps.service_type_id where ps.provider_id = auth.uid()", "Marine Paints", U["newbie"])

# Changing type after approval
admin_sql(f"update public.providers set vetting_status = 'approved' where id = '{U['insp']}'")
expect("Approved inspector switches to service provider: inspection removed",
       f"update public.providers set kind = 'service_provider' where id = auth.uid(); select count(*) from public.provider_services where provider_id = auth.uid()", "0", U["insp"])
expect("...and the profile goes back to review", f"select vetting_status from public.providers where id = '{U['insp']}'", "pending", ADM)
expect("Changing experience only keeps the services",
       f"update public.providers set experience = 'Ship chandler' where id = auth.uid(); select count(*) from public.provider_services where provider_id = auth.uid()", "1", U["sp"])

# Helpers are not callable
expect("Kind check is not callable by signed-in users",
       "select has_function_privilege('authenticated', 'public.provider_service_kind_check()', 'execute')", "f", role=None)
expect("Kind change helper is not callable by anon",
       "select has_function_privilege('anon', 'public.provider_kind_changed()', 'execute')", "f", role=None)

print(f"\n{sum(results)}/{len(results)} passed")
sys.exit(0 if all(results) else 1)
