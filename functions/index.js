const { initializeApp } = require("firebase-admin/app");
const { getAuth } = require("firebase-admin/auth");
const { FieldValue, Timestamp, getFirestore } = require("firebase-admin/firestore");
const { HttpsError, onCall } = require("firebase-functions/v2/https");
const { onDocumentWritten } = require("firebase-functions/v2/firestore");
const { onSchedule } = require("firebase-functions/v2/scheduler");
const { getDueDoseOccurrences } = require("./reminders");

initializeApp();

const db = getFirestore();

async function requireAdmin(request) {
  const uid = request.auth && request.auth.uid;
  if (!uid) throw new HttpsError("unauthenticated", "Sign in is required.");

  let adminSnap = await db.doc(`admins/${uid}`).get();
  if (!adminSnap.exists) adminSnap = await db.doc(`adminss/${uid}`).get();
  const admin = adminSnap.data();
  if (!adminSnap.exists || admin.active !== true || !["admin", "superAdmin"].includes(admin.role)) {
    throw new HttpsError("permission-denied", "Active administrator access is required.");
  }
  return uid;
}

function requireUid(value, fieldName) {
  if (typeof value !== "string" || !value.trim() || value.includes("/")) {
    throw new HttpsError("invalid-argument", `${fieldName} must be a valid ID.`);
  }
  return value.trim();
}

async function commitBatches(operations) {
  for (let index = 0; index < operations.length; index += 450) {
    const batch = db.batch();
    operations.slice(index, index + 450).forEach(operation => operation(batch));
    await batch.commit();
  }
}

exports.setUserStatus = onCall(async request => {
  const callerUid = await requireAdmin(request);
  const uid = requireUid(request.data && request.data.uid, "uid");
  if ((await db.doc(`admins/${uid}`).get()).exists || (await db.doc(`adminss/${uid}`).get()).exists) {
    throw new HttpsError("failed-precondition", "Use the administrator management process for admin accounts.");
  }
  const suspended = request.data && request.data.suspended;
  if (typeof suspended !== "boolean") {
    throw new HttpsError("invalid-argument", "suspended must be a boolean.");
  }
  if (uid === callerUid) {
    throw new HttpsError("failed-precondition", "Administrators cannot suspend their own account.");
  }

  try {
    await getAuth().updateUser(uid, { disabled: suspended });
  } catch (error) {
    if (error.code === "auth/user-not-found") {
      throw new HttpsError("not-found", "The Firebase Authentication user does not exist.");
    }
    throw error;
  }

  await db.doc(`users/${uid}`).set({
    status: suspended ? "suspended" : "active",
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });

  return { uid, status: suspended ? "suspended" : "active" };
});

exports.deleteUserAccount = onCall(async request => {
  const callerUid = await requireAdmin(request);
  const uid = requireUid(request.data && request.data.uid, "uid");
  if ((await db.doc(`admins/${uid}`).get()).exists || (await db.doc(`adminss/${uid}`).get()).exists) {
    throw new HttpsError("failed-precondition", "Administrator accounts cannot be deleted from the users page.");
  }
  if (uid === callerUid) {
    throw new HttpsError("failed-precondition", "Administrators cannot delete their own account.");
  }

  const userRef = db.doc(`users/${uid}`);
  await userRef.set({
    status: "suspended",
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });

  try {
    await getAuth().updateUser(uid, { disabled: true });
  } catch (error) {
    if (error.code !== "auth/user-not-found") throw error;
  }

  try {
    await getAuth().deleteUser(uid);
  } catch (error) {
    if (error.code !== "auth/user-not-found") throw error;
  }

  const householdDocs = await db.collection("households").get();
  const operations = [
    batch => batch.delete(userRef)
  ];

  for (const household of householdDocs.docs) {
    const membersRef = household.ref.collection("members");
    const memberRef = membersRef.doc(uid);
    const memberSnap = await memberRef.get();
    if (!memberSnap.exists) continue;

    operations.push(batch => batch.delete(memberRef));
    if (memberSnap.data().role === "owner") {
      const members = await membersRef.get();
      const replacement = members.docs.find(member => member.id !== uid);
      if (replacement) operations.push(batch => batch.update(replacement.ref, { role: "owner" }));
      if (household.data().createdBy === uid) {
        operations.push(batch => batch.update(household.ref, {
          createdBy: replacement ? replacement.id : "",
          updatedAt: FieldValue.serverTimestamp()
        }));
      }
    }
  }

  const schedules = await db.collectionGroup("schedules")
    .where("user", "==", uid).get();
  const scheduleRefs = new Map(schedules.docs.map(schedule => [schedule.ref.path, schedule.ref]));
  const legacySchedules = await db.collectionGroup("schedules")
    .where("userId", "==", uid).get();
  legacySchedules.docs.forEach(schedule => scheduleRefs.set(schedule.ref.path, schedule.ref));
  scheduleRefs.forEach(scheduleRef => operations.push(batch => batch.delete(scheduleRef)));

  await commitBatches(operations);

  return { uid, deleted: true };
});

