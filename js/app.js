import {
  auth,
  db,
  signInWithEmailAndPassword,
  sendPasswordResetEmail,
  signOut,
  onAuthStateChanged,
  setPersistence,
  browserLocalPersistence,
  browserSessionPersistence,
  doc,
  getDoc,
  EmailAuthProvider,
  reauthenticateWithCredential,
  updatePassword,
  updateProfile
} from "./firebase.js";
import {
  getDashboardData,
  updateUserRecord,
  updateHouseholdRecord,
  deleteHouseholdRecord,
  updateMedicineRecord,
  deleteMedicineRecord,
  updateAlertStatus,
  resolveOpenAlerts,
  saveAlertSettings,
  saveAdminProfile,
  saveAdminPreferences,
  setUserStatus,
  deleteUserAccount,
  initializeMedicineAlerts,
  rebuildMedicineAlerts
} from "../firebase/database.js?v=20261127-7";
import { watchAdminChanges } from "../firebase/live.js";

let authReady = false;
let authMessage = "";
let authGeneration = 0;
let stopAdminNotifications = null;
let liveRefreshTimer = null;

function withTimeout(promise, milliseconds, message) {
  let timeoutId;
  const timeout = new Promise((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error(message)), milliseconds);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timeoutId));
}

function firebaseErrorMessage(error) {
  const messages = {
    "auth/invalid-credential": "The email or password is incorrect.",
    "auth/user-not-found": "The email or password is incorrect.",
    "auth/wrong-password": "The email or password is incorrect.",
    "auth/too-many-requests": "Too many attempts. Please wait and try again.",
    "auth/network-request-failed": "Network error. Check your connection and try again.",
    "auth/invalid-email": "Enter a valid email address.",
    "permission-denied": "Firebase denied access. Check your Firestore security rules.",
    "unavailable": "Firebase is temporarily unavailable. Check your connection and try again.",
    "storage/unauthorized": "Firebase Storage denied the photo upload. Enable Storage and make sure your admin document is active.",
    "storage/canceled": "The photo upload was canceled.",
    "storage/retry-limit-exceeded": "The photo upload failed due to repeated network problems.",
    "storage/unknown": "The photo upload failed. Check Firebase Storage setup and try again."
  };
  return messages[error.code] || error.message || "Firebase request failed. Please try again.";
}

async function getAdminProfile(user) {
  const primaryRef = doc(db, "admins", user.uid);
  const primarySnap = await getDoc(primaryRef);
  const legacyRef = doc(db, "adminss", user.uid);
  const legacySnap = primarySnap.exists() ? null : await getDoc(legacyRef);
  const adminSnap = primarySnap.exists() ? primarySnap : legacySnap;

  if (!adminSnap?.exists()) return null;

  const adminData = adminSnap.data();

  if (
    adminData.active !== true ||
    !["admin", "superAdmin"].includes(adminData.role)
  ) {
    return null;
  }

  const userSnap = await getDoc(doc(db, "users", user.uid));
  const userPhotoUrl = userSnap.exists() ? userSnap.data().photoUrl : "";
  return {
    ...adminData,
    photoUrl: userPhotoUrl || adminData.photoUrl || user.photoURL || ""
  };
}

