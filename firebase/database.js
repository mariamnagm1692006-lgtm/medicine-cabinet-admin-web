import { auth, db } from "./firebase-config.js";
import { adminWorkerUrl } from "./cloudflare-config.js";
import {
    collection,
    collectionGroup,
    doc,
    getDoc,
    getDocs,
    query,
    serverTimestamp,
    setDoc,
    Timestamp,
    updateDoc,
    where,
    writeBatch
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import {
    deleteHousehold as deleteHouseholdCallable,
    refreshMedicineAlerts as refreshMedicineAlertsCallable,
    setUserStatus as setUserStatusCallable
} from "./callables.js";

const asDate = value => {
    if (value && typeof value.toDate === "function") return value.toDate();
    if (value instanceof Date) return value;
    return value ? new Date(value) : new Date(0);
};
const asTimestamp = value => value instanceof Date ? Timestamp.fromDate(value) : value;
const parentHouseholdId = snapshot => snapshot.ref.parent.parent?.id || "";

export async function getUsers() {
    const snapshot = await getDocs(collection(db, "users"));
    return snapshot.docs.map(userDoc => ({ ...userDoc.data(), id: userDoc.id }));
}

export async function getHouseholds() {
    const snapshot = await getDocs(collection(db, "households"));
    return snapshot.docs.map(householdDoc => ({
        ...householdDoc.data(),
        id: householdDoc.id
    }));
}

export async function getAllMedicines() {
    const snapshot = await getDocs(collectionGroup(db, "medicines"));
    return snapshot.docs.map(medicineDoc => ({
        ...medicineDoc.data(),
        id: medicineDoc.id,
        householdId: parentHouseholdId(medicineDoc)
    }));
}

export async function getAllMembers() {
    const snapshot = await getDocs(collectionGroup(db, "members"));
    return snapshot.docs.map(memberDoc => ({
        ...memberDoc.data(),
        id: memberDoc.id,
        householdId: parentHouseholdId(memberDoc)
    }));
}

async function getAllSchedules() {
    const snapshot = await getDocs(collectionGroup(db, "schedules"));
    return snapshot.docs.map(scheduleDoc => ({
        ...scheduleDoc.data(),
        id: scheduleDoc.id,
        med: scheduleDoc.data().med || scheduleDoc.data().medicineId || "",
        user: scheduleDoc.data().user || scheduleDoc.data().userId || "",
        householdId: parentHouseholdId(scheduleDoc)
    }));
}

async function getAllAlerts() {
    const snapshot = await getDocs(collectionGroup(db, "alerts"));
    return snapshot.docs.map(alertDoc => ({
        ...alertDoc.data(),
        id: alertDoc.id,
        householdId: parentHouseholdId(alertDoc)
    }));
}

export async function getDashboardData() {
    const [users, households, medicines, members, schedules, alerts, settingsSnap] = await Promise.all([
        getUsers(),
        getHouseholds(),
        getAllMedicines(),
        getAllMembers(),
        getAllSchedules(),
        getAllAlerts(),
        getDoc(doc(db, "adminSettings", "alerts"))
    ]);
    const memberByUserId = new Map(members.map(member => [member.id, member]));
    const ownerByHousehold = new Map(members
        .filter(member => member.role === "owner")
        .map(member => [member.householdId, member.id]));
    const alertSettings = settingsSnap.exists() ? settingsSnap.data() : {};

    return {
        users: users.map(user => {
            const membership = memberByUserId.get(user.id);
            const name = user.name || user.email || "Unnamed user";
            const nameParts = name.trim().split(/\s+/);

            return {
                ...user,
                first: nameParts[0] || "",
                last: nameParts.slice(1).join(" "),
                name,
                phone: user.phone || "",
                status: user.status === "suspended" ? "suspended" : "active",
                reg: asDate(user.createdAt),
                seen: asDate(user.lastActiveAt || user.createdAt),
                hh: user.householdId || membership?.householdId || null,
                role: membership?.role || null,
                provider: "Firebase Authentication"
            };
        }),
        households: households.map(household => ({
            ...household,
            name: household.name || "Unnamed household",
            fam: (household.name || "").split(/\s+/)[0] || "",
            ownerId: ownerByHousehold.get(household.id) || household.createdBy || "",
            created: asDate(household.createdAt)
        })),
        medicines: medicines.map(medicine => {
            const quantity = Number(medicine.quantity) || 0;
            const type = medicine.type || "Not specified";

            return {
                ...medicine,
                name: medicine.name || "Unnamed medicine",
                category: medicine.category || "",
                ingredient: medicine.description || medicine.category || "Not specified",
                form: type,
                strength: "—",
                storageLocation: medicine.storageLocation || "",
                hh: medicine.householdId,
                qty: quantity,
                init: Math.max(Number(medicine.initialQuantity) || quantity, quantity, 1),
                unit: medicine.unit || "units",
                exp: asDate(medicine.expiryDate),
                added: asDate(medicine.createdAt),
                by: medicine.addedBy || medicine.ownerId || null,
                scanned: false,
                conf: 0,
                barcode: medicine.barcode || "—",
                tint: "t0",
                notes: medicine.description || ""
            };
        }),
        schedules: schedules.map(schedule => ({
            ...schedule,
            hh: schedule.householdId,
            times: Array.isArray(schedule.times) ? schedule.times : [],
            lead: Number(schedule.lead ?? schedule.reminderLeadMinutes) || 0,
            start: asDate(schedule.start || schedule.startDate),
            end: schedule.end || schedule.endDate ? asDate(schedule.end || schedule.endDate) : null,
            status: ["active", "paused", "completed"].includes(schedule.status) ? schedule.status : "active"
        })),
        alerts: alerts.map(alert => ({
            ...alert,
            hh: alert.householdId,
            date: asDate(alert.date || alert.createdAt),
            msg: alert.msg || alert.message || "",
            status: alert.status || "open"
        })),
        alertSettings: {
            lowQuantityThreshold: Number(alertSettings.lowQuantityThreshold) || 5,
            expiringSoonDays: Number(alertSettings.expiringSoonDays) || 30,
            defaultReminderLeadMinutes: Number.isFinite(Number(alertSettings.defaultReminderLeadMinutes))
                ? Number(alertSettings.defaultReminderLeadMinutes)
                : 10,
            alertsInitialized: alertSettings.alertsInitialized === true
        }
    };
}

export async function updateUserRecord(user, changes) {
    const userRef = doc(db, "users", user.id);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) throw new Error("User profile no longer exists.");

    const current = userSnap.data();
    const oldHouseholdId = current.householdId || user.hh || null;
    const newHouseholdId = changes.householdId || "";
    const batch = writeBatch(db);
    const profileUpdates = {
        name: changes.name.trim(),
        phone: changes.phone.trim(),
        householdId: newHouseholdId,
        updatedAt: serverTimestamp()
    };

    if (oldHouseholdId !== newHouseholdId) {
        if (oldHouseholdId) {
            const oldMemberRef = doc(db, "households", oldHouseholdId, "members", user.id);
            const oldMemberSnap = await getDoc(oldMemberRef);
            if (oldMemberSnap.exists() && oldMemberSnap.data().role === "owner") {
                const oldMembers = await getDocs(collection(db, "households", oldHouseholdId, "members"));
                const replacement = oldMembers.docs.find(member => member.id !== user.id);
                if (replacement) batch.update(replacement.ref, { role: "owner" });
                const oldHouseholdRef = doc(db, "households", oldHouseholdId);
                const oldHouseholdSnap = await getDoc(oldHouseholdRef);
                if (oldHouseholdSnap.exists() && oldHouseholdSnap.data().createdBy === user.id) {
                    batch.update(oldHouseholdRef, {
                        createdBy: replacement ? replacement.id : "",
                        updatedAt: serverTimestamp()
                    });
                }
            }
            batch.delete(oldMemberRef);
        }
        if (newHouseholdId) {
            const householdRef = doc(db, "households", newHouseholdId);
            const householdSnap = await getDoc(householdRef);
            if (!householdSnap.exists()) throw new Error("Selected household no longer exists.");
            const memberDocs = await getDocs(collection(db, "households", newHouseholdId, "members"));
            const role = memberDocs.docs.some(member => member.data().role === "owner") ? "member" : "owner";
            const memberRef = doc(db, "households", newHouseholdId, "members", user.id);
            batch.set(memberRef, {
                name: profileUpdates.name,
                email: current.email || "",
                photoUrl: current.photoUrl || "",
                joinedAt: serverTimestamp(),
                role
            });
            profileUpdates.householdId = newHouseholdId;
        }
    } else if (newHouseholdId) {
        const memberRef = doc(db, "households", newHouseholdId, "members", user.id);
        const memberSnap = await getDoc(memberRef);
        if (memberSnap.exists()) {
            batch.set(memberRef, { name: profileUpdates.name, email: current.email || "" }, { merge: true });
        } else {
            const members = await getDocs(collection(db, "households", newHouseholdId, "members"));
            batch.set(memberRef, {
                name: profileUpdates.name,
                email: current.email || "",
                photoUrl: current.photoUrl || "",
                joinedAt: serverTimestamp(),
                role: members.docs.some(member => member.data().role === "owner") ? "member" : "owner"
            });
        }
    }

    batch.update(userRef, profileUpdates);
    await batch.commit();
}

