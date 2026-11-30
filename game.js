// לוגיקת המשחק: משתתפים, שאלות, טיימר, ניקוד ושמירת תוצאות
const fs = require('fs');
const path = require('path');
const EventEmitter = require('events');

const NAMES_FILE = path.join(__dirname, 'names.json');
const RESULTS_DIR = path.join(__dirname, 'results');

// שלבי המשחק
// lobby    - מסך פתיחה
// rules    - הוראות המשחק והניקוד
// ready    - "מוכנים? התחלנו!"
// open     - שאלה פתוחה, מקבלים תשובות
// closed   - הזמן נגמר, לפני חשיפה
// reveal   - חשיפת התשובה / גרף
// leaderboard - לוח ניקוד
// ended    - מסך סיום

class Game extends EventEmitter {
  constructor(config) {
    super();
    this.config = config;
    this.players = new Map(); // phone -> player
    this.names = loadJson(NAMES_FILE, {});
    this.loadQuestions();
    this.resetGame();
  }

  questionsPath() {
    return path.join(__dirname, this.config.questionsFile || 'questions.json');
  }

  // בודק ומנרמל קובץ שאלות. זורק שגיאה בעברית אם משהו לא תקין
  static validateQuestions(data) {
    const list = Array.isArray(data) ? data : data && data.questions;
    if (!Array.isArray(list) || !list.length) throw new Error('צריך לפחות שאלה אחת');
    const title = String((data && data.title) || 'חידון').trim().slice(0, 60) || 'חידון';
    const questions = list.map((q, i) => {
      const type = q.type === 'poll' ? 'poll' : 'quiz';
      const text = String(q.text || '').trim();
      if (!text) throw new Error(`שאלה ${i + 1}: חסר טקסט לשאלה`);
      const options = (q.options || []).map(o => String(o || '').trim()).filter(Boolean).slice(0, 4);
      if (options.length < 2) throw new Error(`שאלה ${i + 1}: צריך לפחות 2 תשובות`);
      const correct = Number(q.correct);
      if (type === 'quiz' && !(correct >= 1 && correct <= options.length)) {
        throw new Error(`שאלה ${i + 1}: צריך לסמן תשובה נכונה (1 עד ${options.length})`);
      }
      const time = Math.round(Number(q.time));
      const out = { type, text, options, time: time >= 5 && time <= 300 ? time : 20 };
      if (type === 'quiz') out.correct = correct;
      return out;
    });
    return { title, questions };
  }

  loadQuestions() {
    const data = Game.validateQuestions(JSON.parse(fs.readFileSync(this.questionsPath(), 'utf8')));
    this.title = data.title;
    this.questions = data.questions.map(q => ({ ...q, correct: q.type === 'quiz' ? q.correct : null }));
  }

  // שמירת שאלות ממסך הניהול. באמצע משחק – ייכנסו לתוקף במשחק הבא
  saveQuestions(data) {
    const clean = Game.validateQuestions(data);
    fs.writeFileSync(this.questionsPath(), JSON.stringify(clean, null, 2), 'utf8');
    if (this.phase === 'lobby') { this.loadQuestions(); this.emitState(); return { applied: true }; }
    this.pendingReload = true;
    return { applied: false };
  }

  resetGame() {
    clearTimeout(this.timer);
    if (this.pendingReload) {
      this.pendingReload = false;
      try { this.loadQuestions(); } catch (e) { console.error('שגיאה בטעינת השאלות:', e.message); }
    }
    this.phase = 'lobby';
    this.qIndex = -1;
    this.answers = []; // answers[qIndex] = Map(phone -> {key, elapsedMs, points, correct})
    this.q = null; // מצב זמן של השאלה הנוכחית
    this.lastCsv = null;
    // משחק חדש: מי שלא מחובר יוצא מהרשימה (השם שלו שמור, ויחזור אם יתקשר שוב)
    for (const [phone, p] of this.players) if (!p.connected) this.players.delete(phone);
    for (const p of this.players.values()) p.score = 0;
    this.emitState();
  }

