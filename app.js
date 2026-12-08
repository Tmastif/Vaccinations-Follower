// מועדי חיסונים – כל המידע נשמר מקומית ב-localStorage של הדפדפן בטלפון.
// מבנה הנתונים:
// events: [{ id, school, date:'YYYY-MM-DD', label, remind:bool, remindDays:number, red:bool, redDays:number, done:bool,
//            exceptions: [{ id, name, tz, grade, vaccines: [{ name, qty }], notes }] }]

const STORE_KEY = 'vaccine-events-v1';
const $ = (s) => document.querySelector(s);

let events = load();
let openIds = new Set();      // אילו כרטיסים פתוחים
let editingEventId = null;    // null = מועד חדש
let excTarget = null;         // { eventId, excId|null }

function load() {
  try { return normalize(JSON.parse(localStorage.getItem(STORE_KEY)) || []); }
  catch { return []; }
}
// גרסה ראשונה שמרה חיסונים כטקסט אחד – ממירים לרשימה.
function normalize(list) {
  for (const ev of list) for (const x of ev.exceptions || []) {
    if (typeof x.vaccines === 'string') {
      x.vaccines = x.vaccines.split(/[,\n]/).map((n) => n.trim()).filter(Boolean).map((name) => ({ name, qty: 1 }));
    }
  }
  return list;
}
const vacText = (x) => x.vaccines.map((v) => `${v.name} ${v.qty}`).join(' ');
function save() {
  localStorage.setItem(STORE_KEY, JSON.stringify(events));
  render();
  scheduleSync();
}
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const esc = (s = '') => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// --- תאריכים ---
const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const parseDate = (s) => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
const fmt = (d) => d.toLocaleDateString('he-IL', { weekday: 'short', day: 'numeric', month: 'numeric', year: 'numeric' });
const monthName = (d) => d.toLocaleDateString('he-IL', { month: 'long', year: 'numeric' });
const daysBetween = (a, b) => Math.round((b - a) / 86400000);
function remindDate(ev) {
  const d = parseDate(ev.date); d.setDate(d.getDate() - (ev.remindDays || 30)); return d;
}

// --- תצוגה ---
function render() {
  const q = $('#search').value.trim().toLowerCase();
  const showArchive = $('#show-archive').checked;
  const t = today();

  let list = [...events].sort((a, b) => a.date.localeCompare(b.date));
  // ארכיון = מועד שטופל או שתאריכו עבר. במצב ארכיון מוצג רק הארכיון; אחרת רק המועדים הפעילים.
  const inArchive = (e) => e.done || parseDate(e.date) < t;
  list = list.filter((e) => inArchive(e) === showArchive);
  if (q) list = list.filter((e) =>
    [e.school, e.label, ...e.exceptions.flatMap((x) => [x.name, x.tz, x.grade, vacText(x), x.notes || ''])]
      .join(' ').toLowerCase().includes(q));

  if (!list.length) {
    $('#list').innerHTML = `<p class="empty">${events.length ? ($('#show-archive').checked ? 'הארכיון ריק' : 'אין מועדים פתוחים') : 'עדיין אין מועדים.<br>לחצי על + כדי להוסיף.'}</p>`;
    return;
  }

  let html = '', lastMonth = '';
  for (const ev of list) {
    const d = parseDate(ev.date);
    const m = monthName(d);
    if (m !== lastMonth) { html += `<div class="month">${m}</div>`; lastMonth = m; }
    html += cardHtml(ev, d, t);
  }
  $('#list').innerHTML = html;
}

// מאחד חיסונים עם אותו שם (בלי הבדל רווחים/אותיות גדולות, כדי ש-"mmr" ו-"MMR " ייספרו יחד).
// השם שמוצג הוא הכתיב הראשון שהוזן.
function vaccineTotals(ev) {
  const map = new Map();
  for (const x of ev.exceptions) for (const v of x.vaccines) {
    const k = v.name.trim().replace(/\s+/g, ' ').toLowerCase();
    const cur = map.get(k) || { name: v.name.trim(), qty: 0 };
    cur.qty += v.qty;
    map.set(k, cur);
  }
  return [...map.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name, 'he'));
}

