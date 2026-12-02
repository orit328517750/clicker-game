// שרת משחק הקליקרים הטלפוני
//
// השרת רץ בענן (או במחשב המקומי) ולא שומר שום קובץ.
// כל מנחה נכנס עם קוד הכניסה, והשאלות, השמות והתוצאות נשמרים בדפדפן שלו.
// רק מנחה אחד יכול להפעיל משחק בכל רגע (כי לכולם יש אותו מספר טלפון).
const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const Game = require('./game');
const createYemotHandler = require('./yemot');

const config = require('./config.json');
const PORT = process.env.PORT || config.port || 3000;
// קוד הכניסה למנחים. בענן מגדירים אותו במשתנה הסביבה ACCESS_KEY
const ACCESS_KEY = process.env.ACCESS_KEY || config.accessKey || '';
if (process.env.YEMOT_TOKEN) config.yemot.token = process.env.YEMOT_TOKEN;
const PUBLIC_URL = process.env.RENDER_EXTERNAL_URL || config.publicUrl || '';

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const game = new Game(config);
const handleYemot = createYemotHandler(game, config);

// בקשה שהגיעה מהאינטרנט (דרך ngrok או דרך השרת בענן) ולא ישירות מהמחשב הזה
const isRemote = headers => !!(headers['x-forwarded-for'] || headers['x-forwarded-host']);

// ---------- ימות המשיח ----------
app.all(config.yemot.path, express.urlencoded({ extended: false }), express.json(), (req, res) => {
  const params = { ...req.query, ...(req.body || {}) };
  let result;
  try {
    result = handleYemot(params);
  } catch (e) {
    console.error('שגיאה בטיפול בפנייה מימות:', e);
    result = { body: 'read=m-1006=kerr' + Date.now() + ',no,1,1,10,No,yes,yes,,1.2.3.4,1,Ok,None,,no' };
  }
  if (result.log) console.log(`[ימות] ${result.log}`);
  res.type('text/plain; charset=utf-8').send(result.body);
});

// ---------- השכרות: קישורים שפגים בזמן ----------
// קישור השכרה הוא קוד כניסה שבתוכו שם הלקוח, שעת ההתחלה ושעת הסיום, עם חתימה של הקוד הראשי.
// לכן אין צורך לשמור את ההשכרות בשרת, ואי אפשר לשנות את השעות בלי שהחתימה תיפסל.
// החלפת הקוד הראשי (ACCESS_KEY) מבטלת את כל הקישורים שנוצרו לפניה.
// שני קישורים לשעות חופפות (למשל לקוחה ביטלה ונכנסה אחרת במקומה): הקישור שנוצר מאוחר יותר קודם.
const RENTAL_GRACE_MS = Number(process.env.RENTAL_GRACE_SEC || 15 * 60) * 1000; // אחרי שעת הסיום: אפשר רק לסיים את המשחק שכבר התחיל
const MAX_RENTAL_MS = 7 * 24 * 60 * 60 * 1000;
const rentalSig = payload => crypto.createHmac('sha256', ACCESS_KEY).update('rental:' + payload).digest('base64url').slice(0, 22);

function signRental({ name, start, end }) {
  const payload = Buffer.from(JSON.stringify({ n: name, s: start, e: end, c: Date.now() })).toString('base64url');
  return `r.${payload}.${rentalSig(payload)}`;
}

// מחזיר { name, start, end } לקישור השכרה תקין, או null
function readRental(key) {
  if (!ACCESS_KEY || typeof key !== 'string' || !key.startsWith('r.')) return null;
  const [, payload, sig] = key.split('.');
  if (!payload || !sig) return null;
  const good = Buffer.from(rentalSig(payload));
  const got = Buffer.from(sig);
  if (good.length !== got.length || !crypto.timingSafeEqual(good, got)) return null;
  try {
    const d = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!Number.isFinite(d.s) || !Number.isFinite(d.e)) return null;
    return { id: sig, name: String(d.n || ''), start: d.s, end: d.e, created: Number(d.c) || 0 };
  } catch { return null; }
}

