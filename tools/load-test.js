// בדיקת עומס: הרבה משתתפים מדומים מתקשרים ועונים בבת אחת
//
// הרצה:
//   node tools/load-test.js                                  (שרת מקומי, 50 משתתפים)
//   node tools/load-test.js https://הכתובת.onrender.com קוד  (השרת בענן)
//   node tools/load-test.js <כתובת> <קוד> 50 3              (מספר משתתפים, מספר שאלות)
//
// הסקריפט נכנס כמנחה, "מחייג" את כל המשתתפים לנקודת הקצה של ימות (/yemot)
// עם אותם פרמטרים שימות שולחת, מפעיל כמה שאלות, וכל המשתתפים מקישים בו זמנית.
// בסוף הוא מנתק את כולם, מוחק אותם מהמשחק ומשחרר את הנעילה.
// לא להריץ על השרת בענן כשמנחה אמיתי באמצע משחק.
const { io } = require('socket.io-client');

const BASE = (process.argv[2] || 'http://localhost:3000').replace(/\/+$/, '');
const KEY = process.argv[3] || '';
const N = Number(process.argv[4] || 50);
const QUESTIONS = Number(process.argv[5] || 3);

const sleep = ms => new Promise(r => setTimeout(r, ms));
const times = [];
let errors = 0;

// משתתף מדומה: שומר את כל המשתנים שנשלחו בשיחה, כמו ימות
function makeCaller(i) {
  const phone = '05' + String(90000000 + i).padStart(8, '0');
  return { phone, callId: 'loadtest-' + i + '-' + Date.now(), vars: {}, pending: null, last: '' };
}

async function call(c, extra = {}) {
  const params = new URLSearchParams({ ApiPhone: c.phone, ApiCallId: c.callId, ...c.vars, ...extra });
  const t0 = Date.now();
  try {
    const res = await fetch(`${BASE}/yemot?${params}`);
    const body = await res.text();
    times.push(Date.now() - t0);
    if (!res.ok) throw new Error('HTTP ' + res.status);
    c.last = body;
    const m = /^read=[^=]+=(k\d+),/.exec(body);
    c.pending = m ? m[1] : null;
    return body;
  } catch (e) {
    errors++;
    times.push(Date.now() - t0);
    c.last = 'שגיאה: ' + e.message;
    return '';
  }
}

async function answer(c, key) {
  if (!c.pending) { errors++; return ''; }
  c.vars[c.pending] = String(key);
  return call(c);
}

function connectHost() {
  return new Promise((resolve, reject) => {
    const hostId = 'loadtest-host-' + Date.now();
    const socket = io(BASE, { auth: { key: KEY, hostId } });
    let state = null;
    socket.on('state', s => { state = s; });
    socket.on('gate', g => reject(new Error('הכניסה נחסמה: ' + g.status + (g.status === 'busy' ? ' (מנחה אחר באמצע משחק)' : ''))));
    socket.on('connect_error', e => reject(new Error('אין חיבור לשרת: ' + e.message)));
    socket.on('welcome', () => {
      const send = (action, data) => new Promise((res, rej) =>
        socket.timeout(15000).emit('host', { action, data }, (err, r) => (err ? rej(err) : r.ok ? res(r) : rej(new Error(r.error)))));
      resolve({ socket, send, state: () => state });
    });
  });
}

const stats = label => {
  const s = [...times].sort((a, b) => a - b);
  const pct = p => s[Math.min(s.length - 1, Math.floor(s.length * p))];
  console.log(`  ${label}: ${s.length} פניות, חציון ${pct(0.5)}ms, 95% עד ${pct(0.95)}ms, הכי איטית ${s[s.length - 1]}ms, שגיאות ${errors}`);
  times.length = 0;
};

async function waitFor(host, cond, ms = 5000) {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (host.state() && cond(host.state())) return true; await sleep(100); }
  return false;
}

