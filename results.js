// קובץ התוצאות באקסל (xlsx), בארבעה גיליונות:
//   מנצחים        - הדירוג: מקום, שם, ניקוד, כמה צדק, זמן תגובה ממוצע. שלושת הראשונים בצבע
//   מה כל אחד ענה - שורה לכל משתתף, עמודה לכל שאלה, והתשובה שבחר במילים (ירוק = צדק, אדום = טעה)
//   סיכום שאלות   - לכל שאלה: כמה בחרו כל תשובה, ומה הייתה התשובה הנכונה
//   פירוט מלא     - שורה לכל הקשה, עם סינון, למי שרוצה למיין ולחפש
const ExcelJS = require('exceljs');

const C = {
  head: 'FF7A0E24', headText: 'FFFFFFFF',
  title: 'FF7A0E24',
  gold: 'FFFFE38A', silver: 'FFE4E4E4', bronze: 'FFF6C9A0',
  ok: 'FFC6EFCE', okText: 'FF006100',
  bad: 'FFFFC7CE', badText: 'FF9C0006',
  none: 'FFF2F2F2', noneText: 'FF808080',
  poll: 'FFDDEBF7',
  border: 'FFBFBFBF',
};
const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const thin = { style: 'thin', color: { argb: C.border } };
const box = { top: thin, bottom: thin, left: thin, right: thin };
const MEDALS = ['🥇', '🥈', '🥉'];
const pct = (n, d) => (d ? n / d : 0);
const secs = ms => Math.round(ms / 100) / 10;

function styleHeader(row) {
  row.eachCell(c => {
    c.fill = fill(C.head);
    c.font = { bold: true, color: { argb: C.headText } };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    c.border = box;
  });
  row.height = 32;
}

function sheet(wb, name, widths) {
  const ws = wb.addWorksheet(name, { views: [{ rightToLeft: true }] });
  ws.columns = widths.map(width => ({ width }));
  return ws;
}

// שורת כותרת גדולה בראש הגיליון
function titleRows(ws, title, sub, cols) {
  ws.mergeCells(1, 1, 1, cols);
  const t = ws.getCell(1, 1);
  t.value = title;
  t.font = { bold: true, size: 16, color: { argb: C.title } };
  t.alignment = { horizontal: 'right' };
  ws.getRow(1).height = 26;
  ws.mergeCells(2, 1, 2, cols);
  const s = ws.getCell(2, 1);
  s.value = sub;
  s.font = { color: { argb: 'FF595959' } };
  s.alignment = { horizontal: 'right' };
}

/**
 * @param {object} d
 * @param {string} d.title       שם המשחק
 * @param {Date}   d.date
 * @param {Array}  d.questions   השאלות שנשאלו בפועל: {num, type, text, options, correct, answers: Map(phone -> {key, elapsedMs, correct, points})}
 * @param {Array}  d.ranking     המשתתפים לפי הדירוג: {name, phone, score, correctCount}
 */
