/**
 * גיבוי אוטומטי של אפליקציית מועדי החיסונים לגיליון Google Sheets.
 *
 * הקוד הזה רץ אצל גוגל, בתוך הגיליון של הדר, בחשבון שלה.
 * האפליקציה שולחת אליו את כל המידע אחרי כל שינוי, והוא כותב אותו לגיליון.
 * מפתח סודי (SECRET) מונע ממי שמחזיק את הכתובת לקרוא או לכתוב.
 *
 * התקנה: ראו README.md
 */

const SHEET = 'גיבוי';
const HEADERS = ['מזהה מועד', 'בית ספר', 'תאריך', 'תיאור', 'תזכורת', 'ימים לפני', 'אדום', 'ימים לפני (אדום)', 'טופל',
                 'מזהה חריג', 'שם תלמיד', 'ת״ז', 'כיתה', 'הערות', 'חיסון', 'כמות'];

function secret_() {
  return PropertiesService.getScriptProperties().getProperty('SECRET');
}
function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

// האפליקציה שולחת: { key, events }
function doPost(e) {
  const body = JSON.parse(e.postData.contents);
  if (!secret_() || body.key !== secret_()) return json_({ ok: false, error: 'bad key' });

  // שורה לכל חיסון; מועד בלי חריגים / חריג בלי חיסונים מקבל שורה אחת ריקה, כדי שלא ילך לאיבוד.
  const rows = [];
  for (const ev of body.events) {
    // ' לפני התאריך: שהגיליון לא יהפוך אותו לתאריך בפורמט אחר, והשחזור יקבל YYYY-MM-DD
    const base = [ev.id, ev.school, "'" + ev.date, ev.label || '', ev.remind ? 'כן' : 'לא', ev.remindDays,
                  ev.red ? 'כן' : 'לא', ev.redDays || 14, ev.done ? 'כן' : 'לא'];
    if (!ev.exceptions.length) rows.push(base.concat(['', '', '', '', '', '', '']));
    for (const x of ev.exceptions) {
      const st = [x.id, x.name, x.tz ? "'" + x.tz : '', x.grade, x.notes || '']; // ' שומר אפסים מובילים בת״ז
      if (!x.vaccines.length) rows.push(base.concat(st, ['', '']));
      for (const v of x.vaccines) rows.push(base.concat(st, [v.name, v.qty]));
    }
  }

  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    const sh = ss.getSheetByName(SHEET) || ss.insertSheet(SHEET);
    sh.clearContents();
    sh.getRange(1, 1, 1, HEADERS.length).setValues([HEADERS]).setFontWeight('bold');
    if (rows.length) sh.getRange(2, 1, rows.length, HEADERS.length).setValues(rows);
    sh.getRange(1, HEADERS.length + 2).setValue('עודכן: ' + new Date().toLocaleString('he-IL'));
  } finally {
    lock.releaseLock();
  }
  return json_({ ok: true, rows: rows.length });
}

// שחזור: ?key=...  -> מחזיר את המועדים במבנה של האפליקציה
function doGet(e) {
  if (!secret_() || e.parameter.key !== secret_()) return json_({ ok: false, error: 'bad key' });
  const sh = SpreadsheetApp.getActiveSpreadsheet().getSheetByName(SHEET);
  if (!sh || sh.getLastRow() < 2) return json_({ ok: true, events: [] });

  const values = sh.getRange(2, 1, sh.getLastRow() - 1, HEADERS.length).getDisplayValues();
  const events = new Map();
  for (const r of values) {
    const [evId, school, date, label, remind, days, red, redDays, done, xId, name, tz, grade, notes, vac, qty] = r;
    if (!evId) continue;
    if (!events.has(evId)) {
      events.set(evId, { id: evId, school, date, label, remind: remind === 'כן',
                         remindDays: Number(days) || 30, red: red === 'כן',
                         redDays: Number(redDays) || 14, done: done === 'כן', exceptions: [] });
    }
    const ev = events.get(evId);
    if (!xId) continue;
    let x = ev.exceptions.find((y) => y.id === xId);
    if (!x) { x = { id: xId, name, tz, grade, notes, vaccines: [] }; ev.exceptions.push(x); }
    if (vac) x.vaccines.push({ name: vac, qty: Number(qty) || 1 });
  }
  return json_({ ok: true, events: [...events.values()] });
}
