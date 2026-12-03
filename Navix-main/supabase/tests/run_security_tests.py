"""Security and rule tests for the Navix database, run against a local Postgres that has
the Supabase shim, migrations, seed and ports loaded.

Each test runs as a real signed-in role (authenticated + a user id), the same way
Supabase evaluates requests from the app.

Usage: python3 supabase/tests/run_security_tests.py "<psql connection args>"
"""
import subprocess, sys, uuid

PSQL = sys.argv[1] if len(sys.argv) > 1 else "-h /home/claude/.pgtest -p 54329 -U postgres -d navix"
results = []

def run(sql, uid=None, role="authenticated"):
    prefix = ""
    if role:
        claims = '{"sub":"%s","role":"%s"}' % (uid, role) if uid else '{"role":"%s"}' % role
        prefix = f"set role {role}; select set_config('request.jwt.claims', '{claims}', false);\n"
    p = subprocess.run(["psql", *PSQL.split(), "-X", "-q", "-At", "-v", "ON_ERROR_STOP=1", "-c", prefix + sql],
                       capture_output=True, text=True)
    out = [l for l in p.stdout.strip().splitlines() if l != ""]
    return p.returncode == 0, (out[-1] if out else ""), p.stderr.strip()

def check(name, ok, detail=""):
    results.append((name, ok, detail))
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  -> {detail}"))

def expect_ok(name, sql, uid, want=None, role="authenticated"):
    ok, val, err = run(sql, uid, role)
    check(name, ok and (want is None or val == str(want)), err or f"got {val!r}, want {want!r}")
    return val

def expect_error(name, sql, uid, contains, role="authenticated"):
    ok, val, err = run(sql, uid, role)
    check(name, (not ok) and contains.lower() in err.lower(), err or f"no error, got {val!r}")

# --- Users (created as Supabase Auth would) ---------------------------------------
users = {k: str(uuid.uuid4()) for k in ["client1", "client2", "provider1", "admin1", "sneaky"]}
meta = {"client1": '{"role":"client","full_name":"Client One"}', "client2": '{"role":"client"}',
        "provider1": '{"role":"provider","full_name":"Capt. Test"}', "admin1": '{"role":"client"}',
        "sneaky": '{"role":"admin"}'}
