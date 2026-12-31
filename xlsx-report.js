// تصدير Excel منسّق (ExcelJS): عنوان وفلاتر في الأعلى، رؤوس ثابتة، فلتر تلقائي، ألوان، وإعداد طباعة A4
const LIB = 'https://cdn.jsdelivr.net/npm/exceljs@4.4.0/dist/exceljs.min.js';
const FONT = 'Calibri', BRAND = 'FF1E3A8A', LINE = { style: 'thin', color: { argb: 'FFE2E8F0' } };
const BORDER = { top: LINE, bottom: LINE, left: LINE, right: LINE };
const solid = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
// [خلفية, لون الخط]
export const TONE = { red: ['FFFEE2E2', 'FFB91C1C'], amber: ['FFFEF3C7', 'FFB45309'], blue: ['FFDBEAFE', 'FF1D4ED8'], green: ['FFDCFCE7', 'FF15803D'], purple: ['FFEDE9FE', 'FF6D28D9'], grey: ['FFF1F5F9', 'FF475569'] };

function load() {
  return window.ExcelJS ? Promise.resolve() : new Promise((ok, fail) => { const s = document.createElement('script'); s.src = LIB; s.onload = ok; s.onerror = () => fail(new Error('exceljs')); document.head.appendChild(s); });
}

// رأس الورقة: عنوان ثم أسطر معلومات
function heading(ws, n, title, info) {
  const line = (text, font, height, fill) => {
    const r = ws.addRow([text]); r.height = height;
    ws.mergeCells(r.number, 1, r.number, n);
    const c = r.getCell(1); c.font = { name: FONT, ...font }; c.alignment = { horizontal: 'right', vertical: 'middle', readingOrder: 'rtl', wrapText: true, indent: 1 }; if (fill) c.fill = solid(fill);
  };
  line(title, { size: 16, bold: true, color: { argb: 'FFFFFFFF' } }, 30, BRAND);
  info.forEach(t => line(t, { size: 11, color: { argb: 'FF334155' } }, t.length > n * 14 ? 32 : 18, 'FFF8FAFC'));
}

// cols: { label, w, get(row), num?, ltr?, date?, bold?, tone?(value,row) }
function table(ws, cols, rows, total) {
  const h = ws.addRow(cols.map(c => c.label)); h.height = 34;
  h.eachCell(c => { c.font = { name: FONT, size: 11, bold: true, color: { argb: 'FFFFFFFF' } }; c.fill = solid('FF334155'); c.border = BORDER; c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true, readingOrder: 'rtl' }; });
  const base = cols.map(c => ({
    font: { name: FONT, size: 11, bold: !!c.bold, color: { argb: 'FF0F172A' } }, border: BORDER,
    alignment: { horizontal: c.num || c.date || c.tone ? 'center' : 'right', indent: c.num || c.date || c.tone ? 0 : 1, vertical: 'middle', wrapText: !!c.wrap, shrinkToFit: !c.wrap, readingOrder: c.ltr ? 'ltr' : 'rtl' },
    numFmt: c.date ? 'yyyy-mm-dd' : c.dec ? '#,##0.0' : c.pc ? '0.0%' : c.num ? '#,##0' : '@'
  }));
  const zebra = base.map(b => ({ ...b, fill: solid('FFF6F8FC') })), toned = new Map();
  const style = (i, t, odd) => { if (!t) return odd ? zebra[i] : base[i]; const k = i + t; if (!toned.has(k)) toned.set(k, { ...base[i], fill: solid(TONE[t][0]), font: { ...base[i].font, bold: true, color: { argb: TONE[t][1] } } }); return toned.get(k); };
  let odd = true;
  for (const r of rows) {
    odd = !odd;
    const vals = cols.map(c => { const v = c.get(r); return v == null || v === '' ? null : c.date ? new Date(v + 'T00:00:00Z') : v; }), row = ws.addRow(vals);
    if (!cols.some(c => c.wrap)) row.height = 19;
    cols.forEach((c, i) => { row.getCell(i + 1).style = style(i, c.tone && c.tone(vals[i], r), odd); });
  }
  if (total) { const t = ws.addRow(total); t.height = 21; cols.forEach((c, i) => { const x = t.getCell(i + 1); x.style = { ...base[i], fill: solid('FFDBEAFE'), font: { name: FONT, size: 11, bold: true, color: { argb: BRAND } } }; }); }
  return h.number;
}

const PAGE = { paperSize: 9, orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true, margins: { left: 0.3, right: 0.3, top: 0.4, bottom: 0.5, header: 0.2, footer: 0.25 } };

// sheets: { name, title, color?, freeze?, printCols?, cols, rows, total? } أو { name, title, widths, blocks:[{ title, cols, rows, total? }] }
export async function exportReport({ file, info, sheets }) {
  await load();
  const wb = new window.ExcelJS.Workbook();
  wb.created = new Date();
  for (const s of sheets) {
    const n = s.cols ? s.cols.length : s.widths.length;
    const ws = wb.addWorksheet(s.name, { properties: { tabColor: { argb: s.color || BRAND } }, pageSetup: { ...PAGE, fitToHeight: s.cols ? 0 : 1 }, headerFooter: { oddFooter: '&C&9&P / &N' } });
    (s.cols ? s.cols.map(c => c.w) : s.widths).forEach((w, i) => { ws.getColumn(i + 1).width = w; });
    heading(ws, n, s.title, info);
    if (s.cols) {
      const h = table(ws, s.cols, s.rows, s.total);
      ws.views = [{ state: 'frozen', rightToLeft: true, xSplit: s.freeze || 0, ySplit: h, showGridLines: false }];
      ws.autoFilter = { from: { row: h, column: 1 }, to: { row: h + s.rows.length, column: n } };
      ws.pageSetup.printTitlesRow = h + ':' + h;
      // الأعمدة الثانوية في آخر الورقة لا تُطبع حتى يبقى الخط مقروءاً
      if (s.printCols) ws.pageSetup.printArea = 'A1:' + ws.getColumn(s.printCols).letter + (h + s.rows.length + (s.total ? 1 : 0));
    } else {
      ws.views = [{ rightToLeft: true, showGridLines: false }];
      for (const b of s.blocks) {
        ws.addRow([]);
        const t = ws.addRow([b.title]); t.height = 22; t.getCell(1).font = { name: FONT, size: 13, bold: true, color: { argb: BRAND } }; t.getCell(1).alignment = { horizontal: 'right', vertical: 'middle', readingOrder: 'rtl' };
        table(ws, b.cols, b.rows, b.total);
      }
    }
    await new Promise(r => setTimeout(r));   // نترك المتصفح يتنفس بين الأوراق
  }
  const url = URL.createObjectURL(new Blob([await wb.xlsx.writeBuffer()], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  const a = document.createElement('a'); a.href = url; a.download = file; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