export async function updateHouseholdRecord(household, changes) {
    const batch = writeBatch(db);
    batch.update(doc(db, "households", household.id), {
        name: changes.name.trim(),
        updatedAt: serverTimestamp()
    });

    if (changes.ownerId) {
        const members = await getDocs(collection(db, "households", household.id, "members"));
        if (!members.docs.some(member => member.id === changes.ownerId)) {
            throw new Error("Selected owner is no longer a household member.");
        }
        const currentOwner = members.docs.find(member => member.data().role === "owner");
        if (!currentOwner || currentOwner.id !== changes.ownerId) {
            members.docs.forEach(member => {
                batch.update(member.ref, { role: member.id === changes.ownerId ? "owner" : "member" });
            });
        }
    }
    await batch.commit();
}

export async function deleteHouseholdRecord(householdId) {
    const subcollections = ["members", "medicines", "schedules", "alerts"];
    const references = [];

    for (const subcollection of subcollections) {
        const snapshot = await getDocs(collection(db, "households", householdId, subcollection));
        snapshot.docs.forEach(documentSnapshot => references.push(documentSnapshot.ref));
    }

    const linkedUsers = await getDocs(query(collection(db, "users"), where("householdId", "==", householdId)));
    linkedUsers.docs.forEach(documentSnapshot => references.push(documentSnapshot.ref));
    references.push(doc(db, "households", householdId));

    await commitDeletes(references);
}

