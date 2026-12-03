"""Migrations 18 and 19: clients and providers never see each other's contact details; clients see only the documents
and experience text Navium checked.
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_provider_privacy_tests.py "<psql connection args>"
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
U = {k: str(uuid.uuid4()) for k in ["client", "client2", "admin", "pA", "pB"]}
for k, v in U.items():
    role = "provider" if k.startswith("p") else "client"
    db(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{k}\"}}')")
db(f"update public.profiles set role = 'admin' where id = '{U['admin']}'")
SIRE = db("select id from public.service_types where name = 'SIRE 2.0 inspection'")
C, C2, ADM, A, B = U["client"], U["client2"], U["admin"], U["pA"], U["pB"]
for k in [A, B]:
    db(f"update public.profiles set phone = '+65 1111 2222', whatsapp = '+65 1111 2222' where id = '{k}'")
    db(f"insert into public.provider_services values ('{k}', '{SIRE}')")
    db(f"insert into public.provider_ports values ('{k}', 'SGSIN')")
eta = "(now() at time zone 'UTC' + interval '5 days')::timestamp"
etd = "(now() at time zone 'UTC' + interval '7 days')::timestamp"

def offer_of(rid, pid):
    return db(f"select id from public.offers where request_id = '{rid}' and provider_id = '{pid}'")

# Provider A uploads a CV and a certificate; provider B a CV.
CV_A, CERT_A, CV_B = f"{A}/1-cv.pdf", f"{A}/2-cert.pdf", f"{B}/1-cv.pdf"
for pid, path, kind in [(A, CV_A, "CV"), (A, CERT_A, "Certificate"), (B, CV_B, "CV")]:
    step(f"insert into storage.objects (bucket_id, name) values ('provider-documents', '{path}')", pid)
    step(f"insert into public.provider_documents (provider_id, doc_type, file_path) values ('{pid}', '{kind}', '{path}')", pid)
for pid in [A, B]:
    db(f"update public.providers set vetting_status = 'approved', kind = 'surveyor' where id = '{pid}'")
DOC_CV_A = db(f"select id from public.provider_documents where file_path = '{CV_A}'")
DOC_CERT_A = db(f"select id from public.provider_documents where file_path = '{CERT_A}'")
DOC_CV_B = db(f"select id from public.provider_documents where file_path = '{CV_B}'")

# --- 1. A provider cannot share their own document ------------------------------------------------
expect_ok("New documents start unshared", f"select count(client_path) from public.provider_documents where provider_id = '{A}'", A, 0)
step(f"insert into storage.objects (bucket_id, name) values ('provider-documents', '{A}/3-x.pdf')", A)
step(f"insert into public.provider_documents (provider_id, doc_type, file_path, client_path) values ('{A}', 'Extra', '{A}/3-x.pdf', '{A}/3-x.pdf')", A)
expect_ok("A provider who marks their own upload as shared is ignored", f"select coalesce(client_path, 'none') from public.provider_documents where file_path = '{A}/3-x.pdf'", A, "none")
expect_error("A provider cannot call the share function", f"select public.admin_share_document('{DOC_CV_A}', '{CV_A}')", A, "Only admin")
expect_error("A client cannot call the share function", f"select public.admin_share_document('{DOC_CV_A}', '{CV_A}')", C, "Only admin")
expect_error("A provider cannot change their row", f"update public.provider_documents set client_path = file_path where id = '{DOC_CV_A}'", A, "permission denied")
expect_error("A provider cannot upload into the Navium folder", f"insert into storage.objects (bucket_id, name) values ('provider-documents', 'navium/{A}/fake.pdf')", A, "row-level security")
expect_error("A client cannot upload into the Navium folder", f"insert into storage.objects (bucket_id, name) values ('provider-documents', 'navium/{A}/fake.pdf')", C, "row-level security")

# --- 2. Admin shares documents --------------------------------------------------------------------
COPY_A = f"navium/{A}/1-cv-navium.pdf"
expect_error("Admin cannot share a Navium copy that was not uploaded", f"select public.admin_share_document('{DOC_CV_A}', '{COPY_A}')", ADM, "Upload the Navium copy first")
step(f"insert into storage.objects (bucket_id, name) values ('provider-documents', '{COPY_A}')", ADM)
expect_ok("Admin shares a Navium copy of A's CV", f"select client_path from public.admin_share_document('{DOC_CV_A}', '{COPY_A}')", ADM, COPY_A)
expect_error("A copy filed under another provider is refused", f"select public.admin_share_document('{DOC_CV_B}', '{COPY_A}')", ADM, "Upload the Navium copy first")
expect_error("Another provider's file is refused", f"select public.admin_share_document('{DOC_CV_B}', '{CV_A}')", ADM, "Upload the Navium copy first")
expect_ok("Admin shares B's CV as it is", f"select client_path from public.admin_share_document('{DOC_CV_B}', '{CV_B}')", ADM, CV_B)
expect_ok("Sharing is in the audit log", f"select string_agg(detail->>'shared', ',' order by id) from public.audit_log where action = 'document_shared'", ADM, "navium_copy,original")

db(f"update public.providers set vetting_status = 'approved' where id = '{A}'")   # the extra upload sent A back to review
check("Admin sharing does not send a provider back to review", db(f"select vetting_status from public.providers where id = '{B}'") == "approved")

# --- 3. Request taken to nomination of A and B --------------------------------------------------------
R = step(f"select id from public.post_request('MT Privacy', '1000017', '{SIRE}', 'SGSIN', {eta}, {etd})", C)
expect_ok("Before nomination the client cannot open A's Navium copy", f"select count(*) from storage.objects where name = '{COPY_A}'", C, 0)
step(f"select public.admin_offer_job('{R}', array['{A}','{B}']::uuid[])", ADM)
step(f"select public.provider_reply_offer('{offer_of(R, A)}', true, 'USD', 800)", A)
step(f"select public.provider_reply_offer('{offer_of(R, B)}', true, 'USD', 900)", B)
step(f"select public.admin_send_quote('{R}', 'USD', 1500)", ADM)
step(f"select public.client_decide_quote('{R}', true)", C)
step(f"select public.admin_nominate('{R}', array['{A}','{B}']::uuid[])", ADM)

expect_ok("Client sees no contact details of nominees", f"select count(email) + count(phone) + count(whatsapp) from public.client_nominee('{R}')", C, 0)
expect_ok("Client sees A's documents, the CV with the Navium copy", f"""select string_agg(x->>'type' || '=' || coalesce(x->>'path', 'none'), ',' order by x->>'type' collate "C")
          from public.client_nominee('{R}') n, jsonb_array_elements(n.documents) x where n.provider_id = '{A}'""", C, f"CV={COPY_A},Certificate=none,Extra=none")
expect_ok("Client can open A's Navium copy", f"select count(*) from storage.objects where name = '{COPY_A}'", C, 1)
expect_ok("Client cannot open A's original CV", f"select count(*) from storage.objects where name = '{CV_A}'", C, 0)
expect_ok("Client cannot open A's unshared certificate", f"select count(*) from storage.objects where name = '{CERT_A}'", C, 0)
expect_ok("Client can open B's CV shared as it is", f"select count(*) from storage.objects where name = '{CV_B}'", C, 1)
expect_ok("Another client cannot open the shared files", f"select count(*) from storage.objects where name in ('{COPY_A}', '{CV_B}')", C2, 0)
expect_ok("Provider B cannot open A's Navium copy", f"select count(*) from storage.objects where name = '{COPY_A}'", B, 0)
expect_ok("Provider A cannot open the Navium copy either", f"select count(*) from storage.objects where name = '{COPY_A}'", A, 0)
expect_ok("Provider still reads their own original", f"select count(*) from storage.objects where name = '{CV_A}'", A, 1)
expect_ok("Admin reads everything", f"select count(*) from storage.objects where name in ('{COPY_A}', '{CV_A}', '{CV_B}')", ADM, 3)
expect_ok("Client cannot delete a shared file", f"with d as (delete from storage.objects where name = '{CV_B}' returning 1) select count(*) from d", C, 0)

# --- 4. After approval: only the approved provider, still no contacts ---------------------------------
step(f"select public.client_choose_nominee('{R}', '{A}')", C)
expect_ok("Approved provider is shown without contact details", f"select full_name || '/' || coalesce(email, 'none') || '/' || coalesce(phone, 'none') || '/' || coalesce(whatsapp, 'none') from public.client_nominee('{R}')", C, "pA/none/none/none")
expect_ok("Client still opens the approved provider's Navium copy", f"select count(*) from storage.objects where name = '{COPY_A}'", C, 1)
expect_ok("Client can no longer open the provider not chosen", f"select count(*) from storage.objects where name = '{CV_B}'", C, 0)
expect_ok("Admin still sees contacts in the provider list", f"select email from public.admin_list_providers() where id = '{A}'", ADM, "pA@example.com")

# --- 4b. Migration 19: the provider sees no client contact; experience text checked by Navium ---------
db(f"update public.profiles set phone = '+65 9999 8888', whatsapp = '+65 9999 8888' where id = '{C}'")
expect_ok("Approved provider sees the vessel and client name, but no client contact", "select vessel_name || '/' || client_name || '/' || coalesce(client_email, client_phone, client_whatsapp, 'none') || '/' || my_status from public.provider_jobs() where my_status = 'confirmed'", A, "MT Privacy/client/none/confirmed")
expect_ok("Job confirmed message no longer points to client contact details", f"select count(*) from public.notifications where user_id = '{A}' and kind = 'job_confirmed' and body like '%contact you about the attendance%' and body not like '%Client contact%'", A, 1)
db(f"update public.providers set experience = 'Master Mariner, 12 years. Call +65 1111 2222' where id = '{A}'")
db(f"update public.providers set vetting_status = 'approved' where id = '{A}'")   # editing the text sent A back to review
expect_ok("Client does not see the provider's own experience text", f"select coalesce(experience, 'none') from public.client_nominee('{R}')", C, "none")
expect_error("Provider cannot set the checked text", f"select public.admin_set_client_experience('{A}', 'x')", A, "Only admin")
expect_error("Provider cannot write the checked text directly", f"update public.providers set client_experience = 'x' where id = '{A}'", A, "permission denied")
expect_error("Overlong checked text is refused", f"select public.admin_set_client_experience('{A}', repeat('x', 4001))", ADM, "4,000")
expect_ok("Admin saves the checked text", f"select client_experience from public.admin_set_client_experience('{A}', '  Master Mariner, 12 years.  ')", ADM, "Master Mariner, 12 years.")
expect_ok("Client sees the checked text", f"select experience from public.client_nominee('{R}')", C, "Master Mariner, 12 years.")
check("Saving the checked text does not send the provider back to review", db(f"select vetting_status from public.providers where id = '{A}'") == "approved")
expect_ok("Saving the checked text is in the audit log", "select count(*) from public.audit_log where action = 'client_experience_set'", ADM, 1)
check("Notification trigger keeps its fixed search path", db("select proconfig @> array['search_path=public, pg_temp'] from pg_proc where oid = 'public.request_events_notify()'::regprocedure") == "t")

# --- 5. Withdrawing, binning and tidying --------------------------------------------------------------
expect_ok("Admin stops sharing A's CV", f"select coalesce(client_path, 'none') from public.admin_share_document('{DOC_CV_A}', null)", ADM, "none")
expect_ok("Client can no longer open the copy", f"select count(*) from storage.objects where name = '{COPY_A}'", C, 0)
step(f"select public.admin_share_document('{DOC_CV_A}', '{COPY_A}')", ADM)
step(f"select public.admin_delete_request('{R}', 'Test')", ADM)
expect_ok("Once the request is in the bin the client cannot open the copy", f"select count(*) from storage.objects where name = '{COPY_A}'", C, 0)
step(f"select public.admin_restore_request('{R}')", ADM)
expect_ok("Restored request shows the copy again", f"select count(*) from storage.objects where name = '{COPY_A}'", C, 1)

OLD = f"navium/{A}/old.pdf"
db(f"insert into storage.objects (bucket_id, name, created_at) values ('provider-documents', '{OLD}', now() - interval '2 hours')")
db(f"insert into storage.objects (bucket_id, name) values ('provider-documents', 'navium/{A}/fresh.pdf')")
expect_ok("Unused Navium copies older than an hour are listed for removal", "select string_agg(n, ',') from public.admin_unused_document_copies() n", ADM, OLD)
expect_error("Only admin lists unused copies", "select * from public.admin_unused_document_copies()", C, "Only admin")
expect_ok("Admin may delete a Navium copy", f"with d as (delete from storage.objects where name = '{OLD}' returning 1) select count(*) from d", ADM, 1)
step(f"delete from public.provider_documents where id = '{DOC_CV_A}'", A)
db(f"update storage.objects set created_at = now() - interval '2 hours' where name = '{COPY_A}'")
expect_ok("A copy whose document the provider deleted is listed for removal", "select string_agg(n, ',') from public.admin_unused_document_copies() n", ADM, COPY_A)

# --- 6. Rights -----------------------------------------------------------------------------------------
for fn in ["admin_share_document(uuid, text)", "admin_unused_document_copies()", "client_can_read_document(text)", "client_nominee(uuid)"]:
    check(f"Signed-out visitors cannot run {fn}", db(f"select has_function_privilege('anon', 'public.{fn}', 'execute')") == "f")
for fn in ["admin_set_client_experience(uuid, text)", "provider_jobs()"]:
    check(f"Signed-out visitors cannot run {fn}", db(f"select has_function_privilege('anon', 'public.{fn}', 'execute')") == "f")
check("Experience trigger function is not callable", db("select has_function_privilege('authenticated', 'public.forget_client_experience()', 'execute')") == "f")
check("Deleting the provider's profile clears the checked text",
      db(f"update public.profiles set deleted_at = now() where id = '{A}'; select coalesce(client_experience, 'none') from public.providers where id = '{A}'") == "none")
check("Internal helper is not callable by signed-in users", db("select has_function_privilege('authenticated', 'public.client_sees_provider(uuid)', 'execute')") == "f")

print(f"\n{sum(results)} of {len(results)} checks passed")
sys.exit(0 if all(results) else 1)