// קישורים שהוחלפו בקישור חדש יותר לאותן שעות (בזיכרון. אחרי הפעלה מחדש של השרת
// הקישור החדש פשוט מוציא שוב את הישן ברגע שהוא נכנס)
const replacedRentals = new Set();
const overlaps = (a, b) => a.start < b.end && b.start < a.end;

const inGame = () => game.phase !== 'lobby' && game.phase !== 'ended';

// null = אפשר להיכנס. אחרי שעת הסיום נכנס רק מי שכבר מפעיל משחק (למשל רענון של הדף), עד סוף 15 הדקות
function rentalBlock(r, hostId) {
  const now = Date.now();
  if (now < r.start) return 'early';
  if (now < r.end) return null;
  if (now < r.end + RENTAL_GRACE_MS && lock.hostId === hostId && game.phase !== 'lobby') return null;
  return 'expired';
}

// מסך ההשכרות: יצירת קישור. רק עם הקוד הראשי (או מהמחשב הזה)
const rentalAuth = (req, res) => {
  if (!ACCESS_KEY) { res.status(400).json({ ok: false, error: 'לא הוגדר קוד ראשי בשרת, ולכן אי אפשר ליצור קישורי השכרה' }); return false; }
  const local = !isRemote(req.headers);
  if (!local && (req.body || {}).key !== ACCESS_KEY) { res.status(401).json({ ok: false, error: 'הקוד הראשי לא נכון' }); return false; }
  return true;
};
app.post('/api/rental/check', express.json(), (req, res) => {
  if (rentalAuth(req, res)) res.json({ ok: true, phone: config.phoneNumber || '', brand: config.brandName || '' });
});
app.post('/api/rental', express.json(), (req, res) => {
  if (!rentalAuth(req, res)) return;
  const name = String(req.body.name || '').trim().slice(0, 60);
  const start = Number(req.body.start), end = Number(req.body.end);
  if (!name) return res.status(400).json({ ok: false, error: 'חסר שם לקוח' });
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return res.status(400).json({ ok: false, error: 'שעת הסיום צריכה להיות אחרי שעת ההתחלה' });
  if (end - start > MAX_RENTAL_MS) return res.status(400).json({ ok: false, error: 'השכרה יכולה להיות עד 7 ימים' });
  res.json({ ok: true, token: signRental({ name, start, end }) });
});

// ---------- דפים ----------
// הדפים עצמם פתוחים, אבל בלי קוד כניסה הם לא מקבלים שום נתון
app.get('/', (req, res) => res.redirect('/host.html' + (req.query.key ? '?key=' + encodeURIComponent(req.query.key) : '')));
// הדפדפן של המנחה פונה לכאן מדי כמה דקות, כדי שהשרת החינמי לא יירדם באמצע משחק
app.get('/ping', (req, res) => res.type('text/plain').send('ok'));
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: res => res.setHeader('Cache-Control', 'no-cache, must-revalidate'),
}));

// ---------- נעילה: מנחה אחד בכל רגע ----------
const RELEASE_AFTER_LEFT_MS = 3 * 60 * 1000;  // מנחה שיצא באמצע משחק: המשחק משתחרר אחרי 3 דקות
const RELEASE_AFTER_IDLE_MS = 30 * 60 * 1000; // מסך פתיחה או סיום פתוח בלי פעולה: משתחרר אחרי 30 דקות
const lock = { hostId: null, rental: null, sockets: new Set(), leftAt: 0, activeAt: 0 };

function canClaim(hostId) {
  if (!lock.hostId || lock.hostId === hostId) return true;
  const idlePhase = game.phase === 'lobby' || game.phase === 'ended';
  const now = Date.now();
  if (lock.sockets.size === 0) return idlePhase || now - lock.leftAt > RELEASE_AFTER_LEFT_MS;
  return idlePhase && now - lock.activeAt > RELEASE_AFTER_IDLE_MS;
}

