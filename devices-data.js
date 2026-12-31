// بيانات صفحة الأجهزة: قراءة ملف التصنيف (إكسل)، ورفعه من لوحة الأدمن، وتحميله في صفحة الأجهزة
//
// التخزين في Firestore (مجموعة devices)، والقراءة بتسجيل دخول فقط:
//   _meta          { kind:'meta', stamp, updatedAt, fileName, total, ref, sites:[{ site, count, ids }] }
//   <stamp>_ref    { kind:'ref', z }            الأصناف ودرجاتها ودليل التصنيف
//   <stamp>_s<i>_<n> { kind:'chunk', site, z }  أجهزة موقع واحد، حتى تسمح القواعد لكل حساب بمواقعه فقط
// z = JSON مضغوط gzip. الرفع الجديد يكتب نسخة كاملة أولاً ثم يحوّل _meta إليها، فلا تظهر بيانات ناقصة.
import { db, siteScope } from "./firebase-init.js";
import { doc, getDoc, setDoc, deleteDoc, Bytes } from "https://www.gstatic.com/firebasejs/10.8.1/firebase-firestore.js";

const COL = 'devices';
const CHUNK = 700000;

// اسم الموقع في الملف ← اسمه في المنصة (نفس الاسم المكتوب في حسابات المديرين)
const SITE_MAP = {
  'ضباء العام': 'مستشفي ضبا العام', 'حقل العام': 'مستشفي حقل العام', 'تيماء العام': 'مستشفي تيماء العام', 'أملج العام': 'مستشفي أملج العام',
  'الوجه العام': 'مستشفي الوجه العام', 'أبو راكة': 'مستشفي أبوراكة', 'الولادة والأطفال': 'مستشفى الولادة والأطفال',
  'الملك فهد التخصصي': 'مستشفى الملك فهد التخصصى', 'الملك خالد': 'مستشفى الملك خالد', 'البدع العام': 'مستشفى البدع العام',
  'أشواق العام': 'مستشفى أشواق العام', 'إرادة والصحة النفسية': 'مجمع إرادة والصحة النفسية', 'الفريق المتحرك': 'الفريق المتحرك'
};
const KNOWN = new Set(Object.values(SITE_MAP));

export const SHEET_LIST = 'تصنيف الأجهزة', SHEET_GRADES = 'درجات الأصناف', SHEET_GUIDE = 'دليل التصنيف';
const txt = v => String(v ?? '').replace(/\s+/g, ' ').trim();
const num = v => { const n = Number(v); return v === '' || v == null || isNaN(n) ? null : n; };

function columns(rows, wanted, sheet) {
  const h = rows.findIndex(r => r && wanted.every(([, t]) => r.some(c => txt(c).startsWith(t))));
  if (h < 0) throw new Error('لم أجد الأعمدة المطلوبة في ورقة «' + sheet + '». تأكد أنه نفس نموذج ملف التصنيف.');
  const idx = {};
  wanted.forEach(([k, t]) => { idx[k] = rows[h].findIndex(c => txt(c).startsWith(t)); });
  return { h, idx };
}