async function updateAuthenticatedPassword(currentPassword, newPassword) {
  const user = auth.currentUser;
  if (!user || !user.email) throw new Error("No signed-in admin account was found.");
  const credential = EmailAuthProvider.credential(user.email, currentPassword);
  await reauthenticateWithCredential(user, credential);
  await updatePassword(user, newPassword);
}
'use strict';
    /* =========================================================
       Medicine Cabinet · Admin dashboard
       Dashboard records are loaded from Firestore after admin sign-in.
       ========================================================= */

    const $ = (s, r = document) => r.querySelector(s);
    const $$ = (s, r = document) => [...r.querySelectorAll(s)];
    const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

    const ICONS = {
      dashboard: '<rect x="3" y="3" width="7" height="9" rx="1.5"/><rect x="14" y="3" width="7" height="5" rx="1.5"/><rect x="14" y="12" width="7" height="9" rx="1.5"/><rect x="3" y="16" width="7" height="5" rx="1.5"/>',
      users: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/>',
      user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
      home: '<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
      pill: '<path d="m10.5 20.5 10-10a4.95 4.95 0 1 0-7-7l-10 10a4.95 4.95 0 1 0 7 7Z"/><path d="m8.5 8.5 7 7"/>',
      clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
      calendar: '<rect x="3" y="4" width="18" height="17" rx="2.5"/><path d="M16 2v4M8 2v4M3 10h18"/>',
      bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
      chart: '<path d="M3 3v18h18"/><path d="M7 16v-5M12 16V7M17 16v-8"/>',
      settings: '<path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
      logout: '<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>',
      search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
      eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
      eyeOff: '<path d="M3 3l18 18"/><path d="M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4M6.5 6.6C3.9 8.3 2 12 2 12s3.5 7 10 7c1.8 0 3.4-.5 4.7-1.2"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
      plus: '<path d="M12 5v14M5 12h14"/>',
      edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
      trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14M10 10v6M14 10v6"/>',
      ban: '<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>',
      check: '<path d="m5 12 5 5L20 7"/>',
      checkc: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
      x: '<path d="M6 6l12 12M18 6 6 18"/>',
      chevL: '<path d="m15 6-6 6 6 6"/>',
      chevR: '<path d="m9 6 6 6-6 6"/>',
      chevD: '<path d="m6 9 6 6 6-6"/>',
      arrowLeft: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
      sort: '<path d="M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4"/>',
      alert: '<path d="M12 3 2 20h20Z"/><path d="M12 10v4M12 17h.01"/>',
      info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
      scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><path d="M4 12h16"/>',
      mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
      download: '<path d="M12 3v12M7 11l5 5 5-5M4 20h16"/>',
      refresh: '<path d="M20 11a8 8 0 0 0-14.5-4M4 4v4h4M4 13a8 8 0 0 0 14.5 4M20 20v-4h-4"/>',
      menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
      lock: '<rect x="4" y="10" width="16" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
      shield: '<path d="M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6Z"/><path d="m9 12 2 2 4-4"/>',
      activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
      copy: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V6a2 2 0 0 1 2-2h9"/>',
      cloudOff: '<path d="M3 3l18 18"/><path d="M17.5 17.5H7a4.5 4.5 0 0 1-.8-8.9M9.2 5.6A6 6 0 0 1 18 10a4 4 0 0 1 3 3.6"/>',
      inbox: '<path d="M3 13h5l1.5 3h5L16 13h5"/><path d="M5.5 5h13L21 13v6a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-6Z"/>',
      sparkle: '<path d="M12 3l1.8 5.2L19 10l-5.2 1.8L12 17l-1.8-5.2L5 10l5.2-1.8Z"/>',
      filter: '<path d="M3 5h18l-7 8v6l-4-2v-4Z"/>',
      phone: '<rect x="7" y="2" width="10" height="20" rx="2.5"/><path d="M11 18h2"/>',
      key: '<circle cx="8" cy="15" r="4"/><path d="m11 12 9-9M16 7l3 3"/>'
    };
    const icon = (n, s = 18) => `<svg class="ic" width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[n] || ''}</svg>`;

    /* ---------- dates ---------- */
    const NOW = new Date(), DAY = 864e5;
    const SOD = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
    const TODAY = SOD(NOW);
    const addD = (d, n) => new Date(+d + n * DAY);
    const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const pad = n => String(n).padStart(2, '0');
    const fmtD = d => `${d.getDate()} ${MON[d.getMonth()]} ${d.getFullYear()}`;
    const fmtT = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
    const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    const rel = d => { const n = Math.round((SOD(d) - TODAY) / DAY); if (n === 0) return 'Today'; if (n === -1) return 'Yesterday'; if (n === 1) return 'Tomorrow'; return n < 0 ? `${-n} days ago` : `In ${n} days`; };
    const ago = d => { const m = Math.max(0, Math.round((NOW - d) / 6e4)); if (m < 1) return 'Just now'; if (m < 60) return m + ' min ago'; if (m < 1440) return Math.floor(m / 60) + ' h ago'; const x = Math.floor(m / 1440); return x === 1 ? 'Yesterday' : x < 30 ? x + ' days ago' : fmtD(d); };

    /* ---------- seeded random ---------- */
    function mul(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
    const R = mul(20261127);
    const ri = (a, b) => a + Math.floor(R() * (b - a + 1));
    const pick = a => a[Math.floor(R() * a.length)];
    const rid = p => p + Math.floor(R() * 36 ** 8).toString(36).padStart(8, '0');
    const clampNow = d => new Date(Math.min(+NOW, +d));
    const withTime = d => clampNow(new Date(+SOD(d) + ri(7, 22) * 36e5 + ri(0, 59) * 6e4));

    /* ---------- households & users ---------- */
    const FIRST = ['Layla', 'Omar', 'Mariam', 'Youssef', 'Nour', 'Karim', 'Salma', 'Ahmed', 'Hana', 'Tarek', 'Dina', 'Mostafa', 'Rana', 'Khaled', 'Yasmin', 'Hossam', 'Farida', 'Adel', 'Mona', 'Ziad', 'Aya', 'Sherif', 'Malak', 'Amr', 'Heba', 'Ali', 'Reem', 'Walid'];
    const FAM = ['Hassan', 'El-Sayed', 'Mansour', 'Abdelrahman', 'Youssef', 'Farouk', 'Samir', 'Khalil', 'Zaki', 'Ibrahim', 'Ghoneim', 'Ramadan', 'Saad', 'Fahmy', 'Salem', 'Nassar'];
    const SUF = ['Family', 'Home', 'Household'];
    const HH = FAM.map((f, i) => ({ id: rid('hh_'), name: `${f} ${SUF[i % 3]}`, fam: f, created: null }));
    const USERS = [];
    const usedEmail = new Set();
    let fi = 0;
    function mkUser(last, reg, hh, role) {
      const first = FIRST[(fi++ * 5 + 3) % FIRST.length];
      let email = `${first}.${last}`.toLowerCase().replace(/[^a-z.]/g, '');
      const dom = pick(['gmail.com', 'outlook.com', 'yahoo.com', 'icloud.com']);
      let e = `${email}@${dom}`, k = 2;
      while (usedEmail.has(e)) e = `${email}${k++}@${dom}`;
      usedEmail.add(e);
      const last2 = Math.max(+reg, +addD(TODAY, -Math.floor(40 * Math.pow(R(), 1.6))));
      return { id: rid('usr_'), first, last, name: `${first} ${last}`, email: e, phone: `+20 10${ri(10000000, 99999999)}`, status: R() < .07 ? 'suspended' : 'active', reg, seen: clampNow(new Date(last2 + ri(0, 20) * 36e5)), hh, role, provider: pick(['Email & password', 'Email & password', 'Google']) };
    }
    const recentDay = () => addD(TODAY, -Math.floor(365 * Math.pow(R(), 1.7)));
    HH.forEach(h => {
      const n = ri(2, 4), o = recentDay();
      h.created = withTime(addD(o, ri(0, 2)));
      for (let k = 0; k < n; k++) {
        const reg = withTime(k === 0 ? o : new Date(Math.min(+TODAY, +addD(o, ri(1, 90)))));
        USERS.push(mkUser(h.fam, reg, h.id, k === 0 ? 'owner' : 'member'));
      }
    });
    for (let k = 0; k < 6; k++) USERS.push(mkUser(pick(FAM), withTime(recentDay()), null, null));

    /* ---------- medicines ---------- */
    const CAT = [
      ['Panadol Extra', 'Paracetamol + caffeine', 'Tablet', '500 mg'], ['Augmentin', 'Amoxicillin + clavulanate', 'Tablet', '1 g'],
      ['Brufen', 'Ibuprofen', 'Tablet', '400 mg'], ['Cataflam', 'Diclofenac potassium', 'Tablet', '50 mg'],
      ['Voltaren Emulgel', 'Diclofenac diethylamine', 'Gel', '1%'], ['Concor', 'Bisoprolol', 'Tablet', '5 mg'],
      ['Glucophage', 'Metformin', 'Tablet', '500 mg'], ['Nexium', 'Esomeprazole', 'Capsule', '20 mg'],
      ['Zyrtec', 'Cetirizine', 'Tablet', '10 mg'], ['Ventolin', 'Salbutamol', 'Inhaler', '100 mcg'],
      ['Vitamin D3', 'Cholecalciferol', 'Capsule', '5000 IU'], ['Omega-3', 'Fish oil', 'Capsule', '1000 mg'],
      ['Otrivin', 'Xylometazoline', 'Nasal spray', '0.1%'], ['Antinal', 'Nifuroxazide', 'Capsule', '200 mg'],
      ['Eltroxin', 'Levothyroxine', 'Tablet', '100 mcg'], ['Lipitor', 'Atorvastatin', 'Tablet', '20 mg'],
      ['Betadine', 'Povidone-iodine', 'Solution', '10%'], ['Hidrasec', 'Racecadotril', 'Sachet', '100 mg'],
      ['Ferrosanol', 'Iron', 'Capsule', '100 mg'], ['Telfast', 'Fexofenadine', 'Tablet', '120 mg'],
      ['Strepsils', 'Amylmetacresol', 'Lozenge', '—'], ['Aspirin Protect', 'Acetylsalicylic acid', 'Tablet', '81 mg']
    ];
    const UNIT = { Tablet: 'tablets', Capsule: 'capsules', Gel: 'g', Inhaler: 'doses', 'Nasal spray': 'ml', Solution: 'ml', Sachet: 'sachets', Lozenge: 'lozenges' };
    let LOW = 5, SOON_DAYS = 30, REMINDER_LEAD = 10;
    const MEDS = [];
    HH.forEach(h => {
      const mem = USERS.filter(u => u.hh === h.id), used = new Set(), n = ri(3, 8);
      const span = Math.max(1, Math.round((TODAY - SOD(h.created)) / DAY));
      for (let k = 0; k < n; k++) {
        let c; do { c = pick(CAT); } while (used.has(c[0])); used.add(c[0]);
        const f = c[2], init = f === 'Inhaler' ? 200 : f === 'Gel' ? ri(30, 100) : f === 'Solution' ? ri(60, 120) : f === 'Nasal spray' ? 15 : ri(10, 60);
        const r = R(), qty = Math.min(init, r < .11 ? 0 : r < .36 ? ri(1, 5) : ri(6, Math.max(6, init)));
        const e = R(), exp = e < .14 ? addD(TODAY, -ri(3, 220)) : e < .32 ? addD(TODAY, ri(2, SOON_DAYS)) : addD(TODAY, ri(31, 720));
        const by = pick(mem);
        MEDS.push({
          id: rid('med_'), name: c[0], ingredient: c[1], form: f, strength: c[3], hh: h.id, qty, init, unit: UNIT[f], exp,
          added: withTime(addD(TODAY, -Math.floor(span * Math.pow(R(), 1.6)))), by: by.id, scanned: R() < .78, conf: ri(88, 99),
          barcode: '622' + ri(1000000000, 9999999999), tint: pick(['t0', 't1', 't2', 't3']),
          notes: pick(['', 'Keep in a cool, dry place', 'Store in the fridge after opening', 'Take with food', 'Keep out of reach of children', ''])
        });
      }
    });
    const statusOf = m => m.qty === 0 ? 'ended' : m.exp < TODAY ? 'expired' : 'valid';
    const isLow = m => m.qty > 0 && m.qty <= LOW;
    const daysTo = d => Math.round((SOD(d) - TODAY) / DAY);

    /* ---------- schedules ---------- */
    const TIMES = [['08:00'], ['08:00', '20:00'], ['07:00', '15:00', '23:00'], ['09:00', '21:00'], ['14:00'], ['22:00'], ['06:00', '14:00', '22:00']];
    const SCH = [];
    MEDS.forEach(m => {
      if (statusOf(m) !== 'valid' || R() > .55 || +m.added > +addD(TODAY, -3)) return;
      const mem = USERS.filter(u => u.hh === m.hh), start = new Date(Math.max(+SOD(m.added), +addD(TODAY, -ri(3, 150))));
      const r = R(), status = r < .72 ? 'active' : r < .86 ? 'paused' : 'completed';
      let end = null;
      if (status === 'active') end = R() < .5 ? null : addD(TODAY, ri(5, 90));
      else if (status === 'paused') end = addD(TODAY, ri(10, 60));
      else end = new Date(Math.max(+start + DAY, Math.min(+addD(TODAY, -ri(1, 20)), +TODAY)));
      SCH.push({ id: rid('sch_'), med: m.id, hh: m.hh, user: pick(mem).id, times: pick(TIMES), lead: pick([0, 5, 10, 15, 30]), start, end, status });
    });
    const freqOf = s => s.times.length === 1 ? 'Once daily' : s.times.length === 2 ? 'Twice daily' : 'Every 8 hours';

    /* ---------- alerts ---------- */
    const ALERTS = [];
    const stat3 = () => { const r = R(); return r < .6 ? 'open' : r < .85 ? 'resolved' : 'dismissed'; };
    const later = (d, m) => new Date(Math.max(+d, +SOD(m.added)));
    MEDS.forEach(m => {
      const s = statusOf(m);
      const push = (type, date, msg) => ALERTS.push({ id: rid('al_'), type, med: m.id, hh: m.hh, date: clampNow(new Date(+SOD(date) + ri(6, 20) * 36e5)), status: stat3(), msg });
      if (s === 'expired') push('expired', addD(m.exp, 1), `${m.name} expired on ${fmtD(m.exp)}`);
      if (s === 'ended') push('ended', later(addD(TODAY, -ri(0, 30)), m), `${m.name} has run out`);
      if (isLow(m) && s !== 'expired') push('low', later(addD(TODAY, -ri(0, 20)), m), `Only ${m.qty} ${m.unit} of ${m.name} left`);
      if (s === 'valid' && daysTo(m.exp) <= SOON_DAYS) push('soon', later(addD(m.exp, -SOON_DAYS), m), `${m.name} expires in ${daysTo(m.exp)} days`);
    });
    SCH.filter(s => s.status === 'active').slice(0, 26).forEach(s => {
      const m = MEDS.find(x => x.id === s.med), u = USERS.find(x => x.id === s.user), t = pick(s.times), d = addD(TODAY, -ri(0, 6));
      const [hh, mm] = t.split(':').map(Number), when = new Date(+d + hh * 36e5 + mm * 6e4);
      if (when > NOW) return;
      ALERTS.push({ id: rid('al_'), type: 'reminder', med: m.id, hh: s.hh, date: when, status: 'delivered', msg: `${t} reminder for ${m.name} sent to ${u.first}` });
    });
    ALERTS.sort((a, b) => b.date - a.date);

    /* ---------- lookups ---------- */
    const uOf = id => USERS.find(u => u.id === id);
    const hOf = id => HH.find(h => h.id === id);
    const mOf = id => MEDS.find(m => m.id === id);
    const hhName = id => hOf(id)?.name || 'No household';
    const membersOf = id => USERS.filter(u => u.hh === id);
    const medsOf = id => MEDS.filter(m => m.hh === id);
    const ownerOf = id => membersOf(id).find(u => u.role === 'owner') || membersOf(id)[0];
    const isActiveUser = u => u.status === 'active' && u.seen >= addD(TODAY, -30);
    const counts = () => {
      const v = MEDS.filter(m => statusOf(m) === 'valid').length, x = MEDS.filter(m => statusOf(m) === 'expired').length, e = MEDS.filter(m => statusOf(m) === 'ended').length;
      return { u: USERS.length, h: HH.length, m: MEDS.length, active: USERS.filter(isActiveUser).length, valid: v, expired: x, ended: e };
    };
    const openAlerts = () => ALERTS.filter(a => a.status === 'open').length;

    const ADMIN = { uid: '', name: '', email: '', role: 'Admin', phone: '', photoUrl: '', preferences: {} };
    let serverFunctionsReady = true;
    let serverFunctionsWarning = '';
    /* =========================================================
       State + shared components
       ========================================================= */
    const ui = {
      auth: false, theme: localStorage.getItem('medicine-admin-theme') || 'light', density: localStorage.getItem('medicine-admin-density') || 'comfortable', preview: 'normal', loginMode: 'signin',
      users: { q: '', status: 'all', hh: 'all', sort: 'reg:desc', page: 1, size: 8 },
      hhs: { q: '', sort: 'created:desc', page: 1, size: 8 },
      meds: { q: '', status: 'all', hh: 'all', sort: 'exp:asc', page: 1, size: 10 },
      sch: { q: '', hh: 'all', status: 'all', date: iso(TODAY), page: 1, size: 8 },
      alerts: { q: '', type: 'all', status: 'all', sort: 'date:desc', page: 1, size: 10 },
      stats: { range: '30' }
    };

    const NAV = [
      ['dashboard', 'Dashboard', 'dashboard'], ['users', 'Users', 'users'], ['households', 'Households', 'home'],
      ['medicines', 'Medicines', 'pill'],
      ['stats', 'Statistics', 'chart'], ['settings', 'Settings', 'settings']
    ];

    const optsHTML = (arr, sel) => arr.map(([v, l]) => `<option value="${esc(v)}"${String(v) === String(sel) ? ' selected' : ''}>${esc(l)}</option>`).join('');
    const hhOpts = none => [['all', 'All households'], ...HH.map(h => [h.id, h.name]), ...(none ? [['none', 'No household']] : [])];

    function avatar(u, cls = '') {
      const ini = (u.first[0] + (u.last?.[0] || '')).toUpperCase();
      const n = [...u.id].reduce((a, c) => a + c.charCodeAt(0), 0) % 4;
      const photo = typeof u.photoUrl === 'string' && /^https?:\/\//i.test(u.photoUrl)
        ? `<img src="${esc(u.photoUrl)}" alt="" data-fallback="${esc(ini)}" style="width:100%;height:100%;object-fit:cover;border-radius:inherit">`
        : esc(ini);
      return `<span class="avatar av${n} ${cls}" aria-hidden="true">${photo}</span>`;
    }
    function adminPhotoMarkup() {
      if (typeof ADMIN.photoUrl === 'string' && /^https?:\/\//i.test(ADMIN.photoUrl)) {
        const initials = ADMIN.name.split(/\s+/).map(part => part[0] || '').slice(0, 2).join('').toUpperCase();
        return `<img src="${esc(ADMIN.photoUrl)}" alt="" data-fallback="${esc(initials)}" style="width:100%;height:100%;object-fit:cover;border-radius:inherit">`;
      }
      return esc(ADMIN.name.split(/\s+/).map(part => part[0] || '').slice(0, 2).join('').toUpperCase());
    }
    const medImg = (m, cls = '') => {
      const hasPhoto = typeof m.imageUrl === 'string' && /^https?:\/\//i.test(m.imageUrl);
      const photo = hasPhoto
        ? `<img src="${esc(m.imageUrl)}" alt="" data-fallback="pill" style="width:100%;height:100%;object-fit:cover;border-radius:inherit">`
        : icon('pill', cls === 'xl' ? 56 : 20);
      return `<span class="mimg ${m.tint} ${cls} ${hasPhoto ? 'photo' : ''}" aria-hidden="true">${photo}</span>`;
    };
    document.addEventListener('error', event => {
      const image = event.target;
      if (!(image instanceof HTMLImageElement) || !image.dataset.fallback) return;
      if (image.dataset.fallback === 'pill') {
        const holder = document.createElement('span');
        holder.innerHTML = icon('pill', image.closest('.mimg')?.classList.contains('xl') ? 56 : 20);
        image.replaceWith(holder.firstElementChild);
      } else {
        image.replaceWith(document.createTextNode(image.dataset.fallback));
      }
    }, true);

    const BADGE = {
      valid: 'Valid', expired: 'Expired', ended: 'Ended', active: 'Active', suspended: 'Suspended', paused: 'Paused', completed: 'Completed', member: 'Member',
      open: 'Open', resolved: 'Resolved', dismissed: 'Dismissed', delivered: 'Delivered', owner: 'Owner'
    };
    const badge = k => `<span class="bd b-${k}">${BADGE[k]}</span>`;
    const ALERT_T = { expired: ['Expired', 'alert', 'err'], low: ['Low quantity', 'pill', 'warn'], ended: ['Ended', 'x', 'warn'], soon: ['Expiring soon', 'clock', 'sky'], reminder: ['Reminder', 'bell', ''] };
    const alertBadge = t => `<span class="bd b-${t === 'low' ? 'low' : t}">${ALERT_T[t][0]}</span>`;

    const pageHead = (t, d, a = '') => `<div class="ph"><div><h1>${t}</h1><p class="sub">${d}</p></div><div class="ph-a">${a}</div></div>`;
    const serverFunctionActionAttrs = () => serverFunctionsReady ? '' : 'disabled aria-disabled="true"';
    const backLink = (href, label) => `<a class="back" href="${href}">${icon('arrowLeft', 16)}${label}</a>`;
    const empty = (ic, t, d, btn = '') => `<div class="empty"><span class="empty-ic">${icon(ic, 26)}</span><h3>${t}</h3><p>${d}</p>${btn}</div>`;
    const errorBlock = () => `<div class="card"><div class="empty"><span class="empty-ic bad">${icon('cloudOff', 26)}</span><h3>We couldn't load this page</h3><p>The request to the database timed out. Check your connection, then try again.</p><button class="btn primary" data-act="retry">${icon('refresh', 16)}Try again</button></div></div>`;
    const notFound = (what, href) => ({ head: '', body: `${backLink(href, 'Back')}<div class="card">${empty('search', `${what} not found`, 'It may have been deleted, or the link is out of date.', `<a class="btn primary" href="${href}">Go back</a>`)}</div>` });
    const skeleton = () => `<div class="sk" style="height:32px;width:240px;margin-bottom:10px"></div><div class="sk" style="height:16px;width:380px;max-width:100%;margin-bottom:26px"></div>
  <div class="g" style="margin-bottom:18px">${'<div class="sk c3" style="height:104px;border-radius:16px"></div>'.repeat(4)}</div>
  <div class="card" style="padding:18px">${'<div class="sk" style="height:46px;margin-bottom:12px"></div>'.repeat(6)}</div>`;

    /* ---------- table helpers ---------- */
    function sortBy(arr, str, fns) { const [k, d] = str.split(':'); const out = [...arr].sort(fns[k] || (() => 0)); return d === 'desc' ? out.reverse() : out; }
    function paginate(arr, page, size) { const pages = Math.max(1, Math.ceil(arr.length / size)); page = Math.min(Math.max(1, page), pages); return { items: arr.slice((page - 1) * size, page * size), page, pages, total: arr.length, size }; }
    function pager(l, p) {
      const nums = [];
      for (let i = 1; i <= p.pages; i++) { if (i === 1 || i === p.pages || Math.abs(i - p.page) <= 1) nums.push(i); else if (nums[nums.length - 1] !== '…') nums.push('…'); }
      const from = p.total ? (p.page - 1) * p.size + 1 : 0, to = Math.min(p.total, p.page * p.size);
      return `<div class="pg"><span>Showing <b class="num">${from}–${to}</b> of <b class="num">${p.total}</b></span><div class="pg-ctl">
    <label class="pg-size">Rows <select class="sel sm" data-f="${l}.size" aria-label="Rows per page">${optsHTML([[8, '8'], [10, '10'], [20, '20'], [50, '50']], p.size)}</select></label>
    <button class="ib" data-act="page" data-list="${l}" data-p="${p.page - 1}" ${p.page <= 1 ? 'disabled' : ''} aria-label="Previous page">${icon('chevL', 16)}</button>
    ${nums.map(n => n === '…' ? '<span class="dots">…</span>' : `<button class="pgb ${n === p.page ? 'on' : ''}" data-act="page" data-list="${l}" data-p="${n}" ${n === p.page ? 'aria-current="page"' : ''}>${n}</button>`).join('')}
    <button class="ib" data-act="page" data-list="${l}" data-p="${p.page + 1}" ${p.page >= p.pages ? 'disabled' : ''} aria-label="Next page">${icon('chevR', 16)}</button></div></div>`;
    }
    function sortHead(l, key, label, cls = '') {
      const [k, d] = ui[l].sort.split(':'), on = k === key;
      return `<th class="${cls}" aria-sort="${on ? (d === 'asc' ? 'ascending' : 'descending') : 'none'}"><button class="ths" data-act="sort" data-list="${l}" data-k="${key}" data-on="${on}">${label}${icon('sort', 13)}</button></th>`;
    }
    const noResults = l => empty('search', 'No matches', 'Try a different search or clear the filters.', `<button class="btn" data-act="clear" data-list="${l}">Clear filters</button>`);

    /* ---------- toast + dialogs ---------- */
    function toast(msg, bad = false) {
      const t = document.createElement('div');
      t.className = 'toast' + (bad ? ' bad' : '');
      t.innerHTML = `${icon(bad ? 'alert' : 'checkc', 18)}<span>${esc(msg)}</span>`;
      $('#toasts').appendChild(t);
      setTimeout(() => t.remove(), 3600);
    }
    function openDialog(html) { const d = $('#dlg'); d.oncancel = null; d.onclose = null; d.onclick = null; d.innerHTML = html; d.showModal(); return d; }
    function confirmDlg({ title, body, confirm = 'Confirm', tone = 'danger', ic = 'alert' }) {
      return new Promise(resolve => {
        const d = openDialog(`<div class="dlg"><div class="dlg-ic ${tone === 'danger' ? '' : 'ok'}">${icon(ic, 22)}</div><h2>${title}</h2><p class="sub d">${body}</p></div>
      <div class="dlg-f"><button class="btn" data-dlg="cancel" autofocus>Cancel</button><button class="btn ${tone === 'danger' ? 'danger solid' : 'primary'}" data-dlg="ok">${confirm}</button></div>`);
        let done = false;
        const fin = v => { if (done) return; done = true; if (d.open) d.close(); resolve(v); };
        d.onclick = e => { const b = e.target.closest('[data-dlg]'); if (b) fin(b.dataset.dlg === 'ok'); else if (e.target === d) fin(false); };
        d.oncancel = e => { e.preventDefault(); fin(false); };
      });
    }
    function fieldHTML(f) {
      const id = 'f-' + f.name, v = f.value ?? '';
      let ctl;
      if (f.type === 'select') ctl = `<select class="sel" id="${id}" name="${f.name}">${optsHTML(f.options, v)}</select>`;
      else if (f.type === 'textarea') ctl = `<textarea class="inp" id="${id}" name="${f.name}" rows="3">${esc(v)}</textarea>`;
      else ctl = `<input class="inp" id="${id}" name="${f.name}" type="${f.type || 'text'}" value="${esc(v)}" ${f.readonly ? 'readonly' : ''} ${f.min != null ? `min="${f.min}"` : ''}>`;
      return `<div class="fld"><label for="${id}">${f.label}</label>${ctl}${f.hint ? `<span class="hint">${f.hint}</span>` : ''}<span class="err" data-err="${f.name}" role="alert"></span></div>`;
    }
    function formDlg({ title, desc = '', fields, submit = 'Save changes', onSubmit }) {
      const d = openDialog(`<form novalidate><div class="dlg"><h2>${title}</h2>${desc ? `<p class="sub d">${desc}</p>` : '<div style="height:14px"></div>'}${fields.map(fieldHTML).join('')}</div>
    <div class="dlg-f"><button type="button" class="btn" data-dlg="cancel">Cancel</button><button type="submit" class="btn primary">${submit}</button></div></form>`);
      d.onclick = e => { if (e.target.closest('[data-dlg="cancel"]') || e.target === d) d.close(); };
      $('form', d).onsubmit = async e => {
        e.preventDefault();
        const v = {}; let ok = true;
        fields.forEach(f => {
          const el = $(`[name="${f.name}"]`, d); v[f.name] = (el.value || '').trim();
          let msg = '';
          if (!f.readonly) { if (f.required && !v[f.name]) msg = `${f.label} is required.`; else if (f.validate) msg = f.validate(v[f.name]) || ''; }
          $(`[data-err="${f.name}"]`, d).textContent = msg; el.setAttribute('aria-invalid', msg ? 'true' : 'false');
          if (msg) ok = false;
        });
        if (ok) {
          const submitButton = $('button[type="submit"]', d);
          if (submitButton) submitButton.disabled = true;
          try {
            await onSubmit(v);
            if (d.open) d.close();
          } catch (error) {
            toast(firebaseErrorMessage(error), true);
            if (submitButton) submitButton.disabled = false;
          }
        }
      };
      const first = $('.inp:not([readonly]),.sel', d); first && first.focus();
    }

    /* ---------- charts ---------- */
    let CH = [];
    const cssv = v => getComputedStyle(document.documentElement).getPropertyValue(v).trim();
    const destroyCharts = () => { CH.forEach(c => c.destroy()); CH = []; };
    function chart(id, cfg) {
      const el = document.getElementById(id);
      if (!el) return;
      if (!window.Chart) { el.parentNode.innerHTML = `<div class="empty" style="padding:30px"><span class="empty-ic bad">${icon('cloudOff', 22)}</span><p>The chart library couldn't load. Check your connection and refresh.</p></div>`; return; }
      Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
      Chart.defaults.font.size = 12;
      Chart.defaults.color = cssv('--muted');
      Chart.defaults.borderColor = cssv('--grid');
      cfg.options = Object.assign({ responsive: true, maintainAspectRatio: false, animation: { duration: 450 }, interaction: { mode: 'index', intersect: false } }, cfg.options || {});
      CH.push(new Chart(el, cfg));
    }
    const statusColors = () => ({ valid: cssv('--success') || '#35A875', expired: cssv('--error') || '#E96B6B', ended: cssv('--warn') || '#F2B84B' });
    const baseScales = (extra = {}) => ({
      x: Object.assign({ grid: { display: false }, ticks: { maxRotation: 0, autoSkip: true, maxTicksLimit: 12 } }, extra.x || {}),
      y: Object.assign({ beginAtZero: true, ticks: { precision: 0 }, grid: { color: cssv('--grid') }, border: { display: false } }, extra.y || {})
    });
    const legendOpts = { position: 'bottom', labels: { usePointStyle: true, pointStyle: 'circle', boxWidth: 8, padding: 16 } };
    const lineDs = (label, data, color, fill = false) => ({ label, data, borderColor: color, backgroundColor: color + '24', fill, tension: .35, borderWidth: 2.5, pointRadius: 0, pointHoverRadius: 5, pointBackgroundColor: color });
    const barDs = (label, data, color, extra = {}) => Object.assign({ label, data, backgroundColor: color, borderRadius: 6, maxBarThickness: 26 }, extra);

    function buckets(r) {
      if (r === '365') { const a = []; for (let i = 11; i >= 0; i--) { const s = new Date(NOW.getFullYear(), NOW.getMonth() - i, 1), e = new Date(NOW.getFullYear(), NOW.getMonth() - i + 1, 1); a.push({ s, e, l: MON[s.getMonth()] }); } return a; }
      const D = r === '90' ? 91 : +r, step = r === '90' ? 7 : 1, end = addD(TODAY, 1), first = addD(end, -D), a = [];
      for (let i = 0; i < D / step; i++) { const s = addD(first, i * step), e = addD(s, step); a.push({ s, e, l: `${s.getDate()} ${MON[s.getMonth()]}` }); }
      return a;
    }
    const cnt = (arr, f, b) => arr.filter(x => x[f] >= b.s && x[f] < b.e).length;
    /* =========================================================
       Pages (1/2): Dashboard · Users · Households
       ========================================================= */
    const cap = s => s[0].toUpperCase() + s.slice(1);
    const qtyCell = m => `<b class="num">${m.qty}</b> <small style="display:inline">${m.unit}</small><div class="pb ${m.qty === 0 ? 'z' : isLow(m) ? 'lo' : ''}"><i style="width:${Math.round(m.qty / m.init * 100)}%"></i></div>`;
    const expCell = m => { const n = daysTo(m.exp); return `${fmtD(m.exp)}<small class="${n < 0 ? 'neg' : n <= SOON_DAYS ? 'soon' : ''}">${rel(m.exp)}</small>`; };
    const tabsHTML = (items, active) => `<div class="tabs" role="tablist">${items.map(([k, l, n]) => `<button role="tab" data-act="tab" data-v="${k}" aria-selected="${k === active}">${l}${n != null ? `<span class="n">${n}</span>` : ''}</button>`).join('')}</div>`;
    const copyBtn = id => `<button class="ib" data-act="copy" data-v="${esc(id)}" title="Copy ID" aria-label="Copy ID">${icon('copy', 15)}</button>`;

    function medTable(meds, { hh = false, id = '' } = {}) {
      if (!meds.length) return empty('pill', 'No medicines yet', 'Medicines added or scanned in the app will show up here.');
      return `<div class="tw"><table ${id ? `id="${id}"` : ''}><thead><tr><th>Medicine</th>${hh ? '<th>Household</th>' : ''}<th>Quantity</th><th>Expiry date</th><th>Status</th></tr></thead><tbody>
    ${meds.map(m => `<tr data-s="${statusOf(m)}"><td><a class="who" href="#/medicines/${m.id}">${medImg(m)}<span><b>${esc(m.name)}</b><small>${esc(m.category || '—')} · ${esc(m.form)}</small></span></a></td>${hh ? `<td><a href="#/households/${m.hh}">${esc(hhName(m.hh))}</a></td>` : ''}<td>${qtyCell(m)}</td><td>${expCell(m)}</td><td>${badge(statusOf(m))}</td></tr>`).join('')}
    <tr class="rf-empty" hidden><td colspan="${hh ? 5 : 4}"><div class="muted" style="text-align:center;padding:20px">No medicines with this status.</div></td></tr></tbody></table></div>`;
    }
    const statusTiles = meds => {
      const n = s => meds.filter(m => statusOf(m) === s).length;
      return [['Medicines', meds.length], ['Valid', n('valid')], ['Expired', n('expired')], ['Ended', n('ended')]].map(([l, v]) => `<div class="tile"><div class="v">${v}</div><small>${l}</small></div>`).join('');
    };

    /* ---------- dashboard ---------- */
    function packHTML(c) {
      if (!c.m) return `<p class="muted">No medicines yet.</p>`;
      const raw = [['v', c.valid], ['x', c.expired], ['e', c.ended]].map(([k, n]) => [k, n / c.m * 100]);
      const base = raw.map(([k, p]) => [k, Math.floor(p)]);
      const rem = 100 - base.reduce((a, b) => a + b[1], 0);
      raw.map((r, i) => [i, r[1] - Math.floor(r[1])]).sort((a, b) => b[1] - a[1]).slice(0, rem).forEach(([i]) => base[i][1]++);
      return `<div class="pack" id="pack" role="img" aria-label="Medicine status: ${c.valid} valid, ${c.expired} expired, ${c.ended} ended">${base.map(([k, n]) => `<i class="pk ${k}"></i>`.repeat(n)).join('')}</div>`;
    }
    function activityFeed(n) {
      const ev = [];
      USERS.forEach(u => ev.push({ t: u.reg, ic: 'user', cls: '', h: `<b>${esc(u.name)}</b> created an account`, href: `#/users/${u.id}` }));
      HH.forEach(h => { const o = ownerOf(h.id); ev.push({ t: h.created, ic: 'home', cls: '', h: `<b>${esc(o ? o.name : 'Someone')}</b> created <b>${esc(h.name)}</b>`, href: `#/households/${h.id}` }); });
      MEDS.forEach(m => { const u = uOf(m.by); ev.push({ t: m.added, ic: m.scanned ? 'scan' : 'pill', cls: 'sky', h: `<b>${esc(u ? u.first : 'Someone')}</b> ${m.scanned ? 'scanned' : 'added'} ${esc(m.name)}`, href: `#/medicines/${m.id}` }); });
      ALERTS.filter(a => a.type === 'expired' || a.type === 'ended').forEach(a => ev.push({ t: a.date, ic: 'alert', cls: 'warn', h: esc(a.msg), href: a.med ? `#/medicines/${a.med}` : '#/medicines' }));
      return ev.sort((a, b) => b.t - a.t).slice(0, n);
    }
    function pDashboard() {
      const c = counts(), wk = addD(TODAY, -6);
      const nu = USERS.filter(u => u.reg >= wk).length, nh = HH.filter(h => h.created >= wk).length, nm = MEDS.filter(m => m.added >= wk).length;
      const pc = n => c.m ? Math.round(n / c.m * 100) : 0;
      const cards = [
        ['Total users', 'users', c.u, `+${nu} this week`, '#/users', 'ci-mint', 'c3', 'up'],
        ['Total households', 'home', c.h, `+${nh} this week`, '#/households', 'ci-mint', 'c3', 'up'],
        ['Total medicines', 'pill', c.m, `+${nm} this week`, '#/medicines', 'ci-mint', 'c3', 'up'],
        ['Active users', 'activity', c.active, `${c.u ? Math.round(c.active / c.u * 100) : 0}% active in the last 30 days`, '#/users', 'ci-sky', 'c3', ''],
        ['Valid medicines', 'checkc', c.valid, `${pc(c.valid)}% of all medicines`, '#/medicines', 'ci-mint', 'c4', '', 'meds.status=valid'],
        ['Expired medicines', 'alert', c.expired, `${pc(c.expired)}% of all medicines`, '#/medicines', 'ci-err', 'c4', '', 'meds.status=expired'],
        ['Ended medicines', 'x', c.ended, `${pc(c.ended)}% · no quantity left`, '#/medicines', 'ci-warn', 'c4', '', 'meds.status=ended']
      ];
      const ru = [...USERS].sort((a, b) => b.reg - a.reg).slice(0, 5), rh = [...HH].sort((a, b) => b.created - a.created).slice(0, 5), feed = activityFeed(7);
      const legend = [['v', 'Valid', c.valid], ['x', 'Expired', c.expired], ['e', 'Ended', c.ended]].map(([k, l, n]) => `<a class="lgi" href="#/medicines" data-pre="meds.status=${{ v: 'valid', x: 'expired', e: 'ended' }[k]}" data-pack="${k}"><span class="t"><i class="pk ${k}"></i>${l}</span><div class="n">${n}<small>${pc(n)}%</small></div></a>`).join('');
      const cc = (cls, t, s, id, extra = '') => `<section class="card ${cls}"><div class="card-h"><div><h2>${t}</h2><p class="sub">${s}</p></div>${extra}</div><div class="card-b"><div class="chart"><canvas id="${id}" role="img" aria-label="${t} chart"></canvas></div></div></section>`;
      return {
        head: pageHead('Overview', 'A live look at users, households and medicines across the whole app.', `<button class="btn" data-act="refresh">${icon('refresh', 16)}Refresh</button><button class="btn primary" data-act="export">${icon('download', 16)}Export report</button>`),
        body: `<div class="g">${cards.map(([l, ic, v, d, href, ci, w, up, pre]) => `<a class="stat ${w}" href="${href}" ${pre ? `data-pre="${pre}"` : ''}><div class="r"><span class="l">${l}</span><span class="cic ${ci}">${icon(ic, 19)}</span></div><div class="v">${v}</div><div class="d ${up}">${d}</div></a>`).join('')}</div>
    <div class="g">
      <section class="card c5"><div class="card-h"><div><h2>Medicine status</h2><p class="sub">Every pocket is 1% of all medicines in the app</p></div></div><div class="card-b">${packHTML(c)}<div class="lgd">${legend}</div></div></section>
      ${cc('c7', 'User growth', 'Total registered users, month by month', 'ch-users')}
    </div>
    <div class="g">
      ${cc('c6', 'Household growth', 'New households created each month', 'ch-hh')}
      ${cc('c6', 'Medicine inventory', 'Medicines by form and status', 'ch-inv')}
    </div>
    <div class="g">
      <section class="card c4 lst"><div class="card-h"><h2>Recent registered users</h2><a class="card-link" href="#/users">View all</a></div><div class="card-b">${ru.map(u => `<a class="li" href="#/users/${u.id}">${avatar(u)}<div class="tx"><b>${esc(u.name)}</b><small>${esc(u.email)}</small></div><span class="when">${ago(u.reg)}</span></a>`).join('')}</div></section>
      <section class="card c4 lst"><div class="card-h"><h2>Recently created households</h2><a class="card-link" href="#/households">View all</a></div><div class="card-b">${rh.map(h => { const o = ownerOf(h.id); return `<a class="li" href="#/households/${h.id}"><span class="mimg t0" style="width:36px;height:36px;border-radius:50%">${icon('home', 17)}</span><div class="tx"><b>${esc(h.name)}</b><small>${o ? esc(o.name) + ' · ' : ''}${membersOf(h.id).length} members</small></div><span class="when">${ago(h.created)}</span></a>`; }).join('')}</div></section>
      <section class="card c4 lst"><div class="card-h"><h2>Recent activity</h2></div><div class="card-b">${feed.map(e => `<a class="li" href="${e.href}"><span class="ai ${e.cls}">${icon(e.ic, 16)}</span><div class="tx act-t">${e.h}</div><span class="when">${ago(e.t)}</span></a>`).join('')}</div></section>
    </div>`,
        after() {
          const B = buckets('365'), L = B.map(b => b.l), forms = [...new Set(CAT.map(x => x[2]))], sc = statusColors();
          chart('ch-users', { type: 'line', data: { labels: L, datasets: [lineDs('Total users', B.map(b => USERS.filter(u => u.reg < b.e).length), cssv('--c2'), true)] }, options: { plugins: { legend: { display: false } }, scales: baseScales() } });
          chart('ch-hh', { type: 'bar', data: { labels: L, datasets: [barDs('New households', B.map(b => cnt(HH, 'created', b)), cssv('--c2'))] }, options: { plugins: { legend: { display: false } }, scales: baseScales() } });
          chart('ch-inv', { type: 'bar', data: { labels: forms, datasets: ['valid', 'expired', 'ended'].map(s => barDs(cap(s), forms.map(f => MEDS.filter(m => m.form === f && statusOf(m) === s).length), sc[s], { borderRadius: 0, maxBarThickness: 20 })) }, options: { indexAxis: 'y', plugins: { legend: legendOpts }, scales: { x: { stacked: true, beginAtZero: true, ticks: { precision: 0 }, grid: { color: cssv('--grid') }, border: { display: false } }, y: { stacked: true, grid: { display: false } } } } });
        }
      };
    }

    /* ---------- users ---------- */
    function userRow(u) {
      const sus = u.status === 'suspended';
      return `<tr><td><a class="who" href="#/users/${u.id}">${avatar(u)}<span><b>${esc(u.name)}</b><small>${u.role === 'owner' ? 'Household owner' : u.role ? 'Member' : 'No household'}</small></span></a></td>
  <td>${esc(u.email)}</td><td>${u.hh ? `<a href="#/households/${u.hh}">${esc(hhName(u.hh))}</a>` : '<span class="muted">—</span>'}</td><td>${badge(u.status)}</td><td>${fmtD(u.reg)}</td>
  <td class="r"><div class="acts"><a class="ib" href="#/users/${u.id}" title="View details" aria-label="View ${esc(u.name)}">${icon('eye', 17)}</a><button class="ib" data-act="edit-user" data-id="${u.id}" title="Edit" aria-label="Edit ${esc(u.name)}">${icon('edit', 17)}</button><button class="ib" data-act="toggle-user" data-id="${u.id}" title="${sus ? 'Activate' : 'Suspend'}" aria-label="${sus ? 'Activate' : 'Suspend'} ${esc(u.name)}" ${serverFunctionActionAttrs()}>${icon(sus ? 'checkc' : 'ban', 17)}</button><button class="ib dng" data-act="del-user" data-id="${u.id}" title="Delete" aria-label="Delete ${esc(u.name)}" ${serverFunctionActionAttrs()}>${icon('trash', 17)}</button></div></td></tr>`;
    }
    function renderUsers() {
      const s = ui.users, q = s.q.trim().toLowerCase(), m = $('#m-users');
      if (!USERS.length) { m.innerHTML = empty('users', 'No users yet', 'People who register in the app will appear here.'); return; }
      let a = USERS.filter(u => (!q || (u.name + ' ' + u.email).toLowerCase().includes(q)) && (s.status === 'all' || u.status === s.status) && (s.hh === 'all' || (s.hh === 'none' ? !u.hh : u.hh === s.hh)));
      a = sortBy(a, s.sort, { name: (x, y) => x.name.localeCompare(y.name), email: (x, y) => x.email.localeCompare(y.email), hh: (x, y) => hhName(x.hh).localeCompare(hhName(y.hh)), status: (x, y) => x.status.localeCompare(y.status), reg: (x, y) => x.reg - y.reg });
      const p = paginate(a, s.page, s.size); s.page = p.page;
      m.innerHTML = !p.total ? noResults('users') : `<div class="tw"><table><thead><tr>${sortHead('users', 'name', 'User')}${sortHead('users', 'email', 'Email')}${sortHead('users', 'hh', 'Household')}${sortHead('users', 'status', 'Status')}${sortHead('users', 'reg', 'Registered')}<th class="r">Actions</th></tr></thead><tbody>${p.items.map(userRow).join('')}</tbody></table></div>${pager('users', p)}`;
    }
    function pUsers() {
      const s = ui.users;
      return {
        head: pageHead('Users', 'Everyone who has signed up for Medicine Cabinet. Review accounts, update details and control access.', `<button class="btn" data-act="export">${icon('download', 16)}Export CSV</button>`),
        body: `<section class="card"><div class="tb"><div class="sbox"><span class="ic-l">${icon('search', 16)}</span><input class="inp" type="search" placeholder="Search by name or email" aria-label="Search users" data-f="users.q" value="${esc(s.q)}"></div>
      <select class="sel" data-f="users.status" aria-label="Filter by status">${optsHTML([['all', 'All statuses'], ['active', 'Active'], ['suspended', 'Suspended']], s.status)}</select>
      <select class="sel" data-f="users.hh" aria-label="Filter by household">${optsHTML(hhOpts(true), s.hh)}</select>
      <select class="sel" data-f="users.sort" aria-label="Sort users">${optsHTML([['reg:desc', 'Newest first'], ['reg:asc', 'Oldest first'], ['name:asc', 'Name A–Z'], ['name:desc', 'Name Z–A']], s.sort)}</select></div><div id="m-users"></div></section>`,
        after: renderUsers
      };
    }

    /* ---------- user details ---------- */
    function pUser(id, q) {
      const u = uOf(id); if (!u) return notFound('User', '#/users');
      const h = u.hh ? hOf(u.hh) : null, meds = h ? medsOf(h.id) : [], sus = u.status === 'suspended', tab = q.tab || 'info';
      const kv = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
      return {
        head: `${backLink('#/users', 'All users')}<div class="card hero" style="margin-bottom:18px">${avatar(u, 'lg')}<div class="info"><h2>${esc(u.name)}</h2><p class="muted">${esc(u.email)}</p><div style="display:flex;gap:8px;margin-top:10px;flex-wrap:wrap">${badge(u.status)}${u.role === 'owner' ? badge('owner') : ''}</div></div>
      <div class="ph-a"><button class="btn" data-act="edit-user" data-id="${u.id}">${icon('edit', 16)}Edit</button><button class="btn" data-act="toggle-user" data-id="${u.id}" ${serverFunctionActionAttrs()}>${icon(sus ? 'checkc' : 'ban', 16)}${sus ? 'Activate account' : 'Suspend account'}</button><button class="btn danger" data-act="del-user" data-id="${u.id}" ${serverFunctionActionAttrs()}>${icon('trash', 16)}Delete</button></div></div>`,
        body: `<div class="tiles">${statusTiles(meds).replace('Medicines</small>', 'Household medicines</small>')}</div>
    <div data-tabs>${tabsHTML([['info', 'User information'], ['household', 'Household'], ['meds', 'Related medicines', meds.length]], tab)}
      <section data-panel="info" ${tab !== 'info' ? 'hidden' : ''} class="card"><div class="card-b"><dl class="kv">
        ${kv('Full name', esc(u.name))}${kv('Email', esc(u.email))}${kv('Phone', esc(u.phone))}${kv('Registered', fmtD(u.reg))}${kv('Last active', ago(u.seen))}${kv('Account status', badge(u.status))}${kv('Sign-in method', esc(u.provider))}${kv('User ID', `<span class="mono">${esc(u.id)}</span> ${copyBtn(u.id)}`)}</dl></div></section>
      <section data-panel="household" ${tab !== 'household' ? 'hidden' : ''}>${h ? `<div class="card"><div class="card-b"><dl class="kv">
        ${kv('Household', `<a href="#/households/${h.id}" style="color:var(--on-mint)">${esc(h.name)}</a>`)}${kv('Role in household', u.role === 'owner' ? 'Owner' : 'Member')}${kv('Members', membersOf(h.id).length)}${kv('Medicines', meds.length)}${kv('Household created', fmtD(h.created))}${kv('Household ID', `<span class="mono">${esc(h.id)}</span>`)}</dl></div></div>
        <h3 style="margin:22px 0 12px;font-size:15px">Household members</h3><div class="mgrid">${membersOf(h.id).map(m => `<a class="mcard" href="#/users/${m.id}">${avatar(m)}<div style="min-width:0"><b>${esc(m.name)}</b><small>${m.role === 'owner' ? 'Owner' : 'Member'}${m.id === u.id ? ' · This user' : ''}</small></div></a>`).join('')}</div>` : `<div class="card">${empty('home', 'Not in a household', 'This person registered but hasn\'t created or joined a household yet.')}</div>`}</section>
      <section data-panel="meds" ${tab !== 'meds' ? 'hidden' : ''} class="card">${h ? medTable(meds) : empty('pill', 'No medicines', 'Medicines belong to a household, and this user isn\'t in one yet.')}</section>
    </div>`
      };
    }

    /* ---------- households ---------- */
    function renderHhs() {
      const s = ui.hhs, q = s.q.trim().toLowerCase(), m = $('#m-hhs');
      if (!HH.length) { m.innerHTML = empty('home', 'No households yet', 'Households created in the app will appear here.'); return; }
      let a = HH.filter(h => !q || (h.name + ' ' + h.id + ' ' + (ownerOf(h.id)?.name || '')).toLowerCase().includes(q));
      a = sortBy(a, s.sort, { name: (x, y) => x.name.localeCompare(y.name), id: (x, y) => x.id.localeCompare(y.id), members: (x, y) => membersOf(x.id).length - membersOf(y.id).length, meds: (x, y) => medsOf(x.id).length - medsOf(y.id).length, created: (x, y) => x.created - y.created, owner: (x, y) => (ownerOf(x.id)?.name || '').localeCompare(ownerOf(y.id)?.name || '') });
      const p = paginate(a, s.page, s.size); s.page = p.page;
      m.innerHTML = !p.total ? noResults('hhs') : `<div class="tw"><table><thead><tr>${sortHead('hhs', 'name', 'Household')}${sortHead('hhs', 'id', 'Household ID')}${sortHead('hhs', 'members', 'Members')}${sortHead('hhs', 'meds', 'Medicines')}${sortHead('hhs', 'created', 'Created')}${sortHead('hhs', 'owner', 'Owner')}<th class="r">Actions</th></tr></thead><tbody>
  ${p.items.map(h => {
        const ms = membersOf(h.id), o = ownerOf(h.id);
        return `<tr><td><a class="who" href="#/households/${h.id}"><span class="mimg t0" style="width:38px;height:38px">${icon('home', 18)}</span><b>${esc(h.name)}</b></a></td><td><span class="mono">${esc(h.id)}</span></td>
    <td><div style="display:flex;align-items:center;gap:10px"><div class="stack">${ms.slice(0, 3).map(u => avatar(u, 'sm')).join('')}</div><span class="num">${ms.length}</span></div></td><td class="num">${medsOf(h.id).length}</td><td>${fmtD(h.created)}</td>
    <td>${o ? `<a class="who" href="#/users/${o.id}">${avatar(o, 'sm')}<b>${esc(o.name)}</b></a>` : '<span class="muted">—</span>'}</td>
    <td class="r"><div class="acts"><a class="ib" href="#/households/${h.id}" title="View details" aria-label="View ${esc(h.name)}">${icon('eye', 17)}</a><a class="ib" href="#/households/${h.id}?tab=members" title="View members" aria-label="Members of ${esc(h.name)}">${icon('users', 17)}</a><a class="ib" href="#/households/${h.id}?tab=meds" title="View inventory" aria-label="Inventory of ${esc(h.name)}">${icon('pill', 17)}</a><button class="ib" data-act="edit-hh" data-id="${h.id}" title="Manage household" aria-label="Manage ${esc(h.name)}">${icon('settings', 17)}</button></div></td></tr>`;
      }).join('')}</tbody></table></div>${pager('hhs', p)}`;
    }
    function pHhs() {
      const s = ui.hhs;
      return {
        head: pageHead('Households', 'Each household shares one medicine inventory. Open a household to see its members and medicines.', `<button class="btn" data-act="export">${icon('download', 16)}Export CSV</button>`),
        body: `<section class="card"><div class="tb"><div class="sbox"><span class="ic-l">${icon('search', 16)}</span><input class="inp" type="search" placeholder="Search by name, ID or owner" aria-label="Search households" data-f="hhs.q" value="${esc(s.q)}"></div>
      <select class="sel" data-f="hhs.sort" aria-label="Sort households">${optsHTML([['created:desc', 'Newest first'], ['created:asc', 'Oldest first'], ['name:asc', 'Name A–Z'], ['members:desc', 'Most members'], ['meds:desc', 'Most medicines']], s.sort)}</select></div><div id="m-hhs"></div></section>`,
        after: renderHhs
      };
    }
    function pHh(id, q) {
      const h = hOf(id); if (!h) return notFound('Household', '#/households');
      const ms = membersOf(id), md = medsOf(id), o = ownerOf(id), tab = q.tab === 'meds' ? 'meds' : 'members';
      const n = s => md.filter(m => statusOf(m) === s).length;
      return {
        head: `${backLink('#/households', 'All households')}<div class="card hero" style="margin-bottom:18px"><span class="mimg t0" style="width:76px;height:76px;border-radius:22px">${icon('home', 34)}</span><div class="info"><h2>${esc(h.name)}</h2>
      <p class="muted" style="display:flex;align-items:center;gap:4px;flex-wrap:wrap"><span class="mono">${esc(h.id)}</span>${copyBtn(h.id)}<span>· Created ${fmtD(h.created)}</span>${o ? `<span>· Owner <a href="#/users/${o.id}" style="color:var(--on-mint);font-weight:600">${esc(o.name)}</a></span>` : ''}</p></div>
      <div class="ph-a"><button class="btn" data-act="edit-hh" data-id="${h.id}">${icon('settings', 16)}Manage household</button><button class="btn danger" data-act="del-hh" data-id="${h.id}">${icon('trash', 16)}Delete</button></div></div>`,
        body: `<div class="tiles"><div class="tile"><div class="v">${ms.length}</div><small>Members</small></div><div class="tile"><div class="v">${md.length}</div><small>Medicines</small></div><div class="tile"><div class="v">${n('valid')}</div><small>Valid</small></div><div class="tile"><div class="v">${n('expired')}</div><small>Expired</small></div><div class="tile"><div class="v">${n('ended')}</div><small>Ended</small></div></div>
    <div data-tabs>${tabsHTML([['members', 'Members', ms.length], ['meds', 'Medicine inventory', md.length]], tab)}
      <section data-panel="members" ${tab !== 'members' ? 'hidden' : ''}>${ms.length ? `<div class="mgrid">${ms.map(u => `<a class="mcard" href="#/users/${u.id}">${avatar(u)}<div class="member-copy"><b>${esc(u.name)}</b><small>${esc(u.email)}</small><small>Joined ${fmtD(u.reg)}</small></div>${badge(u.role === 'owner' ? 'owner' : 'member')}</a>`).join('')}</div>` : `<div class="card">${empty('users', 'No members', 'Everyone has left or been removed from this household.')}</div>`}</section>
      <section data-panel="meds" ${tab !== 'meds' ? 'hidden' : ''}><div class="card">${md.length ? `<div class="tb"><div class="chips" data-rf="#t-hhmeds">${[['all', 'All', md.length], ['valid', 'Valid', n('valid')], ['expired', 'Expired', n('expired')], ['ended', 'Ended', n('ended')]].map(([k, l, c]) => `<button class="chip ${k === 'all' ? 'on' : ''}" data-act="rowfilter" data-v="${k}">${l}<span class="n">${c}</span></button>`).join('')}</div></div>` : ''}${medTable(md, { id: 't-hhmeds' })}</div></section>
    </div>`
      };
    }
    /* =========================================================
       Pages (2/2): Medicines · Schedules · Alerts · Statistics · Settings · Login
       ========================================================= */

    /* ---------- medicines ---------- */
    function renderMeds() {
      const s = ui.meds, q = s.q.trim().toLowerCase(), m = $('#m-meds');
      if (!MEDS.length) { m.innerHTML = empty('pill', 'No medicines yet', 'Medicines scanned or added in the app will appear here.'); return; }
      let a = MEDS.filter(x => (!q || (x.name + ' ' + x.ingredient + ' ' + hhName(x.hh)).toLowerCase().includes(q)) && (s.status === 'all' || statusOf(x) === s.status) && (s.hh === 'all' || x.hh === s.hh));
      a = sortBy(a, s.sort, { name: (x, y) => x.name.localeCompare(y.name), hh: (x, y) => hhName(x.hh).localeCompare(hhName(y.hh)), qty: (x, y) => x.qty - y.qty, exp: (x, y) => x.exp - y.exp, added: (x, y) => x.added - y.added, status: (x, y) => statusOf(x).localeCompare(statusOf(y)) });
      const p = paginate(a, s.page, s.size); s.page = p.page;
      m.innerHTML = !p.total ? noResults('meds') : `<div class="tw"><table><thead><tr>${sortHead('meds', 'name', 'Medicine')}${sortHead('meds', 'hh', 'Household')}${sortHead('meds', 'qty', 'Quantity')}${sortHead('meds', 'exp', 'Expiration date')}${sortHead('meds', 'status', 'Status')}<th class="r">Actions</th></tr></thead><tbody>
  ${p.items.map(x => `<tr><td><a class="who" href="#/medicines/${x.id}">${medImg(x)}<span><b>${esc(x.name)}</b><small>${esc(x.category || '—')} · ${esc(x.form)}</small></span></a></td><td><a href="#/households/${x.hh}">${esc(hhName(x.hh))}</a></td><td>${qtyCell(x)}</td><td>${expCell(x)}</td><td>${badge(statusOf(x))}</td>
  <td class="r"><div class="acts"><a class="ib" href="#/medicines/${x.id}" title="View details" aria-label="View ${esc(x.name)}">${icon('eye', 17)}</a><button class="ib" data-act="edit-med" data-id="${x.id}" title="Edit" aria-label="Edit ${esc(x.name)}">${icon('edit', 17)}</button><button class="ib dng" data-act="del-med" data-id="${x.id}" title="Remove" aria-label="Remove ${esc(x.name)}">${icon('trash', 17)}</button></div></td></tr>`).join('')}</tbody></table></div>${pager('meds', p)}`;
    }
    function pMeds() {
      const s = ui.meds, n = k => MEDS.filter(m => statusOf(m) === k).length;
      return {
        head: pageHead('Medicines', 'Every medicine registered across all households. Fix wrong details or remove records that shouldn\'t be there.', `<button class="btn" data-act="export">${icon('download', 16)}Export CSV</button>`),
        body: `<section class="card"><div class="tb"><div class="sbox"><span class="ic-l">${icon('search', 16)}</span><input class="inp" type="search" placeholder="Search medicines" aria-label="Search medicines" data-f="meds.q" value="${esc(s.q)}"></div>
      <select class="sel" data-f="meds.hh" aria-label="Filter by household">${optsHTML(hhOpts(false), s.hh)}</select>
      <select class="sel" data-f="meds.sort" aria-label="Sort medicines">${optsHTML([['exp:asc', 'Expiry: soonest first'], ['exp:desc', 'Expiry: latest first'], ['name:asc', 'Name A–Z'], ['added:desc', 'Recently added'], ['qty:asc', 'Quantity: lowest first']], s.sort)}</select></div>
      <div class="tb" style="padding-top:0"><div class="chips">${[['all', 'All', MEDS.length], ['valid', 'Valid', n('valid')], ['expired', 'Expired', n('expired')], ['ended', 'Ended', n('ended')]].map(([k, l, c]) => `<button class="chip" data-act="setf" data-f="meds.status" data-v="${k}" aria-pressed="${s.status === k}">${l}<span class="n">${c}</span></button>`).join('')}</div></div><div id="m-meds"></div></section>`,
        after: renderMeds
      };
    }

    /* ---------- medicine details ---------- */
    function pMed(id) {
      const m = mOf(id); if (!m) return notFound('Medicine', '#/medicines');
      const st = statusOf(m), by = uOf(m.by), sc = SCH.filter(s => s.med === m.id), al = ALERTS.filter(a => a.med === m.id).slice(0, 5);
      const kv = (k, v) => `<div><dt>${k}</dt><dd>${v}</dd></div>`;
      return {
        head: `${backLink('#/medicines', 'All medicines')}<div class="ph"><div><h1>${esc(m.name)}</h1><p class="sub">${esc(m.category || '—')} · ${esc(m.form)}</p></div><div class="ph-a"><button class="btn" data-act="edit-med" data-id="${m.id}">${icon('edit', 16)}Edit</button><button class="btn danger" data-act="del-med" data-id="${m.id}">${icon('trash', 16)}Remove record</button></div></div>`,
        body: `<div class="g"><section class="card c4"><div class="card-b" style="display:grid;justify-items:center;gap:14px;text-align:center">${medImg(m, 'xl')}<div>${badge(st)}</div><small>${m.imageUrl ? 'Medicine photo' : 'No photo uploaded'}</small>
        <div style="width:100%;text-align:left;margin-top:6px"><div style="display:flex;justify-content:space-between"><b class="num">${m.qty} ${m.unit}</b><small>of ${m.init}</small></div><div class="pb" style="width:100%"><i style="width:${Math.round(m.qty / m.init * 100)}%"></i></div></div></div></section>
      <section class="card c8"><div class="card-h"><h2>Medicine information</h2></div><div class="card-b"><dl class="kv">
        ${kv('Name', esc(m.name))}${kv('Category', esc(m.category || '—'))}${kv('Type', esc(m.form))}${kv('Description', esc(m.description || '—'))}${kv('Storage location', esc(m.storageLocation || '—'))}${kv('Quantity left', `${m.qty} ${m.unit}`)}${kv('Expiration date', `${fmtD(m.exp)} <small>${rel(m.exp)}</small>`)}${kv('Status', badge(st))}${kv('Household', `<a href="#/households/${m.hh}" style="color:var(--on-mint)">${esc(hhName(m.hh))}</a>`)}
        ${kv('Owner', m.ownerId && uOf(m.ownerId) ? `<a href="#/users/${m.ownerId}" style="color:var(--on-mint)">${esc(uOf(m.ownerId).name)}</a>` : '—')}${kv('Added by', by ? `<a href="#/users/${by.id}" style="color:var(--on-mint)">${esc(by.name)}</a>` : '—')}${kv('Created on', fmtD(m.added))}${kv('Medicine ID', `<span class="mono">${esc(m.id)}</span> ${copyBtn(m.id)}`)}</dl></div></section></div>
    <div class="g"><section class="card c6 keep"><div class="card-h"><h2>Related schedules</h2></div><div class="card-b">${sc.length ? sc.map(s => { const u = uOf(s.user); return `<div class="li"><span class="ai">${icon('clock', 16)}</span><div class="tx"><b>${s.times.join(', ')} · ${freqOf(s)}</b><small>${u ? esc(u.name) : 'Unknown member'}</small></div>${badge(s.status)}</div>`; }).join('') : '<p class="muted">No one has scheduled this medicine.</p>'}</div></section>
    <section class="card c6 keep"><div class="card-h"><h2>Alerts</h2><a class="card-link" href="#/alerts">All alerts</a></div><div class="card-b">${al.length ? al.map(a => `<div class="li"><span class="ai ${ALERT_T[a.type][2]}">${icon(ALERT_T[a.type][1], 16)}</span><div class="tx act-t">${esc(a.msg)}</div><span class="when">${ago(a.date)}</span></div>`).join('') : '<p class="muted">No alerts for this medicine.</p>'}</div></section></div>`
      };
    }

    /* ---------- schedules (monitoring only) ---------- */
    function schInEffect(s, d) { return s.start <= addD(d, 1) && (!s.end || SOD(s.end) >= d); }
    function renderSch() {
      const s = ui.sch, q = s.q.trim().toLowerCase(), m = $('#m-sch'), d = s.date ? new Date(s.date + 'T00:00:00') : null;
      if (!SCH.length) { m.innerHTML = empty('clock', 'No schedules yet', 'Schedules that members set up in the app will appear here.'); return; }
      let a = SCH.filter(x => { const md = mOf(x.med); return (!q || (md?.name + ' ' + hhName(x.hh) + ' ' + (uOf(x.user)?.name || '')).toLowerCase().includes(q)) && (s.hh === 'all' || x.hh === s.hh) && (s.status === 'all' || x.status === s.status) && (!d || schInEffect(x, d)); });
      a.sort((x, y) => (x.times[0] > y.times[0] ? 1 : -1));
      const p = paginate(a, s.page, s.size); s.page = p.page;
      m.innerHTML = !p.total ? empty('calendar', 'No schedules on this date', 'Try another date or household.', `<button class="btn" data-act="clear" data-list="sch">Clear filters</button>`) : `<div class="tw"><table><thead><tr><th>Medicine</th><th>Household</th><th>Taken by</th><th>Medication times</th><th>Reminder</th><th>Duration</th><th>Status</th><th class="r"></th></tr></thead><tbody>
  ${p.items.map(x => {
        const md = mOf(x.med), u = uOf(x.user); return `<tr><td><a class="who" href="#/medicines/${md.id}">${medImg(md)}<span><b>${esc(md.name)}</b><small>${freqOf(x)}</small></span></a></td><td><a href="#/households/${x.hh}">${esc(hhName(x.hh))}</a></td>
  <td>${u ? `<a class="who" href="#/users/${u.id}">${avatar(u, 'sm')}<b>${esc(u.first)}</b></a>` : '—'}</td><td>${x.times.map(t => `<span class="tm">${t}</span>`).join('')}</td>
  <td>${x.lead ? `${x.lead} min before` : 'At dose time'}  <small>Reminder configured in schedule</small></td><td>${fmtD(x.start)}<small>${x.end ? 'to ' + fmtD(x.end) : 'Ongoing'}</small></td><td>${badge(x.status)}</td>
  <td class="r"><button class="btn sm" data-act="sch-view" data-id="${x.id}">Details</button></td></tr>`;
      }).join('')}</tbody></table></div>${pager('sch', p)}`;
    }
    function pSch() {
      const s = ui.sch, d = s.date ? new Date(s.date + 'T00:00:00') : TODAY, day = SCH.filter(x => x.status !== 'completed' && schInEffect(x, d));
      const due = day.filter(x => x.status === 'active').reduce((n, x) => n + x.times.length, 0);
      return {
        head: pageHead('Medication schedules & reminders', 'Monitor the schedules and reminders members have set up. This page is read-only: it never changes doses or prescribes anything.'),
        body: `<div class="note">${icon('info', 18)}<span>Administrators can see schedules but can't edit times or dosages. Those belong to the people taking the medicine.</span></div>
    <div class="tiles"><div class="tile"><div class="v">${SCH.filter(x => x.status === 'active').length}</div><small>Active schedules</small></div><div class="tile"><div class="v">${due}</div><small>Reminders on ${s.date ? fmtD(d) : 'all dates'}</small></div><div class="tile"><div class="v">${SCH.filter(x => x.status === 'paused').length}</div><small>Paused</small></div><div class="tile"><div class="v">${SCH.filter(x => x.status === 'completed').length}</div><small>Completed</small></div></div>
    <section class="card"><div class="tb"><div class="sbox"><span class="ic-l">${icon('search', 16)}</span><input class="inp" type="search" placeholder="Search medicine, household or member" aria-label="Search schedules" data-f="sch.q" value="${esc(s.q)}"></div>
      <select class="sel" data-f="sch.hh" aria-label="Filter by household">${optsHTML(hhOpts(false), s.hh)}</select>
      <select class="sel" data-f="sch.status" aria-label="Filter by status">${optsHTML([['all', 'All statuses'], ['active', 'Active'], ['paused', 'Paused'], ['completed', 'Completed']], s.status)}</select>
      <input class="inp" style="width:auto" type="date" data-f="sch.date" value="${esc(s.date)}" aria-label="Filter by date"></div><div id="m-sch"></div></section>`,
        after: renderSch
      };
    }
    function schDialog(id) {
      const x = SCH.find(s => s.id === id), md = mOf(x.med), u = uOf(x.user);
      openDialog(`<div class="dlg"><h2>${esc(md.name)} schedule</h2><p class="sub d">${esc(hhName(x.hh))} · read-only</p><dl class="kv" style="grid-template-columns:1fr 1fr">
    <div><dt>Taken by</dt><dd>${u ? esc(u.name) : '—'}</dd></div><div><dt>Status</dt><dd>${badge(x.status)}</dd></div><div><dt>Frequency</dt><dd>${freqOf(x)}</dd></div><div><dt>Reminder</dt><dd>${x.lead ? x.lead + ' min before' : 'At dose time'}</dd></div>
    <div><dt>Started</dt><dd>${fmtD(x.start)}</dd></div><div><dt>Ends</dt><dd>${x.end ? fmtD(x.end) : 'Ongoing'}</dd></div><div style="grid-column:1/-1"><dt>Medication times</dt><dd>${x.times.map(t => `<span class="tm">${t}</span>`).join('')}</dd></div></dl></div>
    <div class="dlg-f"><button class="btn primary" onclick="this.closest('dialog').close()">Close</button></div>`);
    }

    /* ---------- alerts ---------- */
    function renderAlerts() {
      const s = ui.alerts, q = s.q.trim().toLowerCase(), m = $('#m-alerts');
      if (!ALERTS.length) { m.innerHTML = empty('bell', 'No alerts', 'Alerts show up when medicines expire, run low or run out.'); return; }
      let a = ALERTS.filter(x => (s.type === 'all' || x.type === s.type) && (s.status === 'all' || x.status === s.status) && (!q || (x.msg + ' ' + hhName(x.hh)).toLowerCase().includes(q)));
      a = sortBy(a, s.sort, { date: (x, y) => x.date - y.date, type: (x, y) => x.type.localeCompare(y.type), hh: (x, y) => hhName(x.hh).localeCompare(hhName(y.hh)), status: (x, y) => x.status.localeCompare(y.status) });
      const p = paginate(a, s.page, s.size); s.page = p.page;
      m.innerHTML = !p.total ? noResults('alerts') : `<div class="tw"><table><thead><tr>${sortHead('alerts', 'type', 'Alert type')}<th>Related medicine</th>${sortHead('alerts', 'hh', 'Household')}${sortHead('alerts', 'date', 'Alert date')}${sortHead('alerts', 'status', 'Status')}<th class="r">Actions</th></tr></thead><tbody>
  ${p.items.map(x => {
        const md = mOf(x.med); return `<tr><td>${alertBadge(x.type)}</td><td>${md ? `<a class="who" href="#/medicines/${md.id}">${medImg(md)}<span><b>${esc(md.name)}</b><small style="white-space:normal;max-width:280px">${esc(x.msg)}</small></span></a>` : esc(x.msg)}</td><td><a href="#/households/${x.hh}">${esc(hhName(x.hh))}</a></td><td>${fmtD(x.date)}<small>${fmtT(x.date)}</small></td><td>${badge(x.status)}</td>
  <td class="r"><div class="acts">${x.status === 'open' ? `<button class="ib" data-act="alert-set" data-id="${x.id}" data-v="resolved" title="Mark as resolved" aria-label="Mark as resolved">${icon('checkc', 17)}</button><button class="ib" data-act="alert-set" data-id="${x.id}" data-v="dismissed" title="Dismiss" aria-label="Dismiss alert">${icon('x', 17)}</button>` : ['resolved', 'dismissed'].includes(x.status) ? `<button class="ib" data-act="alert-set" data-id="${x.id}" data-v="open" title="Reopen" aria-label="Reopen alert">${icon('refresh', 16)}</button>` : ''}</div></td></tr>`;
      }).join('')}</tbody></table></div>${pager('alerts', p)}`;
    }
    function pAlerts() {
      const s = ui.alerts, n = t => ALERTS.filter(a => t === 'all' || a.type === t).length;
      return {
        head: pageHead('Alerts & notifications', 'Persistent expiry, stock and schedule alerts recorded for each household.', `<button class="btn" data-act="resolve-all">${icon('checkc', 16)}Resolve all open</button>`),
        body: `<details class="card" style="margin-bottom:18px"><summary>${icon('settings', 18)}Alert rules<span style="margin-left:auto" class="chev">${icon('chevD', 18)}</span></summary><div class="card-b" style="padding-top:0"><div class="row3">
      <div class="fld"><label for="r1">Low quantity threshold</label><input id="r1" class="inp" type="number" value="${LOW}" min="1"><span class="hint">Alert when this many units or fewer are left</span></div>
      <div class="fld"><label for="r2">Expiring soon window (days)</label><input id="r2" class="inp" type="number" value="${SOON_DAYS}" min="1"><span class="hint">Alert this many days before expiry</span></div>
      <div class="fld"><label for="r3">Default reminder lead (minutes)</label><input id="r3" class="inp" type="number" value="${REMINDER_LEAD}" min="0"><span class="hint">Used when a schedule doesn't set one</span></div></div>${serverFunctionsReady ? '' : '<p class="hint" style="margin:12px 0">Rules can be saved, but existing alerts will not be recalculated until Cloud Functions are deployed.</p>'}<button class="btn primary" data-act="save-alert-rules">Save rules</button></div></details>
    <section class="card"><div class="tb"><div class="chips">${[['all', 'All'], ['expired', 'Expired'], ['low', 'Low quantity'], ['ended', 'Ended'], ['soon', 'Expiring soon'], ['reminder', 'Reminders']].map(([k, l]) => `<button class="chip" data-act="setf" data-f="alerts.type" data-v="${k}" aria-pressed="${s.type === k}">${l}<span class="n">${n(k)}</span></button>`).join('')}</div></div>
      <div class="tb"><div class="sbox"><span class="ic-l">${icon('search', 16)}</span><input class="inp" type="search" placeholder="Search alerts or households" aria-label="Search alerts" data-f="alerts.q" value="${esc(s.q)}"></div>
      <select class="sel" data-f="alerts.status" aria-label="Filter by status">${optsHTML([['all', 'All statuses'], ['open', 'Open'], ['resolved', 'Resolved'], ['dismissed', 'Dismissed'], ['delivered', 'Delivered'], ['scheduled', 'Scheduled']], s.status)}</select></div><div id="m-alerts"></div></section>`,
        after: renderAlerts
      };
    }

    /* ---------- statistics ---------- */
    function pStats() {
      const r = ui.stats.range, B = buckets(r), L = B.map(b => b.l), sc = statusColors();
      const sum = a => a.reduce((x, y) => x + y, 0);
      const regs = B.map(b => cnt(USERS, 'reg', b)), hhs = B.map(b => cnt(HH, 'created', b)), added = B.map(b => cnt(MEDS, 'added', b));
      const c = counts(), ranges = [['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 3 months'], ['365', 'Last year']];
      const kpi = [['New users', sum(regs), 'users', 'ci-mint'], ['New households', sum(hhs), 'home', 'ci-mint'], ['Medicines added', sum(added), 'pill', 'ci-mint'], ['Open alerts', openAlerts(), 'bell', 'ci-err']];
      const cc = (cls, t, s, id, h = '') => `<section class="card ${cls}"><div class="card-h"><div><h2>${t}</h2><p class="sub">${s}</p></div></div><div class="card-b"><div class="chart ${h}"><canvas id="${id}" role="img" aria-label="${t} chart"></canvas></div></div></section>`;
      return {
        head: pageHead('Statistics & analytics', 'Trends in sign-ups, households, medicines and alerts. Pick a period to compare.', `<div class="seg" role="group" aria-label="Date range">${ranges.map(([k, l]) => `<button data-act="range" data-v="${k}" aria-pressed="${r === k}">${l}</button>`).join('')}</div>`),
        body: `<div class="kpis">${kpi.map(([l, v, ic, ci]) => `<div class="stat"><div class="r"><span class="l">${l}</span><span class="cic ${ci}">${icon(ic, 19)}</span></div><div class="v">${v}</div></div>`).join('')}</div>
    <div class="g">${cc('c6 keep', 'User registrations', 'New accounts in this period', 'st-users')}${cc('c6 keep', 'Household creation', 'New households in this period', 'st-hh')}
    ${cc('c6 keep', 'Medicine inventory', 'Medicines added, grouped by their status today', 'st-inv')}${cc('c6 keep', 'Valid vs. expired vs. ended', `All ${c.m} medicines right now`, 'st-status')}
    ${cc('c6 keep', 'Medicine additions', 'Medicines added during this period', 'st-scan')}
    ${cc('c12', 'Application growth', 'Cumulative users, households and medicines', 'st-grow', 'tall')}</div>`,
        after() {
          const noLeg = { legend: { display: false } };
          chart('st-users', { type: 'line', data: { labels: L, datasets: [lineDs('New users', regs, cssv('--c2'), true)] }, options: { plugins: noLeg, scales: baseScales() } });
          chart('st-hh', { type: 'bar', data: { labels: L, datasets: [barDs('New households', hhs, cssv('--c1'))] }, options: { plugins: noLeg, scales: baseScales() } });
          chart('st-inv', { type: 'bar', data: { labels: L, datasets: ['valid', 'expired', 'ended'].map(s => barDs(cap(s), B.map(b => MEDS.filter(m => m.added >= b.s && m.added < b.e && statusOf(m) === s).length), sc[s], { borderRadius: 0 })) }, options: { plugins: { legend: legendOpts }, scales: baseScales({ x: { stacked: true }, y: { stacked: true } }) } });
          chart('st-status', { type: 'doughnut', data: { labels: ['Valid', 'Expired', 'Ended'], datasets: [{ data: [c.valid, c.expired, c.ended], backgroundColor: [sc.valid, sc.expired, sc.ended], borderColor: cssv('--surface'), borderWidth: 3 }] }, options: { cutout: '68%', interaction: { mode: 'nearest' }, plugins: { legend: legendOpts } } });
          chart('st-scan', { type: 'line', data: { labels: L, datasets: [lineDs('Medicines added', added, cssv('--c2'), true)] }, options: { plugins: { legend: { display: false } }, scales: baseScales() } });
          chart('st-grow', { type: 'line', data: { labels: L, datasets: [lineDs('Users', B.map(b => USERS.filter(u => u.reg < b.e).length), cssv('--c1')), lineDs('Households', B.map(b => HH.filter(h => h.created < b.e).length), cssv('--warn') || '#F2B84B'), lineDs('Medicines', B.map(b => MEDS.filter(m => m.added < b.e).length), cssv('--c2'))] }, options: { plugins: { legend: legendOpts }, scales: baseScales() } });
        }
      };
    }

    /* ---------- settings ---------- */
    function pSettings() {
      const tg = (id, t, d, on) => `<div class="srow"><div><b>${t}</b><small>${d}</small></div><label class="tg"><input type="checkbox" role="switch" data-pref="${id}" aria-label="${t}" ${on ? 'checked' : ''}><span></span></label></div>`;
      const seg = (act, items, cur) => `<div class="seg" role="group">${items.map(([k, l]) => `<button data-act="${act}" data-v="${k}" aria-pressed="${cur === k}">${l}</button>`).join('')}</div>`;
      const pv = [['normal', 'Normal'], ['loading', 'Loading'], ['empty', 'Empty'], ['error', 'Error']];
      const preferences = ADMIN.preferences || {};
      return {
        head: pageHead('Settings', 'Manage your admin profile, security and how the dashboard looks.'),
        body: `<div class="set-w" data-tabs>${tabsHTML([['profile', 'Admin profile'], ['account', 'Account'], ['password', 'Password'], ['notifications', 'Notifications'], ['appearance', 'Appearance']], 'profile')}
    <section class="card" data-panel="profile"><div class="card-b"><div style="display:flex;gap:18px;align-items:center;margin-bottom:22px;flex-wrap:wrap"><span class="avatar lg av0" id="admin-photo-preview">${adminPhotoMarkup()}</span><div><b>Profile photo</b><p class="hint" style="margin-top:6px">Using the photo URL from your user profile.</p></div></div>
      <div class="row2"><div class="fld"><label for="s-n">Full name</label><input id="s-n" class="inp" value="${esc(ADMIN.name)}"></div><div class="fld"><label for="s-r">Role</label><input id="s-r" class="inp" value="${ADMIN.role}" readonly></div></div>
      <div class="row2"><div class="fld"><label for="s-e">Email</label><input id="s-e" class="inp" value="${ADMIN.email}" readonly><span class="hint">Your sign-in email can't be changed here.</span></div><div class="fld"><label for="s-p">Phone</label><input id="s-p" class="inp" value="${ADMIN.phone}"></div></div>
      <button class="btn primary" data-act="save-profile">Save profile</button></div></section>
    <section class="card" data-panel="account" hidden><div class="card-b">
      <div class="note">${icon('info', 18)}<span>Dashboard dates use this browser's time zone; automated dose reminders use Africa/Cairo time. Two-step verification is managed in Firebase Authentication; enable MFA for administrator accounts in the Firebase console.</span></div>
      <h3 style="margin:22px 0 4px;font-size:15px">Active session</h3><div class="srow"><div><b>This browser</b><small>Signed in as ${esc(ADMIN.email)}</small></div><button class="btn sm danger" data-act="logout">Sign out</button></div></div></section>
    <section class="card" data-panel="password" hidden><div class="card-b"><form data-form="password" novalidate>
      <div class="fld"><label for="pw0">Current password</label><input id="pw0" class="inp" type="password" autocomplete="current-password"><span class="err" data-err="pw0" role="alert"></span></div>
      <div class="fld"><label for="pw1">New password</label><input id="pw1" class="inp" type="password" autocomplete="new-password" data-pw><div class="meter" id="meter" data-l="0"><i></i><i></i><i></i><i></i></div><span class="hint" id="pw-hint">Use at least 8 characters with a mix of letters and numbers.</span><span class="err" data-err="pw1" role="alert"></span></div>
      <div class="fld"><label for="pw2">Confirm new password</label><input id="pw2" class="inp" type="password" autocomplete="new-password"><span class="err" data-err="pw2" role="alert"></span></div>
      <button class="btn primary">Update password</button></form></div></section>
    <section class="card" data-panel="notifications" hidden><div class="card-b">${tg('newUserRegistrations', 'New user registrations', 'Store this notification preference for the admin account', preferences.newUserRegistrations !== false)}${tg('accountChanges', 'Account suspensions and deletions', 'Store this notification preference for the admin account', preferences.accountChanges !== false)}${tg('expiredMedicineSpikes', 'Expired medicine alerts', 'Store this notification preference for the admin account', preferences.expiredMedicineSpikes !== false)}${tg('browserNotifications', 'Browser notifications', 'Allow this browser to display dashboard notifications', preferences.browserNotifications === true)}<p class="hint" style="margin-top:14px">Preferences are saved in Firestore. Email delivery requires a configured email provider.</p><div style="margin-top:16px"><button class="btn primary" data-act="save-notifications">Save preferences</button></div></div></section>
    <section data-panel="appearance" hidden><div class="card"><div class="card-b"><div class="srow"><div><b>Theme</b><small>Light is the default</small></div>${seg('theme', [['light', 'Light'], ['dark', 'Dark'], ['system', 'System']], ui.theme)}</div>
      <div class="srow"><div><b>Table density</b><small>Compact fits more rows on screen</small></div>${seg('density', [['comfortable', 'Comfortable'], ['compact', 'Compact']], ui.density)}</div></div></div>
      <div class="card" style="margin-top:18px"><div class="card-h"><div><h2>Preview page states</h2><p class="sub">See how every page looks while loading, empty or failing</p></div></div><div class="card-b">${seg('preview', pv, ui.preview)}</div></div></section>
    <div class="danger-zone" style="margin-top:24px"><div><b>Sign out</b><small style="display:block">You'll need to sign in again to use the dashboard.</small></div><button class="btn danger" data-act="logout">${icon('logout', 16)}Sign out</button></div></div>`,
        after() {
          const pw = $('[data-pw]');
          pw.addEventListener('input', () => {
            const v = pw.value; let l = 0;
            if (v.length >= 8) l++; if (/[a-z]/.test(v) && /[A-Z]/.test(v)) l++; if (/\d/.test(v)) l++; if (/[^A-Za-z0-9]/.test(v)) l++;
            $('#meter').dataset.l = v ? Math.max(1, l) : 0;
            $('#pw-hint').textContent = !v ? 'Use at least 8 characters with a mix of letters and numbers.' : l <= 1 ? 'Weak. Add more characters and numbers.' : l === 2 ? 'Fair. Add a symbol or capital letter.' : 'Strong password.';
          });
        }
      };
    }

    /* ---------- login ---------- */
    function loginHTML() {
      const pockets = Array.from({ length: 60 }, (_, i) => `<i class="pk ${i % 11 === 5 ? 'x' : i % 7 === 3 ? 'e' : 'v'}"></i>`).join('');
      const m = ui.loginMode;
      const form = m === 'signin' ? `<h1>Welcome back</h1><p class="sub">Sign in to manage Medicine Cabinet.</p>
    <div class="note bad" id="lg-err" role="alert" hidden></div>
    <form data-form="login" novalidate>
      <div class="fld"><label for="l-e">Email</label><input id="l-e" class="inp" type="email" autocomplete="username" placeholder="you@medicinecabinet.app"><span class="err" data-err="email" role="alert"></span></div>
      <div class="fld"><label for="l-p">Password</label><div class="pwrap"><input id="l-p" class="inp" type="password" autocomplete="current-password"><button type="button" class="ib" data-act="pw-toggle" aria-label="Show password" aria-pressed="false">${icon('eye', 18)}</button></div><span class="err" data-err="password" role="alert"></span></div>
      <div class="lg-row"><label class="chk"><input id="remember-me" type="checkbox" checked> Remember me</label><button type="button" class="linkbtn" data-act="login-mode" data-v="forgot">Forgot password?</button></div>
      <button class="btn primary full" id="lg-btn" style="height:46px">Sign in</button></form>
    <div class="lg-foot">${icon('shield', 16)}<span>Only authorized administrators can sign in. Access is checked against admin roles.</span></div>`
        : m === 'forgot' ? `<button class="back" data-act="login-mode" data-v="signin" style="background:none;border:0;padding:0">${icon('arrowLeft', 16)}Back to sign in</button><h1>Reset your password</h1><p class="sub">Enter your admin email and we'll send you a link to set a new password.</p>
    <form data-form="forgot" novalidate><div class="fld"><label for="f-e">Email</label><input id="f-e" class="inp" type="email" placeholder="you@medicinecabinet.app"><span class="err" data-err="email" role="alert"></span></div><button class="btn primary full" style="height:46px">Send reset link</button></form>`
          : `<span class="empty-ic" style="margin-bottom:16px">${icon('mail', 26)}</span><h1>Check your inbox</h1><p class="sub">If that address belongs to an admin, a reset link is on its way. It expires in 30 minutes.</p><button class="btn full" style="height:46px" data-act="login-mode" data-v="signin">Back to sign in</button>`;
      return `<aside class="lg-art"><div class="brand" style="padding:0"><svg width="40" height="40" viewBox="0 0 40 40" aria-hidden="true"><rect width="40" height="40" rx="11" fill="#fff"/><rect x="9" y="7" width="22" height="26" rx="5" fill="#DDF4E8" stroke="#176B4D" stroke-width="2"/><path d="M9 20h22" stroke="#176B4D" stroke-width="2"/><path d="M20 11v5M17.5 13.5h5" stroke="#176B4D" stroke-width="2" stroke-linecap="round"/><circle cx="20" cy="26" r="2.6" fill="#35A875"/></svg><span>Medicine Cabinet<small>Admin dashboard</small></span></div>
    <div><h2>Every family's medicine cabinet, in one place.</h2><p>See who's signed up, what's in each household, and which medicines need attention.</p></div><div class="pack" aria-hidden="true">${pockets}</div></aside>
    <main class="lg-main"><div class="lg-card">${form}</div></main>`;
    }
    /* =========================================================
       Router · actions · events · boot
       ========================================================= */
    const ROUTES = [
      [/^#\/dashboard$/, 'dashboard', pDashboard], [/^#\/users$/, 'users', pUsers], [/^#\/users\/([^/]+)$/, 'users', pUser],
      [/^#\/households$/, 'households', pHhs], [/^#\/households\/([^/]+)$/, 'households', pHh],
      [/^#\/medicines$/, 'medicines', pMeds], [/^#\/medicines\/([^/]+)$/, 'medicines', pMed],
      [/^#\/stats$/, 'stats', pStats], [/^#\/settings$/, 'settings', pSettings]
    ];
    const lists = { users: renderUsers, hhs: renderHhs, meds: renderMeds, sch: renderSch, alerts: renderAlerts };
    const removeWhere = (arr, fn) => { for (let i = arr.length - 1; i >= 0; i--) if (fn(arr[i])) arr.splice(i, 1); };

    function parseHash() {
      const [path, qs] = (location.hash || '#/login').split('?'), q = {};
      (qs || '').split('&').filter(Boolean).forEach(p => { const [k, v] = p.split('='); q[k] = decodeURIComponent(v || ''); });
      return { path, q };
    }
    const skeletonBody = () => `<div class="card" style="padding:18px">${'<div class="sk" style="height:48px;margin-bottom:12px"></div>'.repeat(7)}</div>`;
    let tok = 0;
    function renderPage(first = true) {
      const { path, q } = parseHash();
      let hit = null;
      for (const [re, key, fn] of ROUTES) { const m = path.match(re); if (m) { hit = { key, fn, args: [m[1] ? decodeURIComponent(m[1]) : undefined, q] }; break; } }
      if (!hit) hit = { key: '', fn: () => notFound('Page', '#/dashboard'), args: [] };
      destroyCharts(); const my = ++tok; setNav(hit.key);
      const run = () => {
        if (my !== tok) return;
        let out = hit.fn(...hit.args);
        if (hit.key !== 'settings' && ui.preview !== 'normal' && out.body) {
          out = { head: out.head, body: ui.preview === 'loading' ? skeletonBody() : ui.preview === 'empty' ? `<div class="card">${empty('inbox', 'Nothing here yet', 'There\'s no data to show on this page. It will appear once people start using the app.')}</div>` : errorBlock() };
        }
        const functionsNotice = serverFunctionsReady ? '' : `<div class="note warn" role="status">${icon('alert', 18)}<span>${esc(serverFunctionsWarning)}</span></div>`;
        $('#page').innerHTML = functionsNotice + (out.head || '') + out.body;
        out.after && out.after(); syncControls(); updateBadges();
      };
      if (first) { $('#page').innerHTML = skeleton(); window.scrollTo(0, 0); setTimeout(run, 380); } else run();
    }
    function setNav(key) {
      $$('#nav a').forEach(a => a.dataset.nav === key ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current'));
      const n = NAV.find(x => x[0] === key); document.title = `${n ? n[1] : 'Admin'} · Medicine Cabinet`;
      closeNav();
    }
    const openNav = () => { $('#side').classList.add('open'); $('#scrim').classList.add('show'); };
    const closeNav = () => { $('#side').classList.remove('open'); $('#scrim').classList.remove('show'); };
    function updateBadges() {
      const n = openAlerts(), c = $('#nav-cnt'), d = $('#bell-dot');
      if (c) { c.textContent = n; c.hidden = !n; }
      if (d) { d.textContent = n > 9 ? '9+' : n; d.hidden = !n; }
    }
    function updatePvBar() {
      const el = $('#pvbar');
      if (ui.preview === 'normal') { el.hidden = true; return; }
      el.hidden = false; el.innerHTML = `<span>Previewing ${ui.preview} state</span><button data-act="preview" data-v="normal">Exit</button>`;
    }
    function applyTheme() {
      const theme = ui.theme === 'system'
        ? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light')
        : ui.theme;
      document.documentElement.dataset.theme = theme;
      document.body.classList.toggle('compact', ui.density === 'compact');
    }
    function syncControls() {
      $$('[data-act="setf"]').forEach(b => { const [l, k] = b.dataset.f.split('.'); b.setAttribute('aria-pressed', String(ui[l][k] === b.dataset.v)); });
      $$('select[data-f]').forEach(el => { const [l, k] = el.dataset.f.split('.'); if (ui[l] && ui[l][k] != null) el.value = ui[l][k]; });
    }
    function setF(path, val) {
      const [l, k] = path.split('.');
      ui[l][k] = k === 'size' ? +val : val; ui[l].page = 1;
      if (l === 'sch' && k === 'date') { renderPage(false); return; }
      lists[l](); syncControls();
    }

    /* ---------- login / shell ---------- */
    function replaceDashboardData(data) {
      USERS.splice(0, USERS.length, ...data.users);
      HH.splice(0, HH.length, ...data.households);
      MEDS.splice(0, MEDS.length, ...data.medicines);
      SCH.splice(0, SCH.length, ...data.schedules);
      ALERTS.splice(0, ALERTS.length, ...data.alerts);
      LOW = data.alertSettings.lowQuantityThreshold;
      SOON_DAYS = data.alertSettings.expiringSoonDays;
      REMINDER_LEAD = data.alertSettings.defaultReminderLeadMinutes;
      const defaultLeadInput = $('#r3');
      if (defaultLeadInput) defaultLeadInput.value = REMINDER_LEAD;
    }
    async function reloadDashboardData() {
      replaceDashboardData(await getDashboardData());
    }
    async function refreshDashboard() {
      try {
        await reloadDashboardData();
        renderPage(false);
        toast('Data refreshed');
      } catch (error) {
        toast(firebaseErrorMessage(error), true);
      }
    }
    function renderLogin() {
      $('#login').innerHTML = loginHTML();
      if (authMessage) {
        const box = $('#lg-err');
        if (box) {
          box.textContent = authMessage;
          box.hidden = false;
        }
      }
    }
    function showLogin() { document.body.dataset.view = 'login'; document.title = 'Sign in · Medicine Cabinet'; renderLogin(); }
    function route() {
      if (!authReady) return;
      const h = location.hash || '#/login';
      if (!ui.auth) { if (h !== '#/login') { location.hash = '#/login'; return; } showLogin(); return; }
      if (h === '#/schedules' || h.startsWith('#/schedules?')) { location.hash = '#/dashboard'; return; }
      if (h === '#/alerts' || h.startsWith('#/alerts?')) { location.hash = '#/dashboard'; return; }
      if (h === '#/login' || h === '#/' || h === '#') { location.hash = '#/dashboard'; return; }
      document.body.dataset.view = 'app'; renderPage(true);
    }
    function buildShell() {
      $('#nav').innerHTML = NAV.map(([k, l, ic]) => `<a href="#/${k}" data-nav="${k}" title="${l}">${icon(ic, 20)}<span class="lbl">${l}</span>${k === 'alerts' ? '<span class="cnt" id="nav-cnt" hidden></span>' : ''}</a>`).join('') + `<div class="sep"></div><button data-act="logout" title="Logout">${icon('logout', 20)}<span class="lbl">Logout</span></button>`;
      $('.menu-btn').innerHTML = icon('menu', 20);
      $('#gs-ic').innerHTML = icon('search', 17);
      $('#bell').innerHTML = icon('bell', 19) + '<span class="dot" id="bell-dot" hidden></span>';
      $('#prof-av').innerHTML = adminPhotoMarkup();
      $('.prof .tx b').textContent = ADMIN.name;
      $('.prof .tx small').textContent = ADMIN.role;
      $('#dd-prof').innerHTML = `<div class="hd"><div><b>${ADMIN.name}</b><small style="display:block">${ADMIN.email}</small></div></div><a class="it" href="#/settings">${icon('user', 17)}Profile & settings</a><div class="ft"><button class="it" data-act="logout" style="color:var(--err-text)">${icon('logout', 17)}Sign out</button></div>`;
    }
    const closeDD = () => { $$('.dd').forEach(d => d.hidden = true); $$('[data-dd]').forEach(b => b.setAttribute('aria-expanded', 'false')); };
    function notifHTML() {
      const open = ALERTS.filter(a => a.status === 'open').slice(0, 5);
      return `<div class="hd"><b>Notifications</b><span class="bd b-open">${openAlerts()} open</span></div>${open.length ? open.map(a => `<span class="it"><span class="ai ${ALERT_T[a.type][2]}">${icon(ALERT_T[a.type][1], 16)}</span><span style="min-width:0"><b style="display:block;font-weight:600;font-size:13px">${esc(a.msg)}</b><small>${esc(hhName(a.hh))} · ${ago(a.date)}</small></span></span>`).join('') : '<p class="muted" style="padding:18px 12px">You\'re all caught up.</p>'}`;
    }
    function globalSearch(qv) {
      const dd = $('#gs-dd'), q = qv.trim().toLowerCase();
      if (!q) { dd.hidden = true; return; }
      const us = USERS.filter(u => (u.name + ' ' + u.email).toLowerCase().includes(q)).slice(0, 4), hs = HH.filter(h => h.name.toLowerCase().includes(q)).slice(0, 4), ms = MEDS.filter(m => (m.name + ' ' + m.ingredient).toLowerCase().includes(q)).slice(0, 4);
      const grp = (t, a) => a.length ? `<div class="grp">${t}</div>${a.join('')}` : '';
      const html = grp('Users', us.map(u => `<a class="it" href="#/users/${u.id}">${avatar(u, 'sm')}<span><b style="display:block;font-weight:600">${esc(u.name)}</b><small>${esc(u.email)}</small></span></a>`)) +
        grp('Households', hs.map(h => `<a class="it" href="#/households/${h.id}"><span class="mimg t0" style="width:28px;height:28px;border-radius:50%">${icon('home', 14)}</span><span><b style="display:block;font-weight:600">${esc(h.name)}</b><small>${membersOf(h.id).length} members</small></span></a>`)) +
        grp('Medicines', ms.map(m => `<a class="it" href="#/medicines/${m.id}"><span class="mimg ${m.tint}" style="width:28px;height:28px;border-radius:50%">${icon('pill', 14)}</span><span><b style="display:block;font-weight:600">${esc(m.name)}</b><small>${esc(hhName(m.hh))}</small></span></a>`));
      dd.innerHTML = html || `<p class="muted" style="padding:18px 12px">No results for "${esc(qv.trim())}".</p>`; dd.hidden = false;
    }

    /* ---------- data actions ---------- */
    const onDetail = base => new RegExp('^#/' + base + '/[^/?]+').test(location.hash);
    function afterChange(msg, goto) { toast(msg); updateBadges(); if (goto) location.hash = goto; else renderPage(false); }
    async function afterRemoteChange(msg, goto) {
      await reloadDashboardData();
      afterChange(msg, goto);
    }

    function editUser(id) {
      const u = uOf(id);
      formDlg({
        title: 'Edit user', desc: 'Update the details shown on this person\'s profile.', fields: [
          { name: 'name', label: 'Full name', value: u.name, required: true },
          { name: 'email', label: 'Email', value: u.email, readonly: true, hint: 'Email is managed by Firebase Authentication and can\'t be changed here.' },
          { name: 'phone', label: 'Phone', value: u.phone },
          { name: 'hh', label: 'Household', type: 'select', value: u.hh || '', options: [['', 'No household'], ...HH.map(h => [h.id, h.name])] }
        ], async onSubmit(v) {
          await updateUserRecord(u, { name: v.name, phone: v.phone, householdId: v.hh });
          await afterRemoteChange('User updated');
        }
      });
    }
    async function toggleUser(id) {
      const u = uOf(id);
      if (u.status === 'active') {
        const ok = await confirmDlg({ title: `Suspend ${esc(u.name)}?`, body: 'They won\'t be able to sign in until you activate the account again. Their household and medicines stay as they are.', confirm: 'Suspend account', ic: 'ban' });
        if (!ok) return;
        const result = await setUserStatus(id, true);
        u.status = result.status;
        afterChange('Account suspended');
      } else {
        const result = await setUserStatus(id, false);
        u.status = result.status;
        afterChange('Account activated');
      }
    }
    async function delUser(id) {
      const u = uOf(id);
      const ok = await confirmDlg({ title: `Delete ${esc(u.name)}?`, body: 'This permanently removes their account and profile. The household and its medicines stay in place. You can\'t undo this.', confirm: 'Delete user', ic: 'trash' });
      if (!ok) return;
      await deleteUserAccount(id);
      await afterRemoteChange('User and Firebase Authentication account deleted', onDetail('users') ? '#/users' : null);
    }
    function editHh(id) {
      const h = hOf(id), ms = membersOf(id), o = ownerOf(id);
      formDlg({
        title: 'Manage household', desc: 'Rename the household or hand ownership to another member.', fields: [
          { name: 'name', label: 'Household name', value: h.name, required: true },
          ...(ms.length ? [{ name: 'owner', label: 'Owner', type: 'select', value: o ? o.id : '', options: ms.map(m => [m.id, m.name]) }] : [])
        ], async onSubmit(v) {
          await updateHouseholdRecord(h, { name: v.name, ownerId: v.owner || h.ownerId });
          await afterRemoteChange('Household updated');
        }
      });
    }
    async function delHh(id) {
      const h = hOf(id), n = membersOf(id).length, k = medsOf(id).length;
      const ok = await confirmDlg({ title: `Delete ${esc(h.name)}?`, body: `This permanently removes the household, its ${k} medicines, members, schedules, alerts, and all linked user records. You can't undo this.`, confirm: 'Delete household', ic: 'trash' });
      if (!ok) return;
      await deleteHouseholdRecord(id);
      await afterRemoteChange('Household and its records deleted', onDetail('households') ? '#/households' : null);
    }
    function editMed(id) {
      const m = mOf(id);
      formDlg({
        title: `Edit ${esc(m.name)}`, desc: 'Update the medicine details stored in this household inventory.', fields: [
          { name: 'name', label: 'Medicine name', value: m.name, required: true },
          { name: 'category', label: 'Category', value: m.category || '' },
          { name: 'type', label: 'Type', value: m.form, required: true },
          { name: 'qty', label: `Quantity (${m.unit})`, type: 'number', min: 0, value: m.qty, required: true, validate: x => /^\d+$/.test(x) ? '' : 'Enter a whole number, 0 or more.' },
          { name: 'exp', label: 'Expiration date', type: 'date', value: iso(m.exp), required: true },
          { name: 'storageLocation', label: 'Storage location', value: m.storageLocation || '' },
          { name: 'notes', label: 'Description', type: 'textarea', value: m.description || '' }
        ], async onSubmit(v) {
          await updateMedicineRecord(m, {
            name: v.name,
            category: v.category,
            type: v.type,
            storageLocation: v.storageLocation,
            quantity: v.qty,
            expiryDate: new Date(v.exp + 'T00:00:00'),
            description: v.notes
          });
          await afterRemoteChange('Medicine updated');
        }
      });
    }
    async function delMed(id) {
      const m = mOf(id);
      const ok = await confirmDlg({ title: `Remove ${esc(m.name)}?`, body: `The record is deleted from ${esc(hhName(m.hh))}'s inventory, along with its schedules and alerts. You can't undo this.`, confirm: 'Remove record', ic: 'trash' });
      if (!ok) return;
      await deleteMedicineRecord(m);
      await afterRemoteChange('Medicine and related schedules and alerts deleted', onDetail('medicines') ? '#/medicines' : null);
    }
    async function resolveAll() {
      const open = ALERTS.filter(a => a.status === 'open');
      if (!open.length) { toast('No open alerts'); return; }
      const ok = await confirmDlg({ title: 'Resolve all open alerts?', body: `${open.length} open alerts will be marked as resolved. You can reopen any of them later.`, confirm: 'Resolve all', tone: 'warn', ic: 'checkc' });
      if (!ok) return;
      await resolveOpenAlerts(open);
      await afterRemoteChange(`${open.length} alerts resolved`);
    }
    async function setAlertStatus(id, status) {
      const alert = ALERTS.find(item => item.id === id);
      if (!alert) throw new Error("Alert no longer exists.");
      await updateAlertStatus(alert, status);
      alert.status = status;
      afterChange(status === 'resolved' ? 'Alert resolved' : status === 'dismissed' ? 'Alert dismissed' : 'Alert reopened');
    }
    async function saveProfile() {
      const name = $('#s-n').value.trim(), phone = $('#s-p').value.trim();
      if (!name) throw new Error("Enter your name before saving.");
      const user = auth.currentUser;
      if (!user) throw new Error("Your admin session has expired. Sign in again.");
      await updateProfile(user, { displayName: name, photoURL: ADMIN.photoUrl || null });
      await saveAdminProfile(ADMIN.uid, { name, phone, photoUrl: ADMIN.photoUrl });
      Object.assign(ADMIN, { name, phone });
      buildShell();
      renderPage(false);
      toast("Profile saved");
    }
    async function saveNotificationPreferences() {
      const preferences = { ...ADMIN.preferences };
      $$('[data-pref]').forEach(input => { preferences[input.dataset.pref] = input.checked; });
      if (preferences.browserNotifications) {
        if (!('Notification' in window)) throw new Error("This browser does not support desktop notifications.");
        const permission = await Notification.requestPermission();
        if (permission !== "granted") throw new Error("Browser notification permission was not granted.");
      }
      await saveAdminPreferences(ADMIN.uid, preferences);
      ADMIN.preferences = preferences;
      toast("Notification preferences saved");
    }
    function showBrowserNotification(title, message, preference) {
      if (!ADMIN.preferences.browserNotifications
        || !ADMIN.preferences[preference]
        || !('Notification' in window)
        || Notification.permission !== "granted") return;
      new Notification(title, { body: message, tag: `${preference}-${Date.now()}` });
    }
    function watchAdminEvents() {
      if (stopAdminNotifications) stopAdminNotifications();
      stopAdminNotifications = watchAdminChanges({
        onNewUser: user => {
          showBrowserNotification("New user registered", user.name || user.email || user.id, "newUserRegistrations");
        },
        onAccountChange: user => {
          const change = user.type === "removed" ? "A user account was deleted" : `Account status changed: ${user.status || "updated"}`;
          showBrowserNotification("Account update", change, "accountChanges");
        },
        onAlert: alert => {
          if (alert.status !== "open") return;
          const preference = alert.type === "expired" ? "expiredMedicineSpikes" : "browserNotifications";
          showBrowserNotification("Medicine Cabinet alert", alert.msg || "A medicine alert needs attention.", preference);
        },
        onDataChange: () => {
          clearTimeout(liveRefreshTimer);
          liveRefreshTimer = setTimeout(() => {
            runAction(reloadDashboardData().then(() => { if (ui.auth) renderPage(false); }));
          }, 300);
        },
        onError: error => toast(firebaseErrorMessage(error), true)
      });
    }
    async function saveAlertRules() {
      const settings = {
        lowQuantityThreshold: $('#r1').value,
        expiringSoonDays: $('#r2').value,
        defaultReminderLeadMinutes: $('#r3').value
      };
      if (!/^\d+$/.test(settings.lowQuantityThreshold) || Number(settings.lowQuantityThreshold) < 1
        || !/^\d+$/.test(settings.expiringSoonDays) || Number(settings.expiringSoonDays) < 1
        || !/^\d+$/.test(settings.defaultReminderLeadMinutes)) {
        throw new Error("Thresholds must be positive whole numbers; reminder lead may be zero.");
      }
      await saveAlertSettings(settings);
      LOW = Number(settings.lowQuantityThreshold);
      SOON_DAYS = Number(settings.expiringSoonDays);
      REMINDER_LEAD = Number(settings.defaultReminderLeadMinutes);
      if (serverFunctionsReady) await rebuildMedicineAlerts();
      await reloadDashboardData();
      renderPage(false);
      toast(serverFunctionsReady ? "Alert rules saved" : "Alert rules saved; existing alerts were not recalculated", !serverFunctionsReady);
    }
    function runAction(action) {
      action.catch(error => toast(firebaseErrorMessage(error), true));
    }
    function exportCurrentData() {
      const path = parseHash().path;
      const exports = {
        "#/dashboard": {
          filename: "medicine-cabinet-report.csv",
          columns: [["Record type", item => item.kind], ["ID", item => item.id], ["Name", item => item.name], ["Email", item => item.email || ""], ["Household", item => item.household || ""], ["Status", item => item.status || ""], ["Date", item => item.date.toISOString()]],
          rows: [
            ...USERS.map(user => ({ kind: "user", id: user.id, name: user.name, email: user.email, household: hhName(user.hh), status: user.status, date: user.reg })),
            ...HH.map(household => ({ kind: "household", id: household.id, name: household.name, household: household.name, status: "", date: household.created })),
            ...MEDS.map(medicine => ({ kind: "medicine", id: medicine.id, name: medicine.name, household: hhName(medicine.hh), status: statusOf(medicine), date: medicine.added }))
          ]
        },
        "#/users": {
          filename: "users.csv",
          columns: [["Name", user => user.name], ["Email", user => user.email], ["Phone", user => user.phone], ["Household", user => hhName(user.hh)], ["Status", user => user.status], ["Created", user => user.reg.toISOString()]],
          rows: USERS
        },
        "#/households": {
          filename: "households.csv",
          columns: [["Name", item => item.name], ["ID", item => item.id], ["Owner", item => ownerOf(item.id)?.name || ""], ["Created", item => item.created.toISOString()]],
          rows: HH
        },
        "#/medicines": {
          filename: "medicines.csv",
          columns: [["Name", item => item.name], ["Category", item => item.category || ""], ["Type", item => item.form], ["Household", item => hhName(item.hh)], ["Quantity", item => item.qty], ["Expiry", item => item.exp.toISOString()], ["Description", item => item.description || ""]],
          rows: MEDS
        }
      };
      const report = exports[path];
      if (!report) throw new Error("CSV export is available from the users, households, or medicines page.");
      const quote = value => `"${String(value ?? "").replace(/"/g, '""')}"`;
      const csv = [report.columns.map(([label]) => quote(label)).join(","),
        ...report.rows.map(row => report.columns.map(([, value]) => quote(value(row))).join(","))].join("\r\n");
      const url = URL.createObjectURL(new Blob(["\uFEFF" + csv], { type: "text/csv;charset=utf-8" }));
      const link = document.createElement("a");
      link.href = url;
      link.download = report.filename;
      link.click();
      URL.revokeObjectURL(url);
      toast("CSV exported");
    }
    const CLEAR = { users: { q: '', status: 'all', hh: 'all' }, hhs: { q: '' }, meds: { q: '', status: 'all', hh: 'all' }, sch: { q: '', hh: 'all', status: 'all', date: '' }, alerts: { q: '', type: 'all', status: 'all' } };

    /* ---------- click router ---------- */
    document.addEventListener('click', e => {
      const pre = e.target.closest('[data-pre]');
      if (pre) { const [p, v] = pre.dataset.pre.split('='), [l, k] = p.split('.'); ui[l][k] = v; ui[l].page = 1; }
      const dd = e.target.closest('[data-dd]');
      if (dd) {
        const el = $('#dd-' + dd.dataset.dd), was = !el.hidden; closeDD();
        if (!was) { if (dd.dataset.dd === 'notif') el.innerHTML = notifHTML(); el.hidden = false; dd.setAttribute('aria-expanded', 'true'); }
        return;
      }
      if (!e.target.closest('.pop,.gs')) closeDD(); else if (e.target.closest('.dd a')) { closeDD(); $('#gs').value = ''; }
      const b = e.target.closest('[data-act]'); if (!b) return;
      const act = b.dataset.act, id = b.dataset.id, v = b.dataset.v;
      switch (act) {
        case 'open-nav': openNav(); break;
        case 'close-nav': closeNav(); break;
        case 'sort': { const l = b.dataset.list, k = b.dataset.k, [ck, cd] = ui[l].sort.split(':'); ui[l].sort = ck === k ? `${k}:${cd === 'asc' ? 'desc' : 'asc'}` : `${k}:${['reg', 'created', 'date', 'added'].includes(k) ? 'desc' : 'asc'}`; ui[l].page = 1; lists[l](); syncControls(); break; }
        case 'page': ui[b.dataset.list].page = +b.dataset.p; lists[b.dataset.list](); break;
        case 'setf': setF(b.dataset.f, v); break;
        case 'clear': Object.assign(ui[b.dataset.list], CLEAR[b.dataset.list], { page: 1 }); renderPage(false); break;
        case 'export': runAction(Promise.resolve().then(exportCurrentData)); break;
        case 'refresh': refreshDashboard(); break;
        case 'retry': ui.preview = 'normal'; updatePvBar(); renderPage(true); break;
        case 'edit-user': editUser(id); break;
        case 'toggle-user': runAction(toggleUser(id)); break;
        case 'del-user': runAction(delUser(id)); break;
        case 'edit-hh': editHh(id); break;
        case 'del-hh': runAction(delHh(id)); break;
        case 'edit-med': editMed(id); break;
        case 'del-med': runAction(delMed(id)); break;
        case 'sch-view': schDialog(id); break;
        case 'resolve-all': runAction(resolveAll()); break;
        case 'alert-set': runAction(setAlertStatus(id, v)); break;
        case 'tab': { const w = b.closest('[data-tabs]'); $$('[role="tab"]', w).forEach(t => t.setAttribute('aria-selected', String(t === b))); $$('[data-panel]', w).forEach(p => p.hidden = p.dataset.panel !== v); break; }
        case 'rowfilter': { const w = b.closest('[data-rf]'), t = $(w.dataset.rf); $$('.chip', w).forEach(c => c.classList.toggle('on', c === b)); let n = 0; $$('tbody tr[data-s]', t).forEach(r => { const ok = v === 'all' || r.dataset.s === v; r.hidden = !ok; if (ok) n++; }); $('.rf-empty', t).hidden = n > 0; break; }
        case 'range': ui.stats.range = v; renderPage(false); break;
        case 'theme': ui.theme = v; localStorage.setItem('medicine-admin-theme', v); applyTheme(); renderPage(false); break;
        case 'density': ui.density = v; localStorage.setItem('medicine-admin-density', v); applyTheme(); renderPage(false); break;
        case 'preview': ui.preview = v; updatePvBar(); renderPage(false); toast(v === 'normal' ? 'Showing live data again' : `Previewing the ${v} state on every page`); break;
        case 'logout': ui.loginMode = 'signin'; closeDD(); runAction(signOut(auth)); break;
        case 'pw-toggle': { const i = $('#l-p'), show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.innerHTML = icon(show ? 'eyeOff' : 'eye', 18); b.setAttribute('aria-pressed', String(show)); b.setAttribute('aria-label', show ? 'Hide password' : 'Show password'); break; }
        case 'login-mode': authMessage = ''; ui.loginMode = v; renderLogin(); break;
        case 'save-profile': runAction(saveProfile()); break;
        case 'save-notifications': runAction(saveNotificationPreferences()); break;
        case 'save-alert-rules': runAction(saveAlertRules()); break;
        case 'copy': (navigator.clipboard ? navigator.clipboard.writeText(v) : Promise.reject()).then(() => toast('ID copied'), () => toast('Couldn\'t copy. Select the ID and copy it manually.', true)); break;
      }
    });
    document.addEventListener('input', e => {
      const el = e.target;
      if (el.dataset && el.dataset.f && el.tagName !== 'SELECT' && el.type !== 'date') setF(el.dataset.f, el.value);
      if (el.id === 'gs') globalSearch(el.value);
    });
    document.addEventListener('change', e => {
      const el = e.target;
      if (el.dataset && el.dataset.f && (el.tagName === 'SELECT' || el.type === 'date')) setF(el.dataset.f, el.value);
    });
    document.addEventListener('mouseover', e => { const p = $('#pack'); if (p) p.dataset.f = (e.target.closest('[data-pack]') || {}).dataset?.pack || ''; });
    document.addEventListener('focusin', e => { const p = $('#pack'); if (p) p.dataset.f = (e.target.closest('[data-pack]') || {}).dataset?.pack || ''; });
    document.addEventListener('keydown', e => {
      if (e.key === 'Escape') { closeDD(); closeNav(); }
      if (e.key === '/' && !/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) && ui.auth) { e.preventDefault(); $('#gs').focus(); }
    });

    /* ---------- forms ---------- */
    const setErr = (root, name, msg) => { const el = $(`[data-err="${name}"]`, root); if (el) el.textContent = msg; const i = el && el.parentNode.querySelector('.inp'); if (i) i.setAttribute('aria-invalid', msg ? 'true' : 'false'); };
    document.addEventListener('submit', async e => {
      const f = e.target.closest('[data-form]'); if (!f) return;
      e.preventDefault(); const kind = f.dataset.form;
      if (kind === 'login') {
        const em = $('#l-e').value.trim(), pw = $('#l-p').value;
        const box = $('#lg-err'); box.hidden = true;
        setErr(f, 'email', /^\S+@\S+\.\S+$/.test(em) ? '' : 'Enter a valid email address.'); setErr(f, 'password', pw.length >= 6 ? '' : 'Password must be at least 6 characters.');
        if (!/^\S+@\S+\.\S+$/.test(em) || pw.length < 6) return;
        const btn = $('#lg-btn'); btn.disabled = true; btn.innerHTML = '<span class="spin"></span>Signing in…';
        authMessage = '';
        try {
          await setPersistence(auth, $('#remember-me').checked ? browserLocalPersistence : browserSessionPersistence);
          await withTimeout(
            signInWithEmailAndPassword(auth, em, pw),
            20000,
            "Firebase Authentication did not respond. Check your internet connection and try again."
          );
        } catch (error) {
          authMessage = firebaseErrorMessage(error);
          box.textContent = authMessage;
          box.hidden = false;
          btn.disabled = false;
          btn.textContent = 'Sign in';
        }
      }
      if (kind === 'forgot') {
        const em = $('#f-e').value.trim();
        if (!/^\S+@\S+\.\S+$/.test(em)) { setErr(f, 'email', 'Enter a valid email address.'); return; }
        try {
          await sendPasswordResetEmail(auth, em);
          authMessage = '';
          ui.loginMode = 'sent';
          renderLogin();
        } catch (error) {
          setErr(f, 'email', firebaseErrorMessage(error));
        }
      }
      if (kind === 'password') {
        const a = $('#pw0').value, b = $('#pw1').value, c = $('#pw2').value; let ok = true;
        const chk = (n, bad, m) => { setErr(f, n, bad ? m : ''); if (bad) ok = false; };
        chk('pw0', !a, 'Enter your current password.'); chk('pw1', b.length < 8, 'Use at least 8 characters.'); if (b.length >= 8) chk('pw1', b === a, 'Choose a password you haven\'t used before.'); chk('pw2', c !== b, 'Passwords don\'t match.');
        if (ok) {
          try {
            await updateAuthenticatedPassword(a, b);
            toast('Password updated');
            f.reset();
            $('#meter').dataset.l = 0;
          } catch (error) {
            const message = firebaseErrorMessage(error);
            setErr(f, error.code === 'auth/wrong-password' || error.code === 'auth/invalid-credential' ? 'pw0' : 'pw1', message);
          }
        }
      }
    });

    /* ---------- boot ---------- */
    buildShell(); applyTheme(); updatePvBar();
    window.addEventListener('hashchange', route);
    if (!location.hash) location.hash = '#/login';
    onAuthStateChanged(auth, async user => {
      const generation = ++authGeneration;
      if (!user) {
        clearTimeout(liveRefreshTimer);
        if (stopAdminNotifications) stopAdminNotifications();
        stopAdminNotifications = null;
        ui.auth = false;
        authReady = true;
        route();
        return;
      }

      authReady = false;
      try {
        const adminProfile = await withTimeout(
          getAdminProfile(user),
          15000,
          "The admin profile is taking too long to load. Check the Firestore connection and refresh the page."
        );
        if (generation !== authGeneration) return;
        if (!adminProfile) {
          authMessage = 'This account does not have administrator access. Ask a super admin to add an active admins document.';
          await signOut(auth);
          return;
        }

        serverFunctionsReady = true;
        serverFunctionsWarning = '';
        let data = await getDashboardData();
        if (generation !== authGeneration) return;
        const needsAlertInitialization = !data.alertSettings.alertsInitialized;
        let functionsResponded = false;
        try {
          await initializeMedicineAlerts();
          functionsResponded = true;
        } catch (error) {
          if (generation !== authGeneration) return;
          serverFunctionsReady = false;
          serverFunctionsWarning = 'Limited mode: account/household deletion and automatic alerts require Cloud Functions on the Firebase paid plan.';
          console.warn('Cloud Functions could not be reached; opening the dashboard in limited mode.', error);
        }
        if (functionsResponded && needsAlertInitialization) {
          if (generation !== authGeneration) return;
          data = await getDashboardData();
        }
        Object.assign(ADMIN, {
          uid: user.uid,
          name: adminProfile.name || user.displayName || user.email || 'Admin',
          email: user.email || adminProfile.email || '',
          role: adminProfile.role === 'superAdmin' ? 'Super admin' : 'Admin',
          phone: adminProfile.phone || '',
          photoUrl: adminProfile.photoUrl || user.photoURL || '',
          preferences: adminProfile.preferences || {}
        });
        replaceDashboardData(data);
        ui.auth = true;
        authMessage = '';
        authReady = true;
        buildShell();
        watchAdminEvents();
        if (!location.hash || location.hash === '#/login') location.hash = '#/dashboard';
        else route();
      } catch (error) {
        if (generation !== authGeneration) return;
        authMessage = `Unable to load your admin profile or Firestore data. ${firebaseErrorMessage(error)}`;
        ui.auth = false;
        authReady = true;
        route();
      }
    });