(async () => {
  console.log(`בדיקת עומס מול ${BASE} עם ${N} משתתפים ו-${QUESTIONS} שאלות\n`);
  let ok = true;
  const fail = msg => { ok = false; console.log('  ✗ ' + msg); };

  // מעירים את השרת (בענן הוא עלול לישון)
  const t0 = Date.now();
  const ping = await fetch(BASE + '/ping').then(r => r.text()).catch(e => 'שגיאה: ' + e.message);
  console.log(`השרת ענה "${ping}" תוך ${Date.now() - t0}ms`);

  const host = await connectHost();
  await host.send('sync', { names: {} });
  await waitFor(host, s => s.phase === 'lobby');
  console.log('נכנסתי כמנחה. שלב: ' + host.state().phase);

  // כולם מחייגים בבת אחת
  const callers = Array.from({ length: N }, (_, i) => makeCaller(i));
  await Promise.all(callers.map(c => call(c)));
  stats('חיוג');
  await waitFor(host, s => s.players.filter(p => p.connected).length >= N);
  const joined = host.state().players.filter(p => p.connected && p.phone.startsWith('0590')).length;
  joined === N ? console.log(`  ✓ כל ${N} המשתתפים מופיעים במסך`) : fail(`רק ${joined} מתוך ${N} מופיעים במסך`);

  // התחל -> הוראות -> מוכנים -> שאלה ראשונה
  await host.send('start');
  while (host.state().phase !== 'open') { await host.send('next'); await sleep(200); }

  const total = Math.min(QUESTIONS, host.state().total);
  for (let q = 0; q < total; q++) {
    await waitFor(host, s => s.phase === 'open');
    const st = host.state();
    console.log(`\nשאלה ${q + 1}: ${st.question.text}`);
    const opts = st.question.options.length;
    // כולם מקישים באותו רגע
    await Promise.all(callers.map(c => answer(c, 1 + Math.floor(Math.random() * opts))));
    stats('הקשות');
    const received = callers.filter(c => /received|updated|נקלטה|עודכנה|m-1006/.test(c.last)).length;
    received === N ? console.log(`  ✓ כל ${N} שמעו "התשובה נקלטה"`) : fail(`רק ${received} שמעו אישור. לדוגמה: ${callers.find(c => !/received|updated/.test(c.last))?.last}`);
    await waitFor(host, s => s.answeredCount >= N);
    host.state().answeredCount === N ? console.log(`  ✓ המסך מראה ${N} עונים`) : fail(`המסך מראה רק ${host.state().answeredCount} עונים`);

    // כולם מקישים שוב: בחידון אמור לחזור "כבר ענית"
    await Promise.all(callers.map(c => answer(c, 1)));
    stats('הקשה שנייה');

    await host.send('reveal');
    if (q < total - 1) {
      await host.send('next');
      if (host.state().phase === 'leaderboard') await host.send('next');
    }
  }

  await host.send('end');
  await waitFor(host, s => s.phase === 'ended');
  const res = await host.send('results').catch(e => ({ error: e.message }));
  res.base64 ? console.log(`\n  ✓ קובץ תוצאות (אקסל) נוצר: ${res.fileName}, ${Math.round(res.base64.length * 3 / 4 / 1024)}KB`) : fail('לא נוצר קובץ תוצאות: ' + res.error);

  // ניקוי: ניתוק ומחיקה של המשתתפים המדומים
  await Promise.all(callers.map(c => call(c, { hangup: 'yes' })));
  for (const c of callers) await host.send('remove', { phone: c.phone }).catch(() => {});
  await host.send('reset').catch(() => {});
  host.socket.disconnect();

  console.log(errors === 0 && ok ? '\n✅ הבדיקה עברה' : `\n❌ הבדיקה נכשלה (${errors} שגיאות)`);
  process.exit(errors === 0 && ok ? 0 : 1);
})().catch(e => { console.error('\n❌ ' + e.message); process.exit(1); });
