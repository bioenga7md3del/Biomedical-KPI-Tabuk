// وحدة مشتركة لتحميل بيانات اللوحات (CM و PPM) من maintenance_data
// - تقرأ النسخة المضغوطة (<prefix>z_*) إن وُجدت، وإلا الأجزاء العادية (<prefix>_*)
// - تحفظ النسخة المضغوطة في localStorage فلا تُعاد قراءتها إلا بعد مزامنة جديدة
// - تعيد المحاولة عند انقطاع الاتصال، وتعرض آخر نسخة محفوظة إن تعذر التحديث
import { db } from "./firebase-init.js";
import { doc, getDoc } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js";

// تنظيف كاش النسخ القديمة (كانت تحفظ البيانات غير مضغوطة وتملأ مساحة المتصفح)
try { ['cmCacheV1', 'cmCacheV2'].forEach(k => localStorage.removeItem(k)); } catch (e) {}

export async function getDocR(ref, tries = 4) {
  for (let i = 0; i < tries; i++) {
    try { return await getDoc(ref); }
    catch (e) {
      if (i === tries - 1) throw e;
      await new Promise(r => setTimeout(r, 1500 * (i + 1)));
    }
  }
}

export function fmtSync(ts) {
  try {
    const d = ts && ts.toDate ? ts.toDate() : (ts ? new Date(ts) : null);
    if (!d || isNaN(d.getTime())) return '';
    return 'آخر مزامنة: ' + d.toLocaleString('ar-EG', { dateStyle: 'medium', timeStyle: 'short' });
  } catch (e) { return ''; }
}

function stampOf(meta) {
  return meta.updatedAt && meta.updatedAt.toMillis ? meta.updatedAt.toMillis() : String(meta.updatedAt || '');
}

function toB64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}
function fromB64(b64) {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
async function gunzipJson(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(stream).text());
}

async function loadPackedBytes(prefix, meta) {
  const parts = meta.packedChunks || 0;
  if (!parts || typeof DecompressionStream === 'undefined') return null;
  const snaps = await Promise.all(Array.from({ length: parts }, (_, i) => getDocR(doc(db, 'maintenance_data', prefix + 'z_' + i))));
  const bufs = snaps.map(s => { const z = s.exists() ? s.data().z : null; return z && z.toUint8Array ? z.toUint8Array() : null; });
  if (bufs.some(b => !b)) return null;
  const all = new Uint8Array(bufs.reduce((n, b) => n + b.length, 0));
  let off = 0; bufs.forEach(b => { all.set(b, off); off += b.length; });
  return all;
}

// يرجع { meta, rows, stale } — meta = null إن لم توجد بيانات أصلاً
export async function loadMaintenanceRows(prefix) {
  const metaSnap = await getDocR(doc(db, 'maintenance_data', prefix + '_meta'));
  if (!metaSnap.exists()) return { meta: null, rows: [], stale: false };
  const meta = metaSnap.data();
  const CACHE_KEY = 'mdz_' + prefix;
  const STAMP = stampOf(meta);
  let cached = null;
  try { cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null'); } catch (e) { cached = null; }
  if (cached && cached.stamp === STAMP && cached.z && typeof DecompressionStream !== 'undefined') {
    try { return { meta, rows: await gunzipJson(fromB64(cached.z)), stale: false }; } catch (e) { cached = null; }
  }
  try {
    let bytes = null;
    try { bytes = await loadPackedBytes(prefix, meta); } catch (e) { console.warn('packed load failed, falling back', e); }
    if (bytes) {
      const rows = await gunzipJson(bytes);
      try { localStorage.setItem(CACHE_KEY, JSON.stringify({ stamp: STAMP, z: toB64(bytes) })); } catch (e) {}
      return { meta, rows, stale: false };
    }
    // لا توجد نسخة مضغوطة (مثلاً بعد رفع ملف إكسل يدوياً): الأجزاء العادية واحداً تلو الآخر
    const rows = [];
    for (let i = 0; i < (meta.totalChunks || 0); i++) {
      const cs = await getDocR(doc(db, 'maintenance_data', prefix + '_' + i));
      if (cs.exists()) (cs.data().rows || []).forEach(o => rows.push(o));
    }
    return { meta, rows, stale: false };
  } catch (e) {
    if (cached && cached.z && typeof DecompressionStream !== 'undefined') {
      console.warn(e);
      return { meta, rows: await gunzipJson(fromB64(cached.z)), stale: true };
    }
    throw e;
  }
}