export async function updateMedicineRecord(medicine, changes) {
    await updateDoc(doc(db, "households", medicine.hh, "medicines", medicine.id), {
        name: changes.name.trim(),
        category: changes.category.trim(),
        type: changes.type.trim(),
        storageLocation: changes.storageLocation.trim(),
        quantity: Number(changes.quantity),
        initialQuantity: Math.max(Number(medicine.init) || 0, Number(changes.quantity)),
        expiryDate: asTimestamp(changes.expiryDate),
        description: changes.description.trim(),
        updatedAt: serverTimestamp()
    });
}

async function commitDeletes(references) {
    for (let index = 0; index < references.length; index += 450) {
        const batch = writeBatch(db);
        references.slice(index, index + 450).forEach(reference => batch.delete(reference));
        await batch.commit();
    }
}

export async function deleteMedicineRecord(medicine) {
    const [schedules, legacySchedules, alerts, legacyAlerts] = await Promise.all([
        getDocs(query(collection(db, "households", medicine.hh, "schedules"), where("med", "==", medicine.id))),
        getDocs(query(collection(db, "households", medicine.hh, "schedules"), where("medicineId", "==", medicine.id))),
        getDocs(query(collection(db, "households", medicine.hh, "alerts"), where("med", "==", medicine.id))),
        getDocs(query(collection(db, "households", medicine.hh, "alerts"), where("medicineId", "==", medicine.id)))
    ]);
    const related = new Map(
        [...schedules.docs, ...legacySchedules.docs, ...alerts.docs, ...legacyAlerts.docs]
            .map(snapshot => [snapshot.ref.path, snapshot.ref])
    );
    related.set(
        `households/${medicine.hh}/medicines/${medicine.id}`,
        doc(db, "households", medicine.hh, "medicines", medicine.id)
    );
    await commitDeletes([...related.values()]);
}

export async function updateAlertStatus(alert, status) {
    await updateDoc(doc(db, "households", alert.hh, "alerts", alert.id), {
        status,
        updatedAt: serverTimestamp()
    });
}

export async function resolveOpenAlerts(alerts) {
    const references = alerts.map(alert => doc(db, "households", alert.hh, "alerts", alert.id));
    for (let index = 0; index < references.length; index += 450) {
        const batch = writeBatch(db);
        references.slice(index, index + 450).forEach(reference => {
            batch.update(reference, { status: "resolved", updatedAt: serverTimestamp() });
        });
        await batch.commit();
    }
}

export async function saveAlertSettings(settings) {
    await setDoc(doc(db, "adminSettings", "alerts"), {
        lowQuantityThreshold: Number(settings.lowQuantityThreshold),
        expiringSoonDays: Number(settings.expiringSoonDays),
        defaultReminderLeadMinutes: Number(settings.defaultReminderLeadMinutes),
        updatedAt: serverTimestamp()
    }, { merge: true });
}

export async function saveAdminProfile(uid, profile) {
    await setDoc(doc(db, "admins", uid), {
        name: profile.name.trim(),
        phone: profile.phone.trim(),
        photoUrl: profile.photoUrl || "",
        updatedAt: serverTimestamp()
    }, { merge: true });
}

export async function saveAdminPreferences(uid, preferences) {
    await setDoc(doc(db, "admins", uid), {
        preferences,
        updatedAt: serverTimestamp()
    }, { merge: true });
}

export async function setUserStatus(uid, suspended) {
    const call = setUserStatusCallable({ uid, suspended });
    return call.then(result => result.data);
}

export async function deleteUserAccount(uid) {
  if (!adminWorkerUrl) {
    throw new Error("Cloudflare deletion is not configured yet. Follow the Cloudflare setup steps in README.md.");
  }
  const user = auth.currentUser;
  if (!user) throw new Error("Your admin session has expired. Sign in again.");

  const idToken = await user.getIdToken();
  const response = await fetch(`${adminWorkerUrl.replace(/\/+$/, "")}/delete-user`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${idToken}`,
      "content-type": "application/json"
    },
    body: JSON.stringify({ uid })
  });
  const result = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(result.error || "The user could not be deleted.");
  return result;
}

export async function initializeMedicineAlerts() {
    const call = refreshMedicineAlertsCallable();
    return call.then(result => result.data);
}

export async function rebuildMedicineAlerts() {
    const call = refreshMedicineAlertsCallable({ force: true });
    return call.then(result => result.data);
}
