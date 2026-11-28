import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-functions.js";
import app from "./firebase-config.js";

const functions = getFunctions(app);

export const setUserStatus = httpsCallable(functions, "setUserStatus");
export const deleteUserAccount = httpsCallable(functions, "deleteUserAccount");
export const deleteHousehold = httpsCallable(functions, "deleteHousehold");
export const refreshMedicineAlerts = httpsCallable(functions, "refreshMedicineAlerts");
