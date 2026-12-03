# NavInspect security

Review of 3 November 2026 against OWASP Top 10 (2021), OWASP MASVS 2 and the basics of India's DPDP Act 2023 and the GDPR. This file records what the code enforces and what has to be set by hand in the dashboards.

## What the code enforces

**Database (Supabase)**
- Every table has row-level security. Every function has a fixed search path (migrations 15 and 16). People read their own rows; admin reads everything; every workflow step is a `security definer` function that checks the caller's role and the request's status.
- Signed-out visitors (the `anon` role) can read no table and run no function (migration 15). Functions added later are not callable until a migration grants them.
- The app roles have no TRUNCATE, TRIGGER or REFERENCES rights. Every `security definer` function searches `public, pg_temp` only.
- Providers read their jobs only through `provider_jobs()`; the raw offers table is admin only.
- Free-text fields have length limits, and phone and WhatsApp numbers allow digits, spaces and `+ ( ) . -` only (checked again in the app).
- `audit_log` records every role change and provider vetting decision with who made it; only admin reads it. The last admin cannot be demoted.
- Storage buckets are private. Files open through signed links that last 5 minutes. Reports are PDF only (25 MB), provider documents PDF, JPEG or PNG (10 MB), each in the owner's own folder.

**Web app (inspect.naviumship.com)**
- A Content Security Policy in `app/public/index.html`: scripts from the site itself only, network traffic to the project's Supabase address only, report PDFs framed from Supabase Storage only, no plugins, no form posts elsewhere. `scripts/web-csp.mjs` narrows the Supabase wildcard to the exact project address during `npm run export:web`.
- The app refuses to run inside another site's frame (clickjacking).
- The report viewer takes only the file path from its address; its title and notes come from the app, so a crafted link cannot put text beside a genuine report.
- The privacy and account-deletion pages carry their own strict policy (no scripts at all).

**Phone apps**
- Android backups are off (`allowBackup: false`), so the saved sign-in is not copied to cloud or cable backups. Takes effect from the next EAS build.
- Notification taps open in-app screens only (`safeLink`).

**Accounts**
- Passwords: at least 10 characters with letters and numbers (the app checks; Supabase must be set to match, see below).
- Sign-up shows a link to the privacy policy.

**Notification sender**
- Refuses to run unless the `NOTIFY_SECRET` secret is set, and compares the secret in constant time.

## Checklist for the dashboards (done by hand)

Supabase
1. Run `supabase/migrations/20261103000015_security_hardening.sql` in the SQL Editor (needs migrations 1 to 9).
2. Authentication → Sign In / Providers → Email: minimum password length **10**, password requirements **letters and digits**; **Confirm email** on; **Secure email change** on; **Secure password change** on.
3. Authentication → URL Configuration: Site URL `https://inspect.naviumship.com`; Redirect URLs only `https://inspect.naviumship.com/**` and `navinspect://**`. Remove any `localhost` entries once testing is done.
4. Authentication → Rate Limits: keep the defaults or lower; email sending is limited by the custom SMTP.
5. Advisors → Security Advisor: run it after migrations 15 and 16. Expected: no errors; warnings only for "Signed-In Users Can Execute SECURITY DEFINER Function" (by design: every app step is such a function and checks who calls it) and "Leaked Password Protection Disabled" (Pro plan).
6. Edge Functions → Secrets: confirm `NOTIFY_SECRET` is set, then paste the new `send-notifications` code.
7. Project Settings → API: confirm the secret (service-role) key is not stored in DigitalOcean, GitHub or the app. If it was ever shared, create a new one and delete the old.
8. The app does not use GraphQL: Database → Extensions → turn off `pg_graphql`, so the tables are reachable through one interface only.
9. Paid options, only if approved: leaked-password check (Pro), point-in-time backups (Pro add-on), multi-factor sign-in for admin.

DigitalOcean
10. Apps → navinspect → Settings → web component → Build command: `npm ci && npm run export:web` (narrows the web policy to the project's address; safe without it).
11. Turn on two-factor sign-in for the DigitalOcean account.

GitHub, Expo, Google, GoDaddy
12. Two-factor sign-in on GitHub, Expo, Google Play Console, Supabase and GoDaddy.
13. GitHub → Settings → Branches: protect `main` (pull requests only), since every push to `main` goes live. Settings → Code security: turn on Dependabot alerts and secret scanning.
14. GoDaddy DNS for naviumship.com: if there is no DMARC record yet, add `_dmarc` TXT `v=DMARC1; p=none; rua=mailto:operations@naviumship.com`. Start with `p=none` (report only) because other services may send mail as naviumship.com; tighten later.

Optional
15. Response headers (HSTS, X-Frame-Options, X-Content-Type-Options) cannot be set on DigitalOcean static sites. Putting the free Cloudflare plan in front of `inspect` would add them; this changes DNS, so only on request.

## Data protection (DPDP Act 2023, GDPR)

In place: privacy notice with purposes, processors, storage location (Mumbai), processing abroad (email, push) and a named grievance officer with the right to complain to the Data Protection Board of India (3 Nov 2026); notice at sign-up; in-app account deletion; access, correction and deletion by email; minimum data collected; encryption in transit; access limited by role.

Still to decide (business process, not code):
- **Retention**: the policy says job records are kept 5 years. Nothing deletes them yet. Admin can purge a request from the bin; a yearly review of requests older than 5 years is needed.
- **Breach response**: decide who is told and how fast (DPDP Rules: the Board and affected users without delay; GDPR: within 72 hours).
- **Processor terms**: accept the data processing terms of Supabase, Resend and DigitalOcean (in their dashboards or websites).

## Known, accepted

- The sign-in token is stored in the browser's local storage (web) and the app's private storage (phones), as Supabase recommends. The web policy above limits what a script injection could do with it.
- `npm audit` reports advisories in Expo's build tools (`@expo/cli`, `node-forge`, `zod`, `glob`). They run on the build machine, are not in the app, and clear with the next Expo SDK 58 patch (`npx expo install --fix` before a store build).
