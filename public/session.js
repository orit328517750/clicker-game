// חיבור לשרת, קוד כניסה, ושמירת הנתונים של המנחה בדפדפן שלו.
// משותף למסך המשחק, למסך הניהול ולסימולציה.
//
// מה נשמר בדפדפן (localStorage):
//   clicker.key        קוד הכניסה
//   clicker.hostId     מזהה הדפדפן הזה (כך השרת יודע שזה אותו מנחה)
//   clicker.questions  השאלות של המנחה
//   clicker.names      השמות שהמנחה נתן למספרי טלפון
// והתמונות של השאלות – ב-IndexedDB (ראו Images למטה)
(function () {
  const LS = {
    get(k) { try { return localStorage.getItem(k); } catch { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); return true; } catch { return false; } },
    json(k) { try { return JSON.parse(localStorage.getItem(k)); } catch { return null; } },
  };

  // קוד כניסה מהקישור (host.html?key=...) נשמר, ומוסר משורת הכתובת
  const url = new URL(location.href);
  if (url.searchParams.get('key')) {
    LS.set('clicker.key', url.searchParams.get('key'));
    url.searchParams.delete('key');
    history.replaceState(null, '', url);
  }
  let hostId = LS.get('clicker.hostId');
  if (!hostId) {
    hostId = Math.random().toString(36).slice(2) + Date.now().toString(36);
    LS.set('clicker.hostId', hostId);
  }

  const socket = io({ auth: cb => cb({ key: LS.get('clicker.key') || '', hostId }) });

  // ---------- שער: קוד כניסה / המשחק תפוס ----------
  const css = `
    #gate { position: fixed; inset: 0; z-index: 1000; display: none; place-items: center; padding: 16px;
      background: radial-gradient(ellipse at top, #4a0a18, #1a030b 65%); font-family: "Rubik", "Segoe UI", Arial, sans-serif; color: #fff8ec; }
    #gate.show { display: grid; }
    #gate .box { max-width: 460px; width: 100%; text-align: center; background: #2b0812; border: 1px solid rgba(255, 201, 40, .35);
      border-radius: 18px; padding: 28px 24px; box-shadow: 0 20px 60px #000a; }
    #gate h2 { margin: 0 0 10px; color: #ffcf3f; font-size: 1.6rem; }
    #gate p { margin: 0 0 18px; color: #d9b99a; line-height: 1.5; }
    #gate form { display: flex; gap: 8px; }
    #gate input { flex: 1; min-width: 0; font: inherit; font-size: 1.1rem; color: #fff8ec; background: #1d040b; border: 1px solid rgba(255, 220, 150, .3);
      border-radius: 10px; padding: 10px 12px; text-align: center; }
    #gate button { font: inherit; font-weight: 700; cursor: pointer; border-radius: 10px; padding: 10px 18px; border: 1px solid #fff3b0;
      background: linear-gradient(180deg, #fff3b0, #ffc928 50%, #d99a00); color: #3a1300; }
    #gate .err { color: #ff8a8a; margin-top: 12px; min-height: 1.2em; }
    #gate .other { margin: 0 0 8px; font-size: .9rem; }
    #rentalBar { position: fixed; bottom: 14px; left: 50%; transform: translateX(-50%); z-index: 900; display: none;
      font-family: "Rubik", "Segoe UI", Arial, sans-serif; font-size: 1rem; font-weight: 500; color: #3a1300;
      background: linear-gradient(180deg, #fff3b0, #ffc928); border-radius: 999px; padding: 8px 20px; box-shadow: 0 6px 24px #0008; white-space: nowrap; }
    #rentalBar.show { display: block; }
    #rentalBar.over { background: linear-gradient(180deg, #ff9a9a, #e0213f); color: #fff; }
  `;
  const gate = document.createElement('div');
  gate.id = 'gate';
  gate.innerHTML = `<style>${css}</style><div class="box"><h2></h2><p></p>
    <p class="other"></p><form><input type="password" placeholder="קוד כניסה" autocomplete="current-password"><button type="submit">כניסה</button></form>
    <div class="err"></div></div>`;
  const ready = fn => (document.body ? fn() : addEventListener('DOMContentLoaded', fn));
  ready(() => document.body.appendChild(gate));

  // ---------- השכרה: שעות בשעון ישראל ----------
  const TZ = 'Asia/Jerusalem';
  const fmtTime = ms => new Date(ms).toLocaleTimeString('he-IL', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
  const fmtDay = ms => new Date(ms).toLocaleDateString('he-IL', { timeZone: TZ, weekday: 'long', day: 'numeric', month: 'long' });
  const rentalWhen = r => `${fmtDay(r.start)}, ${fmtTime(r.start)} עד ${fmtTime(r.end)}`;

  let retryTimer = null;
  function showGate(status, d) {
    clearTimeout(retryTimer);
    const r = d && d.rental;
    const texts = {
      auth: ['כניסה למשחק', 'הכניסו את קוד הכניסה שקיבלתם.'],
      busy: ['המשחק תפוס כרגע', 'מנחה אחר מפעיל עכשיו משחק. אפשר להפעיל משחק רק כשהוא מסיים. המסך ינסה שוב לבד כל 15 שניות.'],
      taken: ['המשחק עבר למנחה אחר', 'מנחה אחר נכנס למשחק אחרי שהמשחק שלך היה לא פעיל. המסך ינסה שוב לבד כל 15 שניות.'],
      closed: ['הכניסה סגורה', 'לא הוגדר קוד כניסה בשרת. פנו למי ששלח לכם את הקישור.'],
      early: ['ההשכרה עוד לא התחילה', r ? `הקישור פעיל ב${rentalWhen(r)}. המסך ייפתח לבד כשיגיע הזמן.` : ''],
      replaced: ['הקישור הוחלף', 'השעות של הקישור הזה הועברו לאירוע אחר. לפרטים פנו למי ששלח לכם את הקישור.'],
      expired: ['תקופת ההשכרה הסתיימה', r ? `הקישור היה פעיל ב${rentalWhen(r)}. להשכרה נוספת פנו למי ששלח לכם את הקישור.` : ''],
    }[status] || ['אין חיבור', ''];
    const withForm = status === 'auth' || status === 'early' || status === 'expired' || status === 'replaced';
    ready(() => {
      gate.querySelector('h2').textContent = texts[0];
      gate.querySelector('p').textContent = texts[1];
      gate.querySelector('.other').textContent = status === 'auth' ? '' : 'יש לכם קוד אחר? הכניסו אותו כאן:';
      gate.querySelector('.other').style.display = withForm && status !== 'auth' ? '' : 'none';
      gate.querySelector('form').style.display = withForm ? '' : 'none';
      gate.querySelector('input').value = '';
      rentalBar.classList.remove('show');
      gate.querySelector('.err').textContent = status === 'auth' && LS.get('clicker.key') ? 'הקוד לא נכון' : '';
      gate.classList.add('show');
      if (status === 'auth') gate.querySelector('input').focus();
    });
    if (status === 'busy' || status === 'taken') retryTimer = setTimeout(() => socket.connect(), 15000);
    // לפני ההתחלה: נכנסים לבד בשעה שנקבעה (ובודקים שוב לפחות כל 10 דקות)
    if (status === 'early' && r) retryTimer = setTimeout(() => socket.connect(), Math.min(Math.max(r.start - Date.now(), 0) + 2000, 10 * 60 * 1000));
  }
  gate.addEventListener('submit', e => {
    e.preventDefault();
    const v = gate.querySelector('input').value.trim();
    if (!v) return;
    LS.set('clicker.key', v);
    gate.querySelector('.err').textContent = '';
    socket.connect();
  });
  socket.on('gate', d => showGate(d.status, d));

  // התראה בתחתית המסך: 10 דקות לפני סוף ההשכרה, ואחרי הסוף כמה זמן נשאר לסיים את המשחק
  const rentalBar = document.createElement('div');
  rentalBar.id = 'rentalBar';
  ready(() => document.body.appendChild(rentalBar));
  let rental = null;
  function updateRentalBar() {
    if (!rental || !socket.connected) return rentalBar.classList.remove('show');
    const now = Date.now() + rental.offset;
    const mins = ms => Math.max(1, Math.ceil(ms / 60000));
    let text = '';
    if (now >= rental.end) text = `תקופת ההשכרה הסתיימה. אפשר לסיים את המשחק הנוכחי עד ${fmtTime(rental.graceEnd)} (עוד ${mins(rental.graceEnd - now)} דק')`;
    else if (rental.end - now <= 10 * 60 * 1000) text = `נותרו ${mins(rental.end - now)} דקות להשכרה (עד ${fmtTime(rental.end)})`;
    rentalBar.textContent = text;
    rentalBar.classList.toggle('show', !!text);
    rentalBar.classList.toggle('over', now >= rental.end);
  }
  socket.on('rental', d => { rental = { ...d, offset: d.now - Date.now() }; updateRentalBar(); });
  setInterval(updateRentalBar, 10 * 1000);

  // ---------- נתוני המנחה ----------
  const store = {
    questions: () => LS.json('clicker.questions'),
    names: () => LS.json('clicker.names') || {},
  };

  let defaults = { questions: null, names: null };
  const readyCbs = [];
  socket.on('welcome', d => {
    clearTimeout(retryTimer);
    rental = null; // אם זה קישור השכרה, הפרטים שלו מגיעים מיד אחר כך
    updateRentalBar();
    gate.classList.remove('show');
    defaults = d.defaults || defaults;
    // פעם ראשונה בדפדפן הזה: מתחילים מהשאלות (והשמות) שמגיעים עם הפרויקט
    if (!store.questions() && defaults.questions) LS.set('clicker.questions', JSON.stringify(defaults.questions));
    if (!LS.get('clicker.names') && defaults.names) LS.set('clicker.names', JSON.stringify(defaults.names));
    send('sync', { questions: store.questions(), names: store.names() })
      .catch(err => toastLike('השאלות השמורות לא תקינות: ' + err.message))
      .finally(() => readyCbs.forEach(fn => fn(d)));
  });

  function toastLike(msg) { if (window.toast) window.toast(msg); else console.warn(msg); }

  function send(action, data) {
    return new Promise((resolve, reject) => {
      socket.timeout(10000).emit('host', { action, data }, (err, res) => {
        if (err) return reject(new Error('אין תשובה מהשרת'));
        if (!res || !res.ok) return reject(new Error((res && res.error) || 'שגיאה'));
        resolve(res);
      });
    });
  }

  // 972-52-1234567 / 052-1234567 -> 0521234567 (כמו בשרת)
  function normalizePhone(phone) {
    let d = String(phone || '').replace(/[^0-9]/g, '');
    if (d.startsWith('972')) d = '0' + d.slice(3);
    return d;
  }

  function saveNames(names) {
    LS.set('clicker.names', JSON.stringify(names));
    return send('setNames', { names });
  }

  function download(fileName, content, type) {
    const blob = new Blob([content], { type: type || 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  }

  // ---------- תמונות לשאלות ----------
  // התמונות שמורות בדפדפן של המנחה (IndexedDB, יש בו הרבה יותר מקום מ-localStorage),
  // ובשאלה נשמר רק מזהה (img_...). השרת לא רואה את התמונות בכלל: מסך המשחק מציג אותן מכאן.
  // כל תמונה מוקטנת ונדחסת לפני השמירה, כדי שגם 30 תמונות לא יתפסו הרבה מקום.
  const Images = (() => {
    const MAX_SIDE = 1600, MAX_FILE = 25 * 1024 * 1024;
    let dbp = null;
    const db = () => dbp || (dbp = new Promise((resolve, reject) => {
      const r = indexedDB.open('clicker', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('images');
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => { dbp = null; reject(new Error('הדפדפן לא מאפשר לשמור תמונות')); };
    }));
    async function tx(mode, fn) {
      const d = await db();
      return new Promise((resolve, reject) => {
        const t = d.transaction('images', mode);
        const req = fn(t.objectStore('images'));
        t.oncomplete = () => resolve(req && req.result);
        t.onerror = t.onabort = () => reject(t.error || new Error('שמירת התמונה נכשלה'));
      });
    }
    const urls = new Map(); // id -> כתובת זמנית להצגה
    const newId = () => 'img_' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const toBlob = (canvas, type, q) => new Promise(r => canvas.toBlob(r, type, q));

    async function compress(file) {
      if (!file || !/^image\//.test(file.type)) throw new Error('זה לא קובץ תמונה');
      if (file.size > MAX_FILE) throw new Error('התמונה גדולה מדי (עד 25MB)');
      // GIF מונפש נשמר כמו שהוא, כדי שהתנועה לא תלך לאיבוד
      if (file.type === 'image/gif' && file.size <= 3 * 1024 * 1024) return file;
      let bmp;
      try { bmp = await createImageBitmap(file); } catch { throw new Error('לא הצלחתי לפתוח את התמונה. נסו JPG או PNG'); }
      const scale = Math.min(1, MAX_SIDE / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * scale);
      canvas.height = Math.round(bmp.height * scale);
      const ctx = canvas.getContext('2d');
      ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      let blob = await toBlob(canvas, 'image/webp', 0.85); // שומר גם רקע שקוף
      if (!blob || blob.type !== 'image/webp') {
        // דפדפן בלי webp: JPG על רקע לבן
        ctx.globalCompositeOperation = 'destination-over';
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        blob = await toBlob(canvas, 'image/jpeg', 0.85);
      }
      // אם הקובץ המקורי כבר קטן יותר – שומרים אותו
      return scale === 1 && file.size <= blob.size ? file : blob;
    }

    const api = {
      async add(file) {
        const blob = await compress(file);
        const id = newId();
        await tx('readwrite', s => s.put(blob, id));
        return id;
      },
      // כתובת להצגת התמונה, או null אם היא לא נמצאת בדפדפן הזה
      async url(id) {
        if (!id) return null;
        if (urls.has(id)) return urls.get(id);
        const blob = await tx('readonly', s => s.get(id)).catch(() => null);
        if (!blob) return null;
        const u = URL.createObjectURL(blob);
        urls.set(id, u);
        return u;
      },
      async has(id) { return !!(id && await tx('readonly', s => s.get(id)).catch(() => null)); },
      // מוחק תמונות שאף שאלה שמורה לא משתמשת בהן
      async keepOnly(ids) {
        const keep = new Set(ids.filter(Boolean));
        const keys = await tx('readonly', s => s.getAllKeys()).catch(() => []);
        const drop = keys.filter(k => !keep.has(k));
        if (drop.length) await tx('readwrite', s => { drop.forEach(k => s.delete(k)); return null; });
      },
      // לקובץ השאלות: התמונה בתוך הקובץ, כדי שתעבור למחשב אחר
      async toDataUrl(id) {
        const blob = await tx('readonly', s => s.get(id)).catch(() => null);
        if (!blob) return null;
        return new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.onerror = () => r(null); fr.readAsDataURL(blob); });
      },
      async fromDataUrl(dataUrl) {
        const blob = await (await fetch(dataUrl)).blob();
        const id = newId();
        await tx('readwrite', s => s.put(blob, id));
        return id;
      },
    };
    return api;
  })();

  // השרת החינמי נרדם אחרי 15 דקות בלי פניות. כל עוד מסך פתוח – מעירים אותו
  setInterval(() => { fetch('/ping', { cache: 'no-store' }).catch(() => {}); }, 4 * 60 * 1000);

  window.Clicker = {
    socket,
    send,
    onReady: fn => readyCbs.push(fn),
    defaults: () => defaults,
    getQuestions: store.questions,
    async saveQuestions(data) {
      const res = await send('setQuestions', { questions: data }); // השרת בודק שהשאלות תקינות
      LS.set('clicker.questions', JSON.stringify(data));
      return res;
    },
    getNames: store.names,
    setName(phone, name) {
      phone = normalizePhone(phone);
      name = String(name || '').trim().slice(0, 30);
      if (!phone || !name) return Promise.reject(new Error('צריך מספר טלפון ושם'));
      const names = store.names();
      names[phone] = name;
      return saveNames(names);
    },
    deleteName(phone) {
      const names = store.names();
      delete names[normalizePhone(phone)];
      return saveNames(names);
    },
    replaceNames: saveNames,
    download,
    images: Images,
  };
})();
