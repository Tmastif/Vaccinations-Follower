// סנכרון עם Google Drive של המשתמשת – בתיקייה מוסתרת של האפליקציה (appDataFolder).
//
// הרעיון:
// • כל המידע נשמר בקובץ אחד, data.json, ב-Drive שלה. בכל מכשיר יש גם עותק מקומי, כך שהאפליקציה
//   נפתחת מיד ועובדת גם בלי אינטרנט.
// • "עט עריכה": רק מכשיר אחד יכול לערוך בכל רגע. מי שמחזיק בעט רשום במאפיינים של הקובץ
//   (appProperties.holder). מכשיר אחר רואה את המידע במצב צפייה, ויכול להעביר אליו את העט.
// • המכשיר שמחזיק בעט יכול לערוך גם בלי אינטרנט; השינויים נשלחים כשהחיבור חוזר.
//   כשיש אינטרנט, לפני כל עריכה הוא בודק מול Drive שהעט עדיין אצלו.
// • מי שמחזיק בעט כותב ל-Drive פרטי מכשיר ומתי היה מחובר לאחרונה (lastSeen, מתעדכן כל 2 דקות
//   כשהאפליקציה פתוחה). מכשיר אחר שרוצה לקחת את העט רואה את הפרטים ומקבל אזהרה,
//   כי ייתכן שבמכשיר המחזיק יש שינויים שנעשו בלי אינטרנט ועוד לא נשלחו.
// • rev: מונה שעולה בכל שמירה, כדי לדעת אם המידע ב-Drive חדש יותר ממה שיש במכשיר.
// • גרסאות קודמות: לפני השמירה הראשונה בכל יום נשמר עותק (snapshot-YYYY-MM-DD.json).
//   נשמרים 7 ימים אחרונים + עותק אחד לשבוע עד 5 שבועות אחורה.
//
// מצב בדיקה: ‎?fakeDrive&device=A‎ – Drive מדומה בתוך הדפדפן, כדי לבדוק שני "מכשירים" בשתי לשוניות.

