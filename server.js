// שרת משחק הקליקרים הטלפוני
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');
const Game = require('./game');
const createYemotHandler = require('./yemot');

const config = require('./config.json');
const PORT = process.env.PORT || config.port || 3000;

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const game = new Game(config);
const handleYemot = createYemotHandler(game, config);

// בקשה שהגיעה דרך ngrok (מהאינטרנט) ולא ישירות מהמחשב הזה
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

// ---------- מסכים מקומיים בלבד ----------
app.use((req, res, next) => {
  if (isRemote(req.headers)) return res.status(403).type('text/plain; charset=utf-8').send('מסך המנחה זמין רק מהמחשב המקומי');
  next();
});
app.get('/', (req, res) => res.redirect('/host.html'));

// ---------- API למסך הניהול ----------
const api = express.Router();
api.use(express.json({ limit: '1mb' }));
const wrap = fn => (req, res) => {
  try { res.json({ ok: true, ...(fn(req) || {}) }); }
  catch (e) { res.status(400).json({ ok: false, error: e.message }); }
};
api.get('/names', wrap(() => ({ names: game.namesList() })));
api.post('/names', wrap(req => { game.rename(req.body.phone, req.body.name); }));
api.delete('/names/:phone', wrap(req => { game.deleteName(req.params.phone); }));
api.get('/questions', wrap(() => ({ data: JSON.parse(require('fs').readFileSync(game.questionsPath(), 'utf8')), phase: game.phase })));
api.put('/questions', wrap(req => game.saveQuestions(req.body)));
app.use('/api', api);
app.use('/results', express.static(path.join(__dirname, 'results')));
app.use(express.static(path.join(__dirname, 'public'), {
  setHeaders: res => res.setHeader('Cache-Control', 'no-cache, must-revalidate'),
}));

// ---------- Socket.io ----------
// מזהה גרסה: משתנה בכל הפעלה של השרת, כדי שהדפדפן ייטען מחדש ויקבל את הקוד העדכני
const BUILD_ID = String(Date.now());

io.on('connection', socket => {
  const local = !isRemote(socket.handshake.headers);
  socket.emit('build', BUILD_ID);
  socket.emit('state', game.state());
  if (!local) return; // רק צפייה

  const actions = {
    start: () => game.start(),
    reveal: () => game.reveal(),
    leaderboard: () => game.showLeaderboard(),
    next: () => game.next(),
    pause: () => game.togglePause(),
    end: () => game.end(),
    reset: () => game.resetGame(),
    rename: d => game.rename(d.phone, d.name),
    remove: d => game.removePlayer(d.phone),
    reloadQuestions: () => {
      if (game.phase !== 'lobby' && game.phase !== 'ended') throw new Error('אפשר לטעון שאלות רק במסך הפתיחה');
      game.loadQuestions();
      game.resetGame();
    },
  };
  socket.on('host', (msg, ack) => {
    try {
      const fn = actions[msg && msg.action];
      if (!fn) throw new Error('פעולה לא מוכרת');
      fn(msg.data || {});
      ack && ack({ ok: true });
    } catch (e) {
      ack && ack({ ok: false, error: e.message });
    }
  });
});

game.on('state', s => io.emit('state', s));

server.listen(PORT, () => {
  console.log('===========================================');
  console.log(` מסך מנחה:   http://localhost:${PORT}/host.html`);
  console.log(` סימולציה:   http://localhost:${PORT}/sim.html`);
  console.log(` כתובת לימות: ${config.publicUrl}${config.yemot.path}`);
  console.log(` נטענו ${game.questions.length} שאלות`);
  console.log('===========================================');
});
