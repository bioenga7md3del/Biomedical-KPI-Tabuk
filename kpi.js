// ==========================================================================
// حسابات المؤشرات المشتركة بين اللوحات (CM و PPM)
// كل تعريف للمؤشر موجود هنا مرة واحدة حتى تتطابق الأرقام في كل الصفحات
// ==========================================================================

export const DAY = 86400000;
export const MONTHS_AR = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];

// ---- الأهداف (قابلة للتعديل) ----
export const PPM_TARGET = 90;          // نسبة الالتزام الوقائي المستهدفة %
export const REPEAT_WINDOW = 30;       // العطل يُعتبر متكرراً لو حصل خلال 30 يوم من عطل سابق لنفس الوحدة
// الزمن المستهدف بالأيام لكل درجة خطورة: الاستجابة (من البلاغ لبدء العمل) والإصلاح (من البلاغ للإغلاق)
export const SLA = {
  A: { resp: 1, fix: 3, label: 'عالية الخطورة' },
  B: { resp: 2, fix: 7, label: 'متوسطة الخطورة' },
  C: { resp: 3, fix: 14, label: 'منخفضة الخطورة' }
};
export const SLA_TARGET = 85;          // نسبة الأوامر المطلوب إنجازها داخل الزمن المستهدف %

// ---- التواريخ ----
// يقبل: "2026-12-14 10:01:23" و "14-12-2026" و "14-12-2026 09:49"
export function parseDate(v) {
  if (!v) return null;
  if (v instanceof Date) return isNaN(v) ? null : v;
  const s = String(v).trim();
  if (!s || s === '-') return null;
  let m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (m) return mk(+m[1], +m[2], +m[3], m[4], m[5]);
  m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})(?:[ T](\d{1,2}):(\d{2}))?/);
  if (m) return mk(+m[3], +m[2], +m[1], m[4], m[5]);
  return null;
}
function mk(y, mo, d, h, mi) {
  const dt = new Date(y, mo - 1, d, h ? +h : 0, mi ? +mi : 0);
  return isNaN(dt) ? null : dt;
}
const dayStart = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const monthKey = d => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
export const monthName = k => MONTHS_AR[+k.slice(5, 7) - 1] + ' ' + k.slice(0, 4);
export const monthShort = k => MONTHS_AR[+k.slice(5, 7) - 1];
const endOfMonth = d => new Date(d.getFullYear(), d.getMonth() + 1, 0, 23, 59, 59);

// ---- حالات أوامر CM ----
// open: لم يُصلح بعد | spare: بانتظار قطع غيار | approval: تم الإصلاح وبانتظار الاعتماد | closed: مُغلق نهائياً
export function cmStage(status) {
  const s = String(status || '').trim().toLowerCase();
  if (s === 'signed off' || s === 'closed') return 'closed';
  if (s === 'pending for approval' || s === 'approved') return 'approval';
  if (s.includes('spare')) return 'spare';
  return 'open';
}
export const STAGE_LABEL = { open: 'مفتوح', spare: 'بانتظار قطع غيار', approval: 'بانتظار الاعتماد', closed: 'مُغلق' };

export function riskOf(cls) {
  const c = String(cls || '').trim().toUpperCase();
  return c === 'A' || c === 'B' || c === 'C' ? c : '-';
}

export const deviceType = name => String(name || '').replace(/\s*\(\d+\)\s*$/, '').replace(/\s{2,}/g, ' ').trim() || 'غير محدد';