async function buildResultsXlsx({ title, date, questions, ranking }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'חידון בקליק';
  wb.created = date;
  const when = date.toLocaleString('he-IL', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Jerusalem' });
  const quizzes = questions.filter(q => q.type === 'quiz');
  const optText = (q, k) => `${k}. ${q.options[k - 1]}`;

  // ---------- מנצחים ----------
  {
    const ws = sheet(wb, 'מנצחים', [10, 24, 15, 11, 16, 12, 16, 14]);
    const winner = ranking[0];
    titleRows(ws, `${title} – תוצאות`, `${when} · ${ranking.length} משתתפים · ${questions.length} שאלות (${quizzes.length} חידון, ${questions.length - quizzes.length} סקר)` +
      (winner && winner.score > 0 ? ` · המנצח/ת: ${winner.name} עם ${winner.score} נקודות` : ''), 8);
    ws.addRow([]);
    styleHeader(ws.addRow(['מקום', 'שם', 'טלפון', 'ניקוד', 'תשובות נכונות', 'אחוז הצלחה', 'זמן תגובה ממוצע (שניות)', 'ענה על']));
    ranking.forEach((r, i) => {
      const answered = questions.filter(q => q.answers.has(r.phone));
      const times = quizzes.map(q => q.answers.get(r.phone)).filter(Boolean).map(a => a.elapsedMs);
      const avg = times.length ? secs(times.reduce((a, b) => a + b, 0) / times.length) : null;
      const row = ws.addRow([
        i < 3 && r.score > 0 ? `${MEDALS[i]} ${i + 1}` : i + 1,
        r.name, r.phone, r.score,
        `${r.correctCount} מתוך ${quizzes.length}`,
        pct(r.correctCount, quizzes.length),
        avg,
        `${answered.length} מתוך ${questions.length}`,
      ]);
      row.getCell(6).numFmt = '0%';
      row.eachCell({ includeEmpty: true }, c => { c.border = box; c.alignment = { horizontal: 'center', vertical: 'middle' }; });
      row.getCell(2).alignment = { horizontal: 'right', vertical: 'middle' };
      if (i < 3 && r.score > 0) {
        row.eachCell({ includeEmpty: true }, c => { c.fill = fill([C.gold, C.silver, C.bronze][i]); });
        row.font = { bold: true, size: i === 0 ? 13 : 11 };
        row.height = i === 0 ? 24 : 20;
      }
    });
    if (!ranking.length) ws.addRow(['אין משתתפים']);
    ws.views = [{ rightToLeft: true, state: 'frozen', ySplit: 4 }];
  }

  // ---------- מה כל אחד ענה ----------
  {
    const ws = sheet(wb, 'מה כל אחד ענה', [8, 22, 14, 10, ...questions.map(() => 26)]);
    const cols = 4 + questions.length;
    titleRows(ws, 'מה כל אחד ענה', 'ירוק = ענה נכון (ובסוגריים הנקודות שקיבל) · אדום = טעה · אפור = לא ענה · כחול = סקר, אין תשובה נכונה', cols);
    ws.addRow([]);
    styleHeader(ws.addRow(['מקום', 'שם', 'טלפון', 'ניקוד', ...questions.map(q => `שאלה ${q.num}${q.type === 'poll' ? ' (סקר)' : ''}\n${q.text}`)]));
    ws.getRow(4).height = 60;
    // שורה מתחת לכותרת: התשובה הנכונה
    const key = ws.addRow(['', 'התשובה הנכונה', '', '', ...questions.map(q => (q.type === 'quiz' ? '✓ ' + optText(q, q.correct) : '—'))]);
    key.eachCell({ includeEmpty: true }, c => {
      c.font = { bold: true, color: { argb: C.okText } };
      c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
      c.border = box;
      c.fill = fill('FFEFF7EA');
    });
    ranking.forEach((r, i) => {
      const cells = questions.map(q => {
        const a = q.answers.get(r.phone);
        if (!a) return 'לא ענה';
        if (q.type === 'poll') return optText(q, a.key);
        return a.correct ? `✓ ${optText(q, a.key)} (+${a.points})` : `✗ ${optText(q, a.key)}`;
      });
      const row = ws.addRow([i + 1, r.name, r.phone, r.score, ...cells]);
      row.eachCell({ includeEmpty: true }, c => { c.border = box; c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true }; });
      row.getCell(2).alignment = { horizontal: 'right', vertical: 'middle' };
      row.getCell(2).font = { bold: true };
      questions.forEach((q, j) => {
        const c = row.getCell(5 + j);
        const a = q.answers.get(r.phone);
        if (!a) { c.fill = fill(C.none); c.font = { color: { argb: C.noneText }, italic: true }; }
        else if (q.type === 'poll') c.fill = fill(C.poll);
        else if (a.correct) { c.fill = fill(C.ok); c.font = { color: { argb: C.okText } }; }
        else { c.fill = fill(C.bad); c.font = { color: { argb: C.badText } }; }
      });
    });
    ws.views = [{ rightToLeft: true, state: 'frozen', xSplit: 2, ySplit: 5 }];
  }

  // ---------- סיכום שאלות ----------
  {
    const ws = sheet(wb, 'סיכום שאלות', [8, 9, 44, 30, 12, 10, 12]);
    titleRows(ws, 'סיכום שאלות', 'לכל שאלה: כמה בחרו כל תשובה. התשובה הנכונה מסומנת בירוק', 7);
    ws.addRow([]);
    styleHeader(ws.addRow(['שאלה', 'סוג', 'השאלה', 'תשובה', 'כמה בחרו', 'אחוז', 'נכונה?']));
    for (const q of questions) {
      const counts = q.options.map(() => 0);
      for (const a of q.answers.values()) counts[a.key - 1]++;
      const answered = q.answers.size;
      const start = ws.rowCount + 1;
      q.options.forEach((o, k) => {
        const isRight = q.type === 'quiz' && q.correct === k + 1;
        const row = ws.addRow([k === 0 ? q.num : '', k === 0 ? (q.type === 'quiz' ? 'חידון' : 'סקר') : '', k === 0 ? q.text : '',
          `${k + 1}. ${o}`, counts[k], pct(counts[k], answered), isRight ? '✓' : '']);
        row.getCell(6).numFmt = '0%';
        row.eachCell({ includeEmpty: true }, c => { c.border = box; c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }; });
        row.getCell(4).alignment = { horizontal: 'right', vertical: 'middle', wrapText: true };
        if (isRight) [4, 5, 6, 7].forEach(n => { const c = row.getCell(n); c.fill = fill(C.ok); c.font = { bold: true, color: { argb: C.okText } }; });
      });
      const missing = ranking.length - answered;
      const sum = ws.addRow(['', '', '', q.type === 'quiz'
        ? `ענו ${answered} · צדקו ${counts[q.correct - 1]} (${Math.round(100 * pct(counts[q.correct - 1], answered))}%) · לא ענו ${Math.max(0, missing)}`
        : `ענו ${answered} · לא ענו ${Math.max(0, missing)}`]);
      ws.mergeCells(sum.number, 4, sum.number, 7);
      sum.getCell(4).font = { italic: true, color: { argb: 'FF595959' } };
      sum.getCell(4).alignment = { horizontal: 'right' };
      // מיזוג תאי השאלה לאורך כל התשובות שלה
      [1, 2, 3].forEach(col => ws.mergeCells(start, col, sum.number, col));
      ws.getCell(start, 3).font = { bold: true };
      ws.getCell(start, 1).font = { bold: true, size: 13 };
      ws.addRow([]);
    }
    ws.views = [{ rightToLeft: true, state: 'frozen', ySplit: 4 }];
  }

  // ---------- פירוט מלא ----------
  {
    const ws = sheet(wb, 'פירוט מלא', [22, 14, 8, 9, 40, 8, 28, 10, 10, 10]);
    styleHeader(ws.addRow(['שם', 'טלפון', 'שאלה', 'סוג', 'השאלה', 'הקיש', 'התשובה שבחר', 'נכון?', 'נקודות', 'שניות']));
    for (const r of ranking) {
      for (const q of questions) {
        const a = q.answers.get(r.phone);
        const row = ws.addRow([r.name, r.phone, q.num, q.type === 'quiz' ? 'חידון' : 'סקר', q.text,
          a ? a.key : '', a ? q.options[a.key - 1] : 'לא ענה',
          q.type === 'poll' ? '' : a ? (a.correct ? 'כן' : 'לא') : 'לא ענה',
          q.type === 'poll' ? '' : a ? a.points : 0,
          a ? secs(a.elapsedMs) : '']);
        const c = row.getCell(8);
        if (c.value === 'כן') { c.fill = fill(C.ok); c.font = { color: { argb: C.okText } }; }
        else if (c.value === 'לא') { c.fill = fill(C.bad); c.font = { color: { argb: C.badText } }; }
      }
    }
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: 10 } };
    ws.views = [{ rightToLeft: true, state: 'frozen', ySplit: 1 }];
  }

  return Buffer.from(await wb.xlsx.writeBuffer());
}

module.exports = { buildResultsXlsx };
