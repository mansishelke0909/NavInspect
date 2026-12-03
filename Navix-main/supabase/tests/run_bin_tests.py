"""Bin tests: admin moves a request to the bin at any stage, restores it, or deletes it permanently.
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_bin_tests.py "<psql connection args>"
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

def released_request(vessel, imo):
    """A request taken all the way to a released report, with a rating."""
    rid = step(f"select id from public.post_request('{vessel}', '{imo}', '{SIRE}', 'SGSIN', {eta}, {etd})", C)
    step(f"select public.admin_offer_job('{rid}', array['{A}','{B}']::uuid[])", ADM)
    step(f"select public.provider_reply_offer('{offer_of(rid, A)}', true, 'USD', 800)", A)
    step(f"select public.admin_send_quote('{rid}', 'USD', 1500)", ADM)
    step(f"select public.client_decide_quote('{rid}', true)", C)
    step(f"select public.admin_nominate('{rid}', array['{A}']::uuid[])", ADM)
    step(f"select public.client_choose_nominee('{rid}', '{A}')", C)
    path = f"{rid}/{A}/1-report.pdf"
    step(f"insert into storage.objects (bucket_id, name) values ('reports', '{path}')", A)
    step(f"select public.provider_submit_report('{rid}', '{path}')", A)
    step(f"select public.admin_release_report((select id from public.reports where file_path = '{path}'))", ADM)
    step(f"select public.client_rate_provider('{rid}', 4)", C)
    return rid, path

# --- Bin a fresh request ---------------------------------------------------------------------------
R1 = step(f"select id from public.post_request('MV Duplicate', '1000017', '{SIRE}', 'SGSIN', {eta}, {etd})", C)
expect_error("Client cannot bin a request", f"select public.admin_delete_request('{R1}')", C, "Only Navium admin")
expect_error("Provider cannot bin a request", f"select public.admin_delete_request('{R1}')", A, "Only Navium admin")
expect_ok("Admin bins a just-submitted request", f"select deleted_at is not null from public.admin_delete_request('{R1}', 'Duplicate')", ADM, "t")
expect_error("Binning twice is refused", f"select public.admin_delete_request('{R1}')", ADM, "already in the bin")
expect_ok("Client no longer sees it", f"select count(*) from public.requests where id = '{R1}'", C, 0)
expect_ok("Admin still sees it, marked deleted", f"select deleted_at is not null from public.requests where id = '{R1}'", ADM, "t")
expect_error("No step runs on a binned request", f"select public.admin_send_quote('{R1}', 'USD', 1500)", ADM, "in the bin")
expect_error("Client cannot cancel a binned request", f"select public.cancel_request('{R1}')", C, "not found")
expect_ok("Binning sends the client no notice", f"select count(*) from public.notifications where user_id = '{C}' and request_id = '{R1}'", C, 0)

# --- Bin a request with providers asked and nominated --------------------------------------------------
R2 = step(f"select id from public.post_request('MT Mid Way', '1000029', '{SIRE}', 'SGSIN', {eta}, {etd})", C)
step(f"select public.admin_offer_job('{R2}', array['{A}','{B}']::uuid[])", ADM)
step(f"select public.provider_reply_offer('{offer_of(R2, A)}', true, 'USD', 800)", A)
step(f"select public.admin_send_quote('{R2}', 'USD', 1500)", ADM)
step(f"select public.client_decide_quote('{R2}', true)", C)
step(f"select public.admin_nominate('{R2}', array['{A}']::uuid[])", ADM)
before_b = db(f"select count(*) from public.notifications where user_id = '{B}'")
expect_ok("Provider B, who never replied, sees fees closed once nominees are chosen", "select my_status from public.provider_jobs()", B, "expired")
expect_ok("Admin bins a nominated request", f"select status from public.admin_delete_request('{R2}')", ADM, "nominated")
expect_ok("Provider A's job list no longer shows it", "select count(*) from public.provider_jobs()", A, 0)
expect_ok("Provider B's job list no longer shows it", "select count(*) from public.provider_jobs()", B, 0)
expect_ok("Provider cannot read the offer directly", "select count(*) from public.offers", A, 0)
expect_ok("Provider's notices about it are hidden", f"select count(*) from public.notifications where request_id = '{R2}'", B, 0)
expect_ok("Client's notices about it are hidden", f"select count(*) from public.notifications where request_id = '{R2}'", C, 0)
expect_ok("Client cannot read its quotes", f"select count(*) from public.quotes where request_id = '{R2}'", C, 0)
expect_ok("Client cannot read its history", f"select count(*) from public.request_events where request_id = '{R2}'", C, 0)
expect_error("Client cannot see the nominees", f"select * from public.client_nominee('{R2}')", C, "not found")
expect_error("Client cannot approve on a binned request", f"select public.client_choose_nominee('{R2}', '{A}')", C, "not found")
expect_error("Provider B cannot reply on a binned request", f"select public.provider_reply_offer('{offer_of(R2, B)}', true, 'USD', 700)", B, "not found")
check("Binning sends providers no notice", db(f"select count(*) from public.notifications where user_id = '{B}'") == before_b)

# --- Restore -------------------------------------------------------------------------------------
expect_error("Client cannot restore", f"select public.admin_restore_request('{R2}')", C, "Only Navium admin")
expect_ok("Admin restores it", f"select deleted_at is null from public.admin_restore_request('{R2}')", ADM, "t")
expect_error("Restoring twice is refused", f"select public.admin_restore_request('{R2}')", ADM, "not in the bin")
expect_ok("Client sees it again, still nominated", f"select status from public.requests where id = '{R2}'", C, "nominated")
expect_ok("Provider sees the job again", "select my_status from public.provider_jobs()", A, "nominated")
expect_ok("Client can approve after restore", f"select status from public.client_choose_nominee('{R2}', '{A}')", C, "approved")
expect_ok("History records the bin and the restore (admin)", f"select string_agg(kind, ',' order by id) from public.request_events where request_id = '{R2}' and kind in ('deleted', 'restored')", ADM, "deleted,restored")
expect_ok("Client's history does not show them", f"select count(*) from public.request_events where request_id = '{R2}' and kind in ('deleted', 'restored')", C, 0)

# --- Bin a finished job: report, rating, invoice ------------------------------------------------------
R3, PATH = released_request("MT Finished", "1000031")
step(f"select public.admin_set_client_invoice('{R3}', 'invoiced', '[INV-0001]')", ADM)
expect_ok("Admin bins a job with a released report", f"select status from public.admin_delete_request('{R3}')", ADM, "report_released")
expect_ok("Billing list leaves it out", f"select count(*) from public.admin_billing_list() where request_id = '{R3}'", ADM, 0)
expect_ok("Provider cannot read its report", f"select count(*) from public.reports where request_id = '{R3}'", A, 0)
expect_error("Client cannot read the released report", f"select * from public.client_reports('{R3}')", C, "not found")
expect_ok("Client cannot open the report file", f"select public.can_read_released_report('{PATH}')", C, "f")
expect_error("No completion while binned", f"select public.admin_complete_request('{R3}')", ADM, "in the bin")

# --- Delete permanently ------------------------------------------------------------------------------
expect_error("A request not in the bin cannot be deleted permanently", f"select public.admin_purge_request('{R2}')", ADM, "bin first")
expect_error("Client cannot delete permanently", f"select public.admin_purge_request('{R3}')", C, "Only Navium admin")
expect_ok("Admin storage delete on a live request's files removes nothing",
          f"insert into storage.objects (bucket_id, name, owner) values ('reports', '{R2}/navium/x.pdf', null) on conflict do nothing; with d as (delete from storage.objects where name = '{R2}/navium/x.pdf' returning 1) select count(*) from d", ADM, 0)
expect_ok("Permanent delete returns the report files to remove", f"select array_to_string(public.admin_purge_request('{R3}'), ',')", ADM, PATH)
expect_ok("The request is gone", f"select count(*) from public.requests where id = '{R3}'", ADM, 0)
check("Its quotes, offers, reports, billing, rating, history and notices are gone",
      db(f"""select (select count(*) from public.quotes where request_id = '{R3}') + (select count(*) from public.offers where request_id = '{R3}')
                  + (select count(*) from public.reports where request_id = '{R3}') + (select count(*) from public.billing where request_id = '{R3}')
                  + (select count(*) from public.ratings where request_id = '{R3}') + (select count(*) from public.request_events where request_id = '{R3}')
                  + (select count(*) from public.notifications where request_id = '{R3}')""") == "0")
expect_ok("Admin can now remove its report file from storage", f"with d as (delete from storage.objects where name = '{PATH}' returning 1) select count(*) from d", ADM, 1)
expect_ok("Provider's rating average no longer counts it", "select coalesce(avg_rating::text, 'none') from public.provider_rating_summary()", A, "none")
expect_ok("Bin then delete a just-submitted request", f"select cardinality(public.admin_purge_request('{R1}'))", ADM, 0)
expect_ok("Other requests are untouched", f"select status from public.requests where id = '{R2}'", C, "approved")

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
