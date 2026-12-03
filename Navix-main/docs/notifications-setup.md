# Navix notifications: setup guide

This guide switches on Navix notifications, step by step. Parts 1 and 2 are free and can be done now. Parts 3 to 5 need an account with an outside service. Parts 4 and 5 should wait for your go-ahead, because they involve sign-ups and, for WhatsApp, Meta's per-message charges.

What works after each part:

| After | What happens |
|---|---|
| Part 1 | Every step creates a notice in the app (bell icon on the home screen, with an unread count). |
| Part 2 | The sender runs every minute and delivers by each channel that is switched on. |
| Part 3 | Push notifications reach the phone app (with the store build, next phase). |
| Part 4 | Email notifications. |
| Part 5 | WhatsApp messages from 8356098441. |

---

## Part 1. Update the database (free, about 2 minutes)

1. Open your project at [supabase.com/dashboard](https://supabase.com/dashboard).
2. In the left menu, click **SQL Editor**, then **New query**.
3. On GitHub, open `supabase/migrations/20261023000006_notifications.sql`. Click **Raw**, select all (Ctrl+A), copy (Ctrl+C).
4. Paste it into the SQL Editor (Ctrl+V) and click **Run**. You should see "Success. No rows returned".
5. Run this file only once. Running it again shows an error such as "type notify_channel already exists". That error is harmless and means it is already done.

Check: sign in to the app as a client and post a test request. Sign in as admin: the bell on the home screen shows 1, and the notice says "New request NVX-…".

## Part 2. Install the sender (free, about 10 minutes)

The sender is a small program that runs on Supabase (an "Edge Function"). It takes the notices waiting to go out and sends them.

**2a. Create the function**

1. In the Supabase dashboard, click **Edge Functions**, then **Deploy a new function**, then **Via Editor**.
2. Name it exactly `send-notifications`.
3. On GitHub, open `supabase/functions/send-notifications/index.ts`, click **Raw**, and copy all of it.
4. In the editor, delete the sample code, paste, and click **Deploy function**.
5. Open the function's **Details** (or **Settings**) tab and turn **off** "Verify JWT" (it may be called "Enforce JWT verification"). The function protects itself with the secret from step 2b.

**2b. Add a secret password for the sender**

1. In **Edge Functions**, open **Secrets** (in some dashboards: Project Settings → Edge Functions).
2. Add a secret named `NOTIFY_SECRET` (required: without it the sender refuses to run). For its value, make up a long random password of about 30 letters and digits. Keep a copy for step 2c.

**2c. Run it every minute**

1. In the left menu, open **Integrations**, find **Cron**, and enable it if asked.
2. Click **Create job**.
   - Name: `send-notifications`
   - Schedule: `* * * * *` (every minute)
   - Type: **Supabase Edge Function**
   - Method: **POST**, function: `send-notifications`
   - Add a header named `x-notify-secret`, with the password from step 2b as its value.
3. Save.

Check: after a minute, open **Edge Functions → send-notifications → Logs** (or **Invocations**). You should see a call every minute with status 200. In the app, as admin, open **Notifications** on the home screen: the "Recent deliveries" list stays empty until a channel with recipients is on.

Cost: one call per minute is about 43,000 calls a month. The free plan includes 500,000.

## Part 3. Push notifications (free; done with the store builds)

Push needs the installed Navix app. It does not work in Expo Go on Android, and the web dashboard uses the in-app list instead. The code is ready; push starts when we make the store builds in the next phase. That needs a free Expo account to link the app to Expo's push service, and the paid Apple and Google developer accounts for the stores. Each of those is set up only with your approval.

Push is already switched on in **Notifications → Channels**. Until the phone app is installed, nobody has a phone registered, so nothing is sent.

## Part 4. Email (needs your approval: a sign-up)

The sender uses **Resend** ([resend.com](https://resend.com)). Its free plan allows 3,000 emails a month and 100 a day, which fits Navix while volumes are low. Another email service can be used instead; that is a small change to the sender.

1. Sign up at resend.com.
2. **Domains → Add domain.** Enter the domain Navium sends from, for example `[navium-domain]`.
3. Resend shows a few DNS records. Add them where the domain is managed (the company that hosts the website or email). This proves the emails come from Navium and keeps them out of spam. It can take up to a day.
4. **API Keys → Create API key**, with "Sending access". Copy the key, which starts with `re_`.
5. In Supabase **Edge Functions → Secrets**, add:
   - `RESEND_API_KEY`: the key from step 4
   - `EMAIL_FROM`: for example `NavInspect <notifications@[navium-domain]>`
6. In the Navix app, as admin: **Notifications → Channels → Email: On**.

Check: post a test request as a client. The admin receives an email titled "Navix: New request NVX-…", and **Recent deliveries** shows "sent".

## Part 5. WhatsApp (needs your approval: Meta charges per message)

Messages go out from **8356098441** [+91 to confirm] using the WhatsApp Business Platform. With "coexistence", you keep using the WhatsApp Business app on the same number for your own chats.

**Your decision first: how to connect the number to Meta.**

- **Directly with Meta (Cloud API).** No middleman fee; you pay Meta only. More steps in Meta Business Suite. The sender is written for this route.
- **Through a Meta partner (a "BSP").** The partner guides the coexistence setup. There is usually a monthly fee on top of Meta's charges. The sender needs a small change for the partner's address.

Meta charges per delivered template message. The rate depends on the message category (Navix uses "utility") and the recipient's country, with India on its own rate card. See [Meta pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing).

**Steps for the direct route** (after your approval):

1. Create or open a **Meta business portfolio** at [business.facebook.com](https://business.facebook.com), and complete business verification for Navium.
2. At [developers.facebook.com](https://developers.facebook.com), create an app of type **Business** and add **WhatsApp**.
3. Connect 8356098441 using the WhatsApp Business app (coexistence) option, and confirm with the code sent to the WhatsApp Business app.
4. Add a payment method in WhatsApp Manager.
5. Create the message template in **WhatsApp Manager → Message templates → Create template**:
   - Category: **Utility**. Name: `navix_update`. Language: **English**.
   - Body: `Navix: {{1}}` on the first line, a blank line, `{{2}}`, a blank line, and `Open the Navix app for details.`
   - Sample values: `{{1}}` = `New job offer [NVX-000101]`, `{{2}}` = `SIRE 2.0 inspection at Singapore (SGSIN), ETA 03 Nov 2026 06:00 LT. Rate USD 900.00.`
   - Submit and wait for approval, usually minutes to a day. Meta can refuse a template or move it to another category. If that happens, send me the reason and I will adjust the wording.
6. Create a **system user** with a permanent access token that has the `whatsapp_business_messaging` permission (Business Settings → Users → System users).
7. In Supabase **Edge Functions → Secrets**, add:
   - `WHATSAPP_TOKEN`: the system user token
   - `WHATSAPP_PHONE_NUMBER_ID`: from WhatsApp Manager → Phone numbers (a long number, not the phone number itself)
8. In the Navix app, as admin: **Notifications → Channels → WhatsApp: On**. Under **Sent by WhatsApp**, choose which notices go by WhatsApp. The starting choice is: quote received, provider nominated and report released (clients); new job offer, job confirmed and report returned (providers). Notices to admin are off, because admin owns the sending number.

Users receive WhatsApp only if their **WhatsApp number** is in **My account**, with the country code, for example `+91 98765 43210`.

## Who gets what

Every notice appears in the app. Push, email and WhatsApp follow the channel switches and each user's own choices (**Notifications → How Navix reaches you**).

| Step | Admin | Client | Provider |
|---|---|---|---|
| Request posted | ✓ (with port agent, if given) | | |
| Quote sent | | ✓ (amount) | |
| Quote accepted or declined | ✓ | | |
| Job offered | | | ✓ service, port, dates, rate (no client, vessel or quote) |
| Provider accepts or declines | ✓ | | |
| Provider nominated | | ✓ (no provider name) | |
| Client approves | ✓ | | ✓ nominee: vessel, IMO, ETA, port agent |
| Client rejects nominee | ✓ (with reason) | | ✓ that provider (no reason) |
| Attending | ✓ | | |
| Report submitted | ✓ | | |
| Report returned | | | ✓ with Navium's comments |
| Report released | | ✓ (download and rate) | |
| Rating given | ✓ | | |
| Job completed | | ✓ | ✓ nominee |
| Request cancelled or closed | ✓ cancelled | ✓ closed | ✓ providers still on the job: "withdrawn" |
| Vetting decision | | | ✓ with reason |
| Reminders | report review target passed | 4 h before approval deadline | 2 h before reply window closes |

The person who takes a step is not notified of their own step. Invoice status changes send no notice.

## If something does not arrive

As admin, open **Notifications → Recent deliveries**. Each delivery shows "sent", "pending" (it will try again), "failed" with the reason, or "skipped" (the channel was off, or the user has no phone, email or WhatsApp number). Failed sends are retried 4 more times over about 30 minutes before they are marked failed.
