const socket = Clicker.socket;
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

let state = null;
let prev = null;          // המצב הקודם – כדי לזהות שינויים ולהשמיע צלילים
let timerEnd = 0;         // זמן מקומי (performance.now) שבו הטיימר מסתיים
const RING = 276.46;

// אם השרת הופעל מחדש עם קוד חדש – טוענים את העמוד מחדש
let buildId = null;
socket.on('build', id => { if (buildId && buildId !== id) location.reload(); buildId = id; });
socket.on('connect', () => { $('conn').textContent = 'מחובר'; $('conn').className = 'conn ok'; });
socket.on('disconnect', () => { $('conn').textContent = 'אין חיבור לשרת'; $('conn').className = 'conn bad'; });
socket.on('state', s => {
  prev = state;
  state = s;
  timerEnd = performance.now() + s.remainingMs;
  render();
  react(prev, s);
});

function send(action, data) {
  return Clicker.send(action, data).catch(err => { toast(err.message); });
}

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toast.t);
  toast.t = setTimeout(() => t.classList.remove('show'), 2500);
}

// ---------- צלילים ----------
function updateSoundUi() {
  $('soundBtn').textContent = Sound.enabled ? '🔊' : '🔇';
  $('soundHint').classList.toggle('hide', !Sound.enabled || Sound.ready());
}
$('volume').value = Math.round(Sound.volume * 100);
$('volume').addEventListener('input', e => Sound.setVolume(e.target.value / 100));
$('soundBtn').addEventListener('click', e => { Sound.toggle(); updateSoundUi(); e.currentTarget.blur(); });
Sound.onChange(() => { updateSoundUi(); $('volume').value = Math.round(Sound.volume * 100); });
// הדפדפן מאפשר צלילים רק אחרי לחיצה של המשתמש
['pointerdown', 'keydown'].forEach(ev => addEventListener(ev, () => {
  Sound.unlock();
  setTimeout(() => { updateSoundUi(); if (state) Sound.setMusic(musicFor(state)); }, 50);
}, { capture: true }));
updateSoundUi();

function musicFor(s) {
  if (s.phase === 'lobby' || s.phase === 'rules') return 'lobby';
  if (s.phase === 'ready') return 'ready';
  if (s.phase === 'open') return s.paused ? null : 'question';
  if (s.phase === 'leaderboard') return 'leaderboard';
  if (s.phase === 'ended') return 'victory';
  return null; // closed / reveal – שקט, האפקטים מדברים
}

// מגיב לשינויים: צלילים ואפקטים
function react(p, s) {
  document.body.classList.remove(...[...document.body.classList].filter(c => c.startsWith('phase-')));
  document.body.classList.add('phase-' + s.phase);
  FX.setIntensity({ lobby: 1, rules: 0.8, ready: 1.8, open: 0.6, closed: 0.5, reveal: 1.3, leaderboard: 1.2, ended: 2 }[s.phase] || 1);

  if (!p) { Sound.setMusic(musicFor(s)); return; } // טעינה ראשונה – בלי אפקטים

  const connected = x => x.players.filter(pl => pl.connected).length;
  if (connected(s) > connected(p)) Sound.fx.join();

  const phaseChanged = p.phase !== s.phase || p.qIndex !== s.qIndex;
  if (!phaseChanged && s.phase === 'open' && s.answeredCount > p.answeredCount) {
    Sound.fx.answer(s.answeredCount);
    const before = new Set(p.answeredPhones);
    // כשהרבה עונים בבת אחת מציגים רק חלק מהשמות, כדי שהאנימציה לא תימשך דקות
    s.answeredPhones.filter(ph => !before.has(ph)).slice(0, 8).forEach((ph, i) => {
      const pl = s.players.find(x => x.phone === ph);
      setTimeout(() => floatName(pl ? pl.name : ph), i * 250);
    });
    const box = $('answeredBox');
    box.classList.remove('bump'); void box.offsetWidth; box.classList.add('bump');
  }

  if (phaseChanged) {
    if (s.phase === 'ready') { Sound.fx.start(); setTimeout(() => FX.burst(160), 1100); }
    if (s.phase === 'closed') { Sound.fx.timeUp(); showTimeUp(); }
    if (s.phase === 'reveal') {
      Sound.fx.reveal(s.question.type === 'quiz');
      setTimeout(() => FX.burst(s.question.type === 'quiz' ? 70 : 40, false), 1300);
    }
    if (s.phase === 'ended') {
      downloadResults(); // קובץ התוצאות יורד למחשב של המנחה
      Sound.fx.fanfare();
      setTimeout(() => Sound.fx.applause(), 1500);
      setTimeout(() => FX.burst(220), 1500);
      setTimeout(() => FX.burst(160), 3200);
    }
  }
  Sound.setMusic(musicFor(s));
}