function cardHtml(ev, d, t) {
  const n = ev.exceptions.length;
  const past = d < t;
  // אדום: מהיום שנקבע (X ימים לפני המועד) ועד המועד עצמו
  const isRed = ev.red && !ev.done && !past && daysBetween(t, d) <= (ev.redDays || 14);
  let remind = '';
  if (ev.remind && !ev.done) {
    const rd = remindDate(ev);
    const left = daysBetween(t, rd);
    const due = left <= 0 && !past;
    remind = `<div class="remind-line ${due ? 'due' : ''}">🔔 ${due ? 'הגיע הזמן להזמין!' : `תזכורת להזמנה ב-${fmt(rd)} (עוד ${left} ימים)`}</div>`;
  }
  const excs = ev.exceptions.map((x) => `
    <div class="exc">
      <div>
        <strong>${esc(x.name)}</strong> <span class="muted">${esc(x.grade)}${x.tz ? ' · ת״ז ' + esc(x.tz) : ''}</span>
        <ul class="vac-list">${x.vaccines.map((v) => `<li>${esc(v.name)} × ${v.qty}</li>`).join('')}</ul>
        ${x.notes ? `<div class="note">📝 ${esc(x.notes)}</div>` : ''}
      </div>
      <div>
        <button class="ghost" data-act="edit-exc" data-ev="${ev.id}" data-x="${x.id}">✎</button>
        <button class="ghost danger" data-act="del-exc" data-ev="${ev.id}" data-x="${x.id}">✕</button>
      </div>
    </div>`).join('');

  // סיכום לכרטיס סגור: כל החיסונים של כל החריגים, מקובצים לפי שם, עם סך הכמויות.
  const totals = vaccineTotals(ev);
  const totalQty = totals.reduce((s, v) => s + v.qty, 0);
  const notesCount = ev.exceptions.filter((x) => x.notes && x.notes.trim()).length;
  const summary = (totals.length || notesCount) ? `
      <div class="summary">
        <ul class="vac-list">${totals.map((v) => `<li>${esc(v.name)} × ${v.qty}</li>`).join('')}
          ${notesCount ? `<li class="chip-notes">📝 ${notesCount === 1 ? 'הערה אחת' : notesCount + ' הערות'}</li>` : ''}</ul>
        <div class="muted">סה״כ ${totalQty} חיסונים</div>
      </div>` : '';

  return `
  <section class="card ${past ? 'past' : ''} ${isRed ? 'red' : ''} ${ev.done ? 'done' : ''} ${openIds.has(ev.id) ? 'open' : ''}">
    <div class="card-head" data-act="toggle" data-ev="${ev.id}">
      <div>
        <h3>${esc(ev.school)}${ev.done ? ' <span class="done-tag">✓ טופל</span>' : ''}</h3>
        <div class="muted">${fmt(d)}${ev.label ? ' · ' + esc(ev.label) : ''}</div>
        ${remind}
        ${summary}
      </div>
      <span class="badge ${n ? '' : 'zero'}">${n} תלמידים</span>
    </div>
    <div class="card-body">
      <div class="row actions">
        <button class="primary" data-act="add-exc" data-ev="${ev.id}">+ חריג</button>
        <button class="${ev.done ? '' : 'done-btn'}" data-act="done" data-ev="${ev.id}">${ev.done ? '↩ החזרה מהארכיון' : '✓ טופל'}</button>
        <button data-act="edit-ev" data-ev="${ev.id}">עריכה</button>
        ${ev.remind ? `<button data-act="ics" data-ev="${ev.id}">📅 תזכורת ליומן</button>` : ''}
        <button class="ghost danger" data-act="del-ev" data-ev="${ev.id}">מחיקה</button>
      </div>
      ${excs || '<p class="muted">אין חריגים למועד הזה.</p>'}
    </div>
  </section>`;
}

// --- פעולות על הכרטיסים ---
$('#list').addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const ev = events.find((x) => x.id === b.dataset.ev);
  switch (b.dataset.act) {
    case 'toggle': openIds.has(ev.id) ? openIds.delete(ev.id) : openIds.add(ev.id); render(); break;
    case 'add-exc': openExc(ev.id, null); break;
    case 'edit-exc': openExc(ev.id, b.dataset.x); break;
    case 'del-exc':
      if (confirm('למחוק את החריג?')) { ev.exceptions = ev.exceptions.filter((x) => x.id !== b.dataset.x); save(); }
      break;
    case 'edit-ev': openEvent(ev.id); break;
    case 'del-ev':
      if (confirm(`למחוק את המועד "${ev.school}" וכל ${ev.exceptions.length} החריגים שבו?`)) {
        events = events.filter((x) => x.id !== ev.id); save();
      }
      break;
    case 'ics': downloadIcs(ev); break;
    case 'done':
      ev.done = !ev.done;
      openIds.delete(ev.id); // נסגר ונעלם לארכיון (או חוזר לרשימה סגור)
      save();
      break;
  }
});

