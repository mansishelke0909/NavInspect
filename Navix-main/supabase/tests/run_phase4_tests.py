"""Phase 4 database tests: report upload, Navium review and release, invoice status, completion, ratings.
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_phase4_tests.py "<psql connection args>"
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

# --- Setup: one request taken through to client approval -------------------------------------------
U = {k: str(uuid.uuid4()) for k in ["client", "client2", "admin", "pA", "pB"]}
for k, v in U.items():
    role = "provider" if k.startswith("p") else "client"
    admin_sql(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{k}\"}}')")
admin_sql(f"update public.profiles set role = 'admin' where id = '{U['admin']}'")
SIRE = admin_sql("update public.service_types set required_documents = array['CV'], reply_hours = 12, approval_hours = 24, review_hours = 48 where name = 'SIRE 2.0 inspection' returning id")
for k in ["pA", "pB"]:
    admin_sql(f"insert into public.provider_services values ('{U[k]}', '{SIRE}')")
    admin_sql(f"insert into public.provider_ports values ('{U[k]}', 'SGSIN')")
    admin_sql(f"update public.providers set vetting_status = 'approved', kind = 'surveyor' where id = '{U[k]}'")
C, C2, ADM, A, B = U["client"], U["client2"], U["admin"], U["pA"], U["pB"]
eta = "(now() at time zone 'UTC' + interval '5 days')::timestamp"
etd = "(now() at time zone 'UTC' + interval '7 days')::timestamp"

def approved_request(vessel):
    rid = run(f"select id from public.post_request('{vessel}', '1000017', '{SIRE}', 'SGSIN', {eta}, {etd})", C)[1]
    for sql, who in [(f"select public.admin_send_quote('{rid}', 'USD', 1500)", ADM), (f"select public.client_decide_quote('{rid}', true)", C),
                     (f"select public.admin_offer_job('{rid}', array['{A}','{B}']::uuid[])", ADM)]:
        ok, _, err = run(sql, who)
        if not ok: raise SystemExit("setup failed: " + err)
    for p in (A, B):
        oid = run(f"select id from public.offers where request_id = '{rid}' and provider_id = '{p}'", role=None)[1]
        run(f"select public.provider_reply_offer('{oid}', true, 'USD', 900)", p)
    run(f"select public.admin_nominate('{rid}', array['{A}']::uuid[])", ADM)
    ok, _, err = run(f"select public.client_decide_nominee('{rid}', true)", C)
    if not ok: raise SystemExit("setup failed: " + err)
    return rid

REQ = approved_request("MT Coral Bay")
check("Setup: request approved with provider A", run(f"select status from public.requests where id = '{REQ}'", role=None)[1] == "approved")
P1 = f"{REQ}/{A}/1-report.pdf"

# --- Attending and uploading ------------------------------------------------------------------------
expect_error("Another provider cannot mark attending", f"select public.provider_mark_attending('{REQ}')", B, "Job not found")
expect_error("Client cannot mark attending", f"select public.provider_mark_attending('{REQ}')", C, "Job not found")
expect_ok("Nominee marks attending", f"select status from public.provider_mark_attending('{REQ}')", A, "attending")
expect_error("Marking attending twice is refused", f"select public.provider_mark_attending('{REQ}')", A, "attending")
expect_error("Provider B cannot upload into this job", f"insert into storage.objects (bucket_id, name) values ('reports', '{REQ}/{B}/x.pdf')", B, "row-level security")
expect_error("Provider A cannot upload into B's folder", f"insert into storage.objects (bucket_id, name) values ('reports', '{REQ}/{B}/x.pdf')", A, "row-level security")
expect_error("Client cannot upload a report", f"insert into storage.objects (bucket_id, name) values ('reports', '{REQ}/{C}/x.pdf')", C, "row-level security")
expect_ok("Nominee uploads the report file", f"insert into storage.objects (bucket_id, name) values ('reports', '{P1}') returning name", A, P1)
expect_ok("Client cannot open the file before release", f"select count(*) from storage.objects where bucket_id = 'reports'", C, 0)
expect_error("Submitting a file from another folder is refused", f"select public.provider_submit_report('{REQ}', '{REQ}/{B}/x.pdf')", A, "Upload the report file")
expect_error("Another provider cannot submit", f"select public.provider_submit_report('{REQ}', '{P1}')", B, "Job not found")
expect_ok("Nominee submits the report with a note to Navium", f"select status from public.provider_submit_report('{REQ}', '{P1}', 'Two observations, photos attached')", A, "under_review")
expect_ok("Request is under review with a 48-hour target", f"select status || ' ' || round(extract(epoch from (review_by - now())) / 3600) from public.requests where id = '{REQ}'", C, "report_under_review 48")
ok, val, err = run(f"delete from storage.objects where name = '{P1}' returning name", A)
check("Submitted file cannot be deleted by the provider", ok and val == "", err or val)
expect_error("Provider cannot submit again while under review", f"select public.provider_submit_report('{REQ}', '{REQ}/{A}/2.pdf')", A, "report under review")
expect_ok("Client sees no report before release", f"select count(*) from public.client_reports('{REQ}')", C, 0)
expect_ok("Client cannot read report rows directly", "select count(*) from public.reports", C, 0)
expect_ok("Provider B sees no reports", "select count(*) from public.reports", B, 0)
expect_ok("Provider A sees own report", "select count(*) from public.reports", A, 1)

# --- Review: return, resubmit, release ----------------------------------------------------------------
RP1 = run(f"select id from public.reports where file_path = '{P1}'", role=None)[1]
expect_error("Provider cannot release a report", f"select public.admin_release_report('{RP1}')", A, "Only Navium admin")
expect_error("Client cannot release a report", f"select public.admin_release_report('{RP1}')", C, "Only Navium admin")
expect_error("Returning needs a comment", f"select public.admin_return_report('{RP1}', ' ')", ADM, "what to correct")
expect_ok("Admin returns the report with a comment", f"select status from public.admin_return_report('{RP1}', 'Add photo of the pump room')", ADM, "returned")
expect_ok("Request goes back to attending", f"select status from public.requests where id = '{REQ}'", C, "attending")
expect_ok("Provider sees Navium's comment", f"select admin_comment from public.reports where id = '{RP1}'", A, "Add photo of the pump room")
expect_ok("Client's history does not show the return", f"select count(*) from public.request_events where request_id = '{REQ}' and kind = 'report_returned'", C, 0)
expect_error("A returned report cannot be released", f"select public.admin_release_report('{RP1}')", ADM, "already been reviewed")
P2 = f"{REQ}/{A}/2-report.pdf"
run(f"insert into storage.objects (bucket_id, name) values ('reports', '{P2}')", A)
expect_ok("Provider resubmits", f"select status from public.provider_submit_report('{REQ}', '{P2}')", A, "under_review")
RP2 = run(f"select id from public.reports where file_path = '{P2}'", role=None)[1]
REV = f"{REQ}/navium/2-report-reviewed.pdf"
expect_error("Provider cannot upload into the Navium folder", f"insert into storage.objects (bucket_id, name) values ('reports', '{REV}')", A, "row-level security")
expect_ok("Admin uploads a revised version", f"insert into storage.objects (bucket_id, name) values ('reports', '{REV}') returning name", ADM, REV)
expect_error("A revised file from another request is refused", f"select public.admin_release_report('{RP2}', 'other/navium/x.pdf')", ADM, "revised report")
expect_ok("Admin releases the revised version with a note", f"select status from public.admin_release_report('{RP2}', '{REV}', 'Reviewed by Navium')", ADM, "released")
expect_ok("Request is Report released", f"select status from public.requests where id = '{REQ}'", C, "report_released")
expect_ok("Client gets the revised file, not the original", f"select file_path || ' / ' || release_note from public.client_reports('{REQ}')", C, f"{REV} / Reviewed by Navium")
expect_ok("Client can open the released file", f"select count(*) from storage.objects where bucket_id = 'reports'", C, 1)
expect_ok("Client cannot open the provider's original", f"select count(*) from storage.objects where name = '{P2}'", C, 0)
expect_error("Another client cannot see the reports", f"select * from public.client_reports('{REQ}')", C2, "not found")
expect_ok("Another client cannot open the file", f"select count(*) from storage.objects where bucket_id = 'reports'", C2, 0)
expect_ok("Provider A still sees own files", f"select count(*) from storage.objects where bucket_id = 'reports'", A, 2)
expect_ok("Provider job shows the new status", "select request_status || ' ' || my_status from public.provider_jobs()", A, "report_released confirmed")

# --- Ratings ---------------------------------------------------------------------------------------------
expect_error("Provider cannot rate", f"select public.client_rate_provider('{REQ}', 5)", A, "not found")
expect_error("Another client cannot rate", f"select public.client_rate_provider('{REQ}', 5)", C2, "not found")
expect_error("Score must be 1 to 5", f"select public.client_rate_provider('{REQ}', 6)", C, "1 to 5")
expect_ok("Client rates 4 stars with a comment", f"select provider_id from public.client_rate_provider('{REQ}', 4, 'Thorough, clear report')", C, A)
expect_error("Client cannot rate twice", f"select public.client_rate_provider('{REQ}', 5)", C, "already rated")
expect_ok("Provider sees own average, not comments", "select avg_rating || ' ' || rating_count from public.provider_rating_summary()", A, "4.0 1")
expect_ok("Provider cannot read rating comments", "select count(*) from public.ratings", A, 0)
expect_ok("Rating shows in admin matching", f"select avg_rating from public.admin_request_offers('{REQ}') where provider_id = '{A}'", ADM, "4.0")
REQ2 = approved_request("MV Northern Light")
expect_error("Rating before the report is released is refused", f"select public.client_rate_provider('{REQ2}', 5)", C, "approved")

# --- Client invoice status and completion -----------------------------------------------------------------
expect_error("Client cannot set invoice status", f"select public.admin_set_client_invoice('{REQ}', 'paid', 'INV-1')", C, "Only Navium admin")
expect_error("Invoiced needs an invoice number", f"select public.admin_set_client_invoice('{REQ}', 'invoiced', '')", ADM, "invoice number")
expect_ok("Admin marks invoiced", f"select client_invoice_status from public.admin_set_client_invoice('{REQ}', 'invoiced', '[INV-0001]')", ADM, "invoiced")
expect_ok("Client sees invoice status", f"select client_invoice_status || ' ' || client_invoice_ref from public.billing where request_id = '{REQ}'", C, "invoiced [INV-0001]")
expect_ok("Provider cannot see the client invoice", "select count(*) from public.billing", A, 0)
expect_ok("Admin marks paid", f"select client_invoice_status || ' ' || (client_paid_at is not null) from public.admin_set_client_invoice('{REQ}', 'paid', '[INV-0001]')", ADM, "paid true")
expect_ok("Billing list shows quote and status", f"select quote_currency || ' ' || quote_amount || ' ' || invoice_status from public.admin_billing_list() where request_id = '{REQ}'", ADM, "USD 1500.00 paid")
expect_ok("Unpaid jobs come first in the billing list", "select string_agg(vessel_name, ',') from public.admin_billing_list()", ADM, "MV Northern Light,MT Coral Bay")
expect_error("Clients have no billing list", "select * from public.admin_billing_list()", C, "Only Navium admin")
expect_error("Cannot complete before the report is released", f"select public.admin_complete_request('{REQ2}')", ADM, "approved")
expect_error("Client cannot complete", f"select public.admin_complete_request('{REQ}')", C, "Only Navium admin")
expect_ok("Admin completes the job", f"select status from public.admin_complete_request('{REQ}')", ADM, "completed")
expect_ok("Client history shows release, rating and completion", f"select count(*) from public.request_events where request_id = '{REQ}' and kind in ('attending', 'report_submitted', 'report_released', 'rated', 'completed')", C, 6)
expect_ok("Client history hides invoice entries", f"select count(*) from public.request_events where request_id = '{REQ}' and kind like 'invoice%'", C, 0)

# --- Internal helpers --------------------------------------------------------------------------------------
expect_error("Users cannot call require_nominee", f"select public.require_nominee('{REQ}')", A, "permission denied")
expect_error("Users cannot call lock_report", f"select public.lock_report('{RP1}')", ADM, "permission denied")

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