// يحوّل سجل CM الخام إلى صف موحّد
export function normCm(o) {
  const dFail = parseDate(o.dFail), dStart = parseDate(o.dStart), dSign = parseDate(o.dSign);
  const stage = cmStage(o.status);
  const risk = riskOf(o.cls);
  // الاستجابة بالأيام الكاملة (تاريخ بدء العمل مسجّل بدون ساعة): نفس اليوم = 0
  let resp = null;
  if (dFail && dStart) { const d = Math.round((dayStart(dStart) - dayStart(dFail)) / DAY); resp = d >= 0 ? d : null; }
  let fix = null;
  if (stage === 'closed' && dFail && dSign) { const d = (dSign - dFail) / DAY; fix = d >= 0 ? d : null; }
  const now = Date.now();
  const r = {
    id: String(o.id || ''), controlNo: String(o.controlNo || '').trim(), serial: o.serial || '',
    site: o.site || 'غير محدد', dept: o.dept || '-', device: o.device || '-', type: deviceType(o.device),
    tech: o.tech || '-', status: String(o.status || '').trim(), stage, risk,
    dFail, dStart, dSign: stage === 'closed' ? dSign : null, resp, fix,
    isClosed: stage === 'closed', isOpen: stage === 'open' || stage === 'spare',
    age: (stage === 'open' || stage === 'spare') && dFail ? Math.max(0, Math.floor((now - dFail) / DAY)) : null,
    repeat: false
  };
  const sla = SLA[risk];
  r.respOk = sla && resp != null ? resp <= sla.resp : null;
  r.fixOk = sla && fix != null ? fix <= sla.fix : null;
  return r;
}

// يعلّم الأعطال المتكررة: عطل لنفس الوحدة خلال REPEAT_WINDOW يوم من العطل السابق
export function markRepeats(rows) {
  const byUnit = groupBy(rows.filter(r => r.controlNo && r.dFail), r => r.controlNo);
  for (const list of byUnit.values()) {
    list.sort((a, b) => a.dFail - b.dFail);
    for (let i = 1; i < list.length; i++) {
      list[i].repeat = (list[i].dFail - list[i - 1].dFail) / DAY <= REPEAT_WINDOW;
    }
  }
  return rows;
}

// ---- حالات PPM ----
export function normPpm(o, now = new Date()) {
  const due = parseDate(o.dStart), dSign = parseDate(o.dSign);
  const s = String(o.status || '').trim().toLowerCase();
  const done = s === 'signed off';
  let cat;
  if (done) cat = 'done';
  else if (!due) cat = 'late';
  else {
    const diff = Math.ceil((now - due) / DAY);
    if (diff < 0) cat = 'upcoming';
    else if (s === 'assigned') cat = 'late';
    else cat = diff <= 30 ? 'progress' : 'late';
  }
  return {
    id: String(o.id || ''), controlNo: String(o.controlNo || '').trim(),
    site: o.site || 'غير محدد', dept: o.dept || '-', device: o.device || '-', type: deviceType(o.device),
    tech: o.tech || '-', status: String(o.status || '').trim(), due, dSign, done, cat,
    awaiting: s === 'pending for approval' || s === 'approved',   // نُفذ وبانتظار الاعتماد
    overdue: !done && due ? Math.max(0, Math.floor((now - due) / DAY)) : null,
    lag: done && due && dSign ? (dSign - due) / DAY : null,        // أيام من الاستحقاق حتى الاعتماد (سالب = قبل الموعد)
    onTime: done && due && dSign ? dSign <= endOfMonth(due) : false
  };
}
// الأوامر المستحقة حتى نهاية الشهر الحالي (نفس منطق الصفحة الرئيسية السابق)
export function ppmInScope(r, now = new Date()) {
  return !r.due || r.due <= endOfMonth(now);
}

// ---- أدوات تجميع ----
export function groupBy(arr, fn) {
  const m = new Map();
  for (const x of arr) { const k = fn(x); if (!m.has(k)) m.set(k, []); m.get(k).push(x); }
  return m;
}
export const mean = a => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
export function median(a) {
  if (!a.length) return null;
  const s = a.slice().sort((x, y) => x - y), h = s.length >> 1;
  return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2;
}
export const pct = (n, d) => d ? Math.round(n / d * 1000) / 10 : null;