// --- דיאלוג מועד ---
$('#btn-add-event').onclick = () => openEvent(null);
function openEvent(id) {
  editingEventId = id;
  const f = $('#form-event');
  const ev = events.find((x) => x.id === id) || { school: '', date: '', label: '', remind: true, remindDays: 30, red: false, redDays: 14 };
  $('#dlg-event-title').textContent = id ? 'עריכת מועד' : 'מועד חדש';
  f.school.value = ev.school; f.date.value = ev.date; f.label.value = ev.label;
  f.remind.checked = ev.remind; f.remindDays.value = ev.remindDays;
  f.red.checked = !!ev.red; f.redDays.value = ev.redDays || 14;
  $('#dlg-event').showModal();
}
$('#dlg-event').addEventListener('close', () => {
  if ($('#dlg-event').returnValue !== 'save') return;
  const f = $('#form-event');
  const data = {
    school: f.school.value.trim(), date: f.date.value, label: f.label.value.trim(),
    remind: f.remind.checked, remindDays: Number(f.remindDays.value) || 30,
    red: f.red.checked, redDays: Number(f.redDays.value) || 14,
  };
  if (editingEventId) Object.assign(events.find((x) => x.id === editingEventId), data);
  else { const id = uid(); events.push({ id, ...data, exceptions: [] }); openIds.add(id); }
  save();
});

// --- דיאלוג חריג ---
function openExc(eventId, excId) {
  excTarget = { eventId, excId };
  const f = $('#form-exc');
  const ev = events.find((x) => x.id === eventId);
  const x = ev.exceptions.find((y) => y.id === excId) || { name: '', tz: '', grade: '', vaccines: [], notes: '' };
  $('#dlg-exc-title').textContent = `${excId ? 'עריכת חריג' : 'חריג חדש'} – ${ev.school}`;
  f.name.value = x.name; f.tz.value = x.tz; f.grade.value = x.grade; f.notes.value = x.notes || '';
  $('#vac-rows').innerHTML = '';
  (x.vaccines.length ? x.vaccines : [{ name: '', qty: 1 }]).forEach(addVacRow);
  $('#dlg-exc').showModal();
}
$('#dlg-exc').addEventListener('close', () => {
  if ($('#dlg-exc').returnValue !== 'save') return;
  const f = $('#form-exc');
  const vaccines = [...document.querySelectorAll('#vac-rows .vac-row')]
    .map((r) => ({ name: r.querySelector('.vn').value.trim(), qty: Number(r.querySelector('.vq').value) || 1 }))
    .filter((v) => v.name);
  const data = { name: f.name.value.trim(), tz: f.tz.value.trim(), grade: f.grade.value.trim(), vaccines, notes: f.notes.value.trim() };
  const ev = events.find((x) => x.id === excTarget.eventId);
  if (excTarget.excId) Object.assign(ev.exceptions.find((y) => y.id === excTarget.excId), data);
  else ev.exceptions.push({ id: uid(), ...data });
  save();
});

// שורת חיסון: שם (טקסט חופשי) + כמות (מספר)
function addVacRow(v = { name: '', qty: 1 }) {
  const row = document.createElement('div');
  row.className = 'vac-row';
  row.innerHTML = `<input class="vn" placeholder="למשל MMR" value="${esc(v.name)}">
    <input class="vq" type="number" min="1" inputmode="numeric" value="${v.qty}">
    <button type="button" class="ghost danger" aria-label="הסרה">✕</button>`;
  row.querySelector('button').onclick = () => row.remove();
  $('#vac-rows').append(row);
  return row;
}
$('#btn-add-vac').onclick = () => addVacRow().querySelector('.vn').focus();

