
import { initializeApp } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-app.js";
import { getAuth } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-auth.js";
import { getFirestore } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-firestore.js";
import { getStorage } from "https://www.gstatic.com/firebasejs/12.6.0/firebase-storage.js";

const firebaseConfig = {
  apiKey: "AIzaSyBVibx_BVQBw7pHFVaSHKHN_eYJhR7GLgA",
  authDomain: "medicine-cabinet-886d5.firebaseapp.com",
  projectId: "medicine-cabinet-886d5",
  storageBucket: "medicine-cabinet-886d5.firebasestorage.app",
  messagingSenderId: "1040809661139",
  appId: "1:1040809661139:web:95a33193b547662e2dfa26",
  measurementId: "G-VSJ456LLXQ"
};
export const adminWorkerUrl = "https://medicine-cabinet-admin-api.mariam-med-cabinet-886d5.workers.dev";

const app = initializeApp(firebaseConfig);

export const auth = getAuth(app);
export const db = getFirestore(app);
export const storage = getStorage(app);
export default app;
