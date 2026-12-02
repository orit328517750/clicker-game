// שרת משחק הקליקרים הטלפוני
//
// השרת רץ בענן (או במחשב המקומי) ולא שומר שום קובץ.
// כל מנחה נכנס עם קוד הכניסה, והשאלות, השמות והתוצאות נשמרים בדפדפן שלו.
// רק מנחה אחד יכול להפעיל משחק בכל רגע (כי לכולם יש אותו מספר טלפון).
const fs = require('fs');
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
const lock = { hostId: null, sockets: new Set(), leftAt: 0, activeAt: 0 };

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
  const gate = status => { socket.emit('gate', { status }); socket.disconnect(true); };

  if (!local && !ACCESS_KEY) return gate('closed'); // בענן חייבים להגדיר קוד כניסה
  if (!local && key !== ACCESS_KEY) return gate('auth');
  if (!hostId) return gate('auth');
  if (!canClaim(hostId)) return gate('busy');

  // מנחה חדש תופס את המשחק: מי שהיה לפניו מקבל הודעה ומנותק
  const fresh = lock.hostId !== hostId;
  if (fresh) {
    for (const id of lock.sockets) {
      const old = io.sockets.sockets.get(id);
      if (old) { old.emit('gate', { status: 'taken' }); old.disconnect(true); }
    }
    lock.hostId = hostId;
    lock.sockets = new Set();
    console.log('מנחה חדש נכנס למשחק');
  }
  lock.sockets.add(socket.id);
  lock.activeAt = Date.now();
  socket.join('owner');

  socket.on('disconnect', () => {
    lock.sockets.delete(socket.id);
    if (lock.hostId === hostId && lock.sockets.size === 0) lock.leftAt = Date.now();
  });

  socket.emit('build', BUILD_ID);
  socket.emit('welcome', { fresh, defaults: defaults() });
  socket.emit('state', game.state());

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
    csv: () => {
      if (!game.lastCsvContent) throw new Error('אין עדיין תוצאות');
      return { fileName: game.lastCsv, content: game.lastCsvContent };
    },
  };
  socket.on('host', (msg, ack) => {
    if (!lock.sockets.has(socket.id)) return ack && ack({ ok: false, error: 'המשחק עבר למנחה אחר' });
    lock.activeAt = Date.now();
    try {
      const fn = actions[msg && msg.action];
      if (!fn) throw new Error('פעולה לא מוכרת');
      const result = fn(msg.data || {});
      ack && ack({ ok: true, ...(result || {}) });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });
});

game.on('state', s => io.to('owner').emit('state', s));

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
