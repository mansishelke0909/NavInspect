"""Upgrade test for migration 8: requests part-way through the old order (quote first, admin-set provider rate)
carry on after migration 8 is applied. Builds its own database "navix_upgrade" with migrations 1 to 7,
creates old-style requests, applies migration 8 and checks them.
Usage: python3 supabase/tests/run_upgrade8_tests.py "<psql connection args without -d>"
"""
import glob, subprocess, sys, uuid

BASE = sys.argv[1] if len(sys.argv) > 1 else "-h /home/claude/.pgtest -p 54329 -U postgres"
PSQL = BASE + " -d navix_upgrade"
results = []

def sh(args):
    p = subprocess.run(["psql", *BASE.split(), "-X", "-q", "-v", "ON_ERROR_STOP=1", *args], capture_output=True, text=True)
    if p.returncode: raise SystemExit("setup failed: " + p.stderr)

def run(sql, uid=None, role="authenticated"):
    prefix, claims = "", None
    if role:
        claims = '{"sub":"%s","role":"%s"}' % (uid, role) if uid else '{"role":"%s"}' % role
        prefix = f"set role {role}; select set_config('request.jwt.claims', '{claims}', false);\n"
    p = subprocess.run(["psql", *PSQL.split(), "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-c", prefix + sql], capture_output=True, text=True)
    out = [l for l in p.stdout.strip().splitlines() if l != "" and l != claims]
    return p.returncode == 0, (out[-1] if out else ""), p.stderr.strip()

def db(sql):
    ok, val, err = run(sql, role=None)
    if not ok: raise SystemExit("setup failed: " + err)
    return val

def step(sql, uid):
    ok, val, err = run(sql, uid)
    if not ok: raise SystemExit(f"step failed: {sql}\n{err}")
    return val

def check(name, ok, detail=""):
    results.append(ok)
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  -> {detail}"))

def expect_ok(name, sql, uid, want=None):
    ok, val, err = run(sql, uid)
    check(name, ok and (want is None or val == str(want)), err or f"got {val!r}, want {want!r}")
    return val

# --- Database with migrations 1 to 7 only -------------------------------------------------------------
sh(["-c", "drop database if exists navix_upgrade", "-c", "create database navix_upgrade"])
migrations = sorted(glob.glob("supabase/migrations/*.sql"))
eighth = [m for m in migrations if m.split("/")[-1].startswith("20261023000008")][0]
for f in ["supabase/tests/local_supabase_shim.sql", "supabase/tests/local_storage_shim.sql"] + [m for m in migrations if m < eighth] + ["supabase/seed.sql"]:
    sh(["-d", "navix_upgrade", "-f", f])
db("insert into public.ports (code, country_code, country, name, name_ascii, lat, lon) values ('SGSIN', 'SG', 'Singapore', 'Singapore', 'Singapore', 1.2833, 103.85)")

U = {k: str(uuid.uuid4()) for k in ["client", "admin", "pA", "pB"]}
for k, v in U.items():
    role = "provider" if k.startswith("p") else "client"
    db(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{k}\"}}')")
db(f"update public.profiles set role = 'admin' where id = '{U['admin']}'")
SIRE = db("select id from public.service_types where name = 'SIRE 2.0 inspection'")
for k in ["pA", "pB"]:
    db(f"insert into public.provider_services values ('{U[k]}', '{SIRE}')")
    db(f"insert into public.provider_ports values ('{U[k]}', 'SGSIN')")
    db(f"update public.providers set vetting_status = 'approved', kind = 'surveyor' where id = '{U[k]}'")
C, ADM, A, B = U["client"], U["admin"], U["pA"], U["pB"]
eta = "(now() at time zone 'UTC' + interval '5 days')::timestamp"
etd = "(now() at time zone 'UTC' + interval '7 days')::timestamp"

def offer_of(rid, pid):
    return db(f"select id from public.offers where request_id = '{rid}' and provider_id = '{pid}'")

def old_offered(vessel):
    rid = step(f"select id from public.post_request('{vessel}', '1000017', '{SIRE}', 'SGSIN', {eta}, {etd})", C)
    step(f"select public.admin_send_quote('{rid}', 'USD', 1500)", ADM)
    step(f"select public.client_decide_quote('{rid}', true)", C)
    step(f"select public.admin_offer_job('{rid}', array['{A}','{B}']::uuid[], 'USD', 900)", ADM)
    return rid

# Old order: one offered with an awaiting reply, one nominated, one approved.
R_OFFERED = old_offered("MT Waiting")
R_NOMINATED = old_offered("MT Nominated")
step(f"select public.provider_reply_offer('{offer_of(R_NOMINATED, A)}', true)", A)
step(f"select public.admin_nominate('{R_NOMINATED}', '{A}')", ADM)
R_APPROVED = old_offered("MT Approved")
step(f"select public.provider_reply_offer('{offer_of(R_APPROVED, A)}', true)", A)
step(f"select public.admin_nominate('{R_APPROVED}', '{A}')", ADM)
step(f"select public.client_decide_nominee('{R_APPROVED}', true)", C)

# --- Apply migration 8 ------------------------------------------------------------------------------
sh(["-d", "navix_upgrade", "-f", eighth])
check("Migration 8 applies on top of old-order requests", True)

# Offered (old order): provider accepts the admin's rate without giving a fee, admin nominates, client approves.
expect_ok("Old offer keeps its rate when the provider accepts", f"select reply || ' ' || amount from public.provider_reply_offer('{offer_of(R_OFFERED, A)}', true)", A, "accepted 900.00")
expect_ok("Old offered request (quote accepted) can be nominated", f"select status from public.admin_nominate('{R_OFFERED}', array['{A}']::uuid[])", ADM, "nominated")
expect_ok("Client approves it", f"select status from public.client_choose_nominee('{R_OFFERED}', '{A}')", C, "approved")

# Nominated (old order): the nominee carries over and the client can still approve.
expect_ok("Old nominee is waiting for the client, with no fixed nominee yet", f"select coalesce(nominee_id::text, 'none') from public.requests where id = '{R_NOMINATED}'", ADM, "none")
expect_ok("Client sees the old nominee", f"select string_agg(full_name, ',') from public.client_nominee('{R_NOMINATED}')", C, "pA")
expect_ok("Provider still sees 'nominated'", f"select my_status from public.provider_jobs() where request_id = '{R_NOMINATED}'", A, "nominated")
expect_ok("Old one-step approval still works", f"select status from public.client_decide_nominee('{R_NOMINATED}', true)", C, "approved")

# Approved (old order): unchanged.
expect_ok("Approved job keeps its nominee", f"select nominee_id = '{A}' from public.requests where id = '{R_APPROVED}'", ADM, "t")
expect_ok("Approved provider still sees the vessel", f"select vessel_name || '/' || my_status from public.provider_jobs() where request_id = '{R_APPROVED}'", A, "MT Approved/confirmed")
expect_ok("Client still sees the approved provider's contact", f"select email from public.client_nominee('{R_APPROVED}')", C, "pA@example.com")
expect_ok("Provider B (never chosen) shows not selected", f"select my_status from public.provider_jobs() where request_id = '{R_APPROVED}'", B, "not_selected")

sh(["-c", "drop database navix_upgrade"])
print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
