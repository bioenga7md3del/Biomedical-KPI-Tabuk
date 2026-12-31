// تقييم حالة الجهاز: درجة من 100، وكل ما زادت كان الجهاز أولى بالتدخل.
// العنصر غير المعروف (مثل العمر) لا يُحسب، ويوزَّع وزنه على باقي العناصر.
// لتغيير الأوزان أو الحدود عدّل القيم هنا فقط.
export const WEIGHTS = { faults: 30, down: 20, risk: 20, age: 20, ppm: 10 };
export const LIMITS = { faults: 6, down: 60, age: 10 };   // القيمة التي تعطي الدرجة الكاملة: 6 أعطال، 60 يوم توقف، 10 سنوات
export const BANDS = { watch: 30, high: 50, replace: 65 };
export const MIN_REPLACE_AGE = 5;   // أصغر من كده أو داخل الضمان: لا يُرشح للإحلال
export const BULK_DATE = 100;       // تاريخ تركيب مشترك مع 100 جهاز أو أكثر: غالباً إدخال جماعي

export const EVAL = {
  replace: { label: 'مرشح للإحلال', color: '#b91c1c', tag: 'tag-hr' },
  high: { label: 'أولوية عالية', color: '#d97706', tag: 'tag-w' },
  watch: { label: 'يحتاج متابعة', color: '#2563eb', tag: 'tag-aem' },
  good: { label: 'جيد', color: '#15803d', tag: 'tag-ok' },
  none: { label: 'بيانات غير كافية', color: '#94a3b8', tag: 'tag-cm' }
};
export const PARTS = { faults: 'الأعطال في آخر 12 شهر', down: 'أيام التوقف في آخر 12 شهر', risk: 'مجموع المخاطر A + B + C', age: 'العمر', ppm: 'الصيانة الوقائية' };

// صف الحقائق كما تكتبه أداة المزامنة (asset_facts.mjs)
export function readFact(a) {
  const [tag, inReg, date, same, warranty, f12, fPrev, fAll, down, open, last, ppmDue, ppmOk] = a;
  return { tag, inReg: !!inReg, date, bulk: same >= BULK_DATE, warranty: !!warranty, f12, fPrev, fAll, down, open: !!open, last, ppmDue, ppmOk };
}

const cap = x => Math.max(0, Math.min(1, x));

// fact = null لو الجهاز غير موجود في I-Assets. asOf = تاريخ حساب الحقائق
export function scoreDevice({ sum, inWarranty }, fact, asOf) {
  if (!fact || !(fact.inReg || fact.fAll)) return { score: null, level: 'none', parts: [], age: null, warranty: !!inWarranty };
  const age = fact.date ? Math.max(0, (Date.parse(asOf) - Date.parse(fact.date)) / (365.25 * 864e5)) : null;
  const warranty = !!inWarranty || fact.warranty;
  const raw = {
    faults: cap(fact.f12 / LIMITS.faults),
    down: cap(fact.down / LIMITS.down),
    risk: sum == null ? null : cap((sum - 3) / 17),        // أقل مجموع 3 وأعلى مجموع 20
    age: age == null ? null : cap(age / LIMITS.age),
    ppm: fact.ppmDue ? cap(1 - fact.ppmOk / fact.ppmDue) : null
  };
  const known = Object.keys(WEIGHTS).filter(k => raw[k] != null), total = known.reduce((s, k) => s + WEIGHTS[k], 0);
  const parts = Object.keys(WEIGHTS).map(k => raw[k] == null ? { k, pts: null, max: 0 } : { k, pts: raw[k] * WEIGHTS[k] / total * 100, max: WEIGHTS[k] / total * 100 });
  const score = Math.round(parts.reduce((s, p) => s + (p.pts || 0), 0));
  let level = score >= BANDS.replace ? 'replace' : score >= BANDS.high ? 'high' : score >= BANDS.watch ? 'watch' : 'good', held = '';
  if (level === 'replace') {
    if (warranty) held = 'داخل الضمان: الأولى مطالبة الشركة';
    else if (age == null) held = 'العمر غير معروف';
    else if (age < MIN_REPLACE_AGE) held = 'عمره أقل من ' + MIN_REPLACE_AGE + ' سنوات';
    if (held) level = 'high';
  }
  return { score, level, parts, age, warranty, held };
}
