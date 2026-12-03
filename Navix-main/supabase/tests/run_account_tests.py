"""Account deletion tests: a client or provider deletes their own account from the app (migration 9).
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_account_tests.py "<psql connection args>"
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
U = {k: str(uuid.uuid4()) for k in ["client", "client2", "lone", "admin", "pA", "pB"]}
for k, v in U.items():
    role = "provider" if k.startswith("p") else "client"
    db(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{k}\"}}')")
db(f"update public.profiles set role = 'admin' where id = '{U['admin']}'")
db(f"update public.profiles set phone = '+65 0000 0000', whatsapp = '+65 0000 0000' where id = '{U['client']}'")
SIRE = db("select id from public.service_types where name = 'SIRE 2.0 inspection'")
db(f"insert into public.provider_documents (provider_id, doc_type, file_path) values ('{U['pB']}', 'CV', '{U['pB']}/cv.pdf')")
for k in ["pA", "pB"]:
    db(f"insert into public.provider_services values ('{U[k]}', '{SIRE}')")
    db(f"insert into public.provider_ports values ('{U[k]}', 'SGSIN')")
    db(f"update public.providers set vetting_status = 'approved', kind = 'surveyor' where id = '{U[k]}'")
C, C2, LONE, ADM, A, B = U["client"], U["client2"], U["lone"], U["admin"], U["pA"], U["pB"]
eta = "(now() at time zone 'UTC' + interval '5 days')::timestamp"
etd = "(now() at time zone 'UTC' + interval '7 days')::timestamp"
DEL = "select array_to_string(public.delete_my_account(), ',')"

def offer_of(rid, pid):
    return db(f"select id from public.offers where request_id = '{rid}' and provider_id = '{pid}'")

def ref_of(rid):
    return db(f"select ref from public.requests where id = '{rid}'")

# --- Who may delete --------------------------------------------------------------------------------
expect_error("Admin cannot delete their account from the app", DEL, ADM, "admin account cannot be deleted")
ok, _, err = run(DEL, None, "anon")
check("Signed-out caller cannot delete", not ok, err)
expect_error("Internal helper is not callable", f"select public.account_open_jobs('{C}')", C, "permission denied")

# --- Client with an open request -----------------------------------------------------------------------
R1 = step(f"select id from public.post_request('MV Open', '1000017', '{SIRE}', 'SGSIN', {eta}, {etd})", C)
expect_error("Client with an open request is refused, naming it", DEL, C, ref_of(R1))
step(f"select public.cancel_request('{R1}')", C)
expect_ok("Client deletes once the request is cancelled", DEL, C, "")
check("Sign-in is gone", db(f"select count(*) from auth.users where id = '{C}'") == "0")
expect_ok("Profile is kept as Deleted user, contact details erased",
          f"select full_name || '|' || coalesce(phone, '-') || '|' || coalesce(whatsapp, '-') || '|' || (deleted_at is not null) from public.profiles where id = '{C}'", ADM, "Deleted user|-|-|true")
expect_ok("The request stays in Navium's records", f"select status from public.requests where id = '{R1}'", ADM, "cancelled")
expect_ok("Notices are erased", f"select count(*) from public.notifications where user_id = '{C}'", ADM, 0)
expect_error("An old sign-in token cannot post a request", f"select public.post_request('MV Ghost', '9074729', '{SIRE}', 'SGSIN', {eta}, {etd})", C, "Only clients")
expect_error("An old sign-in token cannot edit the profile", "update public.profiles set full_name = 'Back again' where id = auth.uid() returning 1", C, "has been deleted")
expect_ok("Deleted account has no role", "select coalesce(public.my_role()::text, 'none')", C, "none")
db(f"insert into auth.users (id, email, raw_user_meta_data) values (gen_random_uuid(), 'client@example.com', '{{\"role\":\"client\"}}')")
check("The same email can sign up again", db("select count(*) from auth.users where email = 'client@example.com'") == "1")

# --- Account with no job records ---------------------------------------------------------------------
expect_ok("Client with no requests deletes", DEL, LONE, "")
expect_ok("Profile removed completely", f"select count(*) from public.profiles where id = '{LONE}'", ADM, 0)

# --- Providers -----------------------------------------------------------------------------------------
R2 = step(f"select id from public.post_request('MT Fees', '1000029', '{SIRE}', 'SGSIN', {eta}, {etd})", C2)
step(f"select public.admin_offer_job('{R2}', array['{A}','{B}']::uuid[])", ADM)
expect_error("Provider asked for a fee is refused", DEL, B, ref_of(R2))
step(f"select public.provider_reply_offer('{offer_of(R2, A)}', true, 'USD', 800)", A)
expect_error("Provider who sent a fee is refused", DEL, A, ref_of(R2))
step(f"select public.provider_reply_offer('{offer_of(R2, B)}', false)", B)
expect_ok("Provider who declined deletes, getting document paths back", DEL, B, f"{B}/cv.pdf")
expect_ok("Provider's documents, services and ports are erased",
          f"select (select count(*) from public.provider_documents where provider_id = '{B}') + (select count(*) from public.provider_services where provider_id = '{B}') + (select count(*) from public.provider_ports where provider_id = '{B}')", ADM, 0)
expect_ok("Deleted provider is no longer approved", f"select vetting_status from public.providers where id = '{B}'", ADM, "rejected")
expect_ok("The declined offer stays in the records", f"select reply from public.offers where id = '{offer_of(R2, B)}'", ADM, "declined")
expect_ok("Deletion sends the provider no vetting notice", f"select count(*) from public.notifications where user_id = '{B}'", ADM, 0)

step(f"select public.admin_send_quote('{R2}', 'USD', 1500)", ADM)
step(f"select public.client_decide_quote('{R2}', true)", C2)
step(f"select public.admin_nominate('{R2}', array['{A}']::uuid[])", ADM)
expect_error("Nominated provider is refused", DEL, A, ref_of(R2))
step(f"select public.client_choose_nominee('{R2}', '{A}')", C2)
expect_error("Approved provider is refused", DEL, A, ref_of(R2))
expect_error("Client with a job under way is refused", DEL, C2, ref_of(R2))
path = f"{R2}/{A}/1-report.pdf"
step(f"insert into storage.objects (bucket_id, name) values ('reports', '{path}')", A)
step(f"select public.provider_submit_report('{R2}', '{path}')", A)
step(f"select public.admin_release_report((select id from public.reports where file_path = '{path}'))", ADM)
step(f"select public.client_rate_provider('{R2}', 5)", C2)
step(f"select public.admin_complete_request('{R2}')", ADM)
expect_ok("Provider deletes once the job is completed", DEL, A, "")
expect_ok("Report and rating stay with the job", f"select (select count(*) from public.reports where request_id = '{R2}') + (select count(*) from public.ratings where request_id = '{R2}')", ADM, 2)
expect_ok("Admin's job view shows the provider as Deleted user", f"select full_name from public.profiles where id = '{A}'", ADM, "Deleted user")
expect_ok("Client deletes after completion too", DEL, C2, "")

# --- Deleted in the Supabase dashboard ----------------------------------------------------------------
P3 = str(uuid.uuid4())
db(f"insert into auth.users (id, email, raw_user_meta_data) values ('{P3}', 'p3@example.com', '{{\"role\":\"provider\"}}')")
db(f"delete from auth.users where id = '{P3}'")
check("Deleting a sign-in in the dashboard removes its profile", db(f"select count(*) from public.profiles where id = '{P3}'") == "0")

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