const Sync = (() => {
  const params = new URLSearchParams(location.search);
  const FAKE = params.has('fakeDrive');
  const DEV = params.get('device') || '';
  const STATE_KEY = 'vaccine-sync' + (DEV ? '-' + DEV : '');
  const TOKEN_KEY = 'vaccine-token' + (DEV ? '-' + DEV : '');
  const DATA_FILE = 'data.json';
  const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
  const enabled = FAKE || !!(typeof GOOGLE_CLIENT_ID !== 'undefined' && GOOGLE_CLIENT_ID);

  // --- מצב מקומי של הסנכרון במכשיר הזה ---
  // { deviceId, connected, name, email, rev, dirty, havePen, holderName, lastSync }
  const state = Object.assign({ deviceId: uid(), connected: false, rev: 0, dirty: false, havePen: false },
    JSON.parse(localStorage.getItem(STATE_KEY) || '{}'));
  const persist = () => localStorage.setItem(STATE_KEY, JSON.stringify(state));
  persist();

  let status = 'local';   // local | synced | syncing | pending | auth | error
  let busy = false, again = false, timer = null;

  // --- זיהוי המכשיר: שם שהמשתמשים בוחרים, ופרטים שהדפדפן חושף ---
  const deviceName = () => state.label || autoName();
  function autoName() {
    if (FAKE) return 'מכשיר ' + DEV;
    const ua = navigator.userAgent;
    if (/iPhone/.test(ua)) return 'אייפון';
    if (/iPad/.test(ua)) return 'אייפד';
    if (/Android/.test(ua)) return 'אנדרואיד';
    if (/Mac/.test(ua)) return 'מחשב Mac';
    if (/Windows/.test(ua)) return 'מחשב Windows';
    return 'מכשיר אחר';
  }
  // דגם (רק בכרום/אנדרואיד חושפים אותו), מערכת הפעלה וגרסה, דפדפן, ואפליקציה מותקנת או לשונית בדפדפן.
  function describeDevice(model = '') {
    const ua = navigator.userAgent;
    let os = '', m;
    if (/iPhone|iPad/.test(ua) && (m = ua.match(/OS (\d+)/))) os = (/iPad/.test(ua) ? 'iPadOS ' : 'iOS ') + m[1];
    else if ((m = ua.match(/Android (\d+)/))) os = 'Android ' + m[1];
    else if (/Windows/.test(ua)) os = 'Windows';
    else if (/Mac OS X/.test(ua)) os = 'macOS';
    else if (/Linux/.test(ua)) os = 'Linux';
    const browser = /EdgA?\//.test(ua) ? 'Edge' : /SamsungBrowser/.test(ua) ? 'Samsung Internet'
      : /CriOS|Chrome\//.test(ua) ? 'Chrome' : /FxiOS|Firefox/.test(ua) ? 'Firefox' : /Safari/.test(ua) ? 'Safari' : '';
    const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
    return [model, os, browser, installed ? 'אפליקציה מותקנת' : 'בדפדפן'].filter(Boolean).join(' · ');
  }
  let deviceInfo = describeDevice();
  navigator.userAgentData?.getHighEntropyValues?.(['model'])
    .then((h) => { if (h.model) deviceInfo = describeDevice(h.model); }).catch(() => {});

  // מה שנכתב ל-Drive כשהמכשיר מחזיק בעט
  const penProps = () => ({ holder: state.deviceId, holderName: deviceName(), holderInfo: deviceInfo, lastSeen: new Date().toISOString() });
  function noteHolder(m) { Object.assign(state, { holderName: m.holderName, holderInfo: m.holderInfo, holderSeen: m.lastSeen }); }

  // פרטי מכשיר להצגה: כל חלק מבודד (<bdi>), כדי שמילים באנגלית לא יתהפכו בתוך שורה בעברית
  const infoHtml = (info) => (info || '').split(' · ').filter(Boolean).map((x) => `<bdi>${esc(x)}</bdi>`).join(' · ');

  // "לפני 3 שעות"
  function ago(iso) {
    if (!iso) return 'לא ידוע';
    const min = Math.round((Date.now() - new Date(iso)) / 60000);
    if (min < 2) return 'ממש עכשיו';
    if (min < 60) return `לפני ${min} דקות`;
    const h = Math.round(min / 60);
    if (h < 24) return h === 1 ? 'לפני שעה' : `לפני ${h} שעות`;
    const d = Math.round(h / 24);
    return d === 1 ? 'לפני יום' : `לפני ${d} ימים`;
  }

  // =====================================================================
  // שכבת Drive: אמיתית (Google Drive REST) או מדומה (לבדיקות)
  // =====================================================================
  let token = JSON.parse(localStorage.getItem(TOKEN_KEY) || 'null'); // { access_token, exp }
  let tokenClient = null;

  class AuthError extends Error {}

  async function gfetch(url, opts = {}) {
    if (!navigator.onLine) throw new Error('offline');
    const res = await fetch(url, { ...opts, headers: { ...(opts.headers || {}), Authorization: 'Bearer ' + token.access_token } });
    if (res.status === 401 || res.status === 403) {
      token = null; localStorage.removeItem(TOKEN_KEY);
      throw new AuthError('auth');
    }
    if (!res.ok) throw new Error('Drive ' + res.status);
    return res.status === 204 ? null : res;
  }
  const API = 'https://www.googleapis.com/drive/v3/files';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';

  function multipart(meta, content) {
    const b = 'b' + Math.random().toString(36).slice(2);
    return {
      headers: { 'Content-Type': 'multipart/related; boundary=' + b },
      body: `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(meta)}\r\n` +
            `--${b}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(content)}\r\n--${b}--`,
    };
  }

  const realDrive = {
    async find(name) {
      const q = encodeURIComponent(`name='${name}'`);
      const r = await gfetch(`${API}?spaces=appDataFolder&q=${q}&fields=files(id,appProperties)`);
      return (await r.json()).files[0] || null;
    },
    async list(prefix) {
      const q = encodeURIComponent(`name contains '${prefix}'`);
      const r = await gfetch(`${API}?spaces=appDataFolder&q=${q}&fields=files(id,name)&pageSize=100`);
      return (await r.json()).files;
    },
    async read(id) { return (await gfetch(`${API}/${id}?alt=media`)).json(); },
    async create(name, content, props = {}) {
      const m = multipart({ name, parents: ['appDataFolder'], appProperties: props }, content);
      return (await gfetch(`${UPLOAD}?uploadType=multipart&fields=id,appProperties`, { method: 'POST', ...m })).json();
    },
    async update(id, content, props) {
      const m = multipart(props ? { appProperties: props } : {}, content);
      return (await gfetch(`${UPLOAD}/${id}?uploadType=multipart&fields=id,appProperties`, { method: 'PATCH', ...m })).json();
    },
    async setProps(id, props) {
      await gfetch(`${API}/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ appProperties: props }) });
    },
    async remove(id) { await gfetch(`${API}/${id}`, { method: 'DELETE' }); },
    async user() {
      const r = await gfetch('https://www.googleapis.com/drive/v3/about?fields=user(displayName,emailAddress)');
      return (await r.json()).user;
    },
  };

  // Drive מדומה: נשמר ב-localStorage המשותף לכל הלשוניות, כך ששתי לשוניות מתנהגות כשני מכשירים.
  const fakeDrive = (() => {
    const K = 'fake-drive';
    const db = () => JSON.parse(localStorage.getItem(K) || '{}');
    const put = (d) => localStorage.setItem(K, JSON.stringify(d));
    const check = () => { if (!navigator.onLine || localStorage.getItem('fake-offline-' + DEV)) throw new Error('offline'); };
    return {
      async find(name) { check(); const f = Object.entries(db()).find(([, v]) => v.name === name); return f ? { id: f[0], appProperties: f[1].props } : null; },
      async list(prefix) { check(); return Object.entries(db()).filter(([, v]) => v.name.includes(prefix)).map(([id, v]) => ({ id, name: v.name })); },
      async read(id) { check(); return structuredClone(db()[id].content); },
      async create(name, content, props = {}) { check(); const d = db(); const id = uid(); d[id] = { name, content, props }; put(d); return { id, appProperties: props }; },
      async update(id, content, props) { check(); const d = db(); d[id].content = content; if (props) d[id].props = { ...d[id].props, ...props }; put(d); return { id, appProperties: d[id].props }; },
      async setProps(id, props) { check(); const d = db(); d[id].props = { ...d[id].props, ...props }; put(d); },
      async remove(id) { check(); const d = db(); delete d[id]; put(d); },
      async user() { return { displayName: 'משתמש בדיקה', emailAddress: 'test@example.com' }; },
    };
  })();

  const drive = FAKE ? fakeDrive : realDrive;

  // --- הרשאה מ-Google (Google Identity Services) ---
  // גוגל נותנת "כרטיס גישה" ל-Drive לשעה. חידוש דורש חלון של גוגל, שדפדפנים מתירים רק אחרי לחיצה,
  // לכן כשהכרטיס פג מוצג כפתור "לחצו לסנכרון" (בדרך כלל לחיצה אחת, בלי סיסמה).
  function loadGis() {
    if (FAKE || !enabled || window.google?.accounts) return Promise.resolve();
    return new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = 'https://accounts.google.com/gsi/client';
      s.onload = res; s.onerror = rej;
      document.head.append(s);
    });
  }
  const hasToken = () => FAKE || (token && token.exp > Date.now() + 60_000);

  async function getToken(interactive) {
    if (hasToken()) return true;
    if (!interactive) return false;
    await loadGis();
    return new Promise((resolve) => {
      tokenClient ||= google.accounts.oauth2.initTokenClient({ client_id: GOOGLE_CLIENT_ID, scope: SCOPE, callback: () => {} });
      tokenClient.callback = (r) => {
        if (r.error) return resolve(false);
        token = { access_token: r.access_token, exp: Date.now() + r.expires_in * 1000 };
        localStorage.setItem(TOKEN_KEY, JSON.stringify(token));
        resolve(true);
      };
      tokenClient.error_callback = () => resolve(false);
      tokenClient.requestAccessToken({ prompt: state.connected ? '' : 'consent', login_hint: state.email || undefined });
    });
  }

  // =====================================================================
  // לוגיקת הסנכרון
  // =====================================================================
  let fileId = null;
  const remotePayload = () => ({ events, savedAt: new Date().toISOString() });

  async function meta() {
    const f = await drive.find(DATA_FILE);
    if (!f) return null;
    fileId = f.id;
    const p = f.appProperties || {};
    return { holder: p.holder || '', holderName: p.holderName || '', holderInfo: p.holderInfo || '', lastSeen: p.lastSeen || '', rev: Number(p.rev) || 0 };
  }

  function applyRemote(data, rev) {
    events = normalize(data.events || []);
    localStorage.setItem(STORE_KEY, JSON.stringify(events));
    state.rev = rev; state.dirty = false;
    render();
  }

  async function download(rev) { applyRemote(await drive.read(fileId), rev); }

  async function upload(m) {
    await snapshotIfNeeded();
    const rev = m.rev + 1;
    await drive.update(fileId, remotePayload(), { rev: String(rev), ...penProps() });
    state.rev = rev; state.dirty = false; state.lastBeat = Date.now();
  }

  // עותק יומי: לפני השמירה הראשונה של היום, שומרים את מה שיש עכשיו ב-Drive.
  async function snapshotIfNeeded() {
    const name = `snapshot-${new Date().toISOString().slice(0, 10)}.json`;
    if (state.lastSnapshot === name) return;
    if (!(await drive.find(name))) {
      await drive.create(name, await drive.read(fileId));
      await pruneSnapshots();
    }
    state.lastSnapshot = name;
  }

  // שומרים: כל מה שמ-7 הימים האחרונים, ואחד לכל שבוע עד 35 יום אחורה. השאר נמחק.
  async function pruneSnapshots() {
    const files = (await drive.list('snapshot-')).sort((a, b) => b.name.localeCompare(a.name));
    const now = today(), weeks = new Set();
    for (const f of files) {
      const d = parseDate(f.name.slice(9, 19));
      const age = daysBetween(d, now);
      if (age <= 7) continue;
      const week = Math.floor(age / 7);
      if (age <= 35 && !weeks.has(week)) { weeks.add(week); continue; }
      await drive.remove(f.id);
    }
  }

  // סבב סנכרון אחד. רץ בפתיחה, אחרי כל שינוי, כל דקה כשהאפליקציה פתוחה, וכשהאינטרנט חוזר.
  async function cycle({ interactive = false } = {}) {
    if (!enabled || !state.connected) return setStatus('local');
    if (busy) { again = true; return; }
    busy = true;
    try {
      if (!navigator.onLine) return setStatus(state.dirty ? 'pending' : 'synced');
      if (!(await getToken(interactive))) return setStatus('auth');
      setStatus('syncing');
      const m = await meta();

      if (!m) {
        // פעם ראשונה בכלל: מעלים את מה שיש במכשיר הזה, והוא מקבל את העט.
        const f = await drive.create(DATA_FILE, remotePayload(), { rev: '1', ...penProps() });
        fileId = f.id;
        Object.assign(state, { rev: 1, dirty: false, havePen: true });
      } else if (m.holder === state.deviceId) {
        state.havePen = true;
        if (state.dirty) await upload(m);
        else if (m.rev !== state.rev) await download(m.rev);
        // "דופק": מעדכנים ב-Drive שהמכשיר הזה מחובר, כדי שמכשיר אחר ידע כמה זמן עבר מאז.
        if (Date.now() - (state.lastBeat || 0) > 120_000) {
          await drive.setProps(fileId, penProps());
          state.lastBeat = Date.now();
        }
      } else if (state.havePen && state.dirty) {
        // העט עבר למכשיר אחר בזמן שהיו כאן שינויים שלא נשלחו (למשל, המכשיר היה בלי אינטרנט).
        await resolveConflict(m);
      } else if (!state.rev && events.length && m.rev) {
        // מכשיר שמתחבר בפעם הראשונה, ויש בו כבר מידע מקומי – לא מוחקים אותו בלי לשאול.
        await firstConnectWithLocalData(m);
      } else {
        state.havePen = false;
        noteHolder(m);
        if (m.rev !== state.rev) await download(m.rev);
      }
      state.lastSync = Date.now();
      setStatus('synced');
    } catch (e) {
      setStatus(e instanceof AuthError ? 'auth' : (e.message === 'offline' ? (state.dirty ? 'pending' : 'synced') : 'error'));
      if (!(e instanceof AuthError) && e.message !== 'offline') console.error(e);
    } finally {
      persist(); busy = false; updateUi();
      if (again) { again = false; cycle(); }
    }
  }

  async function resolveConflict(m) {
    const keepMine = confirm(
      `העריכה הועברה ל"${m.holderName || 'מכשיר אחר'}" (${m.holderInfo}) בזמן שבמכשיר הזה היו שינויים שעוד לא נשמרו בגוגל.\n\n` +
      'אישור – לשמור את השינויים מהמכשיר הזה (המידע מהמכשיר השני יוחלף).\n' +
      'ביטול – לוותר עליהם ולהציג את המידע העדכני מגוגל.\n\n' +
      'בכל מקרה, השינויים שלא נבחרו יישמרו כגרסה קודמת, שאפשר לשחזר.');
    if (keepMine) {
      await drive.create(`snapshot-${new Date().toISOString().slice(0, 10)}-replaced.json`, await drive.read(fileId));
      await upload(m);
      state.havePen = true;
    } else {
      await drive.create(`snapshot-${new Date().toISOString().slice(0, 10)}-discarded.json`, remotePayload());
      state.havePen = false; noteHolder(m);
      await download(m.rev);
    }
  }

  async function firstConnectWithLocalData(m) {
    const useGoogle = confirm(
      `נמצא מידע ב-Google Drive, וגם במכשיר הזה יש ${events.length} מועדים.\n\n` +
      'אישור – להשתמש במידע מגוגל (מומלץ). המידע מהמכשיר הזה יישמר כגרסה קודמת.\n' +
      'ביטול – להשתמש במידע מהמכשיר הזה ולהחליף את מה שבגוגל.');
    if (useGoogle) {
      await drive.create(`snapshot-${new Date().toISOString().slice(0, 10)}-this-device.json`, remotePayload());
      state.havePen = false; noteHolder(m);
      await download(m.rev);
    } else {
      await upload(m);
      state.havePen = true;
    }
  }

  // --- פעולות שהממשק קורא להן ---
  async function connect() {
    if (!navigator.onLine) return alert('צריך חיבור לאינטרנט כדי להתחבר');
    if (!(await getToken(true))) return alert('ההתחברות לגוגל לא הושלמה');
    try {
      const u = await drive.user();
      Object.assign(state, { connected: true, name: u.displayName, email: u.emailAddress });
      persist();
    } catch { return alert('ההתחברות נכשלה, נסו שוב'); }
    await cycle();
  }

  function disconnect() {
    if (!confirm('להתנתק מגוגל? המידע יישאר במכשיר הזה, אבל לא יסונכרן עד להתחברות מחדש.')) return;
    if (!FAKE && token && window.google?.accounts) google.accounts.oauth2.revoke(token.access_token, () => {});
    token = null; localStorage.removeItem(TOKEN_KEY);
    Object.assign(state, { connected: false, havePen: false, rev: 0, dirty: false });
    persist(); setStatus('local'); updateUi();
  }

  async function takePen() {
    if (!navigator.onLine) return alert('צריך חיבור לאינטרנט כדי להעביר את העריכה למכשיר הזה');
    if (!(await getToken(true))) return setStatus('auth');
    try {
      setStatus('syncing');
      const m = await meta();
      if (m && m.holder !== state.deviceId) {
        noteHolder(m);
        const stale = !m.lastSeen || Date.now() - new Date(m.lastSeen) > 3 * 60_000;
        const ok = confirm(
          `העריכה פתוחה כרגע ב"${m.holderName || 'מכשיר אחר'}"\n${m.holderInfo || ''}\nחיבור אחרון לגוגל: ${ago(m.lastSeen)}\n\n` +
          (stale ? 'ייתכן שבמכשיר הזה נעשו שינויים בלי אינטרנט מאז החיבור האחרון שלו, ועוד לא נשלחו. ' +
                   'אם מעבירים את העריכה עכשיו, כשהוא יתחבר שוב תופיע בו שאלה איזו גרסה לשמור (והשנייה תישמר כגרסה קודמת).\n\n' : '') +
          'להעביר את העריכה למכשיר הזה?');
        if (!ok) { setStatus('synced'); updateUi(); return; }
        if (m.rev !== state.rev) await download(m.rev);
        await drive.setProps(fileId, penProps());
        state.lastBeat = Date.now();
      }
      state.havePen = true; persist();
      setStatus('synced');
    } catch (e) { setStatus(e instanceof AuthError ? 'auth' : 'error'); }
    updateUi();
  }

  // נקרא מ-app.js לפני כל עריכה. מחזיר true אם מותר לערוך עכשיו.
  // המחזיק בעט יכול לערוך גם בלי אינטרנט. כשיש אינטרנט – בודקים קודם שהעט עדיין אצלו.
  async function ensureCanEdit() {
    if (!enabled || !state.connected) return true;          // לא מחוברים לגוגל: עבודה מקומית בלבד
    if (!state.havePen) return false;                        // הכפתורים מוסתרים ממילא במצב צפייה
    if (!navigator.onLine || !hasToken()) return true;       // בלי אינטרנט / בלי גישה פעילה: עורכים ושולחים אחר כך
    try {
      setStatus('syncing');
      const m = await meta();
      if (!m || m.holder === state.deviceId) { setStatus(state.dirty ? 'pending' : 'synced'); return true; }
      // העט עבר למכשיר אחר מאז הבדיקה האחרונה
      state.havePen = false; noteHolder(m);
      if (m.rev !== state.rev && !state.dirty) await download(m.rev);
      persist(); setStatus('synced');
      alert(`העריכה פתוחה עכשיו ב"${m.holderName || 'מכשיר אחר'}" (${m.holderInfo || ''}). כדי לערוך כאן, העבירו את העריכה למכשיר הזה.`);
      return false;
    } catch (e) {
      // לא הצלחנו לבדוק (למשל החיבור נפל באמצע) – המחזיק בעט ממשיך לעבוד, והסנכרון יתבצע אחר כך.
      setStatus(e instanceof AuthError ? 'auth' : state.dirty ? 'pending' : 'synced');
      return true;
    }
  }

  // נקרא מ-app.js אחרי כל שינוי מקומי
  function changed() {
    if (!enabled || !state.connected) return;
    state.dirty = true; persist();
    setStatus(navigator.onLine ? 'syncing' : 'pending');
    clearTimeout(timer);
    timer = setTimeout(() => cycle(), 2000);
  }

  async function listVersions() {
    if (!(await getToken(true))) throw new AuthError('auth');
    return (await drive.list('snapshot-')).sort((a, b) => b.name.localeCompare(a.name));
  }
  async function restoreVersion(id) {
    const data = await drive.read(id);
    events = normalize(data.events || []);
    save(); // נשמר מקומית ונשלח לגוגל כמו כל שינוי
  }

  // האם מותר לערוך במכשיר הזה: לא מחובר (עבודה מקומית בלבד) או מחזיק בעט.
  const canEdit = () => !enabled || !state.connected || state.havePen;

  // =====================================================================
  // ממשק: חיווי בכותרת, פס "צפייה בלבד", והחלק של החשבון בתפריט
  // =====================================================================
  function setStatus(s) { status = s; updateUi(); }

  function updateUi() {
    const chip = document.getElementById('sync-chip');
    if (!chip) return;
    const labels = {
      local: '⚠︎ לא מגובה', synced: '☁︎ ✓', syncing: '☁︎ ⋯',
      pending: '☁︎ ממתין לאינטרנט', auth: '☁︎ לחצו לסנכרון', error: '☁︎ שגיאה',
    };
    chip.hidden = !enabled;
    chip.textContent = labels[status];
    chip.className = 'sync-chip ' + status;
    chip.title = {
      local: 'המידע שמור רק במכשיר הזה', synced: 'הכול שמור ב-Google Drive', syncing: 'שומר…',
      pending: 'השינויים יישלחו כשיחזור האינטרנט', auth: 'צריך לאשר מחדש את הגישה לגוגל', error: 'הסנכרון נכשל, ננסה שוב',
    }[status];

    const ro = enabled && state.connected && !state.havePen;
    document.body.classList.toggle('readonly', ro);
    const banner = document.getElementById('readonly-banner');
    banner.hidden = !ro;
    document.getElementById('readonly-text').innerHTML =
      `צפייה בלבד – העריכה פתוחה ב"${esc(state.holderName || 'מכשיר אחר')}"` +
      `<small>${infoHtml(state.holderInfo)}${state.holderInfo ? ' · ' : ''}חיבור אחרון: ${ago(state.holderSeen)}</small>`;
    renderDevice();

    // חלק החשבון בתפריט
    const acc = document.getElementById('account');
    if (!acc) return;
    // רשימת הגרסאות נמצאת מחוץ ל-#account, כדי שרענון הסטטוס לא ימחק אותה באמצע שימוש
    if (!enabled || !state.connected) document.getElementById('versions').innerHTML = '';
    if (!enabled) {
      acc.innerHTML = '<p class="muted">הסנכרון עם גוגל לא מוגדר באפליקציה הזו. המידע שמור רק במכשיר.</p>';
    } else if (!state.connected) {
      acc.innerHTML = `<p class="muted">התחברו עם חשבון Google כדי שהמידע יישמר ב-Google Drive: כך הוא לא ילך לאיבוד אם הטלפון יאבד, ואפשר יהיה לראות אותו גם במחשב.</p>
        <button type="button" class="primary" data-sync="connect">התחברות עם Google</button>`;
    } else {
      const last = state.lastSync ? new Date(state.lastSync).toLocaleString('he-IL') : '—';
      acc.innerHTML = `<p>חשבון מחובר: <strong>${esc(state.name || '')}</strong><br><span class="muted" dir="ltr">${esc(state.email || '')}</span></p>
        <p class="muted">${chip.title}<br>סנכרון אחרון: ${last}<br>
          ${state.havePen ? '✎ העריכה פתוחה במכשיר הזה' : '👁 צפייה בלבד במכשיר הזה'}</p>
        <div class="row">
          <button type="button" data-sync="now">סנכרון עכשיו</button>
          ${state.havePen ? '' : '<button type="button" data-sync="pen">להעביר את העריכה לכאן</button>'}
          <button type="button" data-sync="versions">גרסאות קודמות</button>
          <button type="button" class="ghost danger" data-sync="disconnect">התנתקות</button>
        </div>`;
    }
  }

  // "המכשיר הזה": שם שאפשר לשנות + הפרטים שזוהו. מוצג מחוץ ל-#account כדי שרענון לא ימחק הקלדה.
  function renderDevice() {
    const box = document.getElementById('device-box');
    if (!box) return;
    box.hidden = !enabled;
    const input = document.getElementById('device-label');
    if (document.activeElement !== input) input.value = deviceName();
    document.getElementById('device-info').innerHTML = 'זוהה: ' + infoHtml(deviceInfo);
  }
  document.getElementById('device-label')?.addEventListener('change', async (e) => {
    state.label = e.target.value.trim().slice(0, 30);
    persist(); updateUi();
    // אם המכשיר מחזיק בעט, מעדכנים את השם גם ב-Drive כדי שמכשירים אחרים יראו אותו
    if (state.havePen && state.connected && navigator.onLine && hasToken() && fileId) {
      try { await drive.setProps(fileId, penProps()); } catch {}
    }
  });

  async function showVersions() {
    const box = document.getElementById('versions');
    box.innerHTML = '<p class="muted">טוען…</p>';
    try {
      const files = await listVersions();
      if (!files.length) { box.innerHTML = '<p class="muted">עדיין אין גרסאות קודמות. הן נשמרות פעם ביום, לפני השינוי הראשון של היום.</p>'; return; }
      const label = (n) => {
        const d = parseDate(n.slice(9, 19));
        const kind = n.includes('-discarded') ? ' (שינויים שבוטלו)' : n.includes('-replaced') ? ' (לפני החלפה)' : n.includes('-this-device') ? ' (מידע ממכשיר שהתחבר)' : '';
        return fmt(d) + kind;
      };
      box.innerHTML = `<p class="muted">שחזור מחליף את המידע הנוכחי. המצב של היום נשמר קודם כגרסה, כך שאפשר לחזור.</p>` +
        files.map((f) => `<div class="version"><span>${label(f.name)}</span>
          <button type="button" data-sync="restore" data-id="${f.id}" ${canEdit() ? '' : 'disabled'}>שחזור</button></div>`).join('');
    } catch (e) { box.innerHTML = '<p class="sync err">הטעינה נכשלה. בדקו את החיבור לאינטרנט ונסו שוב.</p>'; }
  }

  document.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-sync]');
    if (!b) return;
    switch (b.dataset.sync) {
      case 'connect': await connect(); break;
      case 'disconnect': disconnect(); break;
      case 'now': await cycle({ interactive: true }); break;
      case 'pen': await takePen(); break;
      case 'versions': await showVersions(); break;
      case 'restore':
        if (confirm('לשחזר את הגרסה הזו? המידע הנוכחי יוחלף.')) {
          try { await restoreVersion(b.dataset.id); document.getElementById('dlg-backup').close(); }
          catch { alert('השחזור נכשל, נסו שוב'); }
        }
        break;
      case 'chip':
        if (status === 'auth' || status === 'error') await cycle({ interactive: true });
        else document.getElementById('dlg-backup').showModal();
        break;
    }
  });

  // --- מתי מסנכרנים ---
  window.addEventListener('online', () => cycle());
  window.addEventListener('offline', () => setStatus(state.dirty ? 'pending' : status === 'local' ? 'local' : 'synced'));
  document.addEventListener('visibilitychange', () => { if (!document.hidden) cycle(); });
  setInterval(() => { if (!document.hidden) cycle(); }, 60_000);

  setStatus(enabled && state.connected ? (hasToken() ? 'syncing' : 'auth') : 'local');
  if (enabled && state.connected) { loadGis().catch(() => {}); cycle(); }

  return { changed, canEdit, ensureCanEdit, updateUi, get state() { return state; } };
})();
