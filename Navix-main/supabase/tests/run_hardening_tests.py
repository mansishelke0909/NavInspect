"""Security hardening tests (migrations 15 and 16): function and table rights, offers, input limits, audit log.
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_hardening_tests.py "<psql connection args>"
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
    claims_line = claims if role else None
    out = [l for l in p.stdout.strip().splitlines() if l != "" and l != claims_line]
    return p.returncode == 0, (out[-1] if out else ""), p.stderr.strip()

def db(sql):
    ok, val, err = run(sql, role=None)
    if not ok: raise SystemExit("setup failed: " + err)
    return val

def check(name, ok, detail=""):
    results.append(ok)
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  -> {detail}"))

def expect_ok(name, sql, uid, want=None):
    ok, val, err = run(sql, uid)
    check(name, ok and (want is None or val == str(want)), err or f"got {val!r}, want {want!r}")
    return val

def expect_error(name, sql, uid, contains):
    ok, val, err = run(sql, uid)
    check(name, (not ok) and contains.lower() in err.lower(), err or f"no error, got {val!r}")

def step(sql, uid):
    ok, val, err = run(sql, uid)
    if not ok: raise SystemExit(f"step failed: {sql}\n{err}")
    return val

# --- Setup --------------------------------------------------------------------------------------
U = {k: str(uuid.uuid4()) for k in ["client", "client2", "admin", "pA", "pB"]}
for k, v in U.items():
    role = "provider" if k.startswith("p") else "client"
    db(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{k}\"}}')")
db(f"update public.profiles set role = 'admin' where id = '{U['admin']}'")
SIRE = db("select id from public.service_types where name = 'SIRE 2.0 inspection'")
for k in ["pA", "pB"]:
    db(f"insert into public.provider_services values ('{U[k]}', '{SIRE}')")
    db(f"insert into public.provider_ports values ('{U[k]}', 'SGSIN')")
    db(f"update public.providers set vetting_status = 'approved', kind = 'surveyor' where id = '{U[k]}'")
C, C2, ADM, A, B = U["client"], U["client2"], U["admin"], U["pA"], U["pB"]
eta = "(now() at time zone 'UTC' + interval '5 days')::timestamp"
etd = "(now() at time zone 'UTC' + interval '7 days')::timestamp"

def offer_of(rid, pid):
    return db(f"select id from public.offers where request_id = '{rid}' and provider_id = '{pid}'")

def expect_anon_error(name, sql, contains="permission denied"):
    ok, val, err = run(sql, None, role="anon")
    check(name, (not ok) and contains.lower() in err.lower(), err or f"no error, got {val!r}")

# --- 1. Signed-out visitors cannot run any database function ------------------------------------
anon_fns = db("""select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace
                  and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')
                  and has_function_privilege('anon', p.oid, 'execute')""")
check("No app function is callable by a signed-out visitor", anon_fns == "0", f"{anon_fns} callable")
expect_anon_error("Signed-out visitor cannot list provider jobs", "select * from public.provider_jobs()")
expect_anon_error("Signed-out visitor cannot post a request", f"select public.post_request('X', '1234567', '{SIRE}', 'SGSIN', {eta}, {etd})")
expect_anon_error("Signed-out visitor cannot check a port's local time", "select public.port_local_now('SGSIN')")
check("Trigger functions are not callable by signed-in users",
      db("select has_function_privilege('authenticated', 'public.handle_new_user()', 'execute')") == "f")
check("The sender keeps its functions", db("select has_function_privilege('service_role', 'public.claim_deliveries(integer)', 'execute')") == "t")
check("A function added later is not callable by signed-out visitors",
      db("create function public.zz_probe() returns int language sql as 'select 1'; select has_function_privilege('anon', 'public.zz_probe()', 'execute')") == "f")
db("drop function public.zz_probe()")
check("Every security-definer function puts pg_temp last", db("""select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.prosecdef
      and not (coalesce(p.proconfig, '{}') @> array['search_path=public, pg_temp'])""") == "0")

check("Every app function has a fixed search path (Security Advisor lint 0011)", db("""select count(*) from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proconfig is null
      and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e')""") == "0")

