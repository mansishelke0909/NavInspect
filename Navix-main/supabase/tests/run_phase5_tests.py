"""Phase 5 database tests: notifications (in-app list, push, email, WhatsApp queue).
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_phase5_tests.py "<psql connection args>"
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

def expect_ok(name, sql, uid, want=None, role="authenticated"):
    ok, val, err = run(sql, uid, role)
    check(name, ok and (want is None or val == str(want)), err or f"got {val!r}, want {want!r}")
    return val

def expect_error(name, sql, uid, contains, role="authenticated"):
    ok, val, err = run(sql, uid, role)
    check(name, (not ok) and contains.lower() in err.lower(), err or f"no error, got {val!r}")

def step(sql, uid):
    ok, val, err = run(sql, uid)
    if not ok: raise SystemExit(f"step failed: {sql}\n{err}")
    return val

def count(kind, uid=None):
    where = f"kind = '{kind}'" + (f" and user_id = '{uid}'" if uid else "")
    return db(f"select count(*) from public.notifications where {where}")

def latest(kind, uid, col="body"):
    return db(f"select {col} from public.notifications where kind = '{kind}' and user_id = '{uid}' order by id desc limit 1")

def channels(kind, uid):
    return db(f"""select coalesce(string_agg(d.channel::text, ',' order by d.channel), '') from public.notification_deliveries d
                  join public.notifications n on n.id = d.notification_id
                 where n.id = (select max(id) from public.notifications where kind = '{kind}' and user_id = '{uid}')""")

# --- Setup ------------------------------------------------------------------------------------------
U = {k: str(uuid.uuid4()) for k in ["client", "admin", "admin2", "pA", "pB", "pC"]}
NAMES = {"pA": "Capt A Rao", "pB": "Capt B Lim", "pC": "Capt C Tan", "client": "Client One", "admin": "Admin One", "admin2": "Admin Two"}
for k, v in U.items():
    role = "provider" if k.startswith("p") else "client"
    db(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{NAMES[k]}\"}}')")
db(f"update public.profiles set role = 'admin' where id in ('{U['admin']}', '{U['admin2']}')")
SIRE = db("update public.service_types set reply_hours = 12, approval_hours = 24, review_hours = 48 where name = 'SIRE 2.0 inspection' returning id")
for k in ["pA", "pB", "pC"]:
    db(f"insert into public.provider_services values ('{U[k]}', '{SIRE}')")
    db(f"insert into public.provider_ports values ('{U[k]}', 'SGSIN')")
    db(f"update public.providers set vetting_status = 'approved', kind = 'surveyor' where id = '{U[k]}'")
db("delete from public.notifications")  # setup approvals above are not part of the tests
C, ADM, ADM2, A, B, P3 = U["client"], U["admin"], U["admin2"], U["pA"], U["pB"], U["pC"]
step("select public.set_my_company('Oceanic Tankers')", C)
eta = "(now() at time zone 'UTC' + interval '5 days')::timestamp"
etd = "(now() at time zone 'UTC' + interval '7 days')::timestamp"

def offer_of(rid, p):
    return db(f"select id from public.offers where request_id = '{rid}' and provider_id = '{p}'")

# --- Channel switches and personal settings -------------------------------------------------------------
expect_ok("Push is on by default; email and WhatsApp are off", "select string_agg(channel || '=' || enabled, ',' order by channel) from public.notify_channels", C,
          "push=true,email=false,whatsapp=false")
run("update public.notify_channels set enabled = true where channel = 'email'", C)
expect_ok("A client cannot switch a channel on", "select enabled from public.notify_channels where channel = 'email'", C, "f")
expect_error("A client cannot write notices", f"insert into public.notifications (user_id, kind, title, body) values ('{C}', 'quote_received', 'x', 'y')", C, "permission denied")
expect_ok("Admin switches email and WhatsApp on", "with u as (update public.notify_channels set enabled = true, updated_at = now() where channel in ('email', 'whatsapp') returning 1) select count(*) from u", ADM, 2)
run("update public.notify_kinds set whatsapp = true where kind = 'new_request'", C)
expect_ok("A client cannot change which notices go by WhatsApp", "select whatsapp from public.notify_kinds where kind = 'new_request'", C, "f")

expect_error("A malformed push token is refused", "select public.register_push_token('abc', 'android')", A, "Expo push token")
expect_error("Push tokens are for phones only", "select public.register_push_token('ExponentPushToken[aaa]', 'web')", A, "iOS and Android")
expect_ok("Provider A registers a phone", "select public.register_push_token('ExponentPushToken[aaa]', 'android')", A, "")
expect_ok("Provider A sees own token", "select count(*) from public.push_tokens", A, 1)
expect_ok("Others cannot see the token", "select count(*) from public.push_tokens", B, 0)
step("update public.profiles set whatsapp = '+65 9123 4567' where id = auth.uid()", A)
step("update public.profiles set whatsapp = '+65 8000 0001' where id = auth.uid()", B)

# --- Request to quote ----------------------------------------------------------------------------------------
REQ = step(f"select id from public.post_request('MT Coral Bay', '1000017', '{SIRE}', 'SGSIN', {eta}, {etd})", C)
REF = db(f"select ref from public.requests where id = '{REQ}'")
check("New request: each admin gets one notice", count("new_request", ADM) == "1" and count("new_request", ADM2) == "1", count("new_request"))
check("New request: the client who posted it gets none", db(f"select count(*) from public.notifications where user_id = '{C}'") == "0")
check("No agent line when the client gave none", "Agent" not in latest("new_request", ADM))
check("New request notice names vessel, IMO, port and client", all(s in latest("new_request", ADM) for s in ["MT Coral Bay", "1000017", "SGSIN", "Oceanic Tankers", " LT"]), latest("new_request", ADM))
check("Admin notices go by email (WhatsApp is off for admin notices)", channels("new_request", ADM) == "email", channels("new_request", ADM))

step(f"select public.admin_send_quote('{REQ}', 'USD', 1500)", ADM)
check("Quote: the client is told the amount", "USD 1,500.00" in latest("quote_received", C), latest("quote_received", C))
check("Quote: admins are not told about their own step", count("quote_received", ADM) == "0")
check("Quote: client has no WhatsApp number, so email only", channels("quote_received", C) == "email", channels("quote_received", C))
check("Quote notice opens the request", latest("quote_received", C, "link") == f"/requests/{REQ}")

step(f"select public.client_decide_quote('{REQ}', true)", C)
check("Quote accepted: both admins told", count("quote_accepted") == "2")

# --- Offers -------------------------------------------------------------------------------------------------
step(f"select public.admin_offer_job('{REQ}', array['{A}','{B}']::uuid[])", ADM)
check("Offer: providers A and B each get one notice", count("job_offer", A) == "1" and count("job_offer", B) == "1")
offer_text = latest("job_offer", A)
check("Fee request shows service, port, ETA and asks for the fee", all(s in offer_text for s in ["SIRE 2.0 inspection", "SGSIN", "ETD", "asks for your fee", "Reply by"]), offer_text)
check("Offer notice hides vessel, IMO, client and quote", not any(s in offer_text for s in ["Coral Bay", "1000017", "Oceanic", "1,500"]), offer_text)
check("Offer notice hides the port agent", "Agent" not in offer_text)
check("Offer goes by push, email and WhatsApp to provider A", channels("job_offer", A) == "push,email,whatsapp", channels("job_offer", A))
check("Provider B has no phone registered: email and WhatsApp", channels("job_offer", B) == "email,whatsapp", channels("job_offer", B))
check("Offer notice opens the job", latest("job_offer", A, "link") == f"/jobs/{offer_of(REQ, A)}")
step(f"select public.admin_offer_job('{REQ}', array['{P3}']::uuid[])", ADM)
check("Adding provider C notifies only C", count("job_offer", P3) == "1" and count("job_offer", A) == "1")

step(f"select public.provider_reply_offer('{offer_of(REQ, A)}', true, 'USD', 900)", A)
step(f"select public.provider_reply_offer('{offer_of(REQ, B)}', true, 'USD', 900)", B)
check("Provider replies: admins told with the provider's name", count("provider_accepted", ADM) == "2" and "Capt A Rao" in db(f"select string_agg(body, ' ') from public.notifications where kind = 'provider_accepted' and user_id = '{ADM}'"))
check("Fee received: admins told the provider's fee", "USD 900.00" in latest("provider_accepted", ADM), latest("provider_accepted", ADM))

# --- Nomination and approval -------------------------------------------------------------------------------------
step(f"select public.admin_nominate('{REQ}', array['{A}']::uuid[])", ADM)
nom = latest("provider_nominated", C)
check("Nomination: client told, without the provider's name", count("provider_nominated", C) == "1" and "Rao" not in nom, nom)
step(f"select public.client_decide_nominee('{REQ}', false, 'Prefer a surveyor with LNG experience')", C)
check("Rejection: admins told with the reason", "LNG experience" in latest("nominee_rejected", ADM) and "Capt A Rao" in latest("nominee_rejected", ADM))
check("Rejection: provider A told, without the client's reason", count("not_selected", A) == "1" and "LNG" not in latest("not_selected", A))
check("Rejection: provider B not told", count("not_selected", B) == "0")

step(f"select public.admin_nominate('{REQ}', array['{B}']::uuid[])", ADM)
step(f"select public.client_decide_nominee('{REQ}', true)", C)
conf = latest("job_confirmed", B)
check("Approval: nominee B gets vessel and IMO", count("job_confirmed", B) == "1" and "MT Coral Bay" in conf and "1000017" in conf, conf)
check("Approval: admins told", count("nominee_approved") == "2")
check("Approval: provider C (still awaiting) is not told", db(f"select count(*) from public.notifications where user_id = '{P3}'") == "1")

# --- Attending, report, rating, completion -----------------------------------------------------------------------
step(f"select public.provider_mark_attending('{REQ}')", B)
check("Attending: admins told", count("provider_attending") == "2")
P1 = f"{REQ}/{B}/1-report.pdf"
step(f"insert into storage.objects (bucket_id, name) values ('reports', '{P1}')", B)
step(f"select public.provider_submit_report('{REQ}', '{P1}')", B)
check("Report submitted: admins told with review target", count("report_submitted") == "2" and "Review target" in latest("report_submitted", ADM))
RP1 = db(f"select id from public.reports where file_path = '{P1}'")
step(f"select public.admin_return_report('{RP1}', 'Add photo of the pump room')", ADM)
check("Report returned: provider told the comment", "pump room" in latest("report_returned", B))
check("Report returned: client not told", db(f"select count(*) from public.notifications where user_id = '{C}' and kind like 'report%'") == "0")
P2 = f"{REQ}/{B}/2-report.pdf"
step(f"insert into storage.objects (bucket_id, name) values ('reports', '{P2}')", B)
step(f"select public.provider_submit_report('{REQ}', '{P2}')", B)
RP2 = db(f"select id from public.reports where file_path = '{P2}'")
step(f"select public.admin_release_report('{RP2}')", ADM)
check("Report released: client told", count("report_released", C) == "1")
step(f"select public.client_rate_provider('{REQ}', 5)", C)
check("Rating: admins told the score", "5 of 5" in latest("job_rated", ADM))
step(f"select public.admin_set_client_invoice('{REQ}', 'invoiced', '[INV-0001]')", ADM)
check("Invoice status sends no notice", db(f"select count(*) from public.notifications n join public.request_events e on e.id = n.event_id where e.kind like 'invoice%'") == "0")
step(f"select public.admin_complete_request('{REQ}')", ADM)
check("Completion: client and nominee told", count("job_completed", C) == "1" and count("provider_job_completed", B) == "1")
check("Completion: no rating reminder once rated", "rate" not in latest("job_completed", C))

check("Exactly one notice per recipient per event", db("select count(*) from (select 1 from public.notifications where event_id is not null group by user_id, event_id having count(*) > 1) x") == "0")

# --- Cancellation, vetting -----------------------------------------------------------------------------------------
REQ2 = step(f"select id from public.post_request('MV Northern Light', '1000025', '{SIRE}', 'SGSIN', {eta}, {etd})", C)
step(f"select public.admin_send_quote('{REQ2}', 'USD', 1500)", ADM)
step(f"select public.client_decide_quote('{REQ2}', true)", C)
step(f"select public.admin_offer_job('{REQ2}', array['{A}','{B}']::uuid[])", ADM)
step(f"select public.provider_reply_offer('{offer_of(REQ2, B)}', false)", B)
step(f"select public.cancel_request('{REQ2}')", C)
check("Cancellation: admins told", count("request_cancelled") == "2")
check("Cancellation: provider A (awaiting) told the job is withdrawn", count("job_withdrawn", A) == "1")
check("Cancellation: provider B (declined) not told", count("job_withdrawn", B) == "0")
check("Withdrawn notice hides vessel and client", not any(s in latest("job_withdrawn", A) for s in ["Northern", "Oceanic"]))

step(f"select public.vet_provider('{P3}', 'more_info', 'Upload SIRE 2.0 accreditation')", ADM)
check("Vetting: provider told the reason", latest("vetting_result", P3, "title || ': ' || body") == "More information needed: Upload SIRE 2.0 accreditation")
step(f"update public.providers set experience = 'Ten years' where id = auth.uid()", A)
check("Editing a profile (back to review) sends no vetting notice", count("vetting_result", A) == "0")

# --- Personal settings ---------------------------------------------------------------------------------------------
expect_ok("Client switches email off", "select email from public.set_my_notification_settings(true, false, true)", C, "f")
REQ3 = step(f"select id from public.post_request('MT Third', '1000033', '{SIRE}', 'SGSIN', {eta}, {etd})", C)
step(f"select public.admin_send_quote('{REQ3}', 'EUR', 1200)", ADM)
check("With email off, the client still gets the in-app notice but no email", count("quote_received", C) == "3" and channels("quote_received", C) == "", channels("quote_received", C))

# --- Reading notices -------------------------------------------------------------------------------------------------
expect_ok("Each user sees only their own notices", f"select count(*) from public.notifications where user_id <> '{A}'", A, 0)
expect_ok("Admin cannot read other users' notices either", f"select count(*) from public.notifications where user_id = '{C}'", ADM, 0)
unread = expect_ok("Client has unread notices", "select count(*) from public.notifications where read_at is null", C)
one = db(f"select max(id) from public.notifications where user_id = '{C}'")
expect_ok("Client marks one read", f"select public.mark_notifications_read(array[{one}]::bigint[])", C, 1)
expect_ok("Client marks the rest read", "select public.mark_notifications_read()", C, int(unread) - 1)
expect_ok("Marking read cannot touch someone else's notices", f"select public.mark_notifications_read(array[{one}]::bigint[])", A, 0)

# --- Sender (service role) ---------------------------------------------------------------------------------------------
expect_error("Users cannot claim deliveries", "select * from public.claim_deliveries(5)", ADM, "permission denied")
expect_error("Users cannot finish deliveries", "select public.finish_delivery(1, true)", ADM, "permission denied")
expect_error("Users cannot call notify_user", f"select public.notify_user('{C}', 'quote_received', 'x', 'y', null)", ADM, "permission denied")
pending = db("select count(*) from public.notification_deliveries where status = 'pending'")
claimed = expect_ok("Sender claims a batch", "select count(*) from public.claim_deliveries(500)", None, None, "service_role")
check("All pending deliveries were handed out", claimed == pending and int(pending) > 0, f"{claimed} of {pending}")
check("Claimed deliveries are marked sending", db("select count(*) from public.notification_deliveries where status = 'sending'") == pending)
expect_ok("A second sender gets nothing while they are sending", "select count(*) from public.claim_deliveries(500)", None, 0, "service_role")
PUSH = db(f"select d.id from public.notification_deliveries d join public.notifications n on n.id = d.notification_id where n.user_id = '{A}' and d.channel = 'push' limit 1")
WA = db(f"select d.id from public.notification_deliveries d join public.notifications n on n.id = d.notification_id where n.user_id = '{A}' and d.channel = 'whatsapp' limit 1")
MAIL = db(f"select d.id from public.notification_deliveries d join public.notifications n on n.id = d.notification_id where n.user_id = '{B}' and d.channel = 'email' limit 1")
expect_ok("Success is recorded", f"select public.finish_delivery({PUSH}, true)", None, "sent", "service_role")
expect_ok("A temporary failure is retried later", f"select public.finish_delivery({WA}, false, 'timeout')", None, "pending", "service_role")
check("The retry waits", db(f"select next_attempt_at > now() from public.notification_deliveries where id = {WA}") == "t")
expect_ok("A permanent failure is not retried", f"select public.finish_delivery({MAIL}, false, 'invalid address', false)", None, "failed", "service_role")
expect_ok("A dead push token is removed", f"select public.finish_delivery({PUSH}, false, 'DeviceNotRegistered', false, array['ExponentPushToken[aaa]'])", None, "failed", "service_role")
check("Token gone", db("select count(*) from public.push_tokens") == "0")
db(f"update public.notification_deliveries set next_attempt_at = now() where id = {WA}")
db("update public.notify_channels set enabled = false where channel = 'whatsapp'")
expect_ok("A channel switched off is skipped, not sent", f"select count(*) from public.claim_deliveries(500) where delivery_id = {WA}", None, 0, "service_role")
check("Skipped delivery is recorded", db(f"select status from public.notification_deliveries where id = {WA}") == "skipped")
step("select public.register_push_token('ExponentPushToken[bbb]', 'ios')", A)
NID = db(f"select max(id) from public.notifications where user_id = '{A}'")
db(f"insert into public.notification_deliveries (notification_id, channel) values ({NID}, 'push') on conflict (notification_id, channel) do update set status = 'pending', next_attempt_at = now()")
expect_ok("Push deliveries carry the user's current tokens", f"select addresses[1] from public.claim_deliveries(500) where channel = 'push'", None, "ExponentPushToken[bbb]", "service_role")
step("select public.register_push_token('ExponentPushToken[bbb]', 'ios')", B)
check("A phone that signs in as someone else moves to that user", db("select user_id from public.push_tokens where token = 'ExponentPushToken[bbb]'") == B)

expect_ok("Admin reads the delivery log", "select count(*) > 0 from public.admin_notification_log(50)", ADM, "t")
expect_error("Client cannot read the delivery log", "select * from public.admin_notification_log(50)", C, "Only Navium admin")
expect_ok("Client cannot read deliveries", "select count(*) from public.notification_deliveries", C, 0)

# --- Deadline reminders ----------------------------------------------------------------------------------------------
db(f"update public.providers set vetting_status = 'approved' where id = '{A}'")  # A edited the profile above
REQ4 = step(f"select id from public.post_request('MT Fourth', '1000041', '{SIRE}', 'SGSIN', {eta}, {etd}, null, '[Agent name], +65 [number]')", C)
check("Port agent shown to admin on a new request", "Agent: [Agent name], +65 [number]." in latest("new_request", ADM), latest("new_request", ADM))
step(f"select public.admin_send_quote('{REQ4}', 'USD', 1500)", ADM)
step(f"select public.client_decide_quote('{REQ4}', true)", C)
step(f"select public.admin_offer_job('{REQ4}', array['{A}','{B}']::uuid[])", ADM)
expect_error("Users cannot queue reminders", "select public.queue_reminders()", ADM, "permission denied")
expect_ok("No reminder while the reply window is long", "select public.queue_reminders()", None, 0, "service_role")
db(f"update public.offers set reply_by = now() + interval '90 minutes' where request_id = '{REQ4}'")
step(f"select public.provider_reply_offer('{offer_of(REQ4, B)}', true, 'USD', 900)", B)
expect_ok("Reply reminder goes only to the provider who has not replied", "select public.queue_reminders()", None, 1, "service_role")
check("Provider A reminded, with the closing time", count("reply_reminder", A) == "1" and "UTC" in latest("reply_reminder", A))
expect_ok("A reminder is sent once", "select public.queue_reminders()", None, 0, "service_role")
step(f"select public.admin_nominate('{REQ4}', array['{B}']::uuid[])", ADM)
db(f"update public.requests set approve_by = now() + interval '3 hours' where id = '{REQ4}'")
expect_ok("Approval reminder queued", "select public.queue_reminders()", None, 1, "service_role")
check("Client reminded to approve", count("approval_reminder", C) == "1")
step(f"select public.client_decide_nominee('{REQ4}', true)", C)
check("Port agent given to the nominee once approved", "Agent: [Agent name]" in latest("job_confirmed", B), latest("job_confirmed", B))
P4 = f"{REQ4}/{B}/1-report.pdf"
step(f"insert into storage.objects (bucket_id, name) values ('reports', '{P4}')", B)
step(f"select public.provider_submit_report('{REQ4}', '{P4}')", B)
db(f"update public.requests set review_by = now() - interval '1 minute' where id = '{REQ4}'")
expect_ok("Overdue review reminder queued for both admins", "select public.queue_reminders()", None, 1, "service_role")
check("Each admin told the review is overdue", count("review_overdue", ADM) == "1" and count("review_overdue", ADM2) == "1")
expect_ok("Overdue reminder is sent once", "select public.queue_reminders()", None, 0, "service_role")

# --- A failing notice never blocks the step ------------------------------------------------------------------------------
db("alter table public.notifications add constraint block_all check (false) not valid")
expect_ok("Even if a notice cannot be written, the step succeeds", f"select status from public.client_decide_quote('{REQ3}', false)", C, "quote_declined")
db("alter table public.notifications drop constraint block_all")

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
