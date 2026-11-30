// יוצר קובצי שמע להעלאה לימות המשיח, כדי לא להשתמש בהקראה ממוחשבת (TTS) של ימות:
//   audio/voice/  - הודעות קוליות בעברית (קול Windows "Asaf"), מתוך הטקסטים ב-config.json
//   audio/tones/  - צלילים פשוטים (ביפים) - צליל שונה לכל הודעה
// כל הקבצים: WAV PCM, 8000Hz, 16 ביט, מונו (הפורמט של ימות המשיח).
// הרצה: npm run make-audio
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const config = require(path.join(ROOT, 'config.json'));
const yc = config.yemot;
const prefix = yc.filePrefix || 'game_';
const RATE = 8000;

const texts = { ...yc.texts, wait: yc.waitPrompt || 'הקישו תשובה' };

// ---------- כתיבת WAV ----------
function wavBuffer(samples) { // Float32 בטווח -1..1
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++) {
    data.writeInt16LE(Math.max(-32768, Math.min(32767, Math.round(samples[i] * 32767))), i * 2);
  }
  const h = Buffer.alloc(44);
  h.write('RIFF', 0); h.writeUInt32LE(36 + data.length, 4); h.write('WAVE', 8);
  h.write('fmt ', 12); h.writeUInt32LE(16, 16); h.writeUInt16LE(1, 20); h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24); h.writeUInt32LE(RATE * 2, 28); h.writeUInt16LE(2, 32); h.writeUInt16LE(16, 34);
  h.write('data', 36); h.writeUInt32LE(data.length, 40);
  return Buffer.concat([h, data]);
}

// ---------- קריאת WAV והמרה ל-8000Hz מונו ----------
function readWav(buf) {
  let pos = 12, fmt = null, data = null;
  while (pos + 8 <= buf.length) {
    const id = buf.toString('ascii', pos, pos + 4);
    const size = buf.readUInt32LE(pos + 4);
    if (id === 'fmt ') fmt = { format: buf.readUInt16LE(pos + 8), channels: buf.readUInt16LE(pos + 10), rate: buf.readUInt32LE(pos + 12), bits: buf.readUInt16LE(pos + 22) };
    if (id === 'data') data = buf.subarray(pos + 8, pos + 8 + size);
    pos += 8 + size + (size % 2);
  }
  if (!fmt || !data) throw new Error('קובץ WAV לא תקין');
  if (fmt.format !== 1 || fmt.bits !== 16) throw new Error(`פורמט לא נתמך: format=${fmt.format} bits=${fmt.bits}`);
  const frames = Math.floor(data.length / (2 * fmt.channels));
  const mono = new Float32Array(frames);
  for (let i = 0; i < frames; i++) {
    let s = 0;
    for (let c = 0; c < fmt.channels; c++) s += data.readInt16LE((i * fmt.channels + c) * 2);
    mono[i] = s / fmt.channels / 32768;
  }
  return { rate: fmt.rate, samples: mono };
}

function resample({ rate, samples }) {
  if (rate === RATE) return samples;
  const ratio = rate / RATE;
  const out = new Float32Array(Math.floor(samples.length / ratio));
  for (let i = 0; i < out.length; i++) {
    // ממוצע של חלון הדגימות המקורי (מסנן פשוט נגד עיוותים)
    const start = i * ratio, end = Math.min(samples.length, start + ratio);
    let sum = 0, n = 0;
    for (let j = Math.floor(start); j < end; j++) { sum += samples[j]; n++; }
    out[i] = n ? sum / n : 0;
  }
  return out;
}

// ---------- צלילים ----------
// [תדר, אורך במילישניות]; תדר 0 = שקט
const TONES = {
  welcome: [[523, 150], [659, 150], [784, 280]],
  received: [[988, 180]],
  updated: [[988, 100], [0, 70], [988, 100]],
  alreadyAnswered: [[440, 260]],
  notOpen: [[330, 160], [0, 90], [330, 160]],
  timeUp: [[660, 150], [494, 150], [330, 320]],
  paused: [[392, 500]],
  invalidKey: [[200, 300]],
  gameOver: [[784, 150], [659, 150], [523, 320]],
  full: [[262, 650]],
  wait: [[1200, 40]],
};

function tone(seq) {
  const parts = [];
  for (const [freq, ms] of seq) {
    const n = Math.round(RATE * ms / 1000);
    const fade = Math.min(n / 4, RATE * 0.01);
    const a = new Float32Array(n);
    if (freq) for (let i = 0; i < n; i++) {
      const env = Math.min(1, i / fade, (n - 1 - i) / fade);
      a[i] = 0.5 * env * Math.sin(2 * Math.PI * freq * i / RATE);
    }
    parts.push(a);
  }
  parts.push(new Float32Array(Math.round(RATE * 0.05))); // שקט קצר בסוף
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Float32Array(total);
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ---------- ריצה ----------
const tonesDir = path.join(ROOT, 'audio', 'tones');
const voiceDir = path.join(ROOT, 'audio', 'voice');
fs.mkdirSync(tonesDir, { recursive: true });
fs.mkdirSync(voiceDir, { recursive: true });

for (const key of Object.keys(texts)) {
  fs.writeFileSync(path.join(tonesDir, prefix + key + '.wav'), wavBuffer(tone(TONES[key] || [[700, 200]])));
}
console.log(`צלילים: ${Object.keys(texts).length} קבצים ב-audio/tones`);

if (process.platform !== 'win32') {
  console.log('הקלטות קוליות נוצרות רק ב-Windows. דילגתי.');
  process.exit(0);
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clicker-tts-'));
const list = Object.entries(texts).map(([key, text]) => ({ key, text, file: path.join(tmp, key + '.wav') }));
const listFile = path.join(tmp, 'list.json');
fs.writeFileSync(listFile, JSON.stringify(list.map(({ file, text }) => ({ file, text }))), 'utf8');
let out = '';
try {
  out = execFileSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', path.join(__dirname, 'tts.ps1'), listFile], { encoding: 'utf8' });
} catch (e) {
  out = String(e.stdout || '') + String(e.stderr || e.message);
  if (out.includes('NO_HEBREW_VOICE')) console.log('לא נמצא קול עברי ב-Windows. אפשר להתקין: הגדרות > זמן ושפה > דיבור > הוספת קולות > עברית.');
  else console.error('שגיאה ביצירת ההקלטות:', out);
  process.exit(1);
}
for (const { key, file } of list) {
  const samples = resample(readWav(fs.readFileSync(file)));
  fs.writeFileSync(path.join(voiceDir, prefix + key + '.wav'), wavBuffer(samples));
}
fs.rmSync(tmp, { recursive: true, force: true });
console.log(`הקלטות קוליות: ${list.length} קבצים ב-audio/voice (${out.trim().replace(/^OK /, '')})`);
