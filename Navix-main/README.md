# Navix — build phases 1 to 5

Navix links shipowners and managers with vetted surveyors and service providers, with Navium admin in the middle. The spec is "Navix — Feature Map & Specs".

One codebase serves the Android app, the iOS app and the admin web dashboard (Expo SDK 58). Supabase holds the database, logins and, from phase 2, file storage.

## Account deletion (migration 9)

- **Delete account** under My account, for clients and providers (not admin). It is refused while the account has a job in progress, and names the requests concerned.
- **What is erased:** the sign-in (the email can sign up again), name, phone, WhatsApp, notices, push tokens and notification choices; for providers also their documents and files, services and ports covered.
- **What Navium keeps:** requests, quotes, fees, reports, ratings, invoice status and history of past jobs, shown under "Deleted user". An account with no job records is removed completely.
- Deleting a user in the Supabase dashboard (Authentication → Users) does the same clean-up.
- **Admin deletes a provider** (migration 10) from the provider's review screen: the same clean-up, and fees not yet chosen are withdrawn from open enquiries. Refused while the provider is nominated for, or working on, a job.

## Fees first, several nominees, and the bin (migration 8)

- **New order of steps.** Admin asks matching providers for their fee as soon as the request arrives. Each provider replies with their own fee (currency and amount) or declines, within the service's reply window. Admin then quotes the client, seeing the lowest fee received. After the client accepts, admin nominates one or more providers who sent a fee. The client sees each nominee's credentials and rating (never their fee or contact details) and approves one, or rejects them all with a reason, which returns the request to admin.
- **Still hidden from providers.** Until the client approves them, providers see only the service, port, ETA and ETD: never the vessel name, IMO number, client, remarks or agent.
- **Bin.** Admin can delete a request at any stage. It goes to the bin: the client and every provider stop seeing it at once, nobody is notified, and no step can be taken on it. From the Bin screen admin can restore it, or delete it permanently with its quotes, fees, reports and files, rating, invoice status, history and notices.
- **Requests already under way** carry on: an offer made under the old order keeps the rate admin set, and a request already nominated keeps its nominee for the client to approve.

## What phase 5 adds

- **In-app notices.** Every step in a job creates a notice for the people concerned, shown under the bell on the home screen with an unread count. Tapping a notice opens the request or job.
- **Push, email and WhatsApp.** A sender on Supabase (Edge Function `send-notifications`, run every minute) delivers each notice by the channels admin has switched on. Push is free and starts with the store build. Email and WhatsApp stay off until their accounts are set up, after approval.
- **Who sees what.** The database writes each message, so the existing rules hold: a provider's offer shows no client, vessel or quote; a client's nomination notice names no provider; clients never see provider rates.
- **Choices.** Admin chooses the channels and which notices go by WhatsApp (Meta charges per message). Each user can switch push, email or WhatsApp off for themselves.
- **Reminders.** Providers 2 hours before an offer's reply window closes; clients 4 hours before the approval deadline; admin when a report passes its review target.
- **Delivery log.** Admin sees each recent delivery and whether it was sent, is waiting to retry, failed (with the reason) or was skipped.

Setup, step by step: [docs/notifications-setup.md](docs/notifications-setup.md).

## What phase 4 adds

- **Attending and report upload.** The approved provider marks the job as attending, then uploads the report as one PDF (up to 25 MB) with an optional note to Navium. Files go into a private "reports" folder for that job.
- **Navium review.** The request moves to Report under review, with the service's review target shown as time left. Admin opens the PDF and either returns it to the provider with what to correct, or releases it to the client. Admin can release an edited PDF instead of the provider's file, with a note to the client.
- **Client access.** The client can open the report only after release, and only the released version. The provider's note to Navium and returned versions are never shown to the client.
- **Ratings.** After release the client rates the job 1 to 5 stars with an optional comment. Ratings feed the averages admin sees when choosing providers. Providers see their own average, not comments.
- **Client invoice status.** For each approved job admin records Not invoiced, Invoiced or Paid, with the invoice number. The client sees the status; providers do not. A Billing screen lists every job by invoice status.
- **Completion.** Admin marks a job completed once the report is released. Admin's request list has a Completed tab.