// מה שמגיע עם הפרויקט, למנחה שעוד אין לו שאלות או שמות בדפדפן.
// names.json קיים רק במחשב המקומי (הוא לא עולה ל-GitHub)
function defaults() {
  let names = null;
  try { names = JSON.parse(fs.readFileSync(path.join(__dirname, 'names.json'), 'utf8')); } catch { /* אין */ }
  return { questions: game.defaultQuestions(), names };
}

// ---------- Socket.io ----------
// מזהה גרסה: משתנה בכל הפעלה של השרת, כדי שהדפדפן ייטען מחדש ויקבל את הקוד העדכני
const BUILD_ID = String(Date.now());

io.on('connection', socket => {
  const { key, hostId } = socket.handshake.auth || {};
  const local = !isRemote(socket.handshake.headers);
  const gate = (status, extra) => { socket.emit('gate', { status, ...extra }); socket.disconnect(true); };

  const rental = readRental(key);
  // takeover: לקוח בזמן ההשכרה שלו נכנס גם אם המשחק תפוס.
  //   'replace' – קישור חדש יותר לאותן שעות מחליף את הקישור הישן (גם באמצע משחק)
  //   'idle'    – המשחק תפוס בידי מסך שלא באמצע משחק: הקוד הראשי, או השכרה שהזמן שלה כבר נגמר
  let takeover = false;
  if (rental) {
    if (replacedRentals.has(rental.id)) return gate('replaced', { rental });
    const blocked = rentalBlock(rental, hostId);
    if (blocked) return gate(blocked, { rental });
    const cur = lock.hostId && lock.hostId !== hostId ? lock.rental : null;
    if (cur && cur.id !== rental.id && overlaps(cur, rental)) {
      if (rental.created < cur.created) return gate('replaced', { rental });
      if (rental.created > cur.created) takeover = 'replace';
    }
    if (!takeover && lock.hostId && lock.hostId !== hostId && !inGame() && Date.now() < rental.end &&
        (!lock.rental || Date.now() >= lock.rental.end)) takeover = 'idle';
  } else {
    if (!local && !ACCESS_KEY) return gate('closed'); // בענן חייבים להגדיר קוד כניסה
    if (!local && key !== ACCESS_KEY) return gate('auth');
  }
  if (!hostId) return gate('auth');
  if (!takeover && !canClaim(hostId)) return gate('busy');

  // מנחה חדש תופס את המשחק: מי שהיה לפניו מקבל הודעה ומנותק
  const fresh = lock.hostId !== hostId;
  if (fresh) {
    if (takeover === 'replace') {
      replacedRentals.add(lock.rental.id);
      console.log(`השכרה: הקישור של ${lock.rental.name} הוחלף בקישור של ${rental.name}`);
    }
    for (const id of lock.sockets) {
      const old = io.sockets.sockets.get(id);
      if (old) {
        const r = old.data.rental;
        const status = takeover === 'replace' ? 'replaced' : r && Date.now() >= r.end ? 'expired' : 'taken';
        old.emit('gate', { status, rental: r });
        old.disconnect(true);
      }
    }
    lock.hostId = hostId;
    lock.rental = rental;
    lock.sockets = new Set();
    console.log('מנחה חדש נכנס למשחק');
  }
  lock.sockets.add(socket.id);
  lock.activeAt = Date.now();
  socket.join('owner');
  socket.data.rental = rental;
  socket.data.hostId = hostId;
  if (fresh && rental) console.log(`השכרה: ${rental.name} נכנס/ה למשחק`);

  socket.on('disconnect', () => {
    lock.sockets.delete(socket.id);
    if (lock.hostId === hostId && lock.sockets.size === 0) lock.leftAt = Date.now();
  });

  socket.emit('build', BUILD_ID);
  socket.emit('welcome', { fresh, defaults: defaults() });
  socket.emit('state', game.state());
  if (rental) socket.emit('rental', { ...rental, graceEnd: rental.end + RENTAL_GRACE_MS, now: Date.now() });

  const actions = {
    // הדפדפן שולח את השמות והשאלות שלו. מנחה חדש מתחיל משחק נקי עם השאלות שלו
    sync: d => {
      game.setNames(d.names);
      if (fresh && !socket.data.synced) {
        if (d.questions) {
          try { game.setQuestions(d.questions, true); } catch (e) { game.loadQuestions(); throw e; }
        } else game.loadQuestions();
        game.resetGame();
      }
      socket.data.synced = true;
    },
    setNames: d => game.setNames(d.names),
    setQuestions: d => game.setQuestions(d.questions),
    start: () => game.start(),
    reveal: () => game.reveal(),
    leaderboard: () => game.showLeaderboard(),
    next: () => game.next(),
    pause: () => game.togglePause(),
    end: () => game.end(),
    reset: () => game.resetGame(),
    remove: d => game.removePlayer(d.phone),
    results: () => game.buildResults(), // קובץ אקסל, base64
  };
  socket.on('host', async (msg, ack) => {
    if (!lock.sockets.has(socket.id)) return ack && ack({ ok: false, error: 'המשחק עבר למנחה אחר' });
    lock.activeAt = Date.now();
    try {
      // אחרי שעת הסיום של ההשכרה אפשר רק לסיים את המשחק הנוכחי, לא להתחיל חדש
      const r = socket.data.rental;
      const action = msg && msg.action;
      if (r && Date.now() >= r.end && (action === 'start' || action === 'reset' || (action === 'next' && game.phase === 'lobby'))) {
        throw new Error('תקופת ההשכרה הסתיימה. אפשר רק לסיים את המשחק הנוכחי');
      }
      const fn = actions[action];
      if (!fn) throw new Error('פעולה לא מוכרת');
      const result = await fn(msg.data || {});
      ack && ack({ ok: true, ...(result || {}) });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });
});

game.on('state', s => io.to('owner').emit('state', s));

// השכרה שהזמן שלה נגמר: מי שבמסך הפתיחה יוצא מיד, ומי שבאמצע משחק יוצא אחרי 15 דקות
setInterval(() => {
  const now = Date.now();
  for (const s of io.sockets.sockets.values()) {
    const r = s.data.rental;
    if (!r || now < r.end) continue;
    if (now < r.end + RENTAL_GRACE_MS && game.phase !== 'lobby') continue;
    if (lock.hostId === s.data.hostId) {
      if (inGame()) game.end(); // המשתתפים בטלפון שומעים שהמשחק הסתיים
      lock.hostId = null;
      lock.rental = null;
      console.log(`השכרה: הזמן של ${r.name} הסתיים`);
    }
    s.emit('gate', { status: 'expired', rental: r });
    s.disconnect(true);
  }
}, 15 * 1000);

// ---------- הגנה מקריסה ----------
// שגיאה בבקשה אחת מחזירה תשובת שגיאה, ולא מפילה את השרת
app.use((err, req, res, next) => {
  console.error('שגיאה בבקשה', req.method, req.path, err);
  if (res.headersSent) return next(err);
  res.status(500).type('text/plain; charset=utf-8').send('שגיאה זמנית');
});
// שגיאה שלא נתפסה בשום מקום (למשל בטיימר של שאלה): רושמים ביומן וממשיכים,
// כדי שמשחק שרץ ושיחות שמחוברות לא ייפלו בגלל תקלה אחת
process.on('uncaughtException', e => console.error('שגיאה לא צפויה (השרת ממשיך לרוץ):', e));
process.on('unhandledRejection', e => console.error('שגיאה לא צפויה בפעולה (השרת ממשיך לרוץ):', e));

server.listen(PORT, () => {
  console.log('===========================================');
  console.log(` מסך מנחה:   http://localhost:${PORT}/host.html`);
  console.log(` סימולציה:   http://localhost:${PORT}/sim.html`);
  console.log(` כתובת לימות: ${PUBLIC_URL}${config.yemot.path}`);
  console.log(` קוד כניסה:  ${ACCESS_KEY ? 'מוגדר' : 'לא מוגדר (כניסה רק מהמחשב המקומי)'}`);
  console.log(` נטענו ${game.questions.length} שאלות`);
  console.log('===========================================');
});