// sheets = { اسم الورقة: صفوف } ← { sites: Map(site ← rows), catalog, guide, total, warnings }
// صف الجهاز: [رقم الأصل, رقم الصنف, القسم, الموديل, السيريال, اسم الجرد, ملاحظات, حالة الموقع, درجات مختلفة عن الصنف؟]
export function parseSheets(sheets) {
  for (const s of [SHEET_LIST, SHEET_GRADES]) if (!sheets[s]) throw new Error('الملف لا يحتوي على ورقة «' + s + '».');
  const warnings = [];

  const g = columns(sheets[SHEET_GRADES], [['name', 'الاسم الموحد'], ['cat', 'الفئة'], ['a', 'A '], ['b', 'B '], ['c', 'C '], ['src', 'مصدر الدرجات'], ['why', 'سبب الدرجات']], SHEET_GRADES);
  const grades = new Map();
  sheets[SHEET_GRADES].slice(g.h + 1).forEach(r => { const n = txt(r && r[g.idx.name]); if (n) grades.set(n, r); });

  const L = sheets[SHEET_LIST];
  const { h, idx: c } = columns(L, [['asset', 'رقم الأصل'], ['name', 'اسم الجهاز'], ['dept', 'القسم / الموقع'], ['model', 'الموديل'], ['serial', 'الرقم التسلسلي'], ['a', 'A '], ['b', 'B '], ['c', 'C '],
    ['sum', 'مجموع المخاطر'], ['ex', 'ليزر'], ['cls', 'التصنيف'], ['freq', 'تكرار الصيانة'], ['note', 'ملاحظات'], ['site', 'المستشفى / الموقع'], ['inv', 'الاسم المسجل'], ['place', 'حالة الموقع']], SHEET_LIST);
  const catalog = [], byName = new Map(), sites = new Map(), unknown = new Set();
  let total = 0, noSite = 0, noGrade = 0, bad = 0;
  for (const r of L.slice(h + 1)) {
    if (!r) continue;
    const asset = txt(r[c.asset]), name = txt(r[c.name]);
    if (!asset && !name) continue;   // صفوف النموذج الفارغة
    if (r.some(v => /^#(N\/A|REF!|VALUE!|NAME\?|DIV\/0!)/.test(String(v)))) bad++;
    const raw = txt(r[c.site]) || txt(r[c.dept]).split(' — ')[0];
    if (!raw) { noSite++; continue; }
    const site = SITE_MAP[raw] || raw;
    if (!KNOWN.has(site)) unknown.add(raw);
    const v = [num(r[c.a]), num(r[c.b]), num(r[c.c]), num(r[c.sum]), txt(r[c.ex]) === 'نعم' ? 1 : 0, txt(r[c.cls]) || 'غير محدد', txt(r[c.freq]) || 'غير محدد'];
    const key = name || 'غير محدد';
    if (!byName.has(key)) {
      const q = grades.get(key);
      if (!q) noGrade++;
      byName.set(key, catalog.length);
      catalog.push([key, q ? txt(q[g.idx.cat]) : 'أخرى', ...v, q ? txt(q[g.idx.src]) : '', q ? txt(q[g.idx.why]) : '']);
    }
    const i = byName.get(key);
    const dept = txt(r[c.dept]);
    const row = [asset, i, dept.startsWith(raw + ' — ') ? dept.slice(raw.length + 3) : dept, txt(r[c.model]), txt(r[c.serial]), txt(r[c.inv]), txt(r[c.note]), txt(r[c.place])];
    if (v.some((x, k) => x !== catalog[i][k + 2])) row.push(v);
    if (!sites.has(site)) sites.set(site, []);
    sites.get(site).push(row);
    total++;
  }
  if (!total) throw new Error('ورقة «' + SHEET_LIST + '» لا تحتوي على أجهزة.');
  if (unknown.size) warnings.push('مواقع بأسماء غير معروفة للمنصة، ولن يراها مديرو المواقع: ' + [...unknown].join('، '));
  if (noSite) warnings.push(noSite + ' صف بدون موقع، ولن يُرفع.');
  if (noGrade) warnings.push(noGrade + ' صنف غير موجود في ورقة «' + SHEET_GRADES + '»، وسيظهر تحت فئة «أخرى».');
  if (bad) warnings.push(bad + ' صف فيه خطأ معادلة. افتح الملف في إكسل واحفظه ثم أعد الرفع.');
  const guide = (sheets[SHEET_GUIDE] || []).map(r => (r || []).map(txt)).filter(r => r.some(Boolean));
  return { sites, catalog, guide, total, warnings };
}

// قراءة الإكسل في Worker حتى لا تتجمد الصفحة (الملف كبير)
export function readWorkbook(file) {
  const code = `importScripts('https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js');
onmessage = e => { try {
  const wb = XLSX.read(e.data.buf, { type: 'array', dense: true, sheets: e.data.names, cellFormula: false, cellHTML: false, cellText: false, cellStyles: false });
  const out = {}; e.data.names.forEach(n => { if (wb.Sheets[n]) out[n] = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, defval: '', blankrows: true }); });
  postMessage({ out });
} catch (x) { postMessage({ error: String(x && x.message || x) }); } };`;
  return file.arrayBuffer().then(buf => new Promise((ok, fail) => {
    const url = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
    const w = new Worker(url);
    const end = f => { w.terminate(); URL.revokeObjectURL(url); f(); };
    w.onmessage = e => end(() => e.data.error ? fail(new Error('تعذر قراءة الملف: ' + e.data.error)) : ok(e.data.out));
    w.onerror = () => end(() => fail(new Error('تعذر تشغيل قارئ الإكسل. تحقق من الاتصال وحاول مرة أخرى.')));
    w.postMessage({ buf, names: [SHEET_LIST, SHEET_GRADES, SHEET_GUIDE] }, [buf]);
  }));
}

async function gzip(obj) {
  const s = new Blob([JSON.stringify(obj)]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Uint8Array(await new Response(s).arrayBuffer());
}
async function gunzip(bytes) {
  const s = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return JSON.parse(await new Response(s).text());
}

export async function getDevicesMeta() {
  const s = await getDoc(doc(db, COL, '_meta'));
  return s.exists() ? s.data() : null;
}

export async function uploadDevices(parsed, fileName, onStep = () => {}) {
  const old = await getDevicesMeta();
  const stamp = Date.now().toString(36);
  const docs = [], sites = [];
  let i = 0;
  for (const [site, rows] of parsed.sites) {
    const z = await gzip(rows), ids = [];
    for (let o = 0, n = 0; o < z.length; o += CHUNK, n++) {
      const id = stamp + '_s' + i + '_' + n;
      ids.push(id);
      docs.push([id, { kind: 'chunk', site, z: Bytes.fromUint8Array(z.slice(o, o + CHUNK)) }]);
    }
    sites.push({ site, count: rows.length, ids });
    i++;
  }
  const ref = stamp + '_ref';
  docs.push([ref, { kind: 'ref', z: Bytes.fromUint8Array(await gzip({ catalog: parsed.catalog, guide: parsed.guide })) }]);
  const done = [];
  try {
    for (const [id, data] of docs) { await setDoc(doc(db, COL, id), data); done.push(id); onStep(done.length, docs.length); }
    await setDoc(doc(db, COL, '_meta'), { kind: 'meta', stamp, updatedAt: new Date().toISOString(), fileName, total: parsed.total, ref, sites });
  } catch (e) {
    await Promise.all(done.map(id => deleteDoc(doc(db, COL, id)).catch(() => {})));
    throw e;
  }
  // حذف النسخة السابقة بعد التحويل. لو تعذر الحذف فالنسخة الجديدة سليمة
  if (old) await Promise.all([old.ref, ...old.sites.flatMap(s => s.ids)].map(id => deleteDoc(doc(db, COL, id)).catch(e => console.warn('old device doc', id, e.code))));
}

// حقائق التقييم لكل جهاز (تكتبها أداة المزامنة يومياً). يرجع null لو لم تُحسب بعد أو تعذرت قراءتها
export async function loadFacts(profile) {
  const scope = siteScope(profile);
  try {
    const m = await getDoc(doc(db, COL, 'facts_meta'));
    if (!m.exists()) return null;
    const meta = m.data(), bySite = new Map();
    await Promise.all(meta.sites.filter(s => !scope || scope.has(s.site)).map(async s => {
      const d = await getDoc(doc(db, COL, s.id));
      if (d.exists()) bySite.set(s.site, new Map((await gunzip(d.data().z.toUint8Array())).map(r => [r[0], r])));
    }));
    return { asOf: meta.asOf, bySite };
  } catch (e) { if (e.code !== 'permission-denied') console.error(e); return null; }
}

const blank = v => /^(null|n\/?a|0+|-+|\.+)$/i.test(v) ? '' : v;

// يرجع null لو لم يُرفع ملف بعد
export async function loadDevices(profile) {
  const scope = siteScope(profile);
  for (let attempt = 0; ; attempt++) {
    const meta = await getDevicesMeta();
    if (!meta) return null;
    try {
      const mine = meta.sites.filter(s => !scope || scope.has(s.site));
      const get = async id => { const s = await getDoc(doc(db, COL, id)); if (!s.exists()) throw new Error('missing ' + id); return s.data().z.toUint8Array(); };
      const [ref, ...parts] = await Promise.all([get(meta.ref).then(gunzip), ...mine.map(async s => {
        const bufs = await Promise.all(s.ids.map(get));
        const all = new Uint8Array(bufs.reduce((n, b) => n + b.length, 0));
        let o = 0; bufs.forEach(b => { all.set(b, o); o += b.length; });
        return gunzip(all);
      })]);
      const cat = ref.catalog.map(([full, category, a, b, c, sum, ex, cls, freq, src, why]) => {
        const m = full.match(/^(.*?)\s*\(([^()]*(?:\([^()]*\)[^()]*)*)\)$/);
        return { full, ar: m ? m[1] : full, en: m ? m[2] : '', category, a, b, c, sum, ex, cls, freq, src, why };
      });
      const rows = [];
      mine.forEach((s, k) => parts[k].forEach(r => {
        const t = cat[r[1]], o = r[8];
        rows.push({ key: rows.length, asset: r[0], type: t.full, ar: t.ar, en: t.en, category: t.category, site: s.site, dept: r[2] || 'غير محدد', model: blank(r[3]), serial: blank(r[4]), inv: r[5], note: r[6], place: r[7],
          a: o ? o[0] : t.a, b: o ? o[1] : t.b, c: o ? o[2] : t.c, sum: o ? o[3] : t.sum, ex: o ? o[4] : t.ex, cls: o ? o[5] : t.cls, freq: o ? o[6] : t.freq });
      }));
      return { meta, rows, catalog: cat, guide: ref.guide };
    } catch (e) {
      if (attempt >= 1) throw e;   // محاولة ثانية: ربما رُفعت نسخة جديدة أثناء التحميل
    }
  }
}
