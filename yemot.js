// טיפול בפניות משלוחת API של ימות המשיח
//
// עקרון: על כל פנייה השרת מחזיר פקודת read שמשמיעה הודעה וממתינה להקשה הבאה,
// כך שהמשתתף נשאר על הקו כל המשחק.
// ימות המשיח שולחת בכל פנייה את כל הנתונים שנאספו בשיחה עד עכשיו, ולכן כל הקשה
// נשמרת בשם משתנה חדש (k1, k2, k3...) כדי שלא יהיו התנגשויות.

const Game = require('./game');

const VAR_RE = /^k(\d+)$/;

function createYemotHandler(game, config) {
  const yc = config.yemot;
  const calls = new Map(); // callId -> { counter, pending }

  // ניקוי תווים שאסור להעביר בטקסט להקראה (נקודה, מקף, פסיק, & ו-=)
  const clean = s => String(s).replace(/[.\-,&=\r\n"'`]/g, ' ').replace(/\s+/g, ' ').trim();

  // איך משמיעים כל הודעה (yemot.audio בקובץ ההגדרות):
  //   "tts"   - הקראה ממוחשבת של ימות:          t-התשובה נקלטה
  //   "files" - קובץ שהועלה לשלוחה הראשית:      f-game_received  (או f-/9/game_received אם הוגדר filesFolder)
  //   "beep"  - הודעת המערכת "ביפ" (M1006):       m-1006  (אותו צליל לכל ההודעות)
  // אפשר גם לקבוע הודעה מסוימת ידנית ב-yemot.prompts, למשל "received": "m-1006"
  const mode = yc.audio || 'tts';
  const folder = (yc.filesFolder || '').replace(/\/+$/, '');
  function prompt(key) {
    if (yc.prompts && yc.prompts[key]) return yc.prompts[key];
    if (mode === 'files') return `f-${folder ? folder + '/' : ''}${yc.filePrefix || 'game_'}${key}`;
    if (mode === 'beep') return 'm-1006';
    const text = key === 'wait' ? yc.waitPrompt || 'הקישו תשובה' : yc.texts[key] || key;
    return 't-' + clean(text);
  }

  function readCmd(prompt, varName) {
    // סדר השדות (לפי התיעוד, זהה להגדרת api_000 בשלוחה):
    //  1 שם המשתנה, 2 שימוש בערך קיים, 3 מקסימום ספרות, 4 מינימום ספרות, 5 זמן המתנה בשניות,
    //  6 סוג השמעה (No = לא משמיע את מה שהוקש), 7 חסימת כוכבית, 8 חסימת אפס, 9 החלפת תו,
    //  10 מקשים מותרים, 11 מספר ניסיונות, 12 Ok = להמשיך כשלא הוקש, 13 הערך כשלא הוקש,
    //  14 נעילת מקלדת (ריק), 15 בקשת אישור על ההקשה (no = בלי "לאישור הקישו 1")
    const fields = [varName, 'no', 1, 1, yc.readTimeoutSec, yc.playbackType || 'No', 'yes', 'yes', '', '1.2.3.4', 1, 'Ok', 'None', '', yc.askConfirm ? 'yes' : 'no'];
    return `read=${prompt}=${fields.join(',')}`;
  }

  const last = v => (Array.isArray(v) ? v[v.length - 1] : v);

  return function handle(params) {
    if (yc.token && last(params.token) !== yc.token) {
      return { body: 'go_to_folder=hangup', log: 'טוקן שגוי – הפנייה נדחתה' };
    }
    const phone = Game.normalizePhone(last(params.ApiPhone)) || 'unknown';
    const callId = String(last(params.ApiCallId) || phone);

    // ניתוק
    if (last(params.hangup) === 'yes') {
      calls.delete(callId);
      game.disconnect(phone, callId);
      return { body: '', log: `${phone} ניתק` };
    }

    let call = calls.get(callId);
    let isNew = false;
    if (!call) {
      // אם השרת הופעל מחדש באמצע שיחה – ממשיכים מהמספר הגבוה ביותר שכבר נשלח
      let max = 0;
      for (const k of Object.keys(params)) { const m = VAR_RE.exec(k); if (m) max = Math.max(max, Number(m[1])); }
      call = { counter: max, pending: null };
      calls.set(callId, call);
      isNew = true;
    }

    const player = game.join(phone, callId);
    if (!player) {
      calls.delete(callId);
      return { body: `id_list_message=${prompt('full')}&go_to_folder=hangup`, log: `${phone} נדחה – המשחק מלא` };
    }

    // תמיד הודעה אחת בלבד בכל פקודת read
    let msg = 'wait';
    let log;
    if (isNew) {
      msg = 'welcome';
      log = `${phone} התחבר`;
    } else if (call.pending && params[call.pending] !== undefined) {
      const value = String(last(params[call.pending]) || '').trim();
      if (value && value !== 'None') {
        msg = game.answer(phone, value);
        log = `${phone} הקיש ${value} -> ${msg}`;
      } else {
        log = `${phone} לא הקיש (פג זמן ההמתנה)`;
      }
    }
    // גם אחרי סיום המשחק ממשיכים להשאיר על הקו, למקרה שמתחילים משחק חדש
    call.counter += 1;
    call.pending = 'k' + call.counter;
    return { body: readCmd(prompt(msg), call.pending), log };
  };
}

module.exports = createYemotHandler;
