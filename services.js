// الخدمات = الخدمات المعرّفة في غرف المتابعة (watch_rooms)
// كل خدمة = مجموعة أرقام الكونترول لكل الغرف اللي ليها نفس الخدمة، في كل المواقع
import { db } from "./firebase-init.js";
import { collection, getDocs } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js";

export const normCtrl = s => String(s || '').replace(/\s+/g, '').toUpperCase();

// يرجع Map: اسم الخدمة ← Set أرقام الكونترول. يرجع Map فاضية لو مفيش صلاحية أو مفيش غرف.
export async function loadServices() {
  const map = new Map();
  try {
    const snap = await getDocs(collection(db, 'watch_rooms'));
    snap.forEach(d => {
      const r = d.data() || {};
      const svc = String(r.service || '').trim();
      if (!svc) return;
      if (!map.has(svc)) map.set(svc, new Set());
      (r.controlNos || []).forEach(c => { const k = normCtrl(c); if (k) map.get(svc).add(k); });
    });
  } catch (e) { console.warn('services: تعذر قراءة غرف المتابعة', e); }
  return map;
}

// يملأ قائمة الخدمات، ويخفي الحقل كله لو مفيش خدمات معرّفة
export function fillServiceSelect(sel, map, allValue = '') {
  const names = [...map.keys()].sort((a, b) => a.localeCompare(b, 'ar'));
  const cur = sel.value;
  sel.innerHTML = '<option value="' + allValue + '">كل الخدمات</option>' +
    names.map(n => '<option value="' + escAttr(n) + '">' + escAttr(n) + ' (' + map.get(n).size + ' جهاز)</option>').join('');
  if (names.includes(cur)) sel.value = cur;
  const field = sel.closest('.field, .fg');
  if (field) field.style.display = names.length ? '' : 'none';
}

// فلتر صف حسب الخدمة المختارة (فاضي أو allValue = الكل)
export function inService(map, svc, controlNo) {
  if (!svc || !map.has(svc)) return true;
  return map.get(svc).has(normCtrl(controlNo));
}

function escAttr(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