  // ---------- משתתפים ----------
  defaultName(phone) {
    return 'משתתף ' + String(phone).slice(-4);
  }

  // מחזיר את המשתתף, או null אם המשחק מלא
  join(phone, callId) {
    let p = this.players.get(phone);
    if (!p) {
      const connected = [...this.players.values()].filter(x => x.connected).length;
      if (connected >= this.config.maxPlayers) return null;
      p = { phone, name: this.names[phone] || this.defaultName(phone), score: 0, connected: true, callId, joinedAt: Date.now() };
      this.players.set(phone, p);
    }
    p.connected = true;
    p.callId = callId;
    this.emitState();
    return p;
  }

  disconnect(phone, callId) {
    const p = this.players.get(phone);
    if (p && (!callId || p.callId === callId)) {
      p.connected = false;
      this.emitState();
    }
  }

  // שם למספר טלפון – גם למספר שעוד לא התקשר
  rename(phone, name) {
    phone = normalizePhone(phone);
    name = String(name || '').trim().slice(0, 30);
    if (!phone || !name) throw new Error('צריך מספר טלפון ושם');
    this.names[phone] = name;
    saveJson(NAMES_FILE, this.names);
    const p = this.players.get(phone);
    if (p) p.name = name;
    this.emitState();
  }

  deleteName(phone) {
    phone = normalizePhone(phone);
    delete this.names[phone];
    saveJson(NAMES_FILE, this.names);
    const p = this.players.get(phone);
    if (p) p.name = this.defaultName(phone);
    this.emitState();
  }

  // רשימה מאוחדת: מספרים עם שם שמור + מי שמחובר עכשיו
  namesList() {
    const phones = new Set([...Object.keys(this.names), ...this.players.keys()]);
    return [...phones].map(phone => {
      const p = this.players.get(phone);
      return { phone, name: this.names[phone] || '', displayName: p ? p.name : this.names[phone], inGame: !!p, connected: !!(p && p.connected) };
    }).sort((a, b) => (b.connected - a.connected) || (b.inGame - a.inGame) || a.phone.localeCompare(b.phone));
  }

  removePlayer(phone) {
    this.players.delete(phone);
    for (const m of this.answers) if (m) m.delete(phone);
    this.emitState();
  }

  // ---------- זרימת המשחק ----------
  // מסך פתיחה -> הוראות -> "מוכנים?" -> שאלה ראשונה
  start() {
    if (this.phase !== 'lobby') return;
    this.phase = 'rules';
    this.emitState();
  }

  showReady() {
    if (this.phase !== 'rules') return;
    this.phase = 'ready';
    this.emitState();
  }

  openQuestion(i) {
    clearTimeout(this.timer);
    if (i >= this.questions.length) return this.end();
    this.qIndex = i;
    this.answers[i] = new Map();
    const durationMs = this.questions[i].time * 1000;
    this.q = { durationMs, startedAt: Date.now(), pausedTotal: 0, pausedAt: null };
    this.phase = 'open';
    this.scheduleTimer();
    this.emitState();
  }

  elapsedMs() {
    if (!this.q) return 0;
    const now = this.q.pausedAt || Date.now();
    return Math.max(0, now - this.q.startedAt - this.q.pausedTotal);
  }

  remainingMs() {
    if (!this.q) return 0;
    return Math.max(0, this.q.durationMs - this.elapsedMs());
  }