## What phase 3 adds

- **Quotes.** Admin quotes the client in one currency (USD, SGD, EUR or INR), pre-filled from the rate card. The client accepts or declines; after a decline admin can send a revised quote or close the request.
- **Finding providers.** For each accepted request the app lists approved providers who offer the service and cover the port of call, or a major port within 1,000 nm, nearest first. It shows ratings and any required document that is missing or expires before the ETA.
- **Job offers.** Admin ticks providers and sets the provider rate (pre-filled from the rate card). Each provider has the service's reply window to accept or decline. Providers see the service, port, dates and their rate, never the client's name, vessel or quote.
- **Nomination and approval.** Admin nominates one provider who accepted. The client sees that provider's credentials and ratings (no contact details) and approves or rejects with a reason before the approval deadline. A rejection returns the request to admin to nominate someone else.
- **After approval.** The client sees the provider's name and the documents Navium shared, never their contact details (migration 18); the provider sees the vessel, IMO, remarks, port agent and the client's name and company, never the client's contact details (migration 19). A billing record is opened for Navium's invoice.
- **History.** Clients see their quotes, nomination and approval in the request history; offers and provider replies stay internal to Navium.

## What phase 2 adds

- **Admin Settings: services.** Add or pause services. For each one, set the documents providers must upload, the provider reply window, client approval deadline and report review target (hours), and the rate card (client price and provider rate in USD, SGD, EUR and INR). Rate changes are dated, so earlier quotes keep their rates.
- **Admin Settings: major ports.** Pick a country, search its ports, mark the major ones, and add coordinates and time zone where missing.
- **Provider profile.** Surveyor or service provider, experience, services offered, ports covered.
- **Provider documents.** Upload PDF, JPEG or PNG files up to 10 MB, with expiry dates, into a private folder only that provider and Navium can open. The app shows which required documents are missing or expired.
- **Vetting.** Admin reviews each provider's details and documents, then approves, asks for more information, or rejects, with a reason the provider sees. Changing documents or services after approval sends the profile back for review.

## What phase 1 does

- **Sign up and sign in.** New accounts are a client (shipowner or manager) or a provider (surveyor or service provider). Nobody can sign up as admin.
- **Worldwide ports.** All 17,520 UN/LOCODE ports in 232 countries, from the release dated 8 May 2026, searchable by name or code. Admin's major-port flags and coordinates are kept when a new UN/LOCODE release is imported.
- **Post a request.** Clients enter vessel, IMO, service, port, ETA and ETD; the same checks run in the app and in the database.
- **Request list and history.** Clients see their own requests and can cancel them before approval. Admin sees every request in a "Needs action / In progress / All" inbox.
- **Account details.** Name, shipping company, phone and WhatsApp number.

The database already has every table from the spec (quotes, offers, reports, billing, ratings), each locked down by row-level security. The screens for those come in the next phases.

## Folder layout

```
navix/
  supabase/
    migrations/        database schema and security rules (run in order)
    seed.sql           optional starter list of service types
    data/              UN/LOCODE ports file used by the import script
    functions/         notification sender (Supabase Edge Function)
    tests/             database security tests (run on plain Postgres)
  app/
    src/app/           screens (Expo Router)
    src/lib/           Supabase client, sign-in, validation, data access
    src/components/    shared UI
    scripts/           ports import
    tests/             unit tests
```

## Setting it up

You need a free Supabase account. Navix fits the free tier during development.

1. **Create a Supabase project** at supabase.com. Choose a region near most users, such as Singapore.
2. **Create the database.** In the project's SQL Editor, run each file in `supabase/migrations/` in name order, then `supabase/seed.sql` if you want the starter service list.
   Already set up phase 4? Run `20261023000007_request_agent.sql` (port agent) and `20261023000006_notifications.sql`, in either order, each once. Then follow [docs/notifications-setup.md](docs/notifications-setup.md) for the sender.
   Already running migrations 1 to 7? Run `20261023000008_fees_first_and_bin.sql` once, then update the app.
   Already running migrations 1 to 8? Run `20261029000009_account_deletion.sql` once, then update the app.
   Already running migrations 1 to 9? Run `20261029000010_admin_delete_provider.sql` once, then update the app.
