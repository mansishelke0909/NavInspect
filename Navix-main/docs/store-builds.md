# NavInspect store builds (Android and iOS)

The phone apps are built in the cloud by EAS (Expo Application Services). You do not need Android Studio, Xcode or a Mac. Everything below runs in **Windows PowerShell**, inside the `app` folder of Navix.

What is already set up in the code:

- App name **NavInspect**, version 1.0.0, app ID **`com.naviumship.navinspect`** on both Android and iOS. The app ID is permanent once the app is uploaded to a store; it can still be changed before then.
- Splash screen: the Navium logo on white, or the light logo on dark navy when the phone is in dark mode.
- Notification icon for Android (white Navium mark, navy tint).
- `eas.json` with two build types:
  - **preview**: an Android APK you install directly on a phone for testing.
  - **production**: the files for Google Play and the App Store. Build numbers go up by one on every production build.

## What costs money, and what does not

| Item | Cost | Needed for |
| --- | --- | --- |
| Expo account | Free plan; a limited number of cloud builds each month | Every build |
| Firebase project (Google) | Free | Push notifications on Android |
| Google Play Console | One-time registration fee (check the current amount on the sign-up page) | Publishing on Google Play |
| Apple Developer Program | Yearly fee (check the current amount on the sign-up page) | Any iOS build, TestFlight and the App Store |

The two developer accounts are only opened after your approval.

## Part 1: Test build for Android (free)

### 1.1 Get the latest code

Download the latest ZIP from GitHub (Code → Download ZIP) and unzip it as before, so the folder is `Downloads\Navix-main\Navix-main\app`. Keep your existing `app\.env` file: copy it into the new `app` folder.

Open PowerShell and run, one line at a time:

```powershell
cd $HOME\Downloads\Navix-main\Navix-main\app
npm install
```

### 1.2 Create a free Expo account

Sign up at https://expo.dev/signup. Then, in PowerShell:

```powershell
npx eas-cli@latest login
```

Enter the Expo email (or username) and password.

### 1.3 Link the app to your Expo account

The downloaded ZIP is not a Git folder, so tell EAS not to look for Git. Run this line **every time you open a new PowerShell window** before any `eas-cli` command:

```powershell
$env:EAS_NO_VCS = "1"
```

Then:

```powershell
npx eas-cli@latest init
```

Answer **Yes** to create the project. It writes a `projectId` into `app.json`. Open `app.json` in Notepad, copy the lines under `"extra"` and `"owner"`, and send them to Claude so they are saved in GitHub. Otherwise the next ZIP download loses them. The project ID is not a secret.

### 1.4 Give the builds your Supabase address

The `.env` file stays on your computer; the cloud builds do not see it. Store the same two values on Expo. Replace the parts in angle brackets with the values from your `app\.env` file (keep the quotes):

```powershell
npx eas-cli@latest env:create --environment preview --name EXPO_PUBLIC_SUPABASE_URL --value "<your Supabase URL>" --visibility plaintext
npx eas-cli@latest env:create --environment preview --name EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY --value "<your publishable key>" --visibility plaintext
npx eas-cli@latest env:create --environment production --name EXPO_PUBLIC_SUPABASE_URL --value "<your Supabase URL>" --visibility plaintext
npx eas-cli@latest env:create --environment production --name EXPO_PUBLIC_SUPABASE_PUBLISHABLE_KEY --value "<your publishable key>" --visibility plaintext
```

Only the publishable key goes here. Never the secret (service role) key.

### 1.5 Build the Android test app

```powershell
npx eas-cli@latest build --platform android --profile preview
```

- When asked to generate a new Android keystore, answer **Yes**. Expo stores it safely; it signs every future Android build.
- The build runs in the cloud (free builds can wait in a queue). When it finishes, PowerShell shows a link and a QR code.
- Open the link on an Android phone, download the APK and install it. The phone asks to allow installs from the browser the first time.

Test it: sign in, open a request, check the splash screen in light and dark mode.

### 1.6 Push notifications on Android (free Firebase project)

Google delivers Android push messages through Firebase. This needs a free Firebase project under Navium's Google account:

1. Go to https://console.firebase.google.com, **Create a project**, name it `NavInspect`. Google Analytics is not needed.
2. In the project, **Add app** → Android. Package name: `com.naviumship.navinspect`. Download **google-services.json** and send it to Claude (it is not a secret; Claude adds it to the app).
3. Project settings → **Service accounts** → **Generate new private key**. This downloads a JSON key. This one **is** private: do not send it to anyone, and do not put it in the app folder.
4. Upload that private key to Expo:
   ```powershell
   npx eas-cli@latest credentials
   ```
   Choose **Android** → **production** → **Google Service Account** → **Manage your Google Service Account Key for Push Notifications (FCM V1)** → **Upload a new service account key**, and pick the downloaded file.

After the next build, the phone shows "Push: registered" in the app's notification settings.

## Part 2: Developer accounts (paid, after approval)

### Google Play Console

Sign up at https://play.google.com/console/signup under Navium's Google account.

- **Organisation account** (recommended): the store shows Navium Maritime (India) Pvt. Ltd. as the developer. Google asks for a D-U-N-S number for the company (free from Dun & Bradstreet; it can take some days).
- **Personal account**: the store shows a person's name, and Google requires a closed test with a minimum number of testers over a set period before the app can go live to everyone.

### Apple Developer Program

Enrol at https://developer.apple.com/programs/enroll/ with an Apple ID.

- **Organisation** (recommended): the App Store shows Navium as the seller. Needs the company's D-U-N-S number and a website on the company domain (naviumship.com).
- **Individual**: the App Store shows a person's name.

## Part 3: Store builds and upload

### Android (Google Play)

```powershell
$env:EAS_NO_VCS = "1"
npx eas-cli@latest build --platform android --profile production
```

This makes an `.aab` file. Google requires the **first** upload by hand: in Play Console, create the app, go to Testing → Internal testing → Create release, and upload the `.aab` downloaded from the build page. After that, later builds can be sent from PowerShell:

```powershell
npx eas-cli@latest submit --platform android --latest
```

(`submit` needs a Google service account key for Play Console; Claude will give the steps when you get there.)

### iOS (App Store)

```powershell
$env:EAS_NO_VCS = "1"
npx eas-cli@latest build --platform ios --profile production
```

Sign in with the Apple developer Apple ID when asked, and answer **Yes** to let Expo create the certificates and the **push notification key**. Then:

```powershell
npx eas-cli@latest submit --platform ios --latest
```

This creates the app in App Store Connect and uploads the build. It appears in **TestFlight** for testing on iPhones after Apple's processing.

## What both stores ask for before review

Have these ready:

- **Privacy policy** at a public web address (for example on naviumship.com).
- **Support email** and a short and a full description.
- **Screenshots** from a phone (and from an iPad, because the iOS app supports tablets).
- **App privacy / data safety answers**: NavInspect stores name, email, phone, WhatsApp number, company, vessel details and uploaded documents, all to run the service; nothing is sold or used for advertising.
- **A test login for the reviewers**: a client account Apple and Google can sign in with.
- **Account deletion**: both stores require that users can delete their account from the app. NavInspect has this under My account → Delete account (run migration 9 on Supabase first). Google Play also asks for a **web address** where people can ask for deletion without the app, for example a page on naviumship.com saying: "Open NavInspect, go to My account and tap Delete account, or email [support email] from the address you signed up with." In the Play Console Data safety form, say that users can request deletion and that Navium keeps records of finished jobs for its business records.
