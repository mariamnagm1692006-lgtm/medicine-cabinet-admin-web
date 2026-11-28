import {
  collection,
  collectionGroup,
  onSnapshot
} from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import { db } from "./firebase-config.js";

export function watchAdminChanges({ onNewUser, onAccountChange, onAlert, onDataChange, onError }) {
  let firstUsersSnapshot = true;
  let firstAlertsSnapshot = true;
  const statuses = new Map();

  const stopUsers = onSnapshot(collection(db, "users"), snapshot => {
    if (firstUsersSnapshot) {
      firstUsersSnapshot = false;
      snapshot.docs.forEach(user => statuses.set(user.id, user.data().status || "active"));
      return;
    }

    snapshot.docChanges().forEach(change => {
      if (change.type === "added") {
        statuses.set(change.doc.id, change.doc.data().status || "active");
        onNewUser({ ...change.doc.data(), id: change.doc.id });
      } else if (change.type === "modified") {
        const previousStatus = statuses.get(change.doc.id) || "active";
        const updatedStatus = change.doc.data().status || "active";
        statuses.set(change.doc.id, updatedStatus);
        if (previousStatus !== updatedStatus) {
          onAccountChange({ ...change.doc.data(), id: change.doc.id, type: change.type });
        }
      } else if (change.type === "removed") {
        statuses.delete(change.doc.id);
        onAccountChange({ ...change.doc.data(), id: change.doc.id, type: change.type });
      }
    });
    onDataChange();
  }, onError);

  const stopAlerts = onSnapshot(collectionGroup(db, "alerts"), snapshot => {
    if (firstAlertsSnapshot) {
      firstAlertsSnapshot = false;
      return;
    }

    snapshot.docChanges().forEach(change => {
      if (change.type !== "added") return;
      onAlert({
        id: change.doc.id,
        householdId: change.doc.ref.parent.parent?.id || "",
        ...change.doc.data()
      });
    });
    onDataChange();
  }, onError);

  const watchCollection = reference => {
    let firstSnapshot = true;
    return onSnapshot(reference, () => {
      if (firstSnapshot) {
        firstSnapshot = false;
        return;
      }
      onDataChange();
    }, onError);
  };
  const stopHouseholds = watchCollection(collection(db, "households"));
  const stopMedicines = watchCollection(collectionGroup(db, "medicines"));
  const stopSchedules = watchCollection(collectionGroup(db, "schedules"));

  return () => {
    stopUsers();
    stopAlerts();
    stopHouseholds();
    stopMedicines();
    stopSchedules();
  };
}
