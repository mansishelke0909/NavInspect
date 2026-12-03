"""Port agent tests: the optional agent on a request and who can see it.
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_agent_tests.py "<psql connection args>"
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

def admin_sql(sql):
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

# --- Setup --------------------------------------------------------------------------------------
U = {k: str(uuid.uuid4()) for k in ["client", "client2", "admin", "pA", "pB"]}
for k, v in U.items():
    role = "provider" if k.startswith("p") else "client"
    admin_sql(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{k}\"}}')")
admin_sql(f"update public.profiles set role = 'admin' where id = '{U['admin']}'")
SIRE = admin_sql("update public.service_types set required_documents = array['CV'], reply_hours = 12, approval_hours = 24 where name = 'SIRE 2.0 inspection' returning id")
for key in ["pA", "pB"]:
    pid = U[key]
    admin_sql(f"insert into public.provider_services values ('{pid}', '{SIRE}')")
    admin_sql(f"insert into public.provider_ports values ('{pid}', 'SGSIN')")
    admin_sql(f"insert into public.provider_documents (provider_id, doc_type, file_path) values ('{pid}', 'CV', '{pid}/CV.pdf')")
    admin_sql(f"update public.providers set vetting_status = 'approved', kind = 'surveyor', experience = 'Master Mariner' where id = '{pid}'")
C, C2, ADM, A, B = U["client"], U["client2"], U["admin"], U["pA"], U["pB"]
eta = "(now() at time zone 'UTC' + interval '5 days')::timestamp"
etd = "(now() at time zone 'UTC' + interval '7 days')::timestamp"
AGENT = "[Agency name], [phone]"

# --- Posting --------------------------------------------------------------------------------------
REQ = expect_ok("Client posts a request with an agent", f"select id from public.post_request('MT Coral Bay', '1000017', '{SIRE}', 'SGSIN', {eta}, {etd}, null, '  {AGENT}  ')", C)
expect_ok("Agent is stored trimmed", f"select agent from public.requests where id = '{REQ}'", C, AGENT)
R2 = expect_ok("Agent is optional (old call without it still works)", f"select id from public.post_request('MV Northern Light', '1000029', '{SIRE}', 'SGSIN', {eta}, {etd})", C)
expect_ok("No agent is stored as empty", f"select coalesce(agent, 'none') from public.requests where id = '{R2}'", C, "none")
R3 = expect_ok("A blank agent is stored as empty", f"select coalesce(agent, 'none') from public.post_request('MV Blank', '1000031', '{SIRE}', 'SGSIN', {eta}, {etd}, null, '   ')", C, "none")
expect_error("Agent details over 500 characters are refused", f"select public.post_request('MV Long', '1000043', '{SIRE}', 'SGSIN', {eta}, {etd}, null, repeat('x', 501))", C, "500 characters")
expect_error("Client cannot change the agent directly", f"update public.requests set agent = 'other' where id = '{REQ}'", C, "permission denied")

# --- Who sees the agent -----------------------------------------------------------------------------
expect_ok("Admin sees the agent", f"select agent from public.requests where id = '{REQ}'", ADM, AGENT)
expect_ok("Another client does not see the request", f"select count(*) from public.requests where id = '{REQ}'", C2, 0)
expect_ok("Admin quotes", f"select amount from public.admin_send_quote('{REQ}', 'USD', 1500)", ADM, "1500.00")
expect_ok("Client accepts", f"select status from public.client_decide_quote('{REQ}', true)", C, "quote_accepted")
expect_ok("Admin offers the job to two providers", f"select public.admin_offer_job('{REQ}', array['{A}','{B}']::uuid[])", ADM, 2)
expect_ok("Provider does not see the agent before approval", "select coalesce(agent, 'hidden') from public.provider_jobs()", A, "hidden")
OA = run(f"select id from public.offers where request_id = '{REQ}' and provider_id = '{A}'", role=None)[1]
OB = run(f"select id from public.offers where request_id = '{REQ}' and provider_id = '{B}'", role=None)[1]
expect_ok("Provider A accepts", f"select reply from public.provider_reply_offer('{OA}', true, 'USD', 900)", A, "accepted")
expect_ok("Provider B accepts", f"select reply from public.provider_reply_offer('{OB}', true, 'USD', 900)", B, "accepted")
expect_ok("Admin nominates provider A", f"select status from public.admin_nominate('{REQ}', array['{A}']::uuid[])", ADM, "nominated")
expect_ok("Nominee does not see the agent before approval", "select coalesce(agent, 'hidden') from public.provider_jobs()", A, "hidden")
expect_ok("Client approves provider A", f"select status from public.client_decide_nominee('{REQ}', true)", C, "approved")
expect_ok("Approved provider sees the agent", "select agent from public.provider_jobs()", A, AGENT)
expect_ok("Provider who was not chosen never sees the agent", "select coalesce(agent, 'hidden') || '/' || my_status from public.provider_jobs()", B, "hidden/not_selected")

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
