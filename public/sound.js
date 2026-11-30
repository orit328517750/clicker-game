// מנוע צלילים למסך המשחק – הכל מסונתז בדפדפן (Web Audio), בלי קבצים.
// מוזיקת רקע לפי שלב: lobby / question / leaderboard / victory, ואפקטים: הצטרפות, תשובה, גונג, תיפוף, תרועה.
const Sound = (() => {
  const store = {
    get(k, d) { try { const v = localStorage.getItem('clicker.' + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem('clicker.' + k, JSON.stringify(v)); } catch {} },
  };
  let enabled = store.get('sound', true);
  let volume = store.get('volume', 0.7);

  let ctx = null, master, musicBus, sfxBus, noiseBuf;
  let mode = null, urgency = 0, step = 0, nextTime = 0, timer = null;

  const mtof = m => 440 * Math.pow(2, (m - 69) / 12);

  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14; comp.ratio.value = 4;
    master = ctx.createGain();
    master.gain.value = enabled ? volume : 0;
    master.connect(comp); comp.connect(ctx.destination);

    // הד קל למוזיקה – תחושת אולם מלכותי
    musicBus = ctx.createGain(); musicBus.gain.value = 0.42;
    const delay = ctx.createDelay(); delay.delayTime.value = 0.28;
    const fb = ctx.createGain(); fb.gain.value = 0.28;
    const wet = ctx.createGain(); wet.gain.value = 0.3;
    const damp = ctx.createBiquadFilter(); damp.type = 'lowpass'; damp.frequency.value = 2500;
    musicBus.connect(master);
    musicBus.connect(delay); delay.connect(damp); damp.connect(fb); fb.connect(delay); damp.connect(wet); wet.connect(master);

    sfxBus = ctx.createGain(); sfxBus.gain.value = 0.85; sfxBus.connect(master);
    sfxBus.connect(delay);

    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const d = noiseBuf.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;

    timer = setInterval(schedule, 25);
  }

  function unlock() {
    init();
    if (ctx && enabled && ctx.state === 'suspended') ctx.resume();
    return ctx && ctx.state !== 'suspended';
  }
  const ready = () => ctx && ctx.state === 'running';

  // ---------- כלים ----------
  function env(g, t, peak, a, hold, r) {
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(peak, t + a);
    g.gain.setValueAtTime(peak, t + a + hold);
    g.gain.exponentialRampToValueAtTime(0.0001, t + a + hold + r);
  }
  function osc(type, freq, t, dur, peak, dest, { a = 0.005, r = 0.2, detune = 0, filter = 0 } = {}) {
    const o = ctx.createOscillator(); o.type = type; o.frequency.value = freq; o.detune.value = detune;
    const g = ctx.createGain(); env(g, t, peak, a, Math.max(0, dur - a), r);
    let node = o;
    if (filter) { const f = ctx.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filter; o.connect(f); node = f; }
    node.connect(g); g.connect(dest);
    o.start(t); o.stop(t + dur + r + 0.05);
    return o;
  }
  function noise(t, dur, peak, dest, type = 'highpass', freq = 6000, r = 0.05) {
    const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    const f = ctx.createBiquadFilter(); f.type = type; f.frequency.value = freq;
    const g = ctx.createGain(); env(g, t, peak, 0.002, dur, r);
    s.connect(f); f.connect(g); g.connect(dest);
    s.start(t); s.stop(t + dur + r + 0.05);
    return { s, f, g };
  }
  const pluck = (m, t, v = 0.18, dest = musicBus) => osc('triangle', mtof(m), t, 0.02, v, dest, { r: 0.35 });
  const bass = (m, t, dur, v = 0.3) => { osc('sine', mtof(m), t, dur, v, musicBus, { r: 0.12 }); osc('triangle', mtof(m), t, dur, v * 0.35, musicBus, { r: 0.1, filter: 600 }); };
  function pad(notes, t, dur, v = 0.05) {
    for (const m of notes) for (const dt of [-8, 8]) osc('sawtooth', mtof(m), t, dur, v, musicBus, { a: 0.4, r: 0.6, detune: dt, filter: 1400 });
  }
  function kick(t, v = 0.55, dest = musicBus) {
    const o = ctx.createOscillator(); o.type = 'sine';
    o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.14);
    const g = ctx.createGain(); env(g, t, v, 0.003, 0.03, 0.22);
    o.connect(g); g.connect(dest); o.start(t); o.stop(t + 0.35);
  }
  const hat = (t, v = 0.05) => noise(t, 0.015, v, musicBus, 'highpass', 8000, 0.04);
  const tick = (t, v = 0.14, f = 1700) => osc('sine', f, t, 0.005, v, musicBus, { r: 0.05 });
  function brass(notes, t, dur, v = 0.09, dest = sfxBus) {
    for (const m of notes) for (const dt of [-6, 0, 6]) {
      const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.value = mtof(m); o.detune.value = dt;
      const f = ctx.createBiquadFilter(); f.type = 'lowpass';
      f.frequency.setValueAtTime(400, t); f.frequency.exponentialRampToValueAtTime(3200, t + 0.08); f.frequency.exponentialRampToValueAtTime(1400, t + dur);
      const g = ctx.createGain(); env(g, t, v, 0.03, dur, 0.35);
      o.connect(f); f.connect(g); g.connect(dest); o.start(t); o.stop(t + dur + 0.5);
    }
  }
  function bell(m, t, v = 0.2) {
    osc('sine', mtof(m), t, 0.01, v, sfxBus, { r: 1.2 });
    osc('sine', mtof(m) * 2.76, t, 0.01, v * 0.35, sfxBus, { r: 0.5 });
    osc('sine', mtof(m) * 5.4, t, 0.01, v * 0.12, sfxBus, { r: 0.25 });
  }
  function crash(t, v = 0.25) { noise(t, 0.05, v, sfxBus, 'highpass', 4000, 1.4); }

  // ---------- מוזיקה ----------
  const SONGS = {
    // מלכותי ורגוע: רה מינור – סי במול – פה – דו
    lobby: { bpm: 126, chords: [[50, 62, 65, 69], [46, 62, 65, 70], [53, 60, 65, 69], [48, 60, 64, 67]] },
    // "מוכנים? התחלנו!": מהיר ומקפיץ, רה מז'ור
    ready: { bpm: 140, chords: [[50, 62, 66, 69], [47, 62, 66, 71], [43, 62, 67, 71], [45, 61, 64, 69]] },
    // קצבי ומותח: רה מינור – סי במול – דו – לה, עם תקתוק שעון
    question: { bpm: 128, chords: [[38, 62, 65, 69], [34, 62, 65, 70], [36, 60, 64, 67], [33, 61, 64, 69]] },
    // שמח וקצבי: פה – דו – רה מינור – סי במול
    leaderboard: { bpm: 116, chords: [[53, 65, 69, 72], [48, 64, 67, 72], [50, 65, 69, 74], [46, 65, 70, 74]] },
    // ניצחון: רה מז'ור
    victory: { bpm: 100, chords: [[50, 62, 66, 69], [55, 62, 67, 71], [47, 62, 66, 71], [45, 61, 64, 69]] },
  };

  function playStep(t, s) {
    const song = SONGS[mode];
    const bar = Math.floor(s / 16), st = s % 16;
    const chord = song.chords[bar % song.chords.length];
    const root = chord[0], tones = chord.slice(1);
    const spb = 60 / song.bpm / 4; // שניות לכל 1/16

    if (mode === 'lobby') {
      // קצבי ומקפיץ: תוף בכל רבע, מחיאות כפיים ב-2 וב-4, בס מקפץ באוקטבות, ארפג'ו מהיר
      if (st === 0) pad(tones, t, spb * 16, 0.028);
      if (st % 4 === 0) kick(t, 0.5);
      if (st === 4 || st === 12) { noise(t, 0.03, 0.12, musicBus, 'bandpass', 1500, 0.14); noise(t + 0.012, 0.02, 0.08, musicBus, 'bandpass', 2200, 0.1); }
      if (st % 4 === 2) hat(t, 0.07);
      if (st % 2 === 1) hat(t, 0.025);
      if (st % 2 === 0) bass(root - 12 + (st % 4 === 2 ? 12 : 0), t, spb * 1.2, 0.22);
      const arp = [0, 1, 2, 3, 2, 1, 0, 1];
      const notes = [...tones, tones[0] + 12];
      pluck(notes[arp[st % 8]] + 12, t, st % 4 === 0 ? 0.1 : 0.07);
      if (bar % 2 === 1 && st === 14) { tick(t, 0.08, 2600); tick(t + spb / 2, 0.08, 2600); } // מילוי בסוף כל שני תיבות
    } else if (mode === 'ready') {
      // דאנס אנרגטי: בעיטה בכל רבע, מחיאות, בס אוקטבות בשמיניות, ארפג'ו עולה ותיפוף בונה
      if (st === 0) pad(tones, t, spb * 16, 0.03);
      if (st % 4 === 0) kick(t, 0.65);
      if (st === 4 || st === 12) { noise(t, 0.03, 0.18, musicBus, 'bandpass', 1500, 0.14); noise(t + 0.012, 0.02, 0.12, musicBus, 'bandpass', 2300, 0.1); }
      if (st % 4 === 2) hat(t, 0.09);
      if (st % 2 === 1) hat(t, 0.035);
      if (st % 2 === 0) bass(root - 12 + (st % 4 === 2 ? 12 : 0), t, spb * 1.1, 0.32);
      const notes = [...tones, tones[0] + 12, tones[1] + 12];
      osc('square', mtof(notes[st % 5] + 12), t, spb * 0.4, 0.045, musicBus, { r: 0.07, filter: 2600 });
      if (bar % 2 === 1 && st >= 8) noise(t, 0.02, 0.04 + (st - 8) * 0.015, musicBus, 'bandpass', 1900, 0.05);
    } else if (mode === 'question') {
      const u = urgency;
      // תקתוק השעון – נשאר כמו שהיה
      if (st % 4 === 0) tick(t, 0.07 + u * 0.04, u ? 2000 : 1600);
      if (u && st % 4 === 2) tick(t, 0.06, 2400);
      // תופים: בעיטה בכל רבע, מחיאה ב-2 וב-4, היי-האט בשמיניות
      if (st % 4 === 0) kick(t, 0.62 + u * 0.1);
      if (st === 10) kick(t, 0.4);
      if (st === 4 || st === 12) { noise(t, 0.03, 0.17, musicBus, 'bandpass', 1600, 0.13); noise(t + 0.01, 0.02, 0.11, musicBus, 'bandpass', 2400, 0.09); }
      if (st % 2 === 0) hat(t, st % 4 === 2 ? 0.08 : 0.04);
      if (u && st % 2 === 1) hat(t, 0.03);
      // בס מקפץ בשמיניות באוקטבות
      if (st % 2 === 0) bass(root + (st % 4 === 2 ? 12 : 0), t, spb * 1.1, 0.34 + u * 0.06);
      // ריף קצר וחד בסינת'
      const riff = [0, -1, 2, -1, 1, -1, 2, 3, -1, 2, -1, 1, 0, -1, 1, -1];
      const r = riff[st];
      if (r >= 0) {
        const notes = [...tones, tones[0] + 12];
        osc('square', mtof(notes[r]), t, spb * 0.45, 0.06 + u * 0.01, musicBus, { r: 0.08, filter: 2200 });
      }
      if (st === 0) pad(tones, t, spb * 16, 0.026 + u * 0.008);
      if (bar % 4 === 3 && st >= 12) noise(t, 0.02, 0.05 + (st - 12) * 0.02, musicBus, 'bandpass', 1800, 0.06); // מילוי לפני מחזור חדש
    } else if (mode === 'leaderboard' || mode === 'victory') {
      const bright = mode === 'leaderboard';
      if (st === 0) { pad(tones, t, spb * 16, 0.03); }
      if (st % 4 === 0) kick(t, bright ? 0.4 : 0.32);
      if (st % 4 === 2) hat(t, 0.05);
      if (st % 8 === 4) noise(t, 0.04, 0.06, musicBus, 'bandpass', 1800, 0.12); // סנר
      if (st % 4 === 0 || st % 4 === 3) bass(root - 12, t, spb * 1.5, 0.24);
      if (bright || st % 2 === 0) { const arp = [0, 1, 2, 1]; pluck(tones[arp[st % 4]] + 12, t, 0.08); }
    }
  }

  function schedule() {
    if (!ready() || !mode || !SONGS[mode]) return;
    const song = SONGS[mode];
    let spb = 60 / song.bpm / 4;
    if (mode === 'question' && urgency) spb *= 0.8;
    if (nextTime < ctx.currentTime) nextTime = ctx.currentTime + 0.05;
    while (nextTime < ctx.currentTime + 0.12) {
      playStep(nextTime, step);
      step++;
      nextTime += spb;
    }
  }

  function setMusic(m) {
    if (m === mode) return;
    mode = m; step = 0; urgency = 0;
    if (ctx) nextTime = ctx.currentTime + 0.08;
  }

  // ---------- אפקטים ----------
  const fx = {
    join() { if (!ready()) return; const t = ctx.currentTime; bell(81, t, 0.16); bell(88, t + 0.09, 0.16); },
    answer(n = 0) { if (!ready()) return; const t = ctx.currentTime; pluck(79 + (n % 8) * 2, t, 0.16, sfxBus); osc('sine', mtof(91 + (n % 8) * 2), t, 0.01, 0.05, sfxBus, { r: 0.3 }); },
    start() {
      if (!ready()) return; const t = ctx.currentTime;
      const w = noise(t, 0.6, 0.12, sfxBus, 'bandpass', 400, 0.1);
      w.f.frequency.exponentialRampToValueAtTime(5000, t + 0.6);
      kick(t + 0.62, 0.7, sfxBus); brass([62, 66, 69, 74], t + 0.62, 0.35, 0.07); crash(t + 0.62, 0.18);
    },
    // מחיאות כפיים: מאות "מחיאות" קצרות ואקראיות + המולת קהל, שמתגברות ונחלשות
    applause(dur = 6.5) {
      if (!ready()) return; const t0 = ctx.currentTime;
      const crowd = noise(t0, dur, 0.001, sfxBus, 'bandpass', 1300, 1.5);
      crowd.f.Q.value = 0.6;
      crowd.g.gain.cancelScheduledValues(t0);
      crowd.g.gain.setValueAtTime(0.0001, t0);
      crowd.g.gain.exponentialRampToValueAtTime(0.09, t0 + 0.8);
      crowd.g.gain.setValueAtTime(0.09, t0 + dur - 2);
      crowd.g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur + 1.2);
      let t = t0;
      while (t < t0 + dur) {
        const x = (t - t0) / dur;
        const density = x < 0.12 ? 15 + x * 300 : x > 0.65 ? 52 * (1 - x) / 0.35 + 4 : 52; // מחיאות בשנייה
        t += (0.4 + Math.random() * 1.2) / density;
        const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : null;
        const s = ctx.createBufferSource(); s.buffer = noiseBuf;
        const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 700 + Math.random() * 1900; f.Q.value = 1.2 + Math.random();
        const g = ctx.createGain(); const peak = 0.05 + Math.random() * 0.11;
        g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(peak, t + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.05 + Math.random() * 0.07);
        s.connect(f); f.connect(g);
        if (pan) { pan.pan.value = Math.random() * 1.6 - 0.8; g.connect(pan); pan.connect(sfxBus); } else g.connect(sfxBus);
        s.start(t, Math.random() * 1.5); s.stop(t + 0.15);
      }
    },
    timeUp() {
      if (!ready()) return; const t = ctx.currentTime;
      // צלצול עדין יורד, כמו פעמון של סוף זמן
      bell(81, t, 0.14); bell(76, t + 0.22, 0.13); bell(69, t + 0.44, 0.15);
      for (const [r, v] of [[1, 0.12], [2.4, 0.04]]) osc('sine', 147 * r, t + 0.44, 0.02, v, sfxBus, { r: 1.8 });
    },
    reveal(isQuiz) {
      if (!ready()) return; const t = ctx.currentTime;
      const roll = 1.3;
      const n = noise(t, roll, 0.02, sfxBus, 'bandpass', 2200, 0.05); // תיפוף
      n.g.gain.exponentialRampToValueAtTime(0.22, t + roll);
      for (let i = 0; i < roll / 0.05; i++) noise(t + i * 0.05, 0.01, 0.04 + i * 0.006, sfxBus, 'bandpass', 2000, 0.03);
      const hit = t + roll;
      kick(hit, 0.8, sfxBus); crash(hit, 0.3);
      if (isQuiz) { brass([62, 66, 69], hit, 0.18, 0.08); brass([64, 67, 71], hit + 0.2, 0.18, 0.08); brass([66, 69, 74, 78], hit + 0.4, 0.9, 0.09); }
      else brass([62, 66, 69, 74], hit, 0.9, 0.08);
    },
    fanfare() {
      if (!ready()) return; const t = ctx.currentTime;
      const seq = [[62, 0, 0.14], [62, 0.16, 0.14], [62, 0.32, 0.14], [66, 0.48, 0.4], [64, 0.92, 0.14], [66, 1.08, 0.14], [69, 1.24, 0.3], [74, 1.6, 1.4]];
      for (const [m, dt, d] of seq) brass([m, m - 12], t + dt, d, 0.075);
      kick(t + 1.6, 0.8, sfxBus); crash(t + 1.6, 0.35);
      for (let i = 0; i < 6; i++) bell(86 + (i % 3) * 3, t + 1.7 + i * 0.12, 0.08);
    },
  };

  // השתקה עוצרת את כל מנוע השמע (לא רק מנמיכה), כך ששום צליל לא יוצא
  function applyVolume() {
    if (!ctx) return;
    master.gain.setTargetAtTime(enabled ? volume : 0, ctx.currentTime, 0.02);
    if (enabled && ctx.state === 'suspended') { ctx.resume(); nextTime = 0; }
    if (!enabled && ctx.state === 'running') setTimeout(() => { if (!enabled) ctx.suspend(); }, 80);
  }

  // השתקה בלשונית אחת משתיקה את כל הלשוניות הפתוחות של מסך המשחק
  let onChange = () => {};
  addEventListener('storage', e => {
    if (e.key === 'clicker.sound') { enabled = JSON.parse(e.newValue); applyVolume(); onChange(); }
    if (e.key === 'clicker.volume') { volume = JSON.parse(e.newValue); applyVolume(); onChange(); }
  });

  return {
    unlock, ready, setMusic, fx,
    setUrgency(u) { urgency = u ? 1 : 0; },
    get enabled() { return enabled; },
    onChange(fn) { onChange = fn; },
    toggle() { enabled = !enabled; store.set('sound', enabled); applyVolume(); return enabled; },
    setVolume(v) { volume = v; store.set('volume', v); applyVolume(); },
    get volume() { return volume; },
  };
})();