// שם של מי שענה עולה באוויר. המיקום מתחלף בין "מסלולים" כדי שהשמות לא יעלו זה על זה
let lane = 0;
const LANES = [12, 88, 30, 70, 21, 79, 40, 60, 50];
function floatName(name) {
  const el = document.createElement('div');
  el.className = 'floater';
  el.textContent = name;
  el.style.left = (LANES[lane++ % LANES.length] + (Math.random() * 6 - 3)) + '%';
  el.style.setProperty('--sway', (Math.random() * 60 - 30).toFixed(0) + 'px');
  $('floaters').appendChild(el);
  el.addEventListener('animationend', () => el.remove());
}

// "הזמן נגמר": שעון חול קטן מתהפך פעם אחת בתוך עיגול הטיימר
function showTimeUp() {
  const box = $('timerBox');
  box.classList.remove('flip'); void box.offsetWidth; box.classList.add('flip');
}

// ---------- מסך מלא ----------
function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen();
  else document.documentElement.requestFullscreen().catch(() => toast('הדפדפן לא אישר מסך מלא'));
}
$('fullBtn').addEventListener('click', e => { e.currentTarget.blur(); toggleFullscreen(); });
document.addEventListener('fullscreenchange', () => {
  $('fullBtn').textContent = document.fullscreenElement ? '⛶ יציאה ממסך מלא' : '⛶ מסך מלא';
});

// ---------- כפתורים ----------
document.querySelectorAll('[data-action]').forEach(btn => {
  btn.addEventListener('click', () => {
    btn.blur(); // כדי שמקש הרווח לא ילחץ שוב על הכפתור
    const a = btn.dataset.action;
    if (a === 'end' && state.phase !== 'ended' && !confirm('לסיים את המשחק ולשמור תוצאות?')) return;
    if (a === 'reset' && !['lobby', 'rules', 'ready', 'ended'].includes(state.phase) && !confirm('לאפס את המשחק? הניקוד יימחק')) return;
    send(a);
  });
});

document.addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT' || !state) return;
  if (e.code === 'Space' || e.key === 'Enter') { e.preventDefault(); smartNext(); }
  else if (e.key === 'p' || e.key === 'P' || e.key === 'פ') send('pause');
  else if (e.key === 'h' || e.key === 'H' || e.key === 'י') $('controls').classList.toggle('hidden');
  else if (e.key === 'm' || e.key === 'M' || e.key === 'צ') { Sound.toggle(); updateSoundUi(); }
  else if (e.key === 'f' || e.key === 'F' || e.key === 'כ') toggleFullscreen();
});

function smartNext() {
  const p = state.phase;
  if (p === 'lobby') send('start');
  else if (p === 'rules' || p === 'ready') send('next');
  else if (p === 'open' || p === 'closed') send('reveal');
  else if (p === 'reveal' || p === 'leaderboard') send('next');
}

function updateButtons() {
  const p = state.phase;
  const en = {
    start: p === 'lobby',
    reveal: p === 'open' || p === 'closed',
    leaderboard: p === 'reveal' || p === 'closed',
    next: ['rules', 'ready', 'closed', 'reveal', 'leaderboard'].includes(p),
    pause: p === 'open',
    end: p !== 'ended',
    reset: true,
  };
  document.querySelectorAll('[data-action]').forEach(b => { b.disabled = !en[b.dataset.action]; });
  $('pauseBtn').textContent = state.paused ? '▶ המשך' : '⏸ השהה';
  const isLast = state.qIndex >= state.total - 1;
  const quizReveal = p === 'reveal' && state.question && state.question.type === 'quiz';
  document.querySelector('[data-action=next]').textContent =
    p === 'rules' ? 'מוכנים? ◀' : p === 'ready' ? 'לשאלה הראשונה ◀' : p === 'closed' ? 'חשוף תשובה ◀' : quizReveal ? 'שאלה הבאה (דרך לוח הניקוד) ◀' : isLast ? 'למסך הסיום ◀' : 'שאלה הבאה ◀';
}

// ---------- תצוגה ----------
function showScreen(name) {
  document.querySelectorAll('.screen').forEach(s => s.classList.toggle('active', s.id === 'screen-' + name));
}