for k, v in users.items():
    run(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{meta[k]}')", role=None)
run(f"update public.profiles set role = 'admin' where id = '{users['admin1']}'", role=None)

C1, C2, P1, A1, SN = (users[k] for k in ["client1", "client2", "provider1", "admin1", "sneaky"])
svc = run("select id from public.service_types where name = 'SIRE 2.0 inspection'", role=None)[1]

# --- Sign-up -------------------------------------------------------------------
expect_ok("Sign-up as provider creates a provider record", "select vetting_status from public.providers where id = auth.uid()", P1, "pending")
expect_ok("Sign-up asking for admin becomes a client", "select role from public.profiles where id = auth.uid()", SN, "client")

# --- Profiles ----------------------------------------------------------------------
expect_ok("Client edits own name", "update public.profiles set full_name = 'C One' where id = auth.uid(); select full_name from public.profiles where id = auth.uid()", C1, "C One")
expect_error("Client cannot change own role", "update public.profiles set role = 'admin' where id = auth.uid()", C1, "permission denied")
expect_ok("Client cannot see other profiles", "select count(*) from public.profiles", C1, 1)
expect_ok("Admin sees all profiles", "select count(*) >= 5 from public.profiles", A1, "t")
expect_error("Client cannot promote anyone", f"select public.admin_set_role('{C1}', 'admin')", C1, "Only admin")
expect_ok("Admin can change a role", f"select role from public.admin_set_role('{C2}', 'client')", A1, "client")

# --- Ports -------------------------------------------------------------------------
expect_ok("Signed-in user reads ports", "select count(*) from public.ports", C1, 17520)
expect_error("Signed-out visitor cannot read ports", "select count(*) from public.ports", None, "permission denied", role="anon")
expect_ok("Client cannot mark a major port (no rows changed)", "with u as (update public.ports set is_major = true where code = 'SGSIN' returning 1) select count(*) from u", C1, 0)
expect_ok("Admin marks a major port", "update public.ports set is_major = true where code = 'SGSIN'; select is_major from public.ports where code = 'SGSIN'", A1, "t")
expect_error("Admin cannot set an impossible latitude", "update public.ports set lat = 95, lon = 120, coords_source = 'admin' where code = 'PHMNL'", A1, "check constraint")
expect_ok("Admin adds coordinates where missing", "update public.ports set lat = 14.5995, lon = 120.9842, coords_source = 'admin' where code = 'PHMNL'; select lat from public.ports where code = 'PHMNL'", A1, "14.5995")
expect_error("Port name cannot be edited, even by admin", "update public.ports set name = 'X' where code = 'SGSIN'", A1, "permission denied")

# --- Rate card and service types --------------------------------------------------------------
expect_ok("Admin adds a rate card entry", f"insert into public.rate_card (service_type_id, currency, client_price, provider_rate) values ('{svc}', 'USD', 1500, 900); select count(*) from public.rate_card", A1, 1)
expect_ok("Client cannot see the rate card", "select count(*) from public.rate_card", C1, 0)
expect_ok("Provider cannot see the rate card", "select count(*) from public.rate_card", P1, 0)
expect_error("Client cannot add a rate card entry", f"insert into public.rate_card (service_type_id, currency, client_price) values ('{svc}', 'SGD', 1)", C1, "row-level security")
expect_error("Client cannot add a service type", "insert into public.service_types (name) values ('Fake')", C1, "row-level security")
expect_ok("Admin sets time limits for a service", f"update public.service_types set reply_hours = 12, approval_hours = 24, review_hours = 48 where id = '{svc}'; select reply_hours from public.service_types where id = '{svc}'", A1, 12)

# --- Posting requests (Spec B) -----------------------------------------------------------
post = "select ref from public.post_request('MT Coral Bay', '{imo}', '%s', '{port}', {eta}, {etd}, 'remarks')" % svc
future = "(now() at time zone 'UTC' + interval '3 days')::timestamp"
later = "(now() at time zone 'UTC' + interval '5 days')::timestamp"
ref = expect_ok("Client posts a valid request", post.format(imo="1000017", port="SGSIN", eta=future, etd=later), C1)
check("Request gets an NVX reference", ref.startswith("NVX-"), ref)
expect_error("IMO with 6 digits is refused", post.format(imo="123456", port="SGSIN", eta=future, etd=later), C1, "7 digits")
expect_error("ETD before ETA is refused", post.format(imo="1000017", port="SGSIN", eta=later, etd=future), C1, "ETD must be after")
expect_error("ETA in the past is refused", post.format(imo="1000017", port="SGSIN", eta="(now() - interval '2 days')::timestamp", etd=later), C1, "future")
expect_error("Unknown port is refused", post.format(imo="1000017", port="ZZZZZ", eta=future, etd=later), C1, "port of call")
expect_error("Provider cannot post a request", post.format(imo="1000017", port="SGSIN", eta=future, etd=later), P1, "Only clients")
expect_error("Client cannot insert a request directly", f"insert into public.requests (client_id, vessel_name, imo, service_type_id, port_code, eta_local, etd_local) values (auth.uid(), 'X', '1234567', '{svc}', 'SGSIN', now(), now() + interval '1 day')", C1, "permission denied")
expect_error("Client cannot change status directly", "update public.requests set status = 'completed'", C1, "permission denied")

# --- Who sees which request ----------------------------------------------------------------
expect_ok("Client sees own request", "select count(*) from public.requests", C1, 1)
expect_ok("Other client sees nothing", "select count(*) from public.requests", C2, 0)
expect_ok("Provider sees no requests directly", "select count(*) from public.requests", P1, 0)
expect_ok("Admin sees every request", "select count(*) from public.requests", A1, 1)
expect_ok("Client sees the request history", "select kind from public.request_events limit 1", C1, "submitted")
expect_ok("Other client sees no history", "select count(*) from public.request_events", C2, 0)

# --- Cancelling ----------------------------------------------------------------------
rid = run("select id from public.requests limit 1", C1)[1]
expect_error("Another client cannot cancel it", f"select public.cancel_request('{rid}')", C2, "not found")
expect_ok("Owner cancels it", f"select status from public.cancel_request('{rid}')", C1, "cancelled")
expect_error("A cancelled request cannot be cancelled again", f"select public.cancel_request('{rid}')", C1, "no longer")

# --- Providers (Spec A) --------------------------------------------------------------------
expect_error("Provider cannot approve itself", "update public.providers set vetting_status = 'approved' where id = auth.uid()", P1, "permission denied")
run(f"update public.providers set vetting_status = 'approved' where id = '{P1}'", role=None)
expect_ok("Editing an approved profile sends it back to review", "update public.providers set experience = 'Master Mariner' where id = auth.uid(); select vetting_status from public.providers where id = auth.uid()", P1, "pending")
expect_ok("Provider adds a covered port", "insert into public.provider_ports values (auth.uid(), 'SGSIN'); select count(*) from public.provider_ports", P1, 1)
expect_error("Provider cannot add ports for someone else", f"insert into public.provider_ports values ('{C1}', 'SGSIN')", P1, "row-level security")
expect_ok("Client cannot see provider records", "select count(*) from public.providers", C1, 0)

# --- Companies ----------------------------------------------------------------------
expect_ok("Client sets company", "select name from public.set_my_company('Sample Shipping Co.')", C1, "Sample Shipping Co.")
expect_ok("Client sees own company only", "select count(*) from public.companies", C1, 1)
expect_ok("Other client sees no company", "select count(*) from public.companies", C2, 0)

passed = sum(1 for _, ok, _ in results if ok)
print(f"\n{passed} of {len(results)} checks passed")
sys.exit(0 if passed == len(results) else 1)
