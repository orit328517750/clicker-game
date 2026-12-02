// קובץ התוצאות באקסל (xlsx), בארבעה גיליונות:
//   מנצחים        - הדירוג: מקום, שם, ניקוד, כמה צדק, זמן תגובה ממוצע. שלושת הראשונים בצבע
//   מה כל אחד ענה - שורה לכל משתתף, עמודה לכל שאלה, והתשובה שבחר במילים (ירוק = צדק, אדום = טעה)
//   סיכום שאלות   - לכל שאלה: כמה בחרו כל תשובה, ומה הייתה התשובה הנכונה
//   פירוט מלא     - שורה לכל הקשה, עם סינון, למי שרוצה למיין ולחפש
//
// הקובץ נכתב שורה אחרי שורה (stream), ולא נבנה כולו בזיכרון: במשחק של 1000 משתתפים
// ו-30 שאלות בנייה בזיכרון תפסה כמעט 500MB, יותר ממה שיש לשרת החינמי.
const ExcelJS = require('exceljs');
const { PassThrough } = require('stream');

const C = {
  head: 'FF7A0E24', headText: 'FFFFFFFF',
  title: 'FF7A0E24',
  gold: 'FFFFE38A', silver: 'FFE4E4E4', bronze: 'FFF6C9A0',
  ok: 'FFC6EFCE', okText: 'FF006100',
  bad: 'FFFFC7CE', badText: 'FF9C0006',
  none: 'FFF2F2F2', noneText: 'FF808080',
  poll: 'FFDDEBF7',
  keyRow: 'FFEFF7EA',
  border: 'FFBFBFBF',
};
// סגנונות משותפים (אובייקט אחד לכל סגנון, לא חדש לכל תא)
const fill = argb => ({ type: 'pattern', pattern: 'solid', fgColor: { argb } });
const F = Object.fromEntries(Object.entries(C).map(([k, v]) => [k, fill(v)]));
const thin = { style: 'thin', color: { argb: C.border } };
const BOX = { top: thin, bottom: thin, left: thin, right: thin };
const CENTER = { horizontal: 'center', vertical: 'middle', wrapText: true };
const RIGHT = { horizontal: 'right', vertical: 'middle', wrapText: true };
const FONT = {
  head: { bold: true, color: { argb: C.headText } },
  ok: { color: { argb: C.okText } }, okBold: { bold: true, color: { argb: C.okText } },
  bad: { color: { argb: C.badText } },
  none: { color: { argb: C.noneText }, italic: true },
  bold: { bold: true }, sub: { color: { argb: 'FF595959' } }, note: { italic: true, color: { argb: 'FF595959' } },
};
const MEDALS = ['🥇', '🥈', '🥉'];
const pct = (n, d) => (d ? n / d : 0);
const secs = ms => Math.round(ms / 100) / 10;

// תאים 1..n בשורה: מסגרת ויישור לאמצע
function frame(row, n) {
  for (let i = 1; i <= n; i++) { const c = row.getCell(i); c.border = BOX; c.alignment = CENTER; }
}

function styleHeader(row, n) {
  for (let i = 1; i <= n; i++) {
    const c = row.getCell(i);
    c.fill = F.head; c.font = FONT.head; c.alignment = CENTER; c.border = BOX;
  }
  row.height = 32;
}

// שתי שורות כותרת בראש הגיליון
function titleRows(ws, title, sub, cols) {
  const t = ws.addRow([title]);
  t.getCell(1).font = { bold: true, size: 16, color: { argb: C.title } };
  t.getCell(1).alignment = { horizontal: 'right' };
  t.height = 26;
  ws.mergeCells(1, 1, 1, cols);
  const s = ws.addRow([sub]);
  s.getCell(1).font = FONT.sub;
  s.getCell(1).alignment = { horizontal: 'right' };
  ws.mergeCells(2, 1, 2, cols);
  t.commit(); s.commit();
}

function sheet(wb, name, widths, frozen) {
  const ws = wb.addWorksheet(name, { views: [{ rightToLeft: true, state: 'frozen', ...frozen }] });
  ws.columns = widths.map(width => ({ width }));
  return ws;
}

/**
 * @param {object} d
 * @param {string} d.title       שם המשחק
 * @param {Date}   d.date
 * @param {Array}  d.questions   השאלות שנשאלו בפועל: {num, type, text, options, correct, answers: Map(phone -> {key, elapsedMs, correct, points})}
 * @param {Array}  d.ranking     המשתתפים לפי הדירוג: {name, phone, score, correctCount}
 * @returns {Promise<Buffer>}
 */