let lastRendered = '';
function render() {
  const s = state;
  document.querySelectorAll('[data-brand]').forEach(el => { el.textContent = s.brandName; });
  document.title = s.brandName;
  $('phoneSmall').textContent = s.phoneNumber;
  $('phoneBig').textContent = s.phoneNumber;
  $('progress').textContent = s.qIndex >= 0 && s.phase !== 'ended' && s.phase !== 'lobby' ? `${s.title} · שאלה ${s.qIndex + 1} מתוך ${s.total}` : `${s.title} · ${s.total} שאלות`;
  updateButtons();

  // מסך שלם נבנה מחדש רק כשהשלב משתנה, כדי שהאנימציות לא יתחילו מחדש בכל הקשה
  const key = s.phase + ':' + s.qIndex;
  const fresh = key !== lastRendered;
  lastRendered = key;

  if (s.phase === 'lobby') { renderLobby(); showScreen('lobby'); }
  else if (s.phase === 'rules') { renderRules(); showScreen('rules'); }
  else if (s.phase === 'ready') showScreen('ready');
  else if (['open', 'closed', 'reveal'].includes(s.phase)) { renderQuestion(fresh); showScreen('question'); }
  else if (s.phase === 'leaderboard') { if (fresh) renderBoard(); showScreen('leaderboard'); }
  else if (s.phase === 'ended') { if (fresh) renderPodium(); showScreen('ended'); }
}

function renderRules() {
  const sc = state.scoring || {};
  $('rulesMax').textContent = sc.maxPoints != null ? sc.maxPoints : 1000;
  $('rulesMin').textContent = sc.minPoints != null ? sc.minPoints : 500;
}

function renderLobby() {
  const s = state;
  const count = s.players.filter(p => p.connected).length;
  $('lobbyCount').textContent = count;
  const ul = $('lobbyPlayers');
  // הרבה משתתפים: כרטיסים קטנים יותר, כדי שכולם ייכנסו במסך
  ul.classList.toggle('many', count > 30);
  ul.classList.toggle('crowd', count > 80);
  const existing = new Map([...ul.children].filter(li => li.dataset.phone).map(li => [li.dataset.phone, li]));
  const keep = new Set();
  // רק מי שמחובר עכשיו מוצג. כשיש יותר מדי, מוצגים האחרונים שהצטרפו, ועוד כרטיס "ועוד X"
  const MAX_SHOWN = 90;
  const shown = s.players.filter(pl => pl.connected).slice(-MAX_SHOWN);
  for (const p of shown) {
    keep.add(p.phone);
    let li = existing.get(p.phone);
    if (!li) { li = document.createElement('li'); li.dataset.phone = p.phone; li.title = 'לחצו לשינוי שם'; ul.appendChild(li); }
    li.className = p.connected ? '' : 'off';
    li.innerHTML = `${esc(p.name)}<small>${esc(p.phone)}</small>`;
  }
  for (const [ph, li] of existing) if (!keep.has(ph)) li.remove();
  let more = ul.querySelector('li.more');
  if (count > shown.length) {
    if (!more) { more = document.createElement('li'); more.className = 'more'; }
    more.textContent = `+ עוד ${count - shown.length}`;
    ul.prepend(more);
  } else if (more) more.remove();
}

$('lobbyPlayers').addEventListener('click', e => {
  const li = e.target.closest('li');
  if (!li || !li.dataset.phone) return;
  const phone = li.dataset.phone;
  const p = state.players.find(x => x.phone === phone);
  const name = prompt(`שם למשתתף ${phone}\n(כדי להסיר מהמשחק כתבו: מחק)`, p ? p.name : '');
  if (name === null) return;
  if (name.trim() === 'מחק') send('remove', { phone });
  else if (name.trim()) Clicker.setName(phone, name).catch(err => toast(err.message));
});

function renderQuestion(fresh) {
  const s = state, q = s.question;
  const reveal = s.phase === 'reveal';
  const screen = $('screen-question');

  $('qType').textContent = q.type === 'poll' ? 'סקר' : 'חידון';
  $('qType').className = 'badge ' + q.type;
  $('qText').textContent = q.text;
  $('answeredCount').textContent = s.answeredCount;
  $('answeredOf').textContent = s.players.filter(p => p.connected).length;

  let status = '';
  if (s.phase === 'open' && s.paused) status = '⏸ המשחק מושהה';
  else if (s.phase === 'closed') status = 'הזמן הסתיים';
  else if (reveal && q.type === 'quiz') status = `התשובה הנכונה: ${q.correct}. ${q.options[q.correct - 1]}`;
  else if (reveal) status = 'תוצאות הסקר';
  if ($('statusLine').textContent !== status) {
    $('statusLine').textContent = status;
    $('statusLine').classList.remove('soft'); void $('statusLine').offsetWidth; $('statusLine').classList.add('soft');
  }

  // התשובות נבנות מחדש רק בשאלה חדשה או בחשיפה
  const optKey = s.qIndex + ':' + reveal;
  if (fresh || $('options').dataset.key !== optKey) {
    $('options').dataset.key = optKey;
    screen.classList.toggle('with-chart', reveal);
    showImage(q.image);
    $('options').innerHTML = q.options.map((o, i) => {
      const n = i + 1;
      let cls = 'opt o' + n;
      if (reveal && q.type === 'quiz') cls += n === q.correct ? ' correct' : ' dim';
      const cnt = reveal && s.counts ? `<span class="cnt">${s.counts[i]}</span>` : '';
      return `<div class="${cls}"><span class="key">${n}</span><span>${esc(o)}</span>${cnt}</div>`;
    }).join('');
    renderChart(reveal);
  }
  tickTimer();
}