# --- 2. Table rights ----------------------------------------------------------------------------
expect_error("Signed-in user cannot truncate a table", "truncate public.requests", C, "permission denied")
expect_anon_error("Signed-out visitor cannot read requests", "select count(*) from public.requests")

# --- Signed-in users keep working -----------------------------------------------------------------
R = step(f"select id from public.post_request('MT Hardening', '9123456', '{SIRE}', 'SGSIN', {eta}, {etd})", C)
expect_ok("Client still posts requests", f"select count(*) from public.requests where id = '{R}'", C, 1)
step(f"select public.admin_offer_job('{R}', array['{A}','{B}']::uuid[])", ADM)
expect_ok("Provider still sees the enquiry in their job list", f"select count(*) from public.provider_jobs() where request_id = '{R}'", A, 1)
expect_ok("Provider still sends a fee", f"select reply from public.provider_reply_offer('{offer_of(R, A)}', true, 'USD', 800)", A, "accepted")

# --- 4. Offers ----------------------------------------------------------------------------------
expect_ok("Provider cannot read the offers table directly", "select count(*) from public.offers", A, 0)
expect_ok("Admin still reads offers", f"select count(*) from public.offers where request_id = '{R}'", ADM, 2)

# --- 5. Input limits ----------------------------------------------------------------------------
expect_error("A very long name is refused", "update public.profiles set full_name = repeat('x', 121) where id = auth.uid()", C, "profiles_full_name_length")
expect_error("A phone number with letters or script is refused", "update public.profiles set phone = '<script>' where id = auth.uid()", C, "profiles_phone_format")
expect_ok("A normal phone number is accepted", "update public.profiles set phone = '+65 6123-4567', whatsapp = '+91 (983) 560 9844' where id = auth.uid(); select phone from public.profiles where id = auth.uid()", C, "+65 6123-4567")
expect_error("Very long provider experience is refused", "update public.providers set experience = repeat('x', 4001) where id = auth.uid()", A, "providers_experience_length")
expect_error("Very long remarks are refused", f"select public.post_request('MT Long', '9123457', '{SIRE}', 'SGSIN', {eta}, {etd}, repeat('x', 4001))", C, "requests_remarks_length")
check("Limits do not re-check rows saved before migration 15",
      db("select bool_and(not convalidated) from pg_constraint where conname in ('profiles_phone_format', 'requests_remarks_length')") == "t")

# --- 6. Audit log and last-admin guard --------------------------------------------------------------
step(f"select public.vet_provider('{B}', 'more_info', 'Upload your CV')", ADM)
expect_ok("Vetting decisions are logged with who made them",
          f"select actor_id::text || ' ' || (detail->>'to') from public.audit_log where target_id = '{B}' and action = 'vetting_changed' order by id desc limit 1", ADM, f"{ADM} more_info")
step(f"select public.admin_set_role('{C2}', 'admin')", ADM)
expect_ok("Role changes are logged", f"select detail->>'from' || '>' || (detail->>'to') from public.audit_log where target_id = '{C2}' and action = 'role_changed'", ADM, "client>admin")
expect_ok("Client cannot read the audit log", "select count(*) from public.audit_log", C, 0)
expect_ok("Provider cannot read the audit log", "select count(*) from public.audit_log", A, 0)
expect_error("Nobody can write the audit log directly", f"insert into public.audit_log (action, target_id) values ('x', '{C}')", ADM, "permission denied")
step(f"select public.admin_set_role('{C2}', 'client')", ADM)
expect_error("The only admin cannot be demoted", f"select public.admin_set_role('{ADM}', 'client')", ADM, "only Navium admin")
expect_ok("Admin is still admin", f"select role from public.profiles where id = '{ADM}'", ADM, "admin")

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