// ملخص CM لأي مجموعة صفوف
export function cmSummary(rows) {
  const closed = rows.filter(r => r.isClosed);
  const resp = rows.map(r => r.resp).filter(v => v != null);
  const fix = closed.map(r => r.fix).filter(v => v != null);
  const respJudged = rows.filter(r => r.respOk != null), fixJudged = rows.filter(r => r.fixOk != null);
  return {
    total: rows.length,
    closed: closed.length,
    approval: rows.filter(r => r.stage === 'approval').length,
    open: rows.filter(r => r.stage === 'open').length,
    spare: rows.filter(r => r.stage === 'spare').length,
    closedRate: pct(closed.length, rows.length),
    resp: mean(resp), respMed: median(resp),
    fix: mean(fix), fixMed: median(fix),
    respSla: pct(respJudged.filter(r => r.respOk).length, respJudged.length),
    fixSla: pct(fixJudged.filter(r => r.fixOk).length, fixJudged.length),
    repeat: rows.filter(r => r.repeat).length,
    repeatRate: pct(rows.filter(r => r.repeat).length, rows.length),
    downtime: fix.reduce((s, v) => s + v, 0)
  };
}

// ملخص PPM
export function ppmSummary(rows, now = new Date()) {
  const scope = rows.filter(r => ppmInScope(r, now));
  const curStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const ended = scope.filter(r => r.due && r.due < curStart);   // أشهر انتهت: نقدر نحكم على الالتزام بالموعد
  return {
    due: scope.length,
    done: scope.filter(r => r.done).length,
    awaiting: scope.filter(r => r.awaiting).length,
    late: scope.filter(r => r.cat === 'late').length,
    progress: scope.filter(r => r.cat === 'progress' || r.cat === 'upcoming').length,
    compliance: pct(scope.filter(r => r.done).length, scope.length),
    onTime: pct(ended.filter(r => r.onTime).length, ended.length)
  };
}

// متوسط الأيام بين الأعطال لكل وحدة (للوحدات اللي تعطلت مرتين فأكثر)
export function unitStats(rows) {
  const out = [];
  for (const [cn, list] of groupBy(rows.filter(r => r.controlNo), r => r.controlNo)) {
    const dates = list.map(r => r.dFail).filter(Boolean).sort((a, b) => a - b);
    const last = list.reduce((a, b) => (b.dFail && (!a.dFail || b.dFail > a.dFail) ? b : a), list[0]);
    out.push({
      controlNo: cn, device: last.device, type: last.type, site: last.site, dept: last.dept, risk: last.risk,
      n: list.length,
      repeats: list.filter(r => r.repeat).length,
      mtbf: dates.length >= 2 ? (dates[dates.length - 1] - dates[0]) / DAY / (dates.length - 1) : null,
      downtime: list.reduce((s, r) => s + (r.fix || 0), 0),
      open: list.filter(r => r.isOpen).length,
      lastFail: dates[dates.length - 1] || null
    });
  }
  return out;
}

// موثوقية حسب نوع الجهاز
export function typeStats(units) {
  const out = [];
  for (const [t, list] of groupBy(units, u => u.type)) {
    const failures = list.reduce((s, u) => s + u.n, 0);
    const repeats = list.reduce((s, u) => s + u.repeats, 0);
    out.push({
      type: t, risk: topRisk(list), units: list.length, failures,
      perUnit: failures / list.length,
      mtbf: median(list.map(u => u.mtbf).filter(v => v != null)),
      repeatRate: pct(repeats, failures),
      downtime: list.reduce((s, u) => s + u.downtime, 0)
    });
  }
  return out;
}
function topRisk(list) {
  const c = { A: 0, B: 0, C: 0, '-': 0 };
  list.forEach(u => c[u.risk]++);
  return ['A', 'B', 'C', '-'].sort((a, b) => c[b] - c[a])[0];
}