// תמונת השאלה: שמורה בדפדפן הזה (נבחרה במסך הניהול), ולא מגיעה מהשרת
let shownImage = null;
async function showImage(id) {
  const screen = $('screen-question'), img = $('qImage').querySelector('img');
  if (id === shownImage) return;
  shownImage = id;
  const url = id ? await Clicker.images.url(id) : null;
  if (shownImage !== id) return; // בינתיים עברנו לשאלה אחרת
  if (url) img.src = url; else img.removeAttribute('src');
  screen.classList.toggle('with-image', !!url);
}

function renderChart(reveal) {
  const s = state, q = s.question, chart = $('chart');
  chart.classList.toggle('show', reveal);
  if (!reveal || !s.counts) { chart.innerHTML = ''; return; }
  const max = Math.max(1, ...s.counts);
  const total = s.counts.reduce((a, b) => a + b, 0) || 1;
  chart.innerHTML = q.options.map((o, i) =>
    `<div class="bar-wrap"><div class="val">${s.counts[i]} <small>(${Math.round(100 * s.counts[i] / total)}%)</small></div>` +
    `<div class="bar b${i + 1}" style="height:0" data-h="${(85 * s.counts[i] / max).toFixed(1)}%"></div>` +
    `<div class="lbl">${i + 1}. ${esc(o)}</div></div>`
  ).join('');
  // הגרף עולה אחרי התיפוף
  setTimeout(() => chart.querySelectorAll('.bar').forEach(b => { b.style.height = b.dataset.h; }), 1300);
}

let lastSecond = null;
function tickTimer() {
  if (!state || !['open', 'closed', 'reveal'].includes(state.phase)) return;
  const total = state.question.time * 1000;
  let left;
  if (state.phase !== 'open') left = 0;
  else if (state.paused) left = state.remainingMs;
  else left = Math.max(0, timerEnd - performance.now());
  const box = $('timerBox');
  const low = state.phase === 'open' && !state.paused && left <= 5000;
  $('timerText').textContent = state.paused ? 'מושהה' : Math.ceil(left / 1000);
  $('timerRing').style.strokeDashoffset = RING * (1 - left / total);
  box.classList.toggle('low', low);
  box.classList.toggle('paused', !!state.paused);
  box.classList.toggle('ended', state.phase !== 'open');
  if (state.phase === 'open') box.classList.remove('flip');
  Sound.setUrgency(low);
  lastSecond = Math.ceil(left / 1000);
}
setInterval(tickTimer, 200);

function renderBoard() {
  const top = state.ranking.slice(0, 10);
  $('board').innerHTML = top.length ? top.map((r, i) =>
    `<li style="animation-delay:${(top.length - i) * 0.09}s"><span class="nm">${i === 0 ? '👑 ' : ''}${esc(r.name)}</span>` +
    (r.lastPoints ? `<span class="gain">+${r.lastPoints}</span>` : '') +
    `<span class="sc">${r.score}</span></li>`
  ).join('') : '<li><span class="nm">אין משתתפים</span></li>';
}

function renderPodium() {
  const r = state.ranking;
  const order = [1, 0, 2]; // מימין לשמאל: מקום 2, מקום 1 באמצע, מקום 3
  $('podium').innerHTML = order.map(i => {
    const p = r[i];
    if (!p) return `<div class="pod p${i + 1}"></div>`;
    const crown = i === 0 ? '<svg class="crown-win"><use href="#crown"/></svg>' : '';
    return `<div class="pod p${i + 1}">${crown}<div class="who">${esc(p.name)}</div><div class="pts">${p.score} נקודות</div><div class="block">${i + 1}</div></div>`;
  }).join('');
  $('savedCsv').innerHTML = state.resultsFile
    ? `קובץ התוצאות (אקסל): <a href="#" id="csvLink">${esc(state.resultsFile)}</a> <small>(יורד לתיקיית ההורדות)</small>`
    : '';
}

// התוצאות לא נשמרות בשרת – הן יורדות כקובץ אקסל למחשב של המנחה
async function downloadResults() {
  try {
    const { fileName, base64 } = await Clicker.send('results');
    const bytes = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
    Clicker.download(fileName, bytes, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  } catch (err) { toast('לא הצלחתי להוריד את התוצאות: ' + err.message); }
}
$('savedCsv').addEventListener('click', e => {
  if (e.target.id !== 'csvLink') return;
  e.preventDefault();
  downloadResults();
});
