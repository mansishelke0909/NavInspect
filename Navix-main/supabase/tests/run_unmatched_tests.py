"""Migration 13 tests: providers near a request's port who were left out of matching, and why.
Run after supabase/tests/rebuild_local_db.sh.
Usage: python3 supabase/tests/run_unmatched_tests.py "<psql connection args>"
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
    out = [l for l in p.stdout.strip().splitlines() if l != "" and l != claims]
    return p.returncode == 0, (out[-1] if out else ""), p.stderr.strip()

def admin_sql(sql):
    ok, val, err = run(sql, role=None)
    if not ok: raise SystemExit("setup failed: " + err)
    return val

def check(name, ok, detail=""):
    results.append(ok)
    print(("PASS " if ok else "FAIL ") + name + ("" if ok else f"  -> {detail}"))

def expect(name, sql, want, uid=None, role=None):
    ok, val, err = run(sql, uid, role)
    check(name, ok and val == str(want), err or f"got {val!r}, want {want!r}")

# Request at Rotterdam. Antwerp (about 42 nm) is marked major; Vlissingen is not.
U = {k: str(uuid.uuid4()) for k in ["client", "admin", "ok", "pending", "noservice", "minor", "far", "gone", "nearmajor"]}
for k, v in U.items():
    role = "client" if k in ("client", "admin") else "provider"
    admin_sql(f"insert into auth.users (id, email, raw_user_meta_data) values ('{v}', '{k}@example.com', '{{\"role\":\"{role}\",\"full_name\":\"{k}\"}}')")
admin_sql(f"update public.profiles set role = 'admin' where id = '{U['admin']}'")
admin_sql("update public.profiles set phone = '+65 0000 0000' where id = '%s'" % U["client"])
admin_sql("update public.ports set is_major = true where code = 'BEANR'")
admin_sql("update public.ports set is_major = false where code in ('NLRTM', 'NLVLI')")
PSC = admin_sql("insert into public.service_types (name, reply_hours, approval_hours) values ('Pre PSC Inspection', 12, 24) "
              "on conflict (name) do update set reply_hours = 12, approval_hours = 24 returning id")  # migration 23 adds it
OTHER = admin_sql("select id from public.service_types where name <> 'Pre PSC Inspection' order by name limit 1")
setup = {  # key: (status, services, ports)
    "ok":        ("approved", [PSC],   ["NLRTM"]),
    "pending":   ("pending",  [PSC],   ["NLRTM"]),
    "noservice": ("approved", [OTHER], ["NLRTM"]),
    "minor":     ("approved", [PSC],   ["NLVLI"]),
    "far":       ("pending",  [PSC],   ["SGSIN"]),
    "gone":      ("pending",  [PSC],   ["NLRTM"]),
    "nearmajor": ("approved", [PSC],   ["BEANR"]),
}
for key, (status, services, ports) in setup.items():
    pid = U[key]
    for s in services: admin_sql(f"insert into public.provider_services values ('{pid}', '{s}')")
    for p in ports: admin_sql(f"insert into public.provider_ports values ('{pid}', '{p}')")
    admin_sql(f"update public.providers set vetting_status = '{status}', kind = 'surveyor' where id = '{pid}'")
admin_sql(f"update public.profiles set deleted_at = now(), full_name = 'Deleted user' where id = '{U['gone']}'")

eta = "(now() at time zone 'UTC' + interval '5 days')::timestamp"
etd = "(now() at time zone 'UTC' + interval '7 days')::timestamp"
ok, REQ, err = run(f"select id from public.post_request('Berge Yotei', '9866691', '{PSC}', 'NLRTM', {eta}, {etd}, null)", U["client"])
if not ok: raise SystemExit("setup failed: " + err)
ADM = U["admin"]
F = f"public.admin_unmatched_providers('{REQ}')"

expect("Matching lists the approved providers at the port and at the nearby major port",
       f"select string_agg(full_name, ',' order by full_name) from public.match_providers('{REQ}')", "nearmajor,ok", ADM, "authenticated")
expect("Left out: pending, wrong service, and nearest port not major",
       f"select string_agg(full_name, ',' order by full_name) from {F}", "minor,noservice,pending", ADM, "authenticated")
expect("Pending provider shows its vetting status",
       f"select vetting_status || '|' || offers_service || '|' || exact from {F} where full_name = 'pending'", "pending|true|true", ADM, "authenticated")
expect("Provider without the service is flagged",
       f"select offers_service from {F} where full_name = 'noservice'", "f", ADM, "authenticated")
expect("Provider at a minor port nearby is shown with that port",
       f"select port_code || '|' || port_major || '|' || (distance_nm between 1 and 1000) from {F} where full_name = 'minor'", "NLVLI|false|true", ADM, "authenticated")
expect("Providers far away and deleted accounts are not listed",
       f"select count(*) from {F} where provider_id in ('{U['far']}', '{U['gone']}')", "0", ADM, "authenticated")
ok, _, err = run(f"select * from {F}", U["client"])
check("Clients cannot call it", not ok and "admin" in err.lower(), err)
ok, _, err = run(f"select * from {F}", U["ok"])
check("Providers cannot call it", not ok and "admin" in err.lower(), err)
expect("Not callable by anon", "select has_function_privilege('anon', 'public.admin_unmatched_providers(uuid)', 'execute')", "f")

print(f"\n{sum(results)}/{len(results)} passed")
sys.exit(0 if all(results) else 1)
