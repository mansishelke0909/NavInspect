"""Admin deletes a provider (migration 10).
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_admin_delete_tests.py "<psql connection args>"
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
U = {k: str(uuid.uuid4()) for k in ["client", "admin", "pA", "pB", "pC", "pD"]}
for k, v in U.items():
    role = "provider" if k.startswith("p") else "client"
    db(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{k}\"}}')")
db(f"update public.profiles set role = 'admin' where id = '{U['admin']}'")
SIRE = db("select id from public.service_types where name = 'SIRE 2.0 inspection'")
db(f"insert into public.provider_documents (provider_id, doc_type, file_path) values ('{U['pB']}', 'CV', '{U['pB']}/cv.pdf')")
db(f"insert into storage.objects (bucket_id, name, owner) values ('provider-documents', '{U['pB']}/cv.pdf', '{U['pB']}')")
for k in ["pA", "pB", "pC", "pD"]:
    db(f"insert into public.provider_services values ('{U[k]}', '{SIRE}')")
    db(f"insert into public.provider_ports values ('{U[k]}', 'SGSIN')")
    db(f"update public.providers set vetting_status = 'approved', kind = 'surveyor' where id = '{U[k]}'")
C, ADM, A, B, PC, PD = U["client"], U["admin"], U["pA"], U["pB"], U["pC"], U["pD"]
eta = "(now() at time zone 'UTC' + interval '5 days')::timestamp"
etd = "(now() at time zone 'UTC' + interval '7 days')::timestamp"
DEL = lambda pid: f"select array_to_string(public.admin_delete_provider('{pid}'), ',')"

def offer_of(rid, pid):
    return db(f"select id from public.offers where request_id = '{rid}' and provider_id = '{pid}'")

def ref_of(rid):
    return db(f"select ref from public.requests where id = '{rid}'")

# --- Who may delete ------------------------------------------------------------------------------
expect_error("Client cannot delete a provider", DEL(A), C, "Only Navium admin")
expect_error("Provider cannot delete another provider", DEL(B), A, "Only Navium admin")
expect_error("Admin cannot delete a client this way", DEL(C), ADM, "Provider not found")
expect_error("Internal helper is not callable", f"select public.erase_provider_data('{A}')", ADM, "permission denied")

# --- Provider with an open fee request and a fee sent --------------------------------------------
R1 = step(f"select id from public.post_request('MV Enquiry', '1000017', '{SIRE}', 'SGSIN', {eta}, {etd})", C)
step(f"select public.admin_offer_job('{R1}', array['{A}','{B}','{PC}']::uuid[])", ADM)
step(f"select public.provider_reply_offer('{offer_of(R1, B)}', true, 'USD', 700)", B)
expect_ok("Admin deletes a provider with a fee sent, getting document paths back", DEL(B), ADM, f"{B}/cv.pdf")
expect_ok("Their fee leaves the enquiry", f"select reply from public.offers where id = '{offer_of(R1, B)}'", ADM, "declined")
expect_ok("Other providers' offers are untouched", f"select reply from public.offers where id = '{offer_of(R1, A)}'", ADM, "awaiting")
check("Sign-in is gone", db(f"select count(*) from auth.users where id = '{B}'") == "0")
expect_ok("Profile kept as Deleted user", f"select full_name from public.profiles where id = '{B}'", ADM, "Deleted user")
expect_ok("Documents, services and ports erased",
          f"select (select count(*) from public.provider_documents where provider_id = '{B}') + (select count(*) from public.provider_services where provider_id = '{B}') + (select count(*) from public.provider_ports where provider_id = '{B}')", ADM, 0)
expect_ok("No longer matched for new requests", f"select count(*) from public.match_providers('{R1}') where provider_id = '{B}'", ADM, 0)
expect_ok("Admin can remove the document file", f"with d as (delete from storage.objects where name = '{B}/cv.pdf' returning 1) select count(*) from d", ADM, 1)
expect_ok("Client still cannot delete provider files", f"with d as (delete from storage.objects where bucket_id = 'provider-documents' returning 1) select count(*) from d", C, 0)
expect_error("Deleting twice is refused", DEL(B), ADM, "Provider not found")
expect_ok("Old sign-in token has no role", "select coalesce(public.my_role()::text, 'none')", B, "none")

# --- Nominated or working providers are refused ----------------------------------------------------
step(f"select public.provider_reply_offer('{offer_of(R1, A)}', true, 'USD', 800)", A)
step(f"select public.admin_send_quote('{R1}', 'USD', 1500)", ADM)
step(f"select public.client_decide_quote('{R1}', true)", C)
step(f"select public.admin_nominate('{R1}', array['{A}']::uuid[])", ADM)
expect_error("Nominated provider is refused, naming the request", DEL(A), ADM, ref_of(R1))
expect_ok("Provider asked but not nominated can be deleted", DEL(PC), ADM, "")
step(f"select public.client_choose_nominee('{R1}', '{A}')", C)
expect_error("Approved provider is refused", DEL(A), ADM, ref_of(R1))

# --- Provider with no history ---------------------------------------------------------------------
expect_ok("Provider with no job records is removed completely", DEL(PD), ADM, "")
check("Its profile is gone", db(f"select count(*) from public.profiles where id = '{PD}'") == "0")

# --- Self-deletion still works through the shared clean-up ------------------------------------------
P5 = str(uuid.uuid4())
db(f"insert into auth.users (id, email, raw_user_meta_data) values ('{P5}', 'p5@example.com', '{{\"role\":\"provider\"}}')")
expect_ok("Provider still deletes their own account", "select cardinality(public.delete_my_account())", P5, 0)

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