// ---- تنسيق ----
export const fmtInt = n => n == null ? '–' : Math.round(n).toLocaleString('en-US');
export const fmt1 = n => n == null || isNaN(n) ? '–' : (Math.round(n * 10) / 10).toLocaleString('en-US');
export const fmtPct = n => n == null ? '–' : (Math.round(n * 10) / 10) + '%';
export function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
// اختصار أسماء المواقع الطويلة للرسوم
export const shortSite = s => String(s).replace(/^(مستشفى|مستشفي)\s+/, '').replace(/\s+العام$/, '').replace(/التخصصى|التخصصي/, 'التخصصي');

// تلوين حسب الهدف: higher = الأعلى أفضل
export function tone(v, good, warn, higher = true) {
  if (v == null) return 'na';
  if (higher) return v >= good ? 'good' : v >= warn ? 'warn' : 'bad';
  return v <= good ? 'good' : v <= warn ? 'warn' : 'bad';
}
export const cell = (v, t, txt) => '<span class="cell cell-' + t + '">' + (txt != null ? txt : v) + '</span>';
export const riskTag = r => '<span class="tag tag-' + (r === '-' ? 'x' : r.toLowerCase()) + '">' + (r === '-' ? '–' : r) + '</span>';

// جدول قابل للترتيب
export function sortTable(el, cols, rows, state) {
  const render = () => {
    const k = state.key, dir = state.dir === 'asc' ? 1 : -1;
    const sorted = rows.slice().sort((a, b) => {
      let x = a[k], y = b[k];
      if (x instanceof Date) x = +x; if (y instanceof Date) y = +y;
      if (x == null && y == null) return 0; if (x == null) return 1; if (y == null) return -1;
      return (typeof x === 'number' ? x - y : String(x).localeCompare(String(y), 'ar')) * dir;
    });
    const lim = state.limit ? sorted.slice(0, state.limit) : sorted;
    el.innerHTML = lim.length
      ? '<table class="tbl"><thead><tr>' + cols.map(c => '<th data-k="' + c.key + '" class="' + (c.num ? 'n ' : '') + (c.key === k ? 'sorted' : '') + '">' + esc(c.label) + (c.key === k ? (state.dir === 'asc' ? ' ▲' : ' ▼') : '') + '</th>').join('') + '</tr></thead><tbody>' +
        lim.map((r, i) => '<tr>' + cols.map(c => '<td class="' + (c.num ? 'n' : '') + '">' + (c.html ? c.html(r[c.key], r, i) : esc(r[c.key] == null ? '–' : r[c.key])) + '</td>').join('') + '</tr>').join('') + '</tbody></table>'
      : '<div class="empty">لا توجد بيانات</div>';
    el.querySelectorAll('th').forEach(th => th.onclick = () => {
      const nk = th.dataset.k;
      if (state.key === nk) state.dir = state.dir === 'asc' ? 'desc' : 'asc'; else { state.key = nk; state.dir = 'desc'; }
      render();
    });
  };
  render();
}

// إعدادات Chart.js الموحّدة
export function chartDefaults() {
  if (!window.Chart) return;
  const C = window.Chart.defaults;
  C.font.family = 'Tajawal'; C.font.weight = '600'; C.font.size = 12; C.color = '#64748b';
  C.plugins.legend.labels.boxWidth = 10; C.plugins.legend.labels.boxHeight = 10;
  C.plugins.legend.labels.usePointStyle = true;
  C.plugins.tooltip.rtl = true; C.plugins.tooltip.titleFont = { weight: '800' };
  C.plugins.tooltip.backgroundColor = '#0f172a'; C.plugins.tooltip.padding = 10; C.plugins.tooltip.cornerRadius = 8;
  C.scale.grid.color = '#eef1f6'; C.scale.border = { display: false };
  C.elements.bar.borderRadius = 4; C.maintainAspectRatio = false;
}
export const COLORS = { brand: '#1e3a8a', brandL: '#93a8d8', cm: '#c2410c', ppm: '#15803d', good: '#15803d', warn: '#d97706', bad: '#b91c1c', A: '#b91c1c', B: '#d97706', C: '#2563eb', grey: '#cbd5e1' };
