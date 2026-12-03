"""Migration 21 tests: disembarkation step, report clock, reminders and Navium's edited report after release.
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_report_checklist_tests.py "<psql connection args>"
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


def under_review_UNUSED(vessel):
    rid = approved_request(vessel)
    path = f"{rid}/{A}/1-report.pdf"
    for sql in [f"select public.provider_mark_attending('{rid}')", f"insert into storage.objects (bucket_id, name) values ('reports', '{path}')",
                f"select public.provider_submit_report('{rid}', '{path}')"]:
        ok, _, err = run(sql, A)
        if not ok: raise SystemExit("setup failed: " + err)
    return rid, run(f"select id from public.reports where request_id = '{rid}'", role=None)[1]


def submit(rid, name):
    path = f"{rid}/{A}/{name}"
    run(f"insert into storage.objects (bucket_id, name) values ('reports', '{path}')", A)
    ok, _, err = run(f"select public.provider_submit_report('{rid}', '{path}')", A)
    if not ok: raise SystemExit("setup failed: " + err)
    return run(f"select id from public.reports where request_id = '{rid}' and file_path = '{path}'", role=None)[1]

expect_ok("Services get a 24-hour report window by default", f"select report_hours from public.service_types where id = '{SIRE}'", C, 24)
expect_ok("Admin sets 12 hours for the service", f"update public.service_types set report_hours = 12 where id = '{SIRE}' returning report_hours", ADM, 12)
expect_error("Report hours outside 1 to 720 are refused", f"update public.service_types set report_hours = 0 where id = '{SIRE}'", ADM, "report_hours_range")

R1 = approved_request("MT Harbour One")
expect_error("Disembarkation in the future is refused", f"select public.provider_mark_disembarked('{R1}', now() + interval '1 hour')", A, "future")
expect_error("Disembarkation more than 7 days back is refused", f"select public.provider_mark_disembarked('{R1}', now() - interval '8 days')", A, "7 days")
expect_error("Disembarkation before the job was confirmed is refused", f"select public.provider_mark_disembarked('{R1}', now() - interval '1 day')", A, "before the job was confirmed")
expect_error("A provider who is not the nominee cannot record it", f"select public.provider_mark_disembarked('{R1}')", B, "Job not found")
expect_error("The client cannot record it", f"select public.provider_mark_disembarked('{R1}')", C, "Job not found")
expect_error("The client cannot use the admin version", f"select public.admin_mark_disembarked('{R1}')", C, "Only Navium admin")
expect_ok("Nominee records disembarkation straight from approved; job moves to attending with a 12-hour clock",
          f"select status || ' ' || (extract(epoch from report_due_at - disembarked_at) / 3600)::int from public.provider_mark_disembarked('{R1}')", A, "attending 12")
expect_error("Recording it twice is refused", f"select public.provider_mark_disembarked('{R1}')", A, "already recorded")
expect_ok("Client sees the disembarkation in the history", f"select count(*) from public.request_events where request_id = '{R1}' and kind = 'disembarked'", C, 1)
expect_ok("Client sees the time on the request", f"select disembarked_at is not null and report_due_at is not null from public.requests where id = '{R1}'", C, "t")
ok, val, err = run(f"select count(*) from public.notifications where request_id = '{R1}' and kind = 'provider_disembarked' and user_id = '{ADM}' and body like '%Report due by%'", role=None)
check("Admin is told, with the deadline", ok and val == "1", err or val)
expect_ok("Provider reads their clock", f"select report_hours || ' ' || (report_due_at is not null) from public.provider_report_clocks() where request_id = '{R1}'", A, "12 true")
expect_ok("Another provider sees no clock for it", f"select count(*) from public.provider_report_clocks() where request_id = '{R1}'", B, 0)

expect_error("Admin cannot set a deadline before disembarkation", f"select public.admin_set_report_due('{R1}', now() - interval '1 day')", ADM, "after the time of disembarkation")
expect_error("Provider cannot move the deadline", f"select public.admin_set_report_due('{R1}', now() + interval '2 days')", A, "Only Navium admin")
expect_ok("Admin moves the deadline", f"select report_due_at = date_trunc('minute', now() + interval '2 days') from public.admin_set_report_due('{R1}', now() + interval '2 days', 'Waiting for lab results')", ADM, "t")
ok, val, err = run(f"select count(*) from public.notifications where request_id = '{R1}' and kind = 'report_due_changed' and user_id = '{A}' and body like '%lab results%'", role=None)
check("Provider is told of the new deadline", ok and val == "1", err or val)
expect_ok("The deadline change is not in the client's history", f"select count(*) from public.request_events where request_id = '{R1}' and kind = 'report_due_changed'", C, 0)

R2 = approved_request("MT Harbour Two")
expect_error("Admin cannot move the deadline before disembarkation", f"select public.admin_set_report_due('{R2}', now() + interval '2 days')", ADM, "not available now")
run(f"select public.provider_mark_attending('{R2}')", A)
expect_error("Admin cannot move the deadline before disembarkation is recorded", f"select public.admin_set_report_due('{R2}', now() + interval '2 days')", ADM, "Record the disembarkation first")
admin_sql(f"update public.request_events set created_at = created_at - interval '2 hours' where request_id = '{R2}'")
expect_ok("Admin records disembarkation on the provider's behalf, with an earlier time", f"select status from public.admin_mark_disembarked('{R2}', now() - interval '30 minutes')", ADM, "attending")
expect_ok("The history says Navium recorded it", f"select detail ->> 'by' from public.request_events where request_id = '{R2}' and kind = 'disembarked'", ADM, "navium")

# Reminders
admin_sql(f"update public.requests set report_due_at = now() + interval '2 hours' where id = '{R2}'")
admin_sql("select public.queue_reminders()"); admin_sql("select public.queue_reminders()")
ok, val, err = run(f"select count(*) from public.notifications where request_id = '{R2}' and kind = 'report_due_reminder' and user_id = '{A}'", role=None)
check("Provider gets one reminder 3 hours before the deadline", ok and val == "1", err or val)
admin_sql(f"update public.requests set report_due_at = now() - interval '1 minute' where id = '{R2}'")
admin_sql("select public.queue_reminders()"); admin_sql("select public.queue_reminders()")
ok, val, err = run(f"select count(*) from public.notifications where request_id = '{R2}' and kind = 'report_overdue' and user_id = '{ADM}'", role=None)
check("Admin is told once when the deadline passes", ok and val == "1", err or val)

# Report sent; return restarts the clock
RP2 = submit(R2, "1-report.pdf")
expect_ok("Sending the report moves the job to review", f"select status from public.requests where id = '{R2}'", ADM, "report_under_review")
run(f"select public.admin_return_report('{RP2}', 'Add photos')", ADM)
expect_ok("Returning the report gives a fresh 12-hour window",
          f"select abs(extract(epoch from report_due_at - (now() + interval '12 hours'))) < 60 from public.requests where id = '{R2}'", ADM, "t")
admin_sql("select public.queue_reminders()")
ok, val, err = run(f"select count(*) from public.notifications where request_id = '{R2}' and kind = 'report_overdue'", role=None)
check("No overdue notice for the fresh window", ok and val == "1", err or val)

R3 = approved_request("MT Harbour Three")
run(f"select public.provider_mark_attending('{R3}')", A)
RP3 = submit(R3, "1-report.pdf")
expect_ok("A report sent without disembarking records the disembarkation", f"select disembarked_at is not null and report_due_at is null from public.requests where id = '{R3}'", ADM, "t")

# Navium's edited copy after release
expect_error("Replacing before release is refused", f"select public.admin_replace_released_report('{RP3}', '{R3}/navium/2-edited.pdf')", ADM, "Release it first")
run(f"select public.admin_release_report('{RP3}', null, 'Reviewed')", ADM)
expect_error("The edited file must be uploaded first", f"select public.admin_replace_released_report('{RP3}', '{R3}/navium/2-edited.pdf')", ADM, "Upload the edited report")
admin_sql(f"insert into storage.objects (bucket_id, name) values ('reports', '{R3}/navium/2-edited.pdf')")
admin_sql(f"insert into storage.objects (bucket_id, name) values ('reports', '{R1}/navium/9-other.pdf')")
expect_error("A file outside Navium's folder for this request is refused", f"select public.admin_replace_released_report('{RP3}', '{R1}/navium/9-other.pdf')", ADM, "Upload the edited report")
expect_error("Provider cannot replace the released report", f"select public.admin_replace_released_report('{RP3}', '{R3}/navium/2-edited.pdf')", A, "Only Navium admin")
expect_ok("Admin replaces the client's copy with the edited PDF and a new note",
          f"select released_file_path from public.admin_replace_released_report('{RP3}', '{R3}/navium/2-edited.pdf', 'Corrected draft figures')", ADM, f"{R3}/navium/2-edited.pdf")
expect_ok("Client gets the edited copy", f"select file_path || ' / ' || release_note from public.client_reports('{R3}')", C, f"{R3}/navium/2-edited.pdf / Corrected draft figures")
expect_ok("Client can open the edited copy", f"select public.can_read_released_report('{R3}/navium/2-edited.pdf')", C, "t")
expect_ok("Client can no longer open the provider's original", f"select public.can_read_released_report('{R3}/{A}/1-report.pdf')", C, "f")
expect_ok("Client sees the revision in the history", f"select count(*) from public.request_events where request_id = '{R3}' and kind = 'report_revised'", C, 1)
ok, val, err = run(f"select count(*) from public.notifications where request_id = '{R3}' and kind = 'report_revised' and user_id = '{C}'", role=None)
check("Client is told of the revised report", ok and val == "1", err or val)
expect_error("The same file cannot be released twice", f"select public.admin_replace_released_report('{RP3}', '{R3}/navium/2-edited.pdf')", ADM, "already the released version")
run(f"select public.admin_complete_request('{R3}')", ADM)
admin_sql(f"insert into storage.objects (bucket_id, name) values ('reports', '{R3}/navium/3-edited.pdf')")
expect_ok("Admin can still replace it after the job is completed", f"select released_file_path from public.admin_replace_released_report('{RP3}', '{R3}/navium/3-edited.pdf')", ADM, f"{R3}/navium/3-edited.pdf")
expect_ok("The note is kept when none is given", f"select release_note from public.client_reports('{R3}')", C, "Corrected draft figures")

# Grants
ok, val, err = run(f"select public.provider_mark_disembarked('{R1}')", role="anon")
check("Signed-out callers cannot use the new functions", (not ok) and "permission denied" in err, err or val)
expect_error("App users cannot call the internal helper", f"select public.set_disembarked('{R1}', now(), 'x')", ADM, "permission denied")

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
