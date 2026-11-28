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
5. From the project root, deploy the reviewed rules and Cloud Functions with the Firebase CLI:

   ```powershell
   firebase deploy --only firestore:rules,storage,functions
   ```

   The configured Firebase project is `medicine-cabinet-886d5` in `.firebaserc`. Confirm that this is the intended project before deploying. Scheduled alert refreshes use Cloud Scheduler and may require a billing-enabled Firebase/Google Cloud plan.

On the free Spark plan, the dashboard can still sign in and use Firestore-backed features when its rules are deployed. It detects unavailable Cloud Functions and disables user suspension/deletion and household deletion; automatic medicine alerts and dose reminders will not run. Deploy Functions on the Blaze plan to enable those server-side features.

## Data handled

- Reads `users`, `households`, and the `members` and `medicines` subcollections.
- Writes profile/household/medicine edits and alert statuses to Firestore.
- Creates/updates `admins/{uid}` profile and notification preferences.
- Uses the `schedules` subcollection for medication schedules if the mobile app writes those records. Schedule fields include `med` (or `medicineId`), `times` as `HH:mm` strings, `start`/`startDate`, `end`/`endDate`, `lead`/`reminderLeadMinutes`, and `status: "active"` for recurring reminders. Automated dose reminders use `Africa/Cairo` time and are recorded in Firestore; their lead time comes from each schedule or the admin alert settings. Deleted schedules have their related reminder alerts removed.
- Stores generated medicine alerts in `households/{householdId}/alerts/{medicineId}_{type}` and dose reminder alerts with stable per-schedule/per-day IDs. Alert fields include `type`, `med`, `householdId`, `date`, `msg`, `status`, `createdAt`, and `updatedAt`. The first admin login initializes medicine alerts; Cloud Functions keep them synchronized with medicine writes, refresh them daily, and check dose schedules every minute.
- Requires Cloud Functions to suspend or delete Firebase Authentication users and to recursively delete household data. These operations are not safely available from browser code alone.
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
- `firestore.rules`, `storage.rules`: database and profile-photo access rules.
