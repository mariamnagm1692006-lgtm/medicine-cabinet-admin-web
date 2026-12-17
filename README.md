# Medicine Cabinet Admin Dashboard

## Run locally

Serve this folder with VS Code Live Server or another local web server. Do not open `index.html` using `file://`; Firebase module imports require HTTP/HTTPS.

## Firebase setup

The web app configuration is in `firebase/firebase-config.js`. This dashboard uses Firebase Authentication (Email/Password), Cloud Firestore, Cloud Storage, and callable Cloud Functions.

1. Enable Email/Password in Firebase Authentication and create an account for each administrator.
2. In Firestore, create `admins/{adminUid}` for each admin. Set `active: true` and `role: "admin"` or `"superAdmin"`. Optional fields are `name`, `phone`, and `photoUrl`. The first admin document must be created by a project owner in the Firebase console; the dashboard cannot grant admin access.
3. Use Node.js 20 and install the functions dependencies from the `functions` folder:

   ```powershell
   cd functions
   npm install
   ```

4. Review `firestore.rules` and `storage.rules` against the mobile app's existing permissions before deploying. These rules cover the admin dashboard and the documented household structure; replacing existing production rules can affect the mobile app.
5. From the project root, deploy only the reviewed rules and Storage rules:

   ```powershell
   firebase.cmd deploy --only firestore:rules,storage --project medicine-cabinet-886d5
   ```

   The configured Firebase project is `medicine-cabinet-886d5` in `.firebaserc`. Confirm that this is the intended project before deploying. Cloud Functions are optional and require a billing-enabled Firebase/Google Cloud plan.

On the free Spark plan, the dashboard can still sign in and use Firestore-backed features when its rules are deployed. Account suspension and automated alerts require Cloud Functions; user deletion can instead use the Cloudflare Worker below. Cloudflare Workers has a free plan, subject to its published request and CPU limits. Other Firebase products and APIs remain subject to their own quotas and billing.

## Delete users with a Cloudflare Worker

The Worker provides a secure `/delete-user` endpoint. It verifies the caller's Firebase ID token, checks for an active `admins/{uid}` (or legacy `adminss/{uid}`) record, disables the target account, removes its Firestore user/member/schedule records, transfers household ownership when possible, and then deletes the Firebase Authentication account.

1. Create a free Cloudflare account at [dash.cloudflare.com](https://dash.cloudflare.com/). This project includes the Worker source at `cloudflare/worker.js` and its deployment settings at `cloudflare/wrangler.toml`.
2. In [Google Cloud Console](https://console.cloud.google.com/iam-admin/serviceaccounts?project=medicine-cabinet-886d5), select project `medicine-cabinet-886d5` and create a dedicated service account, for example `medicine-admin-worker`.
3. Give that service account the project roles **Firebase Authentication Admin**, **Cloud Datastore User**, and **Service Usage Consumer**. These allow the Worker to delete Auth accounts and read/write the required Firestore documents. Do not use a personal account or a key from another project.
4. Create a JSON key for the service account and save it privately on your computer. Never paste it into chat, commit it, or put it in frontend files.
5. Install Node.js, open PowerShell in the project folder, and sign in to Wrangler:

   ```powershell
   npx wrangler login
   ```

6. Add the service-account JSON and the Firebase Web API key as Cloudflare Worker secrets:

   ```powershell
   npx wrangler secret put FIREBASE_API_KEY --config cloudflare/wrangler.toml
   ```

   To pass the JSON key from a local file without printing it, replace the path below with the downloaded key's path and run:

   ```powershell
   $serviceAccount = Get-Content -Raw 'C:\path\to\service-account.json' | ConvertFrom-Json | ConvertTo-Json -Compress
   $serviceAccount | npx wrangler secret put GOOGLE_SERVICE_ACCOUNT_JSON --config cloudflare/wrangler.toml
   ```

   For `FIREBASE_API_KEY`, copy the `apiKey` value from `firebase/firebase-config.js` when Wrangler prompts. If that key has website-referrer restrictions, create a separate API key in Google Cloud Console → APIs & Services → Credentials, restrict it to the Identity Toolkit API, and store that key instead.
7. Deploy the Worker:

   ```powershell
   npx wrangler deploy --config cloudflare/wrangler.toml
   ```

   Wrangler prints a URL similar to `https://medicine-cabinet-admin-api.<your-account>.workers.dev`.
8. Open `firebase/cloudflare-config.js` and set `adminWorkerUrl` to that Worker URL, without a trailing slash. The default allowed origins in `cloudflare/wrangler.toml` include the local server at ports 5500; if you host the dashboard elsewhere, add its exact origin to `ALLOWED_ORIGINS` and redeploy.
9. Refresh the dashboard and try deleting a test account first. The operation cannot delete administrator accounts or the currently signed-in admin. If it fails, inspect the Worker logs in Cloudflare Dashboard → Workers & Pages → `medicine-cabinet-admin-api` → Logs.

The Worker keeps privileged Google credentials on Cloudflare and never in the browser. It disables and deletes the target Auth account before finalizing Firestore cleanup; if cleanup fails, the Firestore profile remains available so the operation can be retried. Run its request-validation tests with `npm test` from the `cloudflare` folder.

## Data handled

- Reads `users`, `households`, and the `members` and `medicines` subcollections.
- Writes profile/household/medicine edits and alert statuses to Firestore.
- Creates/updates `admins/{uid}` profile and notification preferences.
- Uses the `schedules` subcollection for medication schedules if the mobile app writes those records. Schedule fields include `med` (or `medicineId`), `times` as `HH:mm` strings, `start`/`startDate`, `end`/`endDate`, `lead`/`reminderLeadMinutes`, and `status: "active"` for recurring reminders. Automated dose reminders use `Africa/Cairo` time and are recorded in Firestore; their lead time comes from each schedule or the admin alert settings. Deleted schedules have their related reminder alerts removed.
- Stores generated medicine alerts in `households/{householdId}/alerts/{medicineId}_{type}` and dose reminder alerts with stable per-schedule/per-day IDs. Alert fields include `type`, `med`, `householdId`, `date`, `msg`, `status`, `createdAt`, and `updatedAt`. The first admin login initializes medicine alerts; Cloud Functions keep them synchronized with medicine writes, refresh them daily, and check dose schedules every minute.
- Uses the Cloudflare Worker for privileged Firebase Authentication user deletion. Account suspension and recursive household deletion still require Cloud Functions; these operations are not safely available from browser code alone.
- Browser notifications are delivered by the signed-in browser when permission is granted. Dose reminders are persisted in Firestore only; no push notification is sent to mobile users. Email preferences are saved, but actual email delivery requires a separately configured email provider.

## Project structure

- `index.html`: page structure and app shell.
- `css/style.css`: dashboard styles.
- `js/app.js`: dashboard UI and Firebase Authentication flow.
- `js/firebase.js`: shared Firebase exports.
- `firebase/firebase-config.js`: Firebase app configuration.
- `firebase/database.js`: Firestore reads and writes.
- `firebase/live.js`: Firestore listeners for live dashboard updates.
- `functions/index.js`: privileged account operations and medicine alert synchronization.
- `cloudflare/worker.js`: Cloudflare endpoint for secure Firebase Auth and user-record deletion.
- `firebase/cloudflare-config.js`: Worker URL used by the dashboard after deployment.
- `firestore.rules`, `storage.rules`: database and profile-photo access rules.
