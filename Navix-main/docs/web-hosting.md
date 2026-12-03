# Web app on inspect.naviumship.com

The web version of NavInspect (the admin dashboard, and the same app for clients and providers) is a static site: plain files built by `npx expo export --platform web`, with no server of its own. It talks straight to Supabase. It is hosted as a free static site on DigitalOcean App Platform, which rebuilds it from GitHub whenever `main` changes.

The same site carries the two public pages Google Play asks for:

- Privacy policy: `https://inspect.naviumship.com/privacy.html`
- Account deletion: `https://inspect.naviumship.com/delete-account.html`

Their text is in `app/public/` (Expo copies that folder into the build as it is). Fill in the bracketed values there before you give the addresses to Google.

All steps below are in a web browser; nothing is needed on your computer.

## 1. Create the app on DigitalOcean

1. Sign in at cloud.digitalocean.com and open **Apps** → **Create App**.
2. Source: **GitHub**. If asked, let DigitalOcean's GitHub app see the repository `puneet6969-a11y/Navix` (only that one is enough).
3. Repository `Navix`, branch `main`, **Source directory** `/app`, tick **Autodeploy**. Click **Next**.
4. DigitalOcean lists one component. Click **Edit** on it and set:
   - **Resource type**: Static Site
   - **Build command**: `npm ci && npx expo export --platform web`
   - **Output directory**: `dist`
5. **Environment variables** (on the same component, scope *Build time*): add the two public values from Supabase → Project Settings → API keys, the same ones you put in EAS:
   - `EXPO_PUBLIC_SUPABASE_URL` = your project URL
   - `EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY` = your publishable key

   Never add the secret / service-role key here.
6. App name `navinspect`, region **Bangalore** (or the one nearest your users). Plan: **Starter** (static sites are free; DigitalOcean charges only if monthly data transfer goes over the free allowance shown on that page).
7. **Create Resources**. The first build takes about 3 to 5 minutes. When it finishes, DigitalOcean shows an address ending in `.ondigitalocean.app`; open it and you should see the NavInspect sign-in screen.
8. So that reloading a page such as `/requests/new` works: open the app → **Settings** → the `web` component → **Custom Pages** → **Catchall document** = `index.html` → Save.

The file `.do/app.yaml` in the repository holds the same settings as an App Spec. Instead of steps 4 to 8 you can open **Settings** → **App Spec** → **Edit**, paste it in, and replace the two bracketed values with your Supabase URL and publishable key.

## 2. Point inspect.naviumship.com at it

1. In the app → **Settings** → **Domains** → **Add Domain**: `inspect.naviumship.com`. Choose **You manage your domain** (keep naviumship.com's DNS where it is now).
2. DigitalOcean shows a **CNAME** target, for example `navinspect-[xxxxx].ondigitalocean.app`. Copy it.
3. Where naviumship.com's DNS is managed (the same place you added the Resend email records), add one record:
   - Type **CNAME**, Name/Host `inspect`, Value/Target the address from step 2, TTL default.
4. Wait. DigitalOcean checks the record and issues the HTTPS certificate by itself; this usually takes a few minutes and can take up to a few hours. The domain shows **Active** when done.

Nothing else on naviumship.com changes: the company website and email keep working.

## 3. Tell Supabase the web address

Supabase → **Authentication** → **URL Configuration**:

- **Site URL**: `https://inspect.naviumship.com`
- **Redirect URLs**: add `https://inspect.naviumship.com/**`

This makes the link in the sign-up confirmation email open the web app instead of `localhost`.

## 4. Use the addresses in Play Console

- App content → **Privacy policy**: `https://inspect.naviumship.com/privacy.html`
- App content → **Data safety** → deletion question: `https://inspect.naviumship.com/delete-account.html`
- Store listing → website can stay `https://naviumship.com`.

## Updating

Every merge to `main` rebuilds and publishes the site in a few minutes. To change the privacy or deletion text, edit `app/public/privacy.html` or `app/public/delete-account.html`.