async function buildResultsXlsx({ title, date, questions, ranking }) {
  const out = new PassThrough();
  const chunks = [];
  out.on('data', c => chunks.push(c));
  const done = new Promise((resolve, reject) => { out.on('end', resolve); out.on('error', reject); });

  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true, useSharedStrings: false });
  wb.creator = 'חידון בקליק';
  wb.created = date;
  const when = date.toLocaleString('he-IL', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Asia/Jerusalem' });
  const quizzes = questions.filter(q => q.type === 'quiz');
  const optText = (q, k) => `${k}. ${q.options[k - 1]}`;

  // ---------- מנצחים ----------
  {
    const ws = sheet(wb, 'מנצחים', [10, 24, 15, 11, 16, 12, 16, 14], { ySplit: 4 });
    const winner = ranking[0];
    titleRows(ws, `${title} – תוצאות`, `${when} · ${ranking.length} משתתפים · ${questions.length} שאלות (${quizzes.length} חידון, ${questions.length - quizzes.length} סקר)` +
      (winner && winner.score > 0 ? ` · המנצח/ת: ${winner.name} עם ${winner.score} נקודות` : ''), 8);
    ws.addRow([]).commit();
    const h = ws.addRow(['מקום', 'שם', 'טלפון', 'ניקוד', 'תשובות נכונות', 'אחוז הצלחה', 'זמן תגובה ממוצע (שניות)', 'ענה על']);
    styleHeader(h, 8); h.commit();
    ranking.forEach((r, i) => {
      let answered = 0, timeSum = 0, timeN = 0;
      for (const q of questions) {
        const a = q.answers.get(r.phone);
        if (!a) continue;
        answered++;
        if (q.type === 'quiz') { timeSum += a.elapsedMs; timeN++; }
      }
      const medal = i < 3 && r.score > 0;
      const row = ws.addRow([
        medal ? `${MEDALS[i]} ${i + 1}` : i + 1,
        r.name, r.phone, r.score,
        `${r.correctCount} מתוך ${quizzes.length}`,
        pct(r.correctCount, quizzes.length),
        timeN ? secs(timeSum / timeN) : null,
        `${answered} מתוך ${questions.length}`,
      ]);
      frame(row, 8);
      row.getCell(2).alignment = RIGHT;
      row.getCell(6).numFmt = '0%';
      if (medal) {
        const f = [F.gold, F.silver, F.bronze][i];
        const font = { bold: true, size: i === 0 ? 13 : 11 };
        for (let c = 1; c <= 8; c++) { row.getCell(c).fill = f; row.getCell(c).font = font; }
        row.height = i === 0 ? 24 : 20;
      }
      row.commit();
    });
    if (!ranking.length) ws.addRow(['אין משתתפים']).commit();
    ws.commit();
  }

  // ---------- מה כל אחד ענה ----------
  {
    const n = 4 + questions.length;
    const ws = sheet(wb, 'מה כל אחד ענה', [8, 22, 14, 10, ...questions.map(() => 26)], { xSplit: 2, ySplit: 5 });
    titleRows(ws, 'מה כל אחד ענה', 'ירוק = ענה נכון (ובסוגריים הנקודות שקיבל) · אדום = טעה · אפור = לא ענה · כחול = סקר, אין תשובה נכונה', n);
    ws.addRow([]).commit();
    const h = ws.addRow(['מקום', 'שם', 'טלפון', 'ניקוד', ...questions.map(q => `שאלה ${q.num}${q.type === 'poll' ? ' (סקר)' : ''}\n${q.text}`)]);
    styleHeader(h, n); h.height = 60; h.commit();
    // שורה מתחת לכותרת: התשובה הנכונה
    const key = ws.addRow(['', 'התשובה הנכונה', '', '', ...questions.map(q => (q.type === 'quiz' ? '✓ ' + optText(q, q.correct) : '—'))]);
    for (let i = 1; i <= n; i++) { const c = key.getCell(i); c.font = FONT.okBold; c.alignment = CENTER; c.border = BOX; c.fill = F.keyRow; }
    key.commit();
    ranking.forEach((r, i) => {
      const row = ws.addRow([i + 1, r.name, r.phone, r.score]);
      frame(row, 4);
      row.getCell(2).alignment = RIGHT;
      row.getCell(2).font = FONT.bold;
      questions.forEach((q, j) => {
        const c = row.getCell(5 + j);
        const a = q.answers.get(r.phone);
        c.border = BOX; c.alignment = CENTER;
        if (!a) { c.value = 'לא ענה'; c.fill = F.none; c.font = FONT.none; }
        else if (q.type === 'poll') { c.value = optText(q, a.key); c.fill = F.poll; }
        else if (a.correct) { c.value = `✓ ${optText(q, a.key)} (+${a.points})`; c.fill = F.ok; c.font = FONT.ok; }
        else { c.value = `✗ ${optText(q, a.key)}`; c.fill = F.bad; c.font = FONT.bad; }
      });
      row.commit();
    });
    ws.commit();
  }

  // ---------- סיכום שאלות ----------
  {
    const ws = sheet(wb, 'סיכום שאלות', [8, 9, 44, 30, 12, 10, 12], { ySplit: 4 });
    titleRows(ws, 'סיכום שאלות', 'לכל שאלה: כמה בחרו כל תשובה. התשובה הנכונה מסומנת בירוק', 7);
    ws.addRow([]).commit();
    const h = ws.addRow(['שאלה', 'סוג', 'השאלה', 'תשובה', 'כמה בחרו', 'אחוז', 'נכונה?']);
    styleHeader(h, 7); h.commit();
    let rowNum = 4;
    for (const q of questions) {
      const counts = q.options.map(() => 0);
      for (const a of q.answers.values()) counts[a.key - 1]++;
      const answered = q.answers.size;
      const rows = [];
      q.options.forEach((o, k) => {
        const isRight = q.type === 'quiz' && q.correct === k + 1;
        const row = ws.addRow([k === 0 ? q.num : '', k === 0 ? (q.type === 'quiz' ? 'חידון' : 'סקר') : '', k === 0 ? q.text : '',
          `${k + 1}. ${o}`, counts[k], pct(counts[k], answered), isRight ? '✓' : '']);
        frame(row, 7);
        row.getCell(4).alignment = RIGHT;
        row.getCell(6).numFmt = '0%';
        if (isRight) [4, 5, 6, 7].forEach(c => { row.getCell(c).fill = F.ok; row.getCell(c).font = FONT.okBold; });
        rows.push(row);
      });
      const missing = Math.max(0, ranking.length - answered);
      const sum = ws.addRow(['', '', '', q.type === 'quiz'
        ? `ענו ${answered} · צדקו ${counts[q.correct - 1]} (${Math.round(100 * pct(counts[q.correct - 1], answered))}%) · לא ענו ${missing}`
        : `ענו ${answered} · לא ענו ${missing}`]);
      sum.getCell(4).font = FONT.note;
      sum.getCell(4).alignment = { horizontal: 'right' };
      rows.push(sum);
      const start = rowNum + 1, end = rowNum + rows.length;
      ws.mergeCells(end, 4, end, 7);
      // תאי השאלה ממוזגים לאורך כל התשובות שלה
      [1, 2, 3].forEach(col => ws.mergeCells(start, col, end, col));
      rows[0].getCell(1).font = { bold: true, size: 13 };
      rows[0].getCell(3).font = FONT.bold;
      rows.forEach(r => r.commit());
      ws.addRow([]).commit();
      rowNum = end + 1;
    }
    ws.commit();
  }

  // ---------- פירוט מלא ----------
  {
    const ws = sheet(wb, 'פירוט מלא', [22, 14, 8, 9, 40, 8, 28, 10, 10, 10], { ySplit: 1 });
    ws.autoFilter = 'A1:J1';
    const h = ws.addRow(['שם', 'טלפון', 'שאלה', 'סוג', 'השאלה', 'הקיש', 'התשובה שבחר', 'נכון?', 'נקודות', 'שניות']);
    styleHeader(h, 10); h.commit();
    for (const r of ranking) {
      for (const q of questions) {
        const a = q.answers.get(r.phone);
        const row = ws.addRow([r.name, r.phone, q.num, q.type === 'quiz' ? 'חידון' : 'סקר', q.text,
          a ? a.key : '', a ? q.options[a.key - 1] : 'לא ענה',
          q.type === 'poll' ? '' : a ? (a.correct ? 'כן' : 'לא') : 'לא ענה',
          q.type === 'poll' ? '' : a ? a.points : 0,
          a ? secs(a.elapsedMs) : '']);
        const c = row.getCell(8);
        if (c.value === 'כן') { c.fill = F.ok; c.font = FONT.ok; }
        else if (c.value === 'לא') { c.fill = F.bad; c.font = FONT.bad; }
        row.commit();
      }
    }
    ws.commit();
  }

  await wb.commit();
  await done;
  return Buffer.concat(chunks);
}

module.exports = { buildResultsXlsx };