// --- תזכורת: קובץ יומן (.ics) ---
// דפדפן לא יכול להקפיץ התראה כשהאפליקציה סגורה בלי שרת, לכן התזכורת נכנסת ליומן של הטלפון.
function downloadIcs(ev) {
  const rd = remindDate(ev);
  const ymd = (d) => `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const next = new Date(rd); next.setDate(next.getDate() + 1);
  const ics = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//vaccines//he', 'BEGIN:VEVENT',
    `UID:${ev.id}@vaccines`, `DTSTAMP:${ymd(new Date())}T000000Z`,
    `DTSTART;VALUE=DATE:${ymd(rd)}`, `DTEND;VALUE=DATE:${ymd(next)}`,
    `SUMMARY:להזמין חיסונים – ${ev.school} (${fmt(parseDate(ev.date))})`,
    'DESCRIPTION:לבדוק את החריגים באפליקציה',
    'BEGIN:VALARM', 'TRIGGER:PT9H', 'ACTION:DISPLAY', 'DESCRIPTION:להזמין חיסונים', 'END:VALARM',
    'END:VEVENT', 'END:VCALENDAR',
  ].join('\r\n');
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([ics], { type: 'text/calendar' }));
  a.download = `תזכורת-${ev.school}.ics`;
  a.click();
}

// --- גיבוי ---
$('#btn-backup').onclick = () => $('#dlg-backup').showModal();
$('#btn-export').onclick = () => {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(events, null, 2)], { type: 'application/json' }));
  a.download = `גיבוי-חיסונים-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
};
$('#file-import').onchange = async (e) => {
  const file = e.target.files[0];
  if (!file) return;
  try {
    const data = JSON.parse(await file.text());
    if (!Array.isArray(data)) throw new Error();
    if (confirm(`לשחזר ${data.length} מועדים? המידע הנוכחי יוחלף.`)) { events = normalize(data); save(); $('#dlg-backup').close(); }
  } catch { alert('הקובץ לא תקין'); }
  e.target.value = '';
};

// --- גיבוי אוטומטי ל-Google Sheets ---
// אחרי כל שינוי מחכים 3 שניות (כדי לאחד כמה שינויים רצופים) ושולחים את כל המידע לסקריפט בגיליון.
// אם אין אינטרנט – מסמנים "ממתין" ושולחים כשהחיבור חוזר או כשהאפליקציה נפתחת שוב.
const GS_KEY = 'vaccine-gsheets';
const gs = () => JSON.parse(localStorage.getItem(GS_KEY) || '{}');   // { url, key, dirty, lastOk, lastErr }
const setGs = (patch) => { localStorage.setItem(GS_KEY, JSON.stringify({ ...gs(), ...patch })); showSyncStatus(); };
let syncTimer = null;

function scheduleSync() {
  if (!gs().url) return;
  setGs({ dirty: true });
  clearTimeout(syncTimer);
  syncTimer = setTimeout(syncNow, 3000);
}

async function syncNow() {
  const { url, key } = gs();
  if (!url) return;
  if (!navigator.onLine) return setGs({ dirty: true });
  try {
    // text/plain כדי שהדפדפן לא ישלח בקשת CORS מקדימה, שגוגל לא עונה עליה
    const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: JSON.stringify({ key, events }) });
    const out = await res.json();
    if (!out.ok) throw new Error(out.error === 'bad key' ? 'המפתח הסודי לא נכון' : out.error);
    setGs({ dirty: false, lastOk: Date.now(), lastErr: '' });
  } catch (err) {
    setGs({ dirty: true, lastErr: err.message || 'שגיאת רשת' });
  }
}

function showSyncStatus() {
  const s = gs(), el = $('#sync-status');
  if (!el) return;
  el.className = 'sync muted';
  if (!s.url) el.textContent = 'לא מוגדר';
  else if (s.lastErr) { el.textContent = '⚠️ הגיבוי נכשל: ' + s.lastErr; el.className = 'sync err'; }
  else if (s.dirty) el.textContent = '⏳ יש שינויים שממתינים לגיבוי';
  else if (s.lastOk) el.textContent = '✓ גובה לאחרונה: ' + new Date(s.lastOk).toLocaleString('he-IL');
}

$('#btn-backup').addEventListener('click', () => {
  $('#gs-url').value = gs().url || ''; $('#gs-key').value = gs().key || ''; showSyncStatus();
});
$('#btn-gs-save').onclick = () => {
  setGs({ url: $('#gs-url').value.trim(), key: $('#gs-key').value.trim(), lastErr: '' });
  $('#sync-status').textContent = 'מגבה…';
  syncNow();
};
$('#btn-gs-restore').onclick = async () => {
  const { url, key } = { url: $('#gs-url').value.trim(), key: $('#gs-key').value.trim() };
  if (!url) return alert('צריך קודם להזין כתובת סקריפט');
  try {
    const out = await (await fetch(`${url}?key=${encodeURIComponent(key)}`)).json();
    if (!out.ok) throw new Error(out.error);
    if (confirm(`נמצאו בגיליון ${out.events.length} מועדים. להחליף בהם את המידע שבטלפון?`)) {
      events = normalize(out.events);
      localStorage.setItem(STORE_KEY, JSON.stringify(events));
      render();
      $('#dlg-backup').close();
    }
  } catch (err) { alert('השחזור נכשל: ' + (err.message || 'שגיאת רשת')); }
};
window.addEventListener('online', () => gs().dirty && syncNow());
if (gs().dirty) syncNow();

$('#search').oninput = render;
$('#show-archive').onchange = render;
render();

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');
