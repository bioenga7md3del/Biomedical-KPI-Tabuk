// وحدة مشتركة: تهيئة Firebase + المصادقة + الأدوار
import { initializeApp } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-app.js";
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail }
  from "https://www.gstatic.com/firebasejs/10.8.1/firebase-auth.js";
import { initializeFirestore, doc, getDoc, collection, getDocs, query, where } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js";

export const firebaseConfig = {
  apiKey: "AIzaSyCG3bBrP1SWia50pnH1VS9behJ80M4BA6U",
  authDomain: "tabuk-medical-cmms.firebaseapp.com",
  projectId: "tabuk-medical-cmms",
  storageBucket: "tabuk-medical-cmms.firebasestorage.app",
  messagingSenderId: "756624281363",
  appId: "1:756624281363:web:919e8555b86eddecbb14e6",
  measurementId: "G-YV56L9QR5J"
};

// يجب أن يطابق الإيميل الموجود في firestore.rules
export const ADMIN_EMAIL = "bioenga7md3del@gmail.com";

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
// experimentalForceLongPolling: الكشف التلقائي (auto-detect) لم يكن يحل المشكلة فعليًا هنا،
// فتم إجبار Long-Polling دائماً لتفادي انقطاع قناة الاتصال المتكرر خلف الشبكة/البروكسي
export const db = initializeFirestore(app, { experimentalForceLongPolling: true });

// تنظيف النصوص قبل إدخالها في innerHTML
export function esc(v) {
  return String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}

function currentUser() {
  return new Promise(resolve => {
    const off = onAuthStateChanged(auth, u => { off(); resolve(u); });
  });
}

// يرجع { role: 'admin' | 'manager' | 'viewer', site, sites, email } أو null
export async function getProfile(user) {
  if (!user || !user.email) return null;
  if (user.email.toLowerCase() === ADMIN_EMAIL.toLowerCase()) {
    return { role: "admin", site: null, email: user.email };
  }
  try {
    const snap = await getDoc(doc(db, "users", user.uid));
    if (snap.exists()) {
      const d = snap.data();
      if (d.role === "manager" && d.site) {
        return { role: "manager", site: d.site, email: user.email };
      }
      // حساب التجهيزات: صفحة الأجهزة فقط
      if (d.role === "devices") {
        return { role: "devices", sites: d.sites || [], email: user.email };
      }
      // حساب "مُشاهد" (يدخل بس على صفحة الأوامر المعلقة) - لازم يكون موافَق عليه من الأدمن
      if (d.role === "viewer" && d.status === "approved") {
        return { role: "viewer", sites: d.sites || [], email: user.email };
      }
    }
  } catch (e) { console.error(e); }
  return null;
}

// كل الحسابات المسموح لها تشوف لوحات المؤشرات
export const ALL_ROLES = ["admin", "viewer", "manager"];

// المواقع المسموحة للحساب: null = كل المواقع، أو Set بالمواقع
export function siteScope(profile) {
  if (!profile || profile.role === "admin") return null;
  if (profile.role === "manager") return new Set(profile.site ? [profile.site] : []);
  if (profile.sites === "ALL") return null;
  return new Set(Array.isArray(profile.sites) ? profile.sites : []);
}

// أوامر العمل المفتوحة: حساب الموقع يطلبها موقع موقع (زي بوابة المدير)، لأن قواعد الأمان
// بترفض طلب حساب الموقع لكل الأوامر مرة واحدة. بترجع قائمة مستندات فيها id و data()
export async function getOpenOrders(profile) {
  const scope = siteScope(profile);
  const col = collection(db, "pending_orders");
  if (!scope) return (await getDocs(query(col, where("isCompleted", "==", false)))).docs;
  const snaps = await Promise.all([...scope].map(s => getDocs(query(col, where("site", "==", s), where("isCompleted", "==", false)))));
  return snaps.flatMap(x => x.docs);
}