exports.deleteHousehold = onCall(async request => {
  await requireAdmin(request);
  const householdId = requireUid(request.data && request.data.householdId, "householdId");
  const householdRef = db.doc(`households/${householdId}`);
  const householdSnap = await householdRef.get();
  if (!householdSnap.exists) throw new HttpsError("not-found", "Household does not exist.");

  const users = await db.collection("users")
    .where("householdId", "==", householdId).get();
  await commitBatches(users.docs.map(user => batch => batch.update(user.ref, {
    householdId: "",
    updatedAt: FieldValue.serverTimestamp()
  })));
  await db.recursiveDelete(householdRef);

  return { householdId, deleted: true };
});

async function syncMedicineAlerts(householdId, medicineId, medicine) {
  const alertsRef = db.doc(`households/${householdId}`).collection("alerts");
  const alertTypes = ["expired", "ended", "low", "soon"];
  if (!medicine) {
    await Promise.all(alertTypes.map(type => alertsRef.doc(`${medicineId}_${type}`).delete()));
    return;
  }

  const configSnap = await db.doc("adminSettings/alerts").get();
  const config = configSnap.data() || {};
  const lowThreshold = Number(config.lowQuantityThreshold) || 5;
  const expiringSoonDays = Number(config.expiringSoonDays) || 30;
  const quantity = Number(medicine.quantity) || 0;
  const expiry = medicine.expiryDate && medicine.expiryDate.toDate
    ? medicine.expiryDate.toDate()
    : new Date(medicine.expiryDate);
  if (Number.isNaN(expiry.getTime())) {
    throw new Error(`Medicine ${medicineId} has no valid expiryDate.`);
  }
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysUntilExpiry = Math.ceil((expiry - today) / 86400000);
  const desired = new Map();

  if (daysUntilExpiry < 0) desired.set("expired", {
    date: Timestamp.fromDate(expiry),
    msg: `${medicine.name || "Medicine"} expired on ${expiry.toLocaleDateString("en-US")}`
  });
  if (quantity === 0) desired.set("ended", {
    date: Timestamp.now(),
    msg: `${medicine.name || "Medicine"} has run out`
  });
  if (quantity > 0 && quantity <= lowThreshold && daysUntilExpiry >= 0) desired.set("low", {
    date: Timestamp.now(),
    msg: `Only ${quantity} ${medicine.unit || "units"} of ${medicine.name || "medicine"} left`
  });
  if (daysUntilExpiry >= 0 && daysUntilExpiry <= expiringSoonDays && quantity > 0) desired.set("soon", {
    date: Timestamp.fromDate(expiry),
    msg: `${medicine.name || "Medicine"} expires in ${daysUntilExpiry} days`
  });

  await Promise.all(alertTypes.map(async type => {
    const alertRef = alertsRef.doc(`${medicineId}_${type}`);
    const existing = await alertRef.get();
    const details = desired.get(type);
    if (!details) {
      if (existing.exists) await alertRef.delete();
      return;
    }

    await alertRef.set({
      type,
      med: medicineId,
      householdId,
      date: details.date,
      msg: details.msg,
      status: existing.exists ? existing.data().status || "open" : "open",
      createdAt: existing.exists ? existing.data().createdAt || FieldValue.serverTimestamp() : FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
  }));
}

async function refreshAllMedicineAlerts() {
  const snapshot = await db.collectionGroup("medicines").get();
  const medicines = snapshot.docs;
  for (let index = 0; index < medicines.length; index += 20) {
    await Promise.all(medicines.slice(index, index + 20).map(medicine =>
      syncMedicineAlerts(medicine.ref.parent.parent.id, medicine.id, medicine.data())
    ));
  }
  return medicines.length;
}

exports.refreshMedicineAlerts = onCall({ timeoutSeconds: 540, memory: "1GiB" }, async request => {
  await requireAdmin(request);
  const settingsRef = db.doc("adminSettings/alerts");
  const settingsSnap = await settingsRef.get();
  if (settingsSnap.data()?.alertsInitialized === true && request.data?.force !== true) return { refreshed: 0 };

  const refreshed = await refreshAllMedicineAlerts();
  await settingsRef.set({
    alertsInitialized: true,
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });
  return { refreshed };
});

exports.syncMedicineAlerts = onDocumentWritten(
  "households/{householdId}/medicines/{medicineId}",
  async event => {
    const medicine = event.data && event.data.after.exists ? event.data.after.data() : null;
    await syncMedicineAlerts(event.params.householdId, event.params.medicineId, medicine);
  }
);

exports.removeScheduleReminderAlerts = onDocumentWritten(
  "households/{householdId}/schedules/{scheduleId}",
  async event => {
    if (!event.data || event.data.after.exists) return;
    const alerts = await db.doc(`households/${event.params.householdId}`)
      .collection("alerts")
      .where("scheduleId", "==", event.params.scheduleId)
      .get();
    await commitBatches(alerts.docs.map(alert => batch => batch.delete(alert.ref)));
  }
);

exports.syncAlertsAfterSettingsChange = onDocumentWritten(
  "adminSettings/alerts",
  async event => {
    if (!event.data || !event.data.after.exists) return;
    const before = event.data.before.exists ? event.data.before.data() : {};
    const after = event.data.after.data();
    if (before.lowQuantityThreshold === after.lowQuantityThreshold
      && before.expiringSoonDays === after.expiringSoonDays) return;
    await refreshAllMedicineAlerts();
  }
);

exports.refreshMedicineAlertsDaily = onSchedule("every 24 hours", async () => {
  await refreshAllMedicineAlerts();
});

const reminderTimeZone = "Africa/Cairo";
async function createDueDoseReminder(schedule, doseDate, doseTime, now) {
  const householdId = schedule.ref.parent.parent.id;
  const medicineId = schedule.data.med || schedule.data.medicineId;
  if (!medicineId) {
    console.warn(`Skipping schedule ${schedule.id}: missing medicine ID.`);
    return;
  }

  const medicineRef = db.doc(`households/${householdId}/medicines/${medicineId}`);
  const medicineSnap = await medicineRef.get();
  if (!medicineSnap.exists) {
    console.warn(`Skipping schedule ${schedule.id}: medicine ${medicineId} no longer exists.`);
    return;
  }

  const doseKey = doseTime.replace(":", "");
  const alertRef = db.doc(`households/${householdId}/alerts/reminder_${schedule.id}_${doseDate}_${doseKey}`);
  const medicineName = medicineSnap.data().name || "Medicine";
  await db.runTransaction(async transaction => {
    if ((await transaction.get(alertRef)).exists) return;
    transaction.create(alertRef, {
      type: "reminder",
      med: medicineId,
      scheduleId: schedule.id,
      userId: schedule.data.user || schedule.data.userId || "",
      householdId,
      doseDate,
      doseTime,
      date: Timestamp.fromDate(now),
      msg: `Reminder: take ${medicineName} at ${doseTime}.`,
      status: "open",
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
  });
}

exports.createDoseReminderAlerts = onSchedule(
  { schedule: "every 1 minutes", timeZone: reminderTimeZone, timeoutSeconds: 120 },
  async () => {
    const now = new Date();
    const settingsSnap = await db.doc("adminSettings/alerts").get();
    const defaultLead = Number(settingsSnap.data()?.defaultReminderLeadMinutes ?? 10);
    const schedulesSnap = await db.collectionGroup("schedules")
      .where("status", "==", "active")
      .get();
    const dueReminders = [];

    for (const schedule of schedulesSnap.docs) {
      const data = schedule.data();
      const occurrences = getDueDoseOccurrences(data, now, defaultLead, schedule.id);
      occurrences.forEach(({ doseDate, doseTime }) => {
        dueReminders.push(createDueDoseReminder(schedule, doseDate, doseTime, now));
      });
    }

    await Promise.all(dueReminders);
  }
);