3. **Load the ports.** On a computer with Node.js 22 or later, inside the `app` folder:
   ```
   npm install
   SUPABASE_URL=https://<project>.supabase.co SUPABASE_SERVICE_ROLE_KEY=<service role key> node scripts/import-ports.mjs
   ```
   The service role key is under Project Settings → API keys. Keep it private and never put it in the app.
4. **Connect the app.** Copy `app/.env.example` to `app/.env` and fill in the project URL and the publishable key from the same page.
5. **Run it.**
   - Web dashboard: `npx expo start --web` (live site: inspect.naviumship.com, see `docs/web-hosting.md`)
   - Phones: `npx expo start`, then scan the QR code with the Expo Go app.
6. **Make yourself admin.** Sign up in the app, then run this once in the SQL Editor, using your own email:
   ```sql
   update public.profiles set role = 'admin'
   where id = (select id from auth.users where email = 'you@example.com');
   ```
   From then on, admins can change other users' roles from the app.

By default Supabase emails a confirmation link to each new account (Authentication → Sign In / Providers → Email).

**Forgot password.** The app emails a code, not a link, so it works the same on phones and the web. In Supabase, open Authentication → Emails → **Reset Password** and replace the message body with:
```html
<h2>Reset your NavInspect password</h2>
<p>Enter this code in the app: <strong>{{ .Token }}</strong></p>
<p>If you did not ask for this, ignore this email.</p>
```
Supabase's built-in email sender allows only a few emails an hour. For real use, set Authentication → Emails → SMTP Settings to the Resend account already used for notices.

## Tests

- Unit tests (form checks, date parsing, port search text, notification sender): `cd app && npm test`
- Typecheck: `cd app && npm run typecheck`
- Database tests: `supabase/tests/rebuild_local_db.sh` builds a local Postgres copy (with stand-ins for Supabase logins and storage), then `run_security_tests.py` (47 checks), `run_phase2_tests.py` (40 checks) , `run_phase3_tests.py` (95 checks), `run_phase4_tests.py` (66 checks), `run_phase5_tests.py` (94 checks), `run_agent_tests.py` (20 checks) and `run_bin_tests.py` (46 checks) and `run_account_tests.py` (30 checks) and `run_admin_delete_tests.py` (21 checks) test every rule as each role. Rebuild between runs. `run_upgrade8_tests.py` (12 checks) builds its own copy with migrations 1 to 7, creates requests in the old order, applies migration 8 and checks they carry on.

## Choices to know about

- **Provider fees.** Each provider sends their own fee and cannot change it afterwards. The rate card's provider rate is no longer used to set it.
- **Reports are one PDF.** Photos go inside the PDF. The 25 MB limit fits Supabase's free tier; it can be raised in the bucket settings on a paid plan.
- **Provider payments.** Only the client invoice status is tracked, as agreed. Provider invoices and payments stay outside the app.
- **Deadlines.** Reply windows and approval deadlines are shown and enforced for provider replies; admin can still nominate or close after a deadline passes. Reminders go out before reply and approval deadlines, and when a review target passes.

- **App identifiers.** The app is named NavInspect and set up as `com.naviumship.navinspect` for Android and iOS, in `app.json`. It becomes permanent once the app is uploaded to a store.
- **Time zones.** ETA and ETD are stored in port local time, as entered. A port's time zone is not in UN/LOCODE, so until admin fills it in, the "ETA must be in the future" check allows for the earliest time zone on Earth.
- **Date entry.** ETA and ETD are typed as `YYYY-MM-DD HH:MM` in this phase; a date picker comes with the phone builds.

## Next phases

1. Store builds through EAS: step by step in [docs/store-builds.md](docs/store-builds.md). Apple developer membership and the Google Play account are paid and are set up only after approval. Account deletion (required by both stores) is in My account, from migration 9.