  scheduleTimer() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.closeQuestion(), this.remainingMs());
  }

  // emit=false: סגירה שקטה (כשהמנחה חושף לפני סוף הזמן – בלי אנימציית "הזמן נגמר")
  closeQuestion(emit = true) {
    if (this.phase !== 'open') return;
    clearTimeout(this.timer);
    if (this.q.pausedAt) { this.q.pausedTotal += Date.now() - this.q.pausedAt; this.q.pausedAt = null; }
    this.phase = 'closed';
    if (emit) this.emitState();
  }

  togglePause() {
    if (this.phase !== 'open' || !this.q) return;
    if (this.q.pausedAt) {
      this.q.pausedTotal += Date.now() - this.q.pausedAt;
      this.q.pausedAt = null;
      this.scheduleTimer();
    } else {
      this.q.pausedAt = Date.now();
      clearTimeout(this.timer);
    }
    this.emitState();
  }

  reveal() {
    if (this.phase === 'open') this.closeQuestion(false);
    if (this.phase !== 'closed') return;
    this.phase = 'reveal';
    this.emitState();
  }

  showLeaderboard() {
    if (!['reveal', 'closed'].includes(this.phase)) return;
    if (this.phase === 'closed') this.phase = 'reveal';
    this.phase = 'leaderboard';
    this.emitState();
  }

  next() {
    if (this.phase === 'lobby') return this.start();
    if (this.phase === 'rules') return this.showReady();
    if (this.phase === 'ready') return this.openQuestion(0);
    if (this.phase === 'open') return; // קודם צריך לסגור או לחשוף
    if (this.phase === 'closed') return this.reveal();
    if (this.phase === 'ended') return;
    // אחרי חשיפה של שאלת חידון מציגים קודם את לוח הניקוד
    if (this.phase === 'reveal' && this.questions[this.qIndex].type === 'quiz') return this.showLeaderboard();
    this.openQuestion(this.qIndex + 1);
  }

  end() {
    clearTimeout(this.timer);
    if (this.phase === 'ended') return;
    if (this.phase === 'open') this.closeQuestion(false);
    this.phase = 'ended';
    try {
      this.lastCsv = this.saveCsv();
    } catch (e) {
      console.error('שגיאה בשמירת CSV:', e);
    }
    this.emitState();
  }

  // ---------- תשובות ----------
  // מחזיר מפתח הודעה: received / updated / alreadyAnswered / notOpen / timeUp / paused / invalidKey / gameOver
  answer(phone, key) {
    const p = this.players.get(phone);
    if (!p) return 'notOpen';
    if (this.phase === 'ended') return 'gameOver';
    if (['lobby', 'rules', 'ready', 'leaderboard'].includes(this.phase)) return 'notOpen';
    if (this.phase === 'closed' || this.phase === 'reveal') return 'timeUp';
    // phase === 'open'
    if (this.q.pausedAt) return 'paused';
    if (this.remainingMs() <= 0) { this.closeQuestion(); return 'timeUp'; }

    const question = this.questions[this.qIndex];
    const k = Number(key);
    if (!(k >= 1 && k <= question.options.length)) return 'invalidKey';

    const map = this.answers[this.qIndex];
    const existing = map.get(phone);
    const elapsedMs = this.elapsedMs();

    if (question.type === 'quiz') {
      if (existing) return 'alreadyAnswered';
      const correct = k === question.correct;
      const points = correct ? this.points(elapsedMs) : 0;
      map.set(phone, { key: k, elapsedMs, correct, points });
      p.score += points;
    } else {
      map.set(phone, { key: k, elapsedMs, correct: null, points: 0 });
    }
    this.emitState();
    return existing ? 'updated' : 'received';
  }

  points(elapsedMs) {
    const { minPoints, maxPoints } = this.config.scoring;
    const ratio = Math.min(1, Math.max(0, elapsedMs / this.q.durationMs));
    return Math.round(maxPoints - (maxPoints - minPoints) * ratio);
  }

  // ---------- תצוגה ----------
  ranking() {
    return [...this.players.values()]
      .map(p => ({ phone: p.phone, name: p.name, score: p.score, connected: p.connected,
        correctCount: this.answers.reduce((n, m) => n + (m && m.get(p.phone) && m.get(p.phone).correct ? 1 : 0), 0) }))
      .sort((a, b) => b.score - a.score || b.correctCount - a.correctCount || a.name.localeCompare(b.name, 'he'));
  }

  state() {
    const question = this.qIndex >= 0 ? this.questions[this.qIndex] : null;
    const map = this.answers[this.qIndex];
    const showResults = ['reveal', 'leaderboard', 'ended'].includes(this.phase);
    let counts = null;
    if (question && map && showResults) {
      counts = question.options.map(() => 0);
      for (const a of map.values()) counts[a.key - 1]++;
    }
    const answeredPhones = map ? [...map.keys()] : [];
    const ranking = this.ranking();
    // נקודות שהתקבלו בשאלה האחרונה (להצגה בלוח)
    const lastPoints = {};
    if (map) for (const [ph, a] of map) lastPoints[ph] = a.points;

    return {
      title: this.title,
      brandName: this.config.brandName || 'המקש הזוכה',
      brandTagline: this.config.brandTagline || '',
      phoneNumber: this.config.phoneNumber,
      maxPlayers: this.config.maxPlayers,
      scoring: this.config.scoring,
      phase: this.phase,
      qIndex: this.qIndex,
      total: this.questions.length,
      question: question && {
        type: question.type,
        text: question.text,
        options: question.options,
        time: question.time,
        correct: showResults ? question.correct : null,
      },
      remainingMs: this.phase === 'open' ? this.remainingMs() : 0,
      paused: !!(this.q && this.q.pausedAt && this.phase === 'open'),
      serverNow: Date.now(),
      answeredCount: answeredPhones.length,
      answeredPhones,
      counts,
      players: [...this.players.values()].map(p => ({ phone: p.phone, name: p.name, connected: p.connected, score: p.score })),
      ranking: ranking.map(r => ({ ...r, lastPoints: lastPoints[r.phone] || 0 })),
      lastCsv: this.lastCsv,
    };
  }

  emitState() {
    this.emit('state', this.state());
  }

  // ---------- CSV ----------
  saveCsv() {
    if (!fs.existsSync(RESULTS_DIR)) fs.mkdirSync(RESULTS_DIR, { recursive: true });
    const d = new Date();
    const pad = n => String(n).padStart(2, '0');
    const fileName = `results-${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}.csv`;

    const played = this.questions.map((q, i) => ({ q, i })).filter(x => this.answers[x.i]);
    const header = ['דירוג', 'שם', 'טלפון', 'ניקוד', 'תשובות נכונות'];
    for (const { q, i } of played) {
      header.push(`ש${i + 1} תשובה`);
      if (q.type === 'quiz') header.push(`ש${i + 1} נקודות`, `ש${i + 1} שניות`);
    }
    const rows = [header];
    this.ranking().forEach((r, idx) => {
      const row = [idx + 1, r.name, r.phone, r.score, r.correctCount];
      for (const { q, i } of played) {
        const a = this.answers[i].get(r.phone);
        row.push(a ? a.key : '');
        if (q.type === 'quiz') row.push(a ? a.points : '', a ? (a.elapsedMs / 1000).toFixed(1) : '');
      }
      rows.push(row);
    });
    // סיכום שאלות
    rows.push([]);
    rows.push(['שאלה', 'סוג', 'טקסט', 'תשובה נכונה', 'ענו', 'ספירת 1', 'ספירת 2', 'ספירת 3', 'ספירת 4']);
    for (const { q, i } of played) {
      const counts = [0, 0, 0, 0];
      for (const a of this.answers[i].values()) counts[a.key - 1]++;
      rows.push([i + 1, q.type === 'quiz' ? 'חידון' : 'סקר', q.text, q.correct || '', this.answers[i].size, ...counts.slice(0, q.options.length)]);
    }
    const csv = '﻿' + rows.map(r => r.map(csvCell).join(',')).join('\r\n');
    fs.writeFileSync(path.join(RESULTS_DIR, fileName), csv, 'utf8');
    console.log('התוצאות נשמרו:', path.join('results', fileName));
    return fileName;
  }
}

// 972-52-1234567 / +972521234567 / 052-1234567 -> 0521234567
function normalizePhone(phone) {
  let d = String(phone || '').replace(/\D/g, '');
  if (d.startsWith('972')) d = '0' + d.slice(3);
  return d;
}

function csvCell(v) {
  const s = v === undefined || v === null ? '' : String(v);
  return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
}

function loadJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function saveJson(file, data) {
  fs.writeFileSync(file, JSON.stringify(data, null, 2), 'utf8');
}

Game.normalizePhone = normalizePhone;
module.exports = Game;