// شريط أعلى الصفحة يوضح لحساب الموقع إنه بيشوف موقعه بس
export function showScopeBar(profile) {
  // مدير الموقع: رابط "موقعي" في القائمة العلوية للرجوع لبوابته
  const nav = document.querySelector('.topbar .nav');
  if (profile && profile.role === 'manager' && nav && !nav.querySelector('a[href="manager.html"]')) {
    const a = document.createElement('a');
    a.href = 'manager.html';
    a.innerHTML = '<i class="fas fa-hospital-user"></i> موقعي';
    nav.prepend(a);
  }
  const scope = siteScope(profile);
  if (!scope || document.querySelector('.scope-bar')) return;
  const bar = document.createElement('div');
  bar.className = 'scope-bar';
  bar.innerHTML = '<i class="fas fa-hospital"></i> <span>عرض: <b></b></span>';
  bar.querySelector('b').textContent = scope.size ? [...scope].join('، ') + ' فقط' : 'لا توجد مواقع مخصصة لحسابك، تواصل مع الإدارة';
  const top = document.querySelector('.topbar');
  if (top) top.after(bar); else document.body.prepend(bar);
}

// لو الحساب على موقع واحد: قائمة الموقع تعرض اسمه ثابت من غير اختيار
export function lockSiteSelect(sel, profile) {
  const scope = siteScope(profile);
  if (!sel || !scope || scope.size !== 1) return;
  sel.options[0].textContent = [...scope][0];
  sel.value = sel.options[0].value;
  sel.disabled = true;
}

// حارس الصفحات: يسمح فقط بالأدوار المحددة وإلا يحوّل لصفحة الدخول
export async function requireRole(roles) {
  const user = await currentUser();
  const profile = await getProfile(user);
  // حساب التجهيزات في أي صفحة أخرى يرجع لصفحة الأجهزة
  if (profile && profile.role === "devices" && !roles.includes("devices")) {
    location.replace("devices.html");
    return new Promise(() => {});
  }
  if (!profile || !roles.includes(profile.role)) {
    const page = location.pathname.split("/").pop() || "index.html";
    location.replace("index.html?login=1&next=" + encodeURIComponent(page));
    return new Promise(() => {});
  }
  document.documentElement.style.visibility = "visible";
  return { user, profile };
}

export async function login(email, password) {
  const cred = await signInWithEmailAndPassword(auth, email.trim(), password);
  const profile = await getProfile(cred.user);
  if (!profile) {
    // فحص: هل الحساب ده طلب "مُشاهد" لسه معلّق مراجعة الأدمن؟
    let pending = false;
    try {
      const snap = await getDoc(doc(db, "users", cred.user.uid));
      if (snap.exists() && snap.data().role === "viewer" && snap.data().status === "pending") pending = true;
    } catch (e) { /* تجاهل */ }
    await signOut(auth);
    const err = new Error(pending ? "pending-approval" : "no-role");
    err.code = pending ? "app/pending-approval" : "app/no-role";
    throw err;
  }
  return profile;
}

export async function logout() {
  await signOut(auth);
  location.href = "index.html";
}

export function resetPassword(email) {
  return sendPasswordResetEmail(auth, email.trim());
}

export function authErrorMessage(e) {
  switch (e && e.code) {
    case "auth/invalid-credential":
    case "auth/wrong-password":
    case "auth/user-not-found":
    case "auth/invalid-email": return "البريد الإلكتروني أو كلمة المرور غير صحيحة";
    case "auth/too-many-requests": return "محاولات كثيرة، حاول لاحقاً";
    case "auth/network-request-failed": return "تعذر الاتصال بالشبكة";
    case "app/no-role": return "هذا الحساب غير مفعّل في النظام، تواصل مع الإدارة";
    case "app/pending-approval": return "طلبك لسه قيد المراجعة من الإدارة، هتقدر تسجل دخول بعد الموافقة عليه";
    default: return "تعذر تسجيل الدخول";
  }
}
