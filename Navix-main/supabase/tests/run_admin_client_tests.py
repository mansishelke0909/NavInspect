"""Admin lists and deletes clients (migration 20).
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_admin_client_tests.py "<psql connection args>"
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
U = {k: str(uuid.uuid4()) for k in ["c1", "c2", "c3", "c4", "adm", "pA"]}
for k, v in U.items():
    role = "provider" if k.startswith("p") else "client"
    db(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{k}\"}}')")
db(f"update public.profiles set role = 'admin' where id = '{U['adm']}'")
SIRE = db("select id from public.service_types where name = 'SIRE 2.0 inspection'")
db(f"insert into public.provider_services values ('{U['pA']}', '{SIRE}')")
db(f"insert into public.provider_ports values ('{U['pA']}', 'SGSIN')")
db(f"update public.providers set vetting_status = 'approved', kind = 'surveyor' where id = '{U['pA']}'")
C1, C2, C3, C4, ADM, A = U["c1"], U["c2"], U["c3"], U["c4"], U["adm"], U["pA"]
eta = "(now() at time zone 'UTC' + interval '5 days')::timestamp"
etd = "(now() at time zone 'UTC' + interval '7 days')::timestamp"
DEL = lambda cid: f"select array_to_string(public.admin_delete_client('{cid}'), ',')"
LIST = "select count(*) from public.admin_list_clients()"

def offer_of(rid, pid):
    return db(f"select id from public.offers where request_id = '{rid}' and provider_id = '{pid}'")

def ref_of(rid):
    return db(f"select ref from public.requests where id = '{rid}'")

def post(c, vessel):
    return step(f"select id from public.post_request('{vessel}', '1000017', '{SIRE}', 'SGSIN', {eta}, {etd})", c)

# --- Who may list and delete --------------------------------------------------------------------
expect_error("Client cannot list clients", LIST, C1, "Only Navium admin")
expect_error("Provider cannot list clients", LIST, A, "Only Navium admin")
ok, val, err = run(LIST, None, role="anon")
check("Anonymous visitor cannot list clients", (not ok) and "permission denied" in err, err or val)
expect_ok("Admin lists the four clients only (no admin, no provider)", LIST, ADM, 4)
expect_ok("List shows the sign-in email", f"select email from public.admin_list_clients() where id = '{C1}'", ADM, "c1@example.com")
expect_error("Client cannot delete a client", DEL(C2), C1, "Only Navium admin")
expect_error("Provider cannot delete a client", DEL(C2), A, "Only Navium admin")
expect_error("Admin cannot delete a provider this way", DEL(A), ADM, "Client not found")
expect_error("Admin cannot delete an admin this way", DEL(ADM), ADM, "Client not found")

# --- Request counts -----------------------------------------------------------------------------
R1 = post(C1, "MV Enquiry")
R2 = post(C1, "MV Cancelled")
step(f"select public.cancel_request('{R2}')", C1)
expect_ok("Counts all requests and open ones", f"select request_count || '/' || open_count from public.admin_list_clients() where id = '{C1}'", ADM, "2/1")

# --- Client with an open enquiry: request closed, provider told ----------------------------------
step(f"select public.admin_offer_job('{R1}', array['{A}']::uuid[])", ADM)
step(f"select public.provider_reply_offer('{offer_of(R1, A)}', true, 'USD', 700)", A)
expect_ok("Admin deletes the client, getting the closed request refs back", DEL(C1), ADM, ref_of(R1))
expect_ok("Open request is closed", f"select status from public.requests where id = '{R1}'", ADM, "closed")
expect_ok("Reason is recorded", f"select detail->>'reason' from public.request_events where request_id = '{R1}' and kind = 'closed'", ADM, "Client account deleted")
check("Provider is told the job is withdrawn", db(f"select count(*) from public.notifications where user_id = '{A}' and kind = 'job_withdrawn'") == "1")
expect_ok("Cancelled request is left as it was", f"select status from public.requests where id = '{R2}'", ADM, "cancelled")
check("Sign-in is gone", db(f"select count(*) from auth.users where id = '{C1}'") == "0")
expect_ok("Profile kept as Deleted user", f"select full_name from public.profiles where id = '{C1}'", ADM, "Deleted user")
expect_ok("Requests kept in the records", f"select count(*) from public.requests where client_id = '{C1}'", ADM, 2)
expect_ok("Deleted client leaves the list", LIST, ADM, 3)
expect_ok("Audit log records it", f"select detail->>'email' from public.audit_log where action = 'client_deleted' and target_id = '{C1}'", ADM, "c1@example.com")
expect_error("Deleting twice is refused", DEL(C1), ADM, "Client not found")
expect_ok("Old sign-in token has no role", "select coalesce(public.my_role()::text, 'none')", C1, "none")
expect_error("Old sign-in token cannot post a request", f"select public.post_request('MV Late', '1000017', '{SIRE}', 'SGSIN', {eta}, {etd})", C1, "Only clients")

# --- Client with a provider booked is refused ------------------------------------------------------
R3 = post(C2, "MV Booked")
step(f"select public.admin_offer_job('{R3}', array['{A}']::uuid[])", ADM)
step(f"select public.provider_reply_offer('{offer_of(R3, A)}', true, 'USD', 800)", A)
step(f"select public.admin_send_quote('{R3}', 'USD', 1500)", ADM)
step(f"select public.client_decide_quote('{R3}', true)", C2)
step(f"select public.admin_nominate('{R3}', array['{A}']::uuid[])", ADM)
step(f"select public.client_choose_nominee('{R3}', '{A}')", C2)
expect_error("Client with an approved job is refused, naming the request", DEL(C2), ADM, ref_of(R3))
check("Nothing changed", db(f"select count(*) from auth.users where id = '{C2}'") == "1")
step(f"select public.admin_delete_request('{R3}')", ADM)
expect_ok("After the request is moved to the bin, the client can be deleted", DEL(C2), ADM, "")

# --- Client with no history ------------------------------------------------------------------------
expect_ok("Client with no requests is removed completely", DEL(C3), ADM, "")
check("Its profile is gone", db(f"select count(*) from public.profiles where id = '{C3}'") == "0")

# --- Self-deletion still works ---------------------------------------------------------------------
expect_ok("Client still deletes their own account", "select cardinality(public.delete_my_account())", C4, 0)

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
