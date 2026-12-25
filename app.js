/* 하루수첩: 화면, Google 로그인, 드라이브 동기화, 캘린더 */
(() => {
  'use strict';

  const L = window.HSLogic;
  const { ymd, parseYmd, addDays, WD, pad, hm, DAY } = L;
  const $ = (id) => document.getElementById(id);

  const APP_VERSION = '1.0.1';
  const DRIVE = 'https://www.googleapis.com/drive/v3';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
  const CAL = 'https://www.googleapis.com/calendar/v3';
  const SCOPE_DRIVE = 'https://www.googleapis.com/auth/drive.file';
  const SCOPE_EVENTS = 'https://www.googleapis.com/auth/calendar.events';
  const SCOPE_CALLIST = 'https://www.googleapis.com/auth/calendar.calendarlist.readonly';
  const SCOPES = [SCOPE_DRIVE, SCOPE_EVENTS, SCOPE_CALLIST];
  const DATA_FOLDER = '하루수첩';
  const DATA_FILE = 'memo-data.json';
  const TZ = (() => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'Asia/Seoul'; } catch (e) { return 'Asia/Seoul'; } })();
  const JSON_HEADERS = { 'Content-Type': 'application/json; charset=UTF-8' };
  const enc = encodeURIComponent;

  /* ---------- 기기 저장소 ---------- */
  const mem = new Map();
  const store = {
    get(k, d = null) {
      try { const v = localStorage.getItem(k); if (v != null) return JSON.parse(v); } catch (e) { /* 저장소를 쓸 수 없는 환경 */ }
      return mem.has(k) ? mem.get(k) : d;
    },
    set(k, v) {
      mem.set(k, v);
      try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch (e) { return false; }
    },
    del(k) { mem.delete(k); try { localStorage.removeItem(k); } catch (e) { /* 무시 */ } },
  };

  /* ---------- 상태 ---------- */
  let data = L.cleanData(store.get('hs.data'));
  const meta = Object.assign(
    { fileId: null, rev: null, dirty: false, lastSync: 0, email: '', connected: false, needsLogin: false, scopes: [] },
    store.get('hs.meta') || {});
  const ui = Object.assign(
    { tab: 'memo', filter: 'all', hideDone: false, calShown: {}, defaultCal: '', bannerOff: false },
    store.get('hs.ui') || {});
  let token = store.get('hs.token');
  const cfgClientId = String((window.APP_CONFIG && window.APP_CONFIG.clientId) || '').trim();
  let clientId = cfgClientId || store.get('hs.clientId', '');

  let calendars = store.get('hs.cals', []);
  let events = [];
  let evRange = null;
  let dayIndex = new Map();
  let lastEvLoad = 0;
  let calLoading = false;
  let calError = '';
  let today = ymd(new Date());
  let selected = today;
  let monthCursor = new Date(new Date().getFullYear(), new Date().getMonth(), 1);
  let query = '';
  let listLimit = 200;
  let syncState = 'local';
  let syncDetail = '';
  let draftCatTouched = false;
  let listening = false;
  let storageWarned = false;

  const saveMeta = () => store.set('hs.meta', meta);
  const saveUi = () => store.set('hs.ui', ui);
  const saveData = () => {
    if (!store.set('hs.data', data) && !storageWarned) {
      storageWarned = true;
      toast('이 브라우저에는 메모를 보관할 수 없습니다. 창을 닫으면 저장하지 않은 메모가 사라집니다.');
    }
  };
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

  /* ---------- 요소 ---------- */
  const draftEl = $('draft'), draftCatEl = $('draftCat'), saveBtn = $('saveBtn'), micBtn = $('micBtn');
  const filtersEl = $('filters'), listEl = $('memoList'), footEl = $('memoFoot');
  const searchRow = $('searchRow'), searchToggle = $('searchToggle'), qEl = $('q');
  const gridEl = $('grid'), agendaEl = $('agenda'), qeEl = $('qe'), qeHint = $('qeHint');
  const sheet = $('sheet'), toastEl = $('toast'), bannerEl = $('banner');
  const coarse = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    if (attrs) {
      for (const k of Object.keys(attrs)) {
        const v = attrs[k];
        if (v == null || v === false) continue;
        if (k === 'class') el.className = v;
        else if (k === 'text') el.textContent = v;
        else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
        else if (v === true) el.setAttribute(k, '');
        else el.setAttribute(k, v);
      }
    }
    for (const kid of kids.flat(3)) {
      if (kid == null || kid === false) continue;
      el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    }
    return el;
  }
  function svg(paths) {
    const NS = 'http://www.w3.org/2000/svg';
    const el = document.createElementNS(NS, 'svg');
    el.setAttribute('viewBox', '0 0 24 24');
    el.setAttribute('aria-hidden', 'true');
    for (const d of paths) { const p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); el.append(p); }
    return el;
  }
  const ICON_PIN = ['M9 4h6l-1 6 3 3v1.5H7V13l3-3-1-6z', 'M12 14.5V20'];
  const ICON_MIC = ['M12 15a3 3 0 0 0 3-3V7a3 3 0 0 0-6 0v5a3 3 0 0 0 3 3z', 'M18 12a6 6 0 0 1-12 0', 'M12 18v3'];

  /* ---------- 날짜 표시 ---------- */
  const fmtTime = (ms) => {
    const d = new Date(ms), hh = d.getHours();
    return (hh < 12 ? '오전 ' : '오후 ') + (hh % 12 || 12) + ':' + pad(d.getMinutes());
  };
  const fmtMin = (mins) => fmtTime(new Date(2000, 0, 1, 0, mins).getTime());
  const fmtDay = (d) => `${d.getMonth() + 1}월 ${d.getDate()}일`;
  const fmtDayW = (d) => `${fmtDay(d)} ${WD[d.getDay()]}요일`;
  const fmtFull = (ts) => { const d = new Date(ts); return `${d.getFullYear()}년 ${fmtDay(d)} ${fmtTime(ts)}`; };
  function fmtWhen(ts) {
    const d = new Date(ts), t = parseYmd(today);
    const diff = Math.round((t - new Date(d.getFullYear(), d.getMonth(), d.getDate())) / DAY);
    if (diff === 0) return fmtTime(ts);
    if (diff === 1) return '어제 ' + fmtTime(ts);
    if (d.getFullYear() === t.getFullYear()) return fmtDay(d);
    return `${d.getFullYear()}. ${d.getMonth() + 1}. ${d.getDate()}.`;
  }
  const minutesOf = (ms) => { const d = new Date(ms); return d.getHours() * 60 + d.getMinutes(); };

  /* =====================================================================
     Google 로그인 (브라우저 전용 OAuth: 주소 이동 방식)
     ===================================================================== */
  const isWebOrigin = location.protocol === 'https:' || ['localhost', '127.0.0.1'].includes(location.hostname);
  const redirectUri = location.origin + location.pathname.replace(/index\.html$/, '');

  const tokenValid = (margin = 0) => !!(token && token.t && token.exp - margin > Date.now());
  const hasScope = (s) => Array.isArray(meta.scopes) && meta.scopes.includes(s);
  const calReady = () => meta.connected && tokenValid() && hasScope(SCOPE_EVENTS);

  function randomState() {
    const a = new Uint8Array(16);
    crypto.getRandomValues(a);
    return Array.from(a, (b) => b.toString(16).padStart(2, '0')).join('');
  }
  function authUrl(silent) {
    const state = randomState();
    store.set('hs.oauthState', state);
    const p = new URLSearchParams({
      client_id: clientId,
      redirect_uri: redirectUri,
      response_type: 'token',
      scope: SCOPES.join(' '),
      include_granted_scopes: 'true',
      state,
    });
    if (meta.email) p.set('login_hint', meta.email);
    if (silent) p.set('prompt', 'none');
    return 'https://accounts.google.com/o/oauth2/v2/auth?' + p.toString();
  }
  function startAuth(silent) {
    if (!clientId || !isWebOrigin) return false;
    store.set('hs.authTry', Date.now());
    const url = authUrl(silent);
    if (silent) location.replace(url); else location.assign(url);
    return true;
  }
  /* 화면을 가리지 않고 연결을 갱신해도 되는 상태인지 */
  function canSilentRenew(margin) {
    return !!clientId && isWebOrigin && meta.connected && !meta.needsLogin && !tokenValid(margin) &&
      navigator.onLine !== false && Date.now() - (store.get('hs.authTry') || 0) > 60000;
  }
  function idleForRedirect() {
    const a = document.activeElement;
    const typing = a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName);
    return !typing && !draftEl.value.trim() && !qeEl.value.trim() && !sheet.open && !listening &&
      document.visibilityState === 'visible';
  }
  function maybeRenew() {
    if (canSilentRenew(0) && idleForRedirect()) startAuth(true);
  }

  /* Google에서 돌아온 주소(#access_token=…)를 처리한다. */
  function handleRedirect() {
    const hash = location.hash.slice(1);
    if (!hash) return null;
    const p = new URLSearchParams(hash);
    const clean = () => { try { history.replaceState(null, '', location.pathname + location.search); } catch (e) { location.hash = ''; } };
    if (p.has('cid')) {
      const v = (p.get('cid') || '').trim();
      if (/^[\w.-]+\.apps\.googleusercontent\.com$/.test(v) && !cfgClientId) { clientId = v; store.set('hs.clientId', v); }
      clean();
      return null;
    }
    if (!p.has('access_token') && !p.has('error')) return null;
    clean();
    const expected = store.get('hs.oauthState');
    store.del('hs.oauthState');
    if (!expected || p.get('state') !== expected) return { error: 'state_mismatch' };
    if (p.has('access_token')) {
      const life = Math.max(120, +p.get('expires_in') || 3600);
      token = { t: p.get('access_token'), exp: Date.now() + (life - 60) * 1000 };
      store.set('hs.token', token);
      meta.scopes = (p.get('scope') || '').split(' ').filter(Boolean);
      saveMeta();
      return { fresh: true };
    }
    return { error: p.get('error') || 'unknown' };
  }
  /* 받은 토큰이 이 앱 앞으로 발급된 것인지 Google에 확인한다. */
  async function verifyToken() {
    try {
      const r = await fetch('https://www.googleapis.com/oauth2/v3/tokeninfo?access_token=' + enc(token.t));
      if (!r.ok) return r.status >= 500;
      const j = await r.json();
      return j.aud === clientId;
    } catch (e) { return true; }
  }
  function dropToken() { token = null; store.del('hs.token'); }

  async function disconnect() {
    const t = token && token.t;
    dropToken();
    Object.assign(meta, { fileId: null, rev: null, lastSync: 0, email: '', connected: false, needsLogin: false, scopes: [] });
    saveMeta();
    calendars = []; events = []; evRange = null;
    store.del('hs.cals'); store.del('hs.evcache');
    if (t) { try { await fetch('https://oauth2.googleapis.com/revoke?token=' + enc(t), { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }); } catch (e) { /* 무시 */ } }
    setSync('local');
    renderAll();
  }

  class AuthError extends Error {}
  async function g(url, opt = {}) {
    if (!tokenValid()) throw new AuthError('no token');
    const res = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: 'Bearer ' + token.t } });
    if (res.status === 401) { dropToken(); throw new AuthError('401'); }
    if (!res.ok) {
      const err = new Error('HTTP ' + res.status);
      err.status = res.status;
      try {
        const j = await res.json();
        err.detail = (j.error && j.error.message) || '';
        err.reason = (j.error && ((j.error.errors && j.error.errors[0] && j.error.errors[0].reason) || j.error.status)) || '';
      } catch (e) { /* 본문 없음 */ }
      throw err;
    }
    return res;
  }
  function explain(e, fallback) {
    if (e instanceof AuthError) return 'Google 연결이 만료되었습니다. 다시 연결한 뒤 시도해 주세요.';
    if (e && e.status === 403 && /accessNotConfigured|SERVICE_DISABLED/.test(e.reason + ' ' + e.detail) || (e && /has not been used|is disabled/.test(e.detail || ''))) {
      return 'Google Cloud 프로젝트에서 Drive API와 Calendar API를 사용 설정해야 합니다.';
    }
    if (e && e.status === 403) return '권한이 부족합니다. 다시 연결하면서 요청 항목을 모두 허용해 주세요.';
    if (e && e.status === 404) return '대상을 찾을 수 없습니다. 이미 삭제되었을 수 있습니다.';
    if (e && e.status) return `${fallback} (오류 ${e.status})`;
    return navigator.onLine === false ? '인터넷에 연결되어 있지 않습니다.' : fallback;
  }

  /* =====================================================================
     드라이브 동기화: 내 드라이브 > 하루수첩 > memo-data.json
     ===================================================================== */
  let syncing = false, syncAgain = false, changeSeq = 0, syncTimer = 0, netFails = 0;

  function markDirty() {
    changeSeq++;
    meta.dirty = true;
    saveData(); saveMeta();
    scheduleSync(1200);
    renderSync();
  }
  function scheduleSync(ms) { clearTimeout(syncTimer); syncTimer = setTimeout(syncNow, ms); }
  function setSync(state, detail) { syncState = state; syncDetail = detail || ''; renderSync(); renderBanner(); }

  async function locateFile() {
    const q = enc(`name = '${DATA_FILE}' and trashed = false`);
    const r = await (await g(`${DRIVE}/files?q=${q}&orderBy=createdTime&spaces=drive&pageSize=10&fields=files(id)`)).json();
    const files = r.files || [];
    if (!files.length) return;
    meta.fileId = files[0].id;
    meta.rev = null;
    /* 두 기기에서 동시에 처음 연결하여 파일이 둘 이상 생긴 경우 내용을 합친다. */
    for (const f of files.slice(1)) {
      try {
        const txt = await (await g(`${DRIVE}/files/${enc(f.id)}?alt=media`)).text();
        data = L.mergeData(data, L.cleanData(JSON.parse(txt)), Date.now());
        meta.dirty = true;
      } catch (e) { if (e instanceof AuthError) throw e; }
    }
  }
  async function createFile() {
    let folderId = null;
    try {
      const fq = enc(`name = '${DATA_FOLDER}' and mimeType = 'application/vnd.google-apps.folder' and trashed = false`);
      const fr = await (await g(`${DRIVE}/files?q=${fq}&spaces=drive&pageSize=1&fields=files(id)`)).json();
      folderId = fr.files && fr.files[0] ? fr.files[0].id : (await (await g(`${DRIVE}/files?fields=id`, {
        method: 'POST', headers: JSON_HEADERS,
        body: JSON.stringify({ name: DATA_FOLDER, mimeType: 'application/vnd.google-apps.folder' }),
      })).json()).id;
    } catch (e) { if (e instanceof AuthError) throw e; }
    const info = { name: DATA_FILE, mimeType: 'application/json' };
    if (folderId) info.parents = [folderId];
    const b = 'hs' + uid();
    const body = `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(info)}\r\n` +
      `--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${L.serialize(data)}\r\n--${b}--`;
    return (await g(`${UPLOAD}/files?uploadType=multipart&fields=id,headRevisionId`, {
      method: 'POST', headers: { 'Content-Type': `multipart/related; boundary=${b}` }, body,
    })).json();
  }
  async function uploadFile() {
    return (await g(`${UPLOAD}/files/${enc(meta.fileId)}?uploadType=media&fields=id,headRevisionId`, {
      method: 'PATCH', headers: JSON_HEADERS, body: L.serialize(data),
    })).json();
  }

  async function syncNow() {
    clearTimeout(syncTimer);
    if (!clientId || !meta.connected) { setSync('local'); return; }
    if (!hasScope(SCOPE_DRIVE)) { setSync('error', '드라이브 권한이 없습니다. 다시 연결하면서 드라이브 항목을 허용해 주세요.'); return; }
    if (navigator.onLine === false) { setSync('offline'); return; }
    if (!tokenValid()) { setSync('reauth'); maybeRenew(); return; }
    if (syncing) { syncAgain = true; return; }
    syncing = true;
    setSync('syncing');
    const seq = changeSeq;
    try {
      let info = null;
      if (meta.fileId) {
        try {
          info = await (await g(`${DRIVE}/files/${enc(meta.fileId)}?fields=id,headRevisionId,trashed`)).json();
        } catch (e) { if (e.status !== 404) throw e; }
        if (!info || info.trashed) { info = null; meta.fileId = null; meta.rev = null; }
      }
      if (!meta.fileId) {
        await locateFile();
        if (meta.fileId) info = await (await g(`${DRIVE}/files/${enc(meta.fileId)}?fields=id,headRevisionId,trashed`)).json();
      }
      if (meta.fileId) {
        let needPush = meta.dirty;
        if (!meta.rev || info.headRevisionId !== meta.rev) {
          const txt = await (await g(`${DRIVE}/files/${enc(meta.fileId)}?alt=media`)).text();
          let remote = null;
          try { remote = L.cleanData(JSON.parse(txt)); } catch (e) { /* 손상된 파일은 이 기기의 내용으로 다시 쓴다 */ }
          if (remote) {
            const before = L.serialize(data);
            const merged = L.mergeData(data, remote, Date.now());
            const after = L.serialize(merged);
            if (after !== before) { data = merged; saveData(); renderDraftCats(); renderMemos(); }
            needPush = after !== L.serialize(remote);
          } else {
            needPush = true;
          }
          meta.rev = info.headRevisionId || null;
        }
        if (needPush) {
          const r = await uploadFile();
          meta.rev = r.headRevisionId || null;
        }
      } else {
        const r = await createFile();
        meta.fileId = r.id;
        meta.rev = r.headRevisionId || null;
      }
      if (seq === changeSeq) meta.dirty = false;
      meta.lastSync = Date.now();
      netFails = 0;
      saveMeta();
      setSync('ok');
    } catch (e) {
      saveMeta();
      if (e instanceof AuthError) { setSync('reauth'); maybeRenew(); }
      else if (navigator.onLine === false) setSync('offline');
      else if (e instanceof TypeError) {
        /* 잠깐 끊긴 것일 수 있으므로 몇 번 다시 해 본 뒤에 알린다. */
        if (++netFails >= 3) setSync('error', 'Google 드라이브에 연결하지 못했습니다. 인터넷 연결 또는 회사 네트워크의 차단 여부를 확인해 주세요.');
        else { setSync('offline'); scheduleSync(15000); }
      }
      else setSync('error', explain(e, '드라이브에 저장하지 못했습니다.'));
    } finally {
      syncing = false;
      if (syncAgain || (meta.dirty && seq !== changeSeq)) { syncAgain = false; scheduleSync(400); }
    }
  }

  /* =====================================================================
     캘린더
     ===================================================================== */
  const calShown = (c) => (c.id in ui.calShown ? !!ui.calShown[c.id] : c.shown);
  const writableCals = () => calendars.filter((c) => c.writable);
  function defaultCalId() {
    const w = writableCals();
    if (w.some((c) => c.id === ui.defaultCal)) return ui.defaultCal;
    const p = w.find((c) => c.primary);
    return p ? p.id : (w[0] ? w[0].id : 'primary');
  }

  async function loadCalendars() {
    if (!calReady()) return;
    let list = [];
    if (hasScope(SCOPE_CALLIST)) {
      try {
        const r = await (await g(`${CAL}/users/me/calendarList?minAccessRole=reader&maxResults=250&fields=items(id,summary,summaryOverride,backgroundColor,primary,selected,accessRole)`)).json();
        list = (r.items || []).map((c) => ({
          id: c.id,
          name: c.summaryOverride || c.summary || c.id,
          color: /^#[0-9a-f]{6}$/i.test(c.backgroundColor || '') ? c.backgroundColor : '',
          primary: !!c.primary,
          writable: c.accessRole === 'owner' || c.accessRole === 'writer',
          holiday: /#holiday@/.test(c.id),
          shown: !!c.selected || !!c.primary,
        }));
      } catch (e) { if (e instanceof AuthError) throw e; }
    }
    if (!list.length) list = [{ id: 'primary', name: '내 캘린더', color: '', primary: true, writable: true, holiday: false, shown: true }];
    list.sort((a, b) => (b.primary - a.primary) || a.name.localeCompare(b.name, 'ko'));
    calendars = list;
    store.set('hs.cals', calendars);
  }

  const gridStart = (cursor) => addDays(cursor, -cursor.getDay());
  let evSeq = 0;

  async function fetchEvents(cal, from, to) {
    const out = [];
    let pageToken = '';
    for (let i = 0; i < 6; i++) {
      const p = new URLSearchParams({
        timeMin: from.toISOString(), timeMax: to.toISOString(),
        singleEvents: 'true', orderBy: 'startTime', maxResults: '250',
        fields: 'nextPageToken,items(id,status,summary,start,end,location,description,htmlLink,recurringEventId,eventType)',
      });
      if (pageToken) p.set('pageToken', pageToken);
      const r = await (await g(`${CAL}/calendars/${enc(cal.id)}/events?${p}`)).json();
      for (const ev of r.items || []) { const n = L.normEvent(ev, cal); if (n) out.push(n); }
      pageToken = r.nextPageToken || '';
      if (!pageToken) break;
    }
    return out;
  }

  async function loadEvents() {
    if (!calReady()) { renderCal(); return; }
    if (navigator.onLine === false) return;
    const my = ++evSeq;
    const from = gridStart(monthCursor), to = addDays(from, 77);
    calLoading = true; calError = '';
    try {
      if (!calendars.length) await loadCalendars();
      const cals = calendars.filter(calShown);
      const results = await Promise.allSettled(cals.map((c) => fetchEvents(c, from, to)));
      if (my !== evSeq) return;
      const failed = results.filter((r) => r.status === 'rejected');
      if (failed.some((r) => r.reason instanceof AuthError)) throw new AuthError('expired');
      if (failed.length && failed.length === results.length) throw failed[0].reason;
      events = results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
      evRange = { from: ymd(from), to: ymd(addDays(to, -1)) };
      lastEvLoad = Date.now();
      store.set('hs.evcache', { range: evRange, items: events });
    } catch (e) {
      if (my !== evSeq) return;
      if (e instanceof AuthError) { setSync('reauth'); maybeRenew(); }
      else calError = explain(e, '일정을 불러오지 못했습니다.');
    } finally {
      if (my === evSeq) { calLoading = false; renderCal(); }
    }
  }

  async function saveEvent(f, existing) {
    if (existing) {
      await g(`${CAL}/calendars/${enc(existing.calId)}/events/${enc(existing.id)}`, {
        method: 'PATCH', headers: JSON_HEADERS, body: JSON.stringify(L.eventBody(f, TZ, true)),
      });
      return existing.id;
    }
    const r = await (await g(`${CAL}/calendars/${enc(f.calId)}/events?fields=id`, {
      method: 'POST', headers: JSON_HEADERS, body: JSON.stringify(L.eventBody(f, TZ, false)),
    })).json();
    return r.id;
  }
  const deleteEvent = (calId, id) => g(`${CAL}/calendars/${enc(calId)}/events/${enc(id)}`, { method: 'DELETE' });

  function describeWhen(f) {
    const d = parseYmd(f.date);
    if (f.allDay) return `${fmtDayW(d)} 종일`;
    const end = f.end == null ? f.start + 60 : f.end;
    return `${fmtDayW(d)} ${fmtMin(f.start)}~${fmtMin(end % 1440)}`;
  }
  function quickForm(text) {
    const p = L.parseWhen(text, new Date());
    return {
      title: p.title || text, date: p.date || selected, allDay: p.start == null,
      start: p.start, end: p.end, calId: defaultCalId(), matched: p.matched,
    };
  }

  /* =====================================================================
     메모
     ===================================================================== */
  const catMap = () => new Map(data.categories.map((c) => [c.id, c]));
  const catOf = (m, cats) => cats.get(m.cat) || data.categories[0];
  const findMemo = (id) => data.memos.find((m) => m.id === id);
  const stamp = (m) => Math.max(Date.now(), (m.updatedAt || 0) + 1);

  function addMemo(text, cat) {
    const now = Date.now();
    data.memos.push({ id: uid(), text, cat, done: false, pinned: false, createdAt: now, updatedAt: now, deleted: false });
    markDirty();
  }
  function patchMemo(id, patch) {
    const m = findMemo(id);
    if (!m) return;
    Object.assign(m, patch, { updatedAt: stamp(m) });
    markDirty();
  }
  function removeMemo(id) {
    const m = findMemo(id);
    if (!m) return;
    const backup = { ...m };
    Object.assign(m, { deleted: true, text: '', pinned: false, done: false, updatedAt: stamp(m) });
    markDirty();
    renderMemos();
    toast('메모를 삭제했습니다.', {
      label: '되돌리기',
      fn() {
        const cur = findMemo(id);
        const restored = { ...backup, updatedAt: stamp(cur || backup) };
        if (cur) Object.assign(cur, restored); else data.memos.push(restored);
        markDirty();
        renderMemos();
      },
    });
  }

  /* =====================================================================
     화면 그리기
     ===================================================================== */
  function renderDate() {
    const d = new Date();
    $('dNum').textContent = d.getDate();
    $('dMonth').textContent = `${d.getMonth() + 1}월`;
    const off = (dayIndex.get(today) || []).filter((e) => e.dayOff);
    $('dWeek').textContent = `${WD[d.getDay()]}요일` + (off.length ? ` ${off[0].title}` : '');
    $('dateblock').className = 'dateblock' + (d.getDay() === 0 || off.length ? ' is-red' : d.getDay() === 6 ? ' is-blue' : '');
  }

  function renderSync() {
    const btn = $('syncBtn');
    const pending = meta.dirty ? ', 저장 대기' : '';
    const label = {
      local: '이 기기에만 저장',
      syncing: '드라이브에 저장 중',
      ok: '드라이브에 저장됨',
      offline: '오프라인' + pending,
      reauth: 'Google 다시 연결',
      error: '저장 오류',
    }[syncState] || '';
    /* 고친 내용이 아직 올라가지 않았으면 "저장됨"이라고 하지 않는다. */
    const pendingSave = syncState === 'ok' && meta.dirty;
    btn.dataset.state = pendingSave ? 'syncing' : syncState;
    $('syncLabel').textContent = pendingSave ? '드라이브에 저장 중' : label;
    btn.title = syncState === 'ok' && meta.lastSync ? `마지막 저장 ${fmtFull(meta.lastSync)}` : (syncDetail || '');
  }

  function renderBanner() {
    let msg = '', actions = [];
    const settingsBtn = h('button', { type: 'button', text: '연결 설정', onclick: () => openSettings() });
    if (!clientId) {
      if (!ui.bannerOff) {
        msg = '아직 Google 드라이브에 연결되지 않았습니다. 지금 적는 메모는 이 기기에만 저장됩니다.';
        actions = [settingsBtn, h('button', { type: 'button', class: 'plain', text: '닫기', onclick() { ui.bannerOff = true; saveUi(); renderBanner(); } })];
      }
    } else if (!meta.connected) {
      msg = 'Google 계정을 연결하면 메모가 드라이브에 저장되고 캘린더 일정이 표시됩니다.';
      actions = [h('button', { type: 'button', text: 'Google 계정 연결', onclick: () => connect() })];
    } else if (meta.needsLogin) {
      msg = 'Google 연결이 만료되었습니다.' + (meta.dirty ? ' 다시 연결하면 저장 대기 중인 메모가 드라이브에 올라갑니다.' : ' 다시 연결하면 동기화가 이어집니다.');
      actions = [h('button', { type: 'button', text: '다시 연결', onclick: () => connect() })];
    } else if (syncState === 'error' && syncDetail) {
      msg = syncDetail;
      actions = [h('button', { type: 'button', text: '다시 시도', onclick: () => syncNow() }), h('button', { type: 'button', class: 'plain', text: '연결 설정', onclick: () => openSettings() })];
    }
    bannerEl.hidden = !msg;
    bannerEl.replaceChildren(...(msg ? [h('p', { text: msg }), ...actions] : []));
  }

  function connect() {
    if (!clientId) { openSettings(); return; }
    if (!isWebOrigin) { toast('https 주소로 연 경우에만 Google에 연결할 수 있습니다.'); return; }
    if (navigator.onLine === false) { toast('인터넷에 연결되어 있지 않습니다.'); return; }
    startAuth(false);
  }

  function linkify(text) {
    const out = [];
    const re = /https?:\/\/[^\s<>"']+/g;
    let last = 0, m;
    while ((m = re.exec(text))) {
      const url = m[0].replace(/[.,;:!?)\]]+$/, '');
      if (m.index > last) out.push(text.slice(last, m.index));
      out.push(h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', text: url }));
      last = m.index + url.length;
      re.lastIndex = last;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }

  function renderDraftCats() {
    const keep = draftCatEl.value;
    draftCatEl.replaceChildren(...data.categories.map((c) => h('option', { value: c.id, text: c.name })));
    const want = data.categories.some((c) => c.id === keep) ? keep : data.categories[0].id;
    draftCatEl.value = want;
  }
  function syncDraftCat() {
    if (draftCatTouched) return;
    draftCatEl.value = ui.filter !== 'all' && data.categories.some((c) => c.id === ui.filter) ? ui.filter : data.categories[0].id;
  }

  function renderMemos() {
    const cats = catMap();
    const alive = data.memos.filter((m) => !m.deleted);
    if (ui.filter !== 'all' && !cats.has(ui.filter)) ui.filter = 'all';

    const counts = {};
    for (const m of alive) {
      const c = catOf(m, cats);
      if (c.check && m.done) continue;
      counts[c.id] = (counts[c.id] || 0) + 1;
    }
    const total = Object.values(counts).reduce((a, b) => a + b, 0);
    const mk = (id, name, n) => h('button', {
      type: 'button', class: 'filter', 'aria-pressed': String(ui.filter === id),
      onclick() { ui.filter = id; listLimit = 200; saveUi(); syncDraftCat(); renderMemos(); },
    }, h('span', { class: 'filter-name', text: name }), n ? h('span', { class: 'count', text: String(n) }) : null);
    filtersEl.replaceChildren(mk('all', '전체', total), ...data.categories.map((c) => mk(c.id, c.name, counts[c.id] || 0)));

    const q = query.trim().toLowerCase();
    let list = q ? alive.filter((m) => m.text.toLowerCase().includes(q))
      : ui.filter === 'all' ? alive : alive.filter((m) => catOf(m, cats).id === ui.filter);
    const isDone = (m) => catOf(m, cats).check && m.done;
    const doneCount = list.filter(isDone).length;
    if (ui.hideDone && !q) list = list.filter((m) => !isDone(m));
    list.sort((a, b) => (b.pinned - a.pinned) || (isDone(a) - isDone(b)) || (b.createdAt - a.createdAt));
    const more = Math.max(0, list.length - listLimit);

    const rows = list.slice(0, listLimit).map((m) => {
      const c = catOf(m, cats);
      const body = h('div', {
        class: 'memo-body', role: 'button', tabindex: '0',
        onclick(e) { if (!e.target.closest('a')) openMemoSheet(m.id); },
        onkeydown(e) { if ((e.key === 'Enter' || e.key === ' ') && e.target === body) { e.preventDefault(); openMemoSheet(m.id); } },
      },
        h('p', { class: 'memo-text' }, h('span', { class: 'mark' }, linkify(m.text))),
        h('p', { class: 'memo-meta' }, h('span', { text: c.name }), h('time', { text: fmtWhen(m.createdAt) })));
      return h('li', { class: 'memo' + (m.pinned ? ' is-pinned' : '') + (isDone(m) ? ' is-done' : '') },
        c.check ? h('button', {
          type: 'button', class: 'chk', role: 'checkbox', 'aria-checked': String(m.done),
          'aria-label': m.done ? '완료 취소' : '완료로 표시',
          onclick() { patchMemo(m.id, { done: !m.done }); renderMemos(); },
        }) : null,
        body,
        h('button', {
          type: 'button', class: 'pin', 'aria-pressed': String(m.pinned),
          'aria-label': m.pinned ? '고정 해제' : '위에 고정', title: m.pinned ? '고정 해제' : '위에 고정',
          onclick() { patchMemo(m.id, { pinned: !m.pinned }); renderMemos(); },
        }, svg(ICON_PIN)));
    });

    if (!rows.length) {
      const text = q ? `"${query.trim()}"이(가) 들어간 메모가 없습니다.`
        : alive.length && doneCount ? '남은 항목이 없습니다.'
        : ui.filter === 'all' ? '첫 메모를 적어 보세요. 적는 즉시 저장됩니다.'
        : `${cats.get(ui.filter).name}에 적은 것이 아직 없습니다.`;
      listEl.replaceChildren(h('li', null, h('p', { class: 'empty', text })));
    } else {
      listEl.replaceChildren(...rows);
    }

    const foot = [];
    if (more) foot.push(h('button', { type: 'button', class: 'quiet', text: `이전 메모 ${more}개 더 보기`, onclick() { listLimit += 200; renderMemos(); } }));
    if (doneCount && !q) {
      foot.push(h('button', {
        type: 'button', class: 'quiet', text: ui.hideDone ? `완료한 항목 ${doneCount}개 보기` : '완료한 항목 숨기기',
        onclick() { ui.hideDone = !ui.hideDone; saveUi(); renderMemos(); },
      }));
    }
    footEl.replaceChildren(...foot);
  }

  function renderCal() {
    const y = monthCursor.getFullYear(), mo = monthCursor.getMonth();
    $('monthTitle').textContent = `${y}년 ${mo + 1}월`;
    const start = gridStart(monthCursor);
    const shown = new Set(calendars.filter(calShown).map((c) => c.id));
    const visible = calendars.length ? events.filter((e) => shown.has(e.calId)) : events;
    dayIndex = L.indexByDay(visible, ymd(start), ymd(addDays(start, 76)));
    const weeks = Math.ceil((monthCursor.getDay() + new Date(y, mo + 1, 0).getDate()) / 7);
    const cells = [];
    for (let i = 0; i < weeks * 7; i++) {
      const d = addDays(start, i), key = ymd(d);
      const evs = dayIndex.get(key) || [];
      const cls = ['day'];
      if (d.getMonth() !== mo) cls.push('is-other');
      if (key === today) cls.push('is-today');
      if (key === selected) cls.push('is-sel');
      if (d.getDay() === 0 || evs.some((e) => e.dayOff)) cls.push('is-red');
      else if (d.getDay() === 6) cls.push('is-blue');
      const dots = h('span', { class: 'dots', 'aria-hidden': 'true' });
      for (const e of evs.filter((x) => !x.dayOff).slice(0, 3)) {
        const dot = h('span', { class: 'dot' });
        if (e.color) dot.style.setProperty('--c', e.color);
        dots.append(dot);
      }
      cells.push(h('button', {
        type: 'button', class: cls.join(' '), 'aria-pressed': String(key === selected),
        'aria-label': fmtDayW(d) + (evs.length ? `, 일정 ${evs.length}건` : ''),
        onclick() { selectDate(key); },
      }, h('span', { class: 'num', text: String(d.getDate()) }), dots));
    }
    gridEl.replaceChildren(...cells);
    renderAgenda();
    renderDate();
    renderQeHint();
  }

  function eventWhen(e, key) {
    if (e.allDay) return '종일';
    if (e.startYmd === key) return fmtTime(e.start);
    if (e.endYmd === key) return `${fmtTime(e.end)}까지`;
    return '종일';
  }

  function renderAgenda() {
    const out = [];
    const note = (text, label, fn) => h('div', { class: 'cal-note' }, h('p', { text }), label ? h('button', { type: 'button', class: 'ghost', text: label, onclick: fn }) : null);
    if (!meta.connected) {
      out.push(note('Google 캘린더를 연결하면 일정이 여기에 표시되고, 위 입력란에서 바로 등록할 수 있습니다.', clientId ? 'Google 계정 연결' : '연결 설정', () => (clientId ? connect() : openSettings())));
    } else if (!hasScope(SCOPE_EVENTS)) {
      out.push(note('캘린더 접근이 허용되지 않았습니다. 다시 연결하면서 캘린더 항목을 허용해 주세요.', '다시 연결', () => connect()));
    } else {
      const from = parseYmd(selected);
      const covered = evRange && selected >= evRange.from && selected <= evRange.to;
      if (calError) out.push(note(calError, '다시 시도', () => loadEvents()));
      if (covered) {
        for (let i = 0; i < 31; i++) {
          const d = addDays(from, i), key = ymd(d);
          if (key > evRange.to) break;
          const evs = dayIndex.get(key) || [];
          if (!evs.length && i > 0) continue;
          const off = evs.filter((e) => e.dayOff);
          const tag = key === today ? '오늘' : key === ymd(addDays(parseYmd(today), 1)) ? '내일' : '';
          out.push(h('h3', { class: d.getDay() === 0 || off.length ? 'is-red' : d.getDay() === 6 ? 'is-blue' : '' },
            fmtDayW(d), tag ? h('span', { class: 'tag', text: tag }) : null,
            off.length ? h('span', { class: 'off', text: off.map((e) => e.title).join(', ') }) : null));
          const rest = evs.filter((e) => !e.dayOff);
          if (!rest.length) { out.push(h('p', { class: 'none', text: off.length ? '다른 일정 없음' : '일정 없음' })); continue; }
          out.push(h('ul', { class: 'events' }, rest.map((e) => {
            const bar = h('span', { class: 'bar' });
            if (e.color) bar.style.setProperty('--c', e.color);
            return h('li', null, h('button', { type: 'button', class: 'event', onclick() { openEventSheet(e); } },
              h('span', { class: 'when', text: eventWhen(e, key) }), bar,
              h('span', null, h('span', { class: 'title', text: e.title }), e.location ? h('span', { class: 'where', text: e.location }) : null)));
          })));
        }
      } else if (!calError) {
        out.push(h('p', { class: 'cal-note', text: calLoading || tokenValid() ? '일정을 불러오는 중입니다.' : navigator.onLine === false ? '오프라인 상태입니다. 연결되면 일정을 불러옵니다.' : 'Google 연결을 갱신하면 일정을 불러옵니다.' }));
      }
    }
    agendaEl.replaceChildren(...out);
  }

  function selectDate(key) {
    selected = key;
    const d = parseYmd(key);
    if (d.getFullYear() !== monthCursor.getFullYear() || d.getMonth() !== monthCursor.getMonth()) {
      monthCursor = new Date(d.getFullYear(), d.getMonth(), 1);
      renderCal();
      loadEvents();
    } else {
      renderCal();
    }
  }
  function moveMonth(n) {
    monthCursor = new Date(monthCursor.getFullYear(), monthCursor.getMonth() + n, 1);
    const sameMonth = parseYmd(today).getFullYear() === monthCursor.getFullYear() && parseYmd(today).getMonth() === monthCursor.getMonth();
    selected = sameMonth ? today : ymd(monthCursor);
    renderCal();
    loadEvents();
  }

  function renderQeHint() {
    const text = qeEl.value.trim();
    if (!text) { qeHint.textContent = ''; return; }
    const f = quickForm(text);
    qeHint.textContent = `${describeWhen(f)}, 제목 "${f.title}"`;
  }

  function setTab(tab) {
    ui.tab = tab;
    document.body.dataset.tab = tab;
    for (const b of document.querySelectorAll('.tabs button')) {
      if (b.dataset.tab === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    }
    saveUi();
  }

  function renderAll() {
    renderDraftCats();
    renderMemos();
    renderCal();
    renderSync();
    renderBanner();
  }

  /* ---------- 토스트 ---------- */
  let toastTimer = 0;
  function toast(msg, action, ms) {
    clearTimeout(toastTimer);
    const host = sheet.open ? sheet : document.body;
    if (toastEl.parentNode !== host) host.append(toastEl);
    const parts = [h('span', { text: msg })];
    if (action) {
      parts.push(h('button', { type: 'button', text: action.label, onclick() { toastEl.hidden = true; action.fn(); } }));
    }
    toastEl.replaceChildren(...parts);
    toastEl.hidden = false;
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, ms || (action ? 7000 : 3500));
  }

  /* ---------- 시트 ---------- */
  function openSheet(title, body, opts = {}) {
    const error = h('p', { class: 'sheet-error', role: 'alert', hidden: true });
    sheet.replaceChildren(h('form', {
      class: 'sheet-form', novalidate: true,
      onsubmit(e) { e.preventDefault(); if (opts.onSubmit) opts.onSubmit(); },
    },
      h('div', { class: 'sheet-head' }, h('h2', { text: title }), h('button', { type: 'button', class: 'quiet', text: '닫기', onclick: closeSheet })),
      h('div', { class: 'sheet-body' }, body),
      error,
      opts.actions ? h('div', { class: 'sheet-actions' }, opts.actions) : null));
    if (!sheet.open) { if (sheet.showModal) sheet.showModal(); else sheet.setAttribute('open', ''); }
    return { fail(msg) { error.textContent = msg; error.hidden = false; } };
  }
  function closeSheet() {
    if (sheet.close) { if (sheet.open) sheet.close(); } else sheet.removeAttribute('open');
  }
  sheet.addEventListener('click', (e) => { if (e.target === sheet) closeSheet(); });
  sheet.addEventListener('close', () => { sheet.replaceChildren(); maybeRenew(); });

  const field = (label, control) => h('label', null, h('span', { class: 'lbl', text: label }), control);

  function catSelect(value) {
    const sel = h('select', { class: 'select' }, data.categories.map((c) => h('option', { value: c.id, text: c.name })));
    sel.value = data.categories.some((c) => c.id === value) ? value : data.categories[0].id;
    return sel;
  }

  function openMemoSheet(id) {
    const m = findMemo(id);
    if (!m || m.deleted) return;
    const ta = h('textarea', { class: 'field', rows: '7', 'aria-label': '메모 내용' });
    ta.value = m.text;
    const sel = catSelect(m.cat);
    const pin = h('input', { type: 'checkbox' });
    pin.checked = m.pinned;
    const edited = m.updatedAt - m.createdAt > 1000;
    const ctl = openSheet('메모', [
      ta,
      h('div', { class: 'field-row' }, field('분류', sel), h('label', { class: 'check' }, pin, '위에 고정')),
      h('p', { class: 'hint', text: `${fmtFull(m.createdAt)} 작성` + (edited ? `, ${fmtFull(m.updatedAt)} 수정` : '') }),
    ], {
      onSubmit() {
        const text = ta.value.trim();
        closeSheet();
        if (!text) { removeMemo(id); return; }
        if (text !== m.text || sel.value !== m.cat || pin.checked !== m.pinned) {
          patchMemo(id, { text, cat: sel.value, pinned: pin.checked });
          renderMemos();
        }
      },
      actions: [
        h('button', { type: 'button', class: 'danger', text: '삭제', onclick() { closeSheet(); removeMemo(id); } }),
        h('button', {
          type: 'button', class: 'quiet', text: '일정으로 등록',
          onclick() {
            if (!calReady()) { ctl.fail('Google 캘린더에 연결되어 있을 때 일정으로 등록할 수 있습니다.'); return; }
            const lines = ta.value.trim().split('\n');
            const p = L.parseWhen(lines[0], new Date());
            openEventSheet(null, {
              title: p.title || lines[0], date: p.date || selected, allDay: p.start == null,
              start: p.start, end: p.end, description: lines.slice(1).join('\n').trim(),
            });
          },
        }),
        h('span', { class: 'grow' }),
        h('button', { type: 'submit', class: 'primary', text: '저장' }),
      ],
    });
  }

  function openEventSheet(ev, preset) {
    if (!calReady()) {
      toast(meta.connected ? 'Google 연결을 갱신한 뒤 다시 시도해 주세요.' : 'Google 캘린더를 연결하면 일정을 등록할 수 있습니다.');
      if (meta.connected) maybeRenew();
      return;
    }
    if (ev && !ev.editable) { openEventView(ev); return; }

    const now = new Date();
    const nextHour = Math.min(23, now.getHours() + 1) * 60;
    const init = ev ? {
      title: ev.title, allDay: ev.allDay, date: ev.startYmd,
      endDate: ev.allDay ? ev.endYmd : ymd(new Date(ev.end)),
      start: ev.allDay ? nextHour : minutesOf(ev.start),
      end: ev.allDay ? nextHour + 60 : minutesOf(ev.end),
      location: ev.location, description: ev.description, calId: ev.calId,
    } : Object.assign({ title: '', allDay: false, date: selected, start: nextHour, end: null, location: '', description: '', calId: defaultCalId() }, preset || {});
    if (init.start == null) init.start = nextHour;
    if (init.end == null) init.end = init.start + 60;
    if (!init.endDate) init.endDate = init.end >= 1440 ? ymd(addDays(parseYmd(init.date), 1)) : init.date;
    init.end %= 1440;

    const title = h('input', { class: 'field', type: 'text', maxlength: '200', placeholder: '일정 제목' });
    title.value = init.title;
    const allDay = h('input', { type: 'checkbox' });
    allDay.checked = init.allDay;
    const d1 = h('input', { class: 'field', type: 'date' }), d2 = h('input', { class: 'field', type: 'date' });
    const t1 = h('input', { class: 'field', type: 'time', step: '300' }), t2 = h('input', { class: 'field', type: 'time', step: '300' });
    d1.value = init.date; d2.value = init.endDate; t1.value = hm(init.start); t2.value = hm(init.end);
    const loc = h('input', { class: 'field', type: 'text', maxlength: '300' });
    loc.value = init.location || '';
    const desc = h('textarea', { class: 'field short', rows: '3' });
    desc.value = init.description || '';
    const calSel = h('select', { class: 'select' }, writableCals().map((c) => h('option', { value: c.id, text: c.name })));
    calSel.value = init.calId;
    const t1Wrap = field('시작 시각', t1), t2Wrap = field('종료 시각', t2);
    const toMin = (v) => { const p = (v || '').split(':'); return p.length >= 2 ? (+p[0]) * 60 + (+p[1]) : null; };
    const showTimes = () => { t1Wrap.hidden = t2Wrap.hidden = allDay.checked; };
    showTimes();
    allDay.addEventListener('change', showTimes);
    let lastStart = toMin(t1.value);
    d1.addEventListener('change', () => { if (d1.value && (!d2.value || d2.value < d1.value)) d2.value = d1.value; });
    t1.addEventListener('change', () => {
      const s = toMin(t1.value), e = toMin(t2.value);
      if (s != null && e != null && lastStart != null && d1.value === d2.value) t2.value = hm(Math.min(1439, Math.max(s + 5, e + (s - lastStart))));
      lastStart = s;
    });

    let confirmDelete = false;
    const delBtn = ev ? h('button', {
      type: 'button', class: 'danger', text: '삭제',
      async onclick() {
        if (!confirmDelete) { confirmDelete = true; delBtn.textContent = '삭제 확인'; return; }
        delBtn.disabled = true;
        try { await deleteEvent(ev.calId, ev.id); closeSheet(); toast('일정을 삭제했습니다.'); loadEvents(); }
        catch (e) { delBtn.disabled = false; ctl.fail(explain(e, '일정을 삭제하지 못했습니다.')); }
      },
    }) : null;
    const saveButton = h('button', { type: 'submit', class: 'primary', text: ev ? '저장' : '등록' });

    const ctl = openSheet(ev ? '일정 수정' : '새 일정', [
      field('제목', title),
      h('label', { class: 'check' }, allDay, '종일'),
      h('div', { class: 'field-row' }, field('시작 날짜', d1), t1Wrap),
      h('div', { class: 'field-row' }, field('종료 날짜', d2), t2Wrap),
      ev ? null : (writableCals().length > 1 ? field('캘린더', calSel) : null),
      field('장소', loc),
      field('설명', desc),
      ev && ev.recurring ? h('p', { class: 'hint', text: '반복 일정입니다. 여기서 바꾸면 이 날짜의 일정만 바뀝니다.' }) : null,
    ], {
      async onSubmit() {
        const f = {
          title: title.value.trim(), allDay: allDay.checked, date: d1.value, endDate: d2.value || d1.value,
          start: toMin(t1.value), end: toMin(t2.value), location: loc.value.trim(), description: desc.value.trim(),
          calId: calSel.value || defaultCalId(),
        };
        if (!f.title) { ctl.fail('제목을 입력해 주세요.'); title.focus(); return; }
        if (!f.date) { ctl.fail('시작 날짜를 선택해 주세요.'); return; }
        if (!f.allDay && f.start == null) { ctl.fail('시작 시각을 입력해 주세요.'); return; }
        saveButton.disabled = true;
        try {
          await saveEvent(f, ev);
          closeSheet();
          toast(ev ? '일정을 수정했습니다.' : '일정을 등록했습니다.');
          selectDate(f.date);
          loadEvents();
        } catch (e) {
          saveButton.disabled = false;
          ctl.fail(explain(e, '일정을 저장하지 못했습니다.'));
          if (e instanceof AuthError) setSync('reauth');
        }
      },
      actions: [delBtn, h('span', { class: 'grow' }), saveButton],
    });
    if (!ev && !init.title) title.focus();
  }

  function openEventView(ev) {
    const d = parseYmd(ev.startYmd);
    const span = ev.startYmd === ev.endYmd ? fmtDayW(d) : `${fmtDayW(d)} ~ ${fmtDayW(parseYmd(ev.endYmd))}`;
    const when = ev.allDay ? `${span} 종일` : `${span} ${fmtTime(ev.start)}~${fmtTime(ev.end)}`;
    const cal = calendars.find((c) => c.id === ev.calId);
    openSheet(ev.title, [
      h('p', { class: 'detail', text: when }),
      ev.location ? h('p', { class: 'detail', text: ev.location }) : null,
      ev.description ? h('p', { class: 'detail' }, linkify(ev.description.replace(/<[^>]*>/g, ''))) : null,
      h('p', { class: 'hint', text: `${cal ? cal.name : '캘린더'}의 일정으로, 이 앱에서는 수정할 수 없습니다.` }),
      ev.link ? h('p', { class: 'detail' }, h('a', { href: ev.link, target: '_blank', rel: 'noopener noreferrer', text: 'Google 캘린더에서 열기' })) : null,
    ]);
  }

  /* ---------- 설정 ---------- */
  function copyRow(value) {
    const btn = h('button', {
      type: 'button', class: 'ghost', text: '복사',
      async onclick() {
        try { await navigator.clipboard.writeText(value); }
        catch (e) {
          const ta = h('textarea'); ta.value = value; sheet.append(ta); ta.select();
          try { document.execCommand('copy'); } catch (e2) { /* 직접 선택하여 복사 */ }
          ta.remove();
        }
        btn.textContent = '복사됨';
        setTimeout(() => { btn.textContent = '복사'; }, 1500);
      },
    });
    return h('div', { class: 'copyrow' }, h('code', { text: value }), btn);
  }

  function catEditor() {
    const wrap = h('div');
    const touch = () => { data.catsUpdatedAt = Date.now(); markDirty(); renderDraftCats(); syncDraftCat(); renderMemos(); };
    const draw = () => {
      wrap.replaceChildren(...data.categories.map((c, i) => {
        const name = h('input', { class: 'field', type: 'text', maxlength: '20', 'aria-label': '분류 이름' });
        name.value = c.name;
        name.addEventListener('change', () => {
          const v = name.value.trim();
          if (!v) { name.value = c.name; return; }
          c.name = v; touch();
        });
        const chk = h('input', { type: 'checkbox' });
        chk.checked = c.check;
        chk.addEventListener('change', () => { c.check = chk.checked; touch(); });
        return h('div', { class: 'cat-row' }, name, h('label', { class: 'check' }, chk, '완료 표시'),
          h('button', {
            type: 'button', class: 'danger', text: '삭제', disabled: data.categories.length <= 1,
            onclick() { data.categories.splice(i, 1); touch(); draw(); },
          }));
      }), h('div', { class: 'btn-row' }, h('button', {
        type: 'button', class: 'ghost', text: '분류 추가',
        onclick() {
          data.categories.push({ id: 'c' + uid(), name: '새 분류', check: false });
          touch(); draw();
          const inputs = wrap.querySelectorAll('input[type=text]');
          const last = inputs[inputs.length - 1];
          last.focus(); last.select();
        },
      })));
    };
    draw();
    return wrap;
  }

  function openSettings() {
    const sections = [];

    /* Google 연결 */
    const conn = [h('h3', { text: 'Google 연결' })];
    if (meta.connected) {
      conn.push(h('p', { text: meta.email ? `${meta.email} 계정에 연결되어 있습니다.` : 'Google 계정에 연결되어 있습니다.' }));
      conn.push(h('p', { class: 'hint', text: `메모는 내 드라이브의 "${DATA_FOLDER}" 폴더 안 ${DATA_FILE} 파일에 저장됩니다.` + (meta.lastSync ? ` 마지막 저장 ${fmtFull(meta.lastSync)}.` : '') }));
      conn.push(h('div', { class: 'btn-row' },
        h('button', { type: 'button', class: 'ghost', text: '지금 저장', onclick() { closeSheet(); syncNow(); loadEvents(); } }),
        meta.needsLogin || !tokenValid() ? h('button', { type: 'button', class: 'ghost', text: '다시 연결', onclick: () => connect() }) : null,
        h('button', { type: 'button', class: 'danger', text: '연결 해제', onclick() { closeSheet(); disconnect(); toast('연결을 해제했습니다. 메모는 이 기기에 남아 있습니다.'); } })));
    } else if (clientId) {
      conn.push(h('p', { text: '클라이언트 ID가 준비되었습니다. Google 계정을 연결해 주세요.' }));
      conn.push(h('div', { class: 'btn-row' }, h('button', { type: 'button', class: 'primary', text: 'Google 계정 연결', onclick: () => connect() })));
    } else {
      conn.push(h('p', { text: '메모를 드라이브에 저장하고 캘린더를 불러오려면 Google Cloud에서 클라이언트 ID를 한 번 발급해야 합니다. 자세한 순서는 함께 받은 설치 안내 문서에 있습니다.' }));
    }
    if (!isWebOrigin) conn.push(h('p', { class: 'hint', text: '지금은 파일을 직접 연 상태입니다. Google 연결은 https 주소로 올린 뒤에 할 수 있습니다.' }));

    if (!meta.connected) {
      const input = h('input', { class: 'field', type: 'text', placeholder: '1234567890-xxxx.apps.googleusercontent.com', 'aria-label': '클라이언트 ID', autocapitalize: 'off', spellcheck: 'false' });
      input.value = clientId;
      input.disabled = !!cfgClientId;
      const status = h('p', { class: 'hint', text: cfgClientId ? 'config.js 파일에 적힌 값을 사용하고 있습니다.' : '' });
      conn.push(h('ol', null,
        h('li', null, 'Google Cloud의 클라이언트 설정에서 "승인된 JavaScript 원본"에 아래 주소를 넣습니다.', copyRow(location.origin)),
        h('li', null, '"승인된 리디렉션 URI"에 아래 주소를 넣습니다.', copyRow(redirectUri)),
        h('li', null, '발급된 클라이언트 ID를 붙여 넣고 저장합니다.', h('div', { class: 'copyrow' }, input,
          cfgClientId ? null : h('button', {
            type: 'button', class: 'ghost', text: '저장',
            onclick() {
              const v = input.value.trim();
              if (v && !/^[\w.-]+\.apps\.googleusercontent\.com$/.test(v)) { status.textContent = '클라이언트 ID는 .apps.googleusercontent.com 으로 끝납니다. 다시 확인해 주세요.'; return; }
              clientId = v;
              if (v) store.set('hs.clientId', v); else store.del('hs.clientId');
              renderBanner(); renderAgenda();
              openSettings();
            },
          })), status)));
    } else if (!cfgClientId && clientId) {
      conn.push(h('p', { class: 'hint', text: '다른 기기에서는 아래 주소를 열면 클라이언트 ID가 함께 설정됩니다.' }), copyRow(`${redirectUri}#cid=${clientId}`));
    }
    sections.push(h('div', { class: 'section' }, conn));

    /* 분류 */
    sections.push(h('div', { class: 'section' }, h('h3', { text: '분류' }),
      h('p', { class: 'hint', text: '"완료 표시"를 켠 분류의 메모에는 체크 상자가 붙습니다. 분류를 삭제해도 메모는 지워지지 않고 첫 번째 분류로 옮겨집니다.' }),
      catEditor()));

    /* 캘린더 */
    if (meta.connected && calendars.length) {
      const sel = h('select', { class: 'select' }, writableCals().map((c) => h('option', { value: c.id, text: c.name })));
      sel.value = defaultCalId();
      sel.addEventListener('change', () => { ui.defaultCal = sel.value; saveUi(); });
      sections.push(h('div', { class: 'section' }, h('h3', { text: '캘린더' }),
        h('div', { class: 'cal-list' }, calendars.map((c) => {
          const cb = h('input', { type: 'checkbox' });
          cb.checked = calShown(c);
          cb.addEventListener('change', () => { ui.calShown[c.id] = cb.checked; saveUi(); renderCal(); loadEvents(); });
          const sw = h('span', { class: 'swatch' });
          if (c.color) sw.style.setProperty('--c', c.color);
          return h('label', { class: 'check' }, cb, sw, c.name);
        })),
        writableCals().length > 1 ? field('새 일정을 넣을 캘린더', sel) : null));
    }

    /* 백업 */
    const file = h('input', { type: 'file', accept: '.json,application/json', hidden: true });
    file.addEventListener('change', async () => {
      const f = file.files && file.files[0];
      if (!f) return;
      try {
        const parsed = JSON.parse(await f.text());
        if (!parsed || !Array.isArray(parsed.memos)) throw new Error('format');
        const before = data.memos.filter((m) => !m.deleted).length;
        data = L.mergeData(data, L.cleanData(parsed), Date.now());
        markDirty(); renderAll(); closeSheet();
        toast(`백업 파일을 합쳤습니다. 메모 ${data.memos.filter((m) => !m.deleted).length - before}개가 추가되었습니다.`);
      } catch (e) { closeSheet(); toast('하루수첩 백업 파일이 아닙니다.'); }
    });
    sections.push(h('div', { class: 'section' }, h('h3', { text: '백업' }),
      h('p', { class: 'hint', text: '메모 전체를 파일 하나로 내려받거나, 내려받은 파일을 다시 합칠 수 있습니다.' }),
      h('div', { class: 'btn-row' },
        h('button', {
          type: 'button', class: 'ghost', text: '백업 파일 내려받기',
          onclick() {
            const url = URL.createObjectURL(new Blob([L.serialize(data)], { type: 'application/json' }));
            const a = h('a', { href: url, download: `하루수첩-백업-${today}.json` });
            sheet.append(a); a.click(); a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 3000);
          },
        }),
        h('button', { type: 'button', class: 'ghost', text: '백업 파일 불러오기', onclick: () => file.click() }), file),
      h('p', { class: 'hint', text: `하루수첩 ${APP_VERSION}` })));

    openSheet('설정', sections);
  }

  /* =====================================================================
     입력 처리
     ===================================================================== */
  function autosize() {
    draftEl.style.height = 'auto';
    draftEl.style.height = Math.min(draftEl.scrollHeight, Math.round(window.innerHeight * 0.38)) + 'px';
  }
  function onDraftInput() {
    saveBtn.disabled = !draftEl.value.trim();
    autosize();
    store.set('hs.draft', { text: draftEl.value, cat: draftCatEl.value, touched: draftCatTouched });
  }
  function submitDraft() {
    const text = draftEl.value.trim();
    if (!text) return;
    if (listening) stopMic();
    addMemo(text, draftCatEl.value);
    draftEl.value = '';
    draftCatTouched = false;
    syncDraftCat();
    onDraftInput();
    if (query) { query = ''; qEl.value = ''; }
    renderMemos();
    const sc = listEl.parentElement;
    if (sc) sc.scrollTop = 0;
    if (!coarse) draftEl.focus();
  }

  /* 음성 입력 */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let rec = null;
  function renderMic() {
    micBtn.setAttribute('aria-pressed', String(listening));
    micBtn.replaceChildren(svg(ICON_MIC), listening ? '듣는 중' : '음성');
  }
  function stopMic() { try { if (rec) rec.stop(); } catch (e) { /* 이미 멈춤 */ } }
  function toggleMic() {
    if (listening) { stopMic(); return; }
    rec = new SR();
    rec.lang = 'ko-KR';
    rec.interimResults = true;
    rec.continuous = !coarse;
    const base = draftEl.value ? draftEl.value.replace(/\s*$/, ' ') : '';
    rec.onresult = (e) => {
      let text = '';
      for (let i = 0; i < e.results.length; i++) text += e.results[i][0].transcript;
      draftEl.value = base + text;
      onDraftInput();
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') toast('마이크 사용이 허용되지 않았습니다. 브라우저의 사이트 설정에서 마이크를 허용해 주세요.');
      else if (e.error !== 'no-speech' && e.error !== 'aborted') toast('음성 입력을 시작하지 못했습니다. 키보드의 받아쓰기를 사용해 주세요.');
    };
    rec.onend = () => { listening = false; renderMic(); };
    try { rec.start(); listening = true; renderMic(); }
    catch (e) { toast('음성 입력을 시작하지 못했습니다.'); }
  }

  function bind() {
    $('composer').addEventListener('submit', (e) => { e.preventDefault(); submitDraft(); });
    draftEl.addEventListener('input', onDraftInput);
    draftEl.addEventListener('keydown', (e) => {
      /* 한글 조합 중에 누른 Enter는 글자 확정용이므로 저장하지 않는다. */
      if (e.key !== 'Enter' || e.isComposing || e.keyCode === 229) return;
      if (e.metaKey || e.ctrlKey || (!coarse && !e.shiftKey)) { e.preventDefault(); submitDraft(); }
    });
    draftEl.addEventListener('blur', () => setTimeout(maybeRenew, 300));
    draftCatEl.addEventListener('change', () => { draftCatTouched = true; onDraftInput(); });
    if (SR) { micBtn.hidden = false; renderMic(); micBtn.addEventListener('click', toggleMic); }

    searchToggle.addEventListener('click', () => {
      const open = searchRow.hidden;
      searchRow.hidden = !open;
      searchToggle.setAttribute('aria-expanded', String(open));
      if (open) qEl.focus(); else if (query) { query = ''; qEl.value = ''; renderMemos(); }
    });
    qEl.addEventListener('input', () => { query = qEl.value; listLimit = 200; renderMemos(); });
    qEl.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.preventDefault(); searchToggle.click(); } });

    $('prevMonth').addEventListener('click', () => moveMonth(-1));
    $('nextMonth').addEventListener('click', () => moveMonth(1));
    const goToday = () => {
      const t = parseYmd(today);
      const changed = t.getFullYear() !== monthCursor.getFullYear() || t.getMonth() !== monthCursor.getMonth();
      monthCursor = new Date(t.getFullYear(), t.getMonth(), 1);
      selected = today;
      renderCal();
      if (changed) loadEvents();
    };
    $('todayBtn').addEventListener('click', goToday);
    $('dateblock').addEventListener('click', () => { goToday(); setTab('cal'); });

    qeEl.addEventListener('input', () => { store.set('hs.qeDraft', qeEl.value); renderQeHint(); });
    $('quickEvent').addEventListener('submit', async (e) => {
      e.preventDefault();
      const text = qeEl.value.trim();
      if (!text) { qeEl.focus(); return; }
      if (!calReady()) {
        toast(meta.connected ? 'Google 연결을 갱신한 뒤 다시 시도해 주세요.' : 'Google 캘린더를 연결하면 일정을 등록할 수 있습니다.');
        if (meta.connected && canSilentRenew(0)) startAuth(true);
        return;
      }
      const f = quickForm(text);
      const btn = $('qeBtn');
      btn.disabled = true;
      try {
        const id = await saveEvent(f, null);
        qeEl.value = ''; store.del('hs.qeDraft');
        selectDate(f.date);
        loadEvents();
        toast(`${describeWhen(f)}에 등록했습니다.`, {
          label: '취소',
          async fn() {
            try { await deleteEvent(f.calId, id); toast('등록을 취소했습니다.'); loadEvents(); }
            catch (err) { toast(explain(err, '취소하지 못했습니다.')); }
          },
        });
      } catch (err) {
        toast(explain(err, '일정을 등록하지 못했습니다.'));
        if (err instanceof AuthError) setSync('reauth');
      } finally { btn.disabled = false; }
    });
    $('evDetail').addEventListener('click', () => {
      const text = qeEl.value.trim();
      if (text) { const f = quickForm(text); openEventSheet(null, { title: f.title, date: f.date, allDay: f.allDay && f.matched, start: f.start, end: f.end }); }
      else openEventSheet(null);
    });

    for (const b of document.querySelectorAll('.tabs button')) b.addEventListener('click', () => setTab(b.dataset.tab));
    $('settingsBtn').addEventListener('click', () => openSettings());
    $('syncBtn').addEventListener('click', () => {
      if (!clientId) openSettings();
      else if (!meta.connected || meta.needsLogin) connect();
      else if (!tokenValid() && navigator.onLine !== false) { if (!startAuth(!meta.needsLogin)) toast('Google에 연결할 수 없습니다.'); }
      else { syncNow(); loadEvents(); if (syncState === 'error' && syncDetail) toast(syncDetail); }
    });

    document.addEventListener('keydown', (e) => {
      if (e.metaKey || e.ctrlKey || e.altKey || sheet.open) return;
      const a = document.activeElement;
      if (a && /^(INPUT|TEXTAREA|SELECT)$/.test(a.tagName)) return;
      if (e.key === '/') { e.preventDefault(); if (searchRow.hidden) searchToggle.click(); else qEl.focus(); }
      else if (e.key === 'n' || e.key === 'ㅜ') { e.preventDefault(); setTab('memo'); draftEl.focus(); }
    });

    window.addEventListener('storage', (e) => {
      if (e.key === 'hs.data' && e.newValue) {
        try {
          const before = L.serialize(data);
          data = L.mergeData(data, L.cleanData(JSON.parse(e.newValue)), Date.now());
          if (L.serialize(data) !== before) { renderDraftCats(); renderMemos(); }
        } catch (err) { /* 읽을 수 없는 값은 무시 */ }
      } else if (e.key === 'hs.token') {
        token = store.get('hs.token');
        if (tokenValid() && meta.connected && syncState === 'reauth') setSync('ok');
      }
    });

    window.addEventListener('online', () => { renderAgenda(); if (meta.connected) { if (tokenValid()) { syncNow(); loadEvents(); } else { setSync('reauth'); maybeRenew(); } } });
    window.addEventListener('offline', () => { if (meta.connected) setSync('offline'); });
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') tick(true); });

    /* 폰에서 키보드가 올라오면 입력란이 가려지지 않도록 화면 높이를 맞춘다. */
    const vv = window.visualViewport;
    if (vv && coarse) {
      const fit = () => {
        document.documentElement.style.setProperty('--vh', vv.height + 'px');
        document.body.classList.toggle('kb', window.innerHeight - vv.height > 140);
        if (vv.offsetTop) window.scrollTo(0, 0);
      };
      vv.addEventListener('resize', fit);
      vv.addEventListener('scroll', fit);
      fit();
    }
  }

  /* config.js를 고친 직후에는 브라우저가 옛 파일을 잠시 보관하고 있을 수 있다.
     클라이언트 ID가 비어 있으면 파일을 직접 다시 읽어 바로 반영한다. */
  async function refreshConfig() {
    if (cfgClientId || !isWebOrigin || navigator.onLine === false) return;
    try {
      const text = await (await fetch('config.js', { cache: 'no-store' })).text();
      const m = /clientId:\s*"([\w.-]+\.apps\.googleusercontent\.com)"/.exec(text);
      if (m && m[1] !== clientId) {
        clientId = m[1];
        store.set('hs.clientId', clientId);
        renderBanner(); renderAgenda(); renderSync();
      }
    } catch (e) { /* 다음 실행 때 다시 시도 */ }
  }

  /* 주기 점검: 날짜 바뀜, 연결 갱신, 다른 기기의 변경 가져오기 */
  function tick(wake) {
    const now = ymd(new Date());
    if (now !== today) {
      const wasToday = selected === today;
      today = now;
      if (wasToday) { selected = today; monthCursor = new Date(new Date().getFullYear(), new Date().getMonth(), 1); }
      renderMemos(); renderCal();
    }
    if (!meta.connected || document.visibilityState !== 'visible') return;
    if (!tokenValid()) { if (syncState !== 'offline') setSync(navigator.onLine === false ? 'offline' : 'reauth'); maybeRenew(); return; }
    if (wake || Date.now() - meta.lastSync > 90000) syncNow();
    if (Date.now() - lastEvLoad > (wake ? 60000 : 300000)) loadEvents();
  }

  /* =====================================================================
     시작
     ===================================================================== */
  const authResult = handleRedirect();
  let authNotice = '';
  if (authResult && authResult.error === 'state_mismatch') {
    /* 이 앱이 보낸 요청의 응답이 아니므로 버린다. 기존 연결 상태는 건드리지 않는다. */
    authNotice = '연결 요청을 확인할 수 없어 중단했습니다. 다시 시도해 주세요.';
  } else if (authResult && authResult.error) {
    if (meta.connected && !tokenValid()) { meta.needsLogin = true; saveMeta(); }
    if (authResult.error === 'access_denied') authNotice = 'Google 연결을 취소했습니다.';
    else if (!meta.connected) authNotice = `Google 연결에 실패했습니다. (${authResult.error})`;
  } else if (!authResult && canSilentRenew(120000)) {
    if (startAuth(true)) return;
  }

  const draft = store.get('hs.draft');
  renderDraftCats();
  if (draft && typeof draft.text === 'string') {
    draftEl.value = draft.text;
    draftCatTouched = !!draft.touched;
    if (draft.cat && data.categories.some((c) => c.id === draft.cat)) draftCatEl.value = draft.cat;
  }
  if (!draftCatTouched) syncDraftCat();
  qeEl.value = store.get('hs.qeDraft', '') || '';
  if (coarse) draftEl.placeholder = '메모 입력';
  else draftEl.placeholder = '메모를 적고 Enter';

  const cache = store.get('hs.evcache');
  if (cache && cache.range && Array.isArray(cache.items)) { events = cache.items; evRange = cache.range; }

  setTab(ui.tab === 'cal' ? 'cal' : 'memo');
  syncState = !clientId || !meta.connected ? 'local' : navigator.onLine === false ? 'offline' : tokenValid() ? 'ok' : 'reauth';
  bind();
  renderAll();
  onDraftInput();
  if (authNotice) toast(authNotice, null, 6000);
  if (!meta.connected) refreshConfig();

  (async () => {
    if (authResult && authResult.fresh) {
      if (!(await verifyToken())) {
        dropToken();
        toast('받은 인증 정보가 이 앱의 것이 아니어서 사용하지 않았습니다. 다시 연결해 주세요.', null, 7000);
        setSync(meta.connected ? 'reauth' : 'local');
        return;
      }
      if (!meta.email && hasScope(SCOPE_DRIVE)) {
        try { const r = await (await g(`${DRIVE}/about?fields=user(emailAddress)`)).json(); meta.email = (r.user && r.user.emailAddress) || ''; } catch (e) { /* 이메일 없이 진행 */ }
      }
      const first = !meta.connected;
      meta.connected = true; meta.needsLogin = false;
      saveMeta();
      renderBanner(); renderAgenda();
      if (first) {
        const missing = [!hasScope(SCOPE_DRIVE) && '드라이브', !hasScope(SCOPE_EVENTS) && '캘린더'].filter(Boolean);
        toast(missing.length ? `${missing.join(', ')} 접근이 허용되지 않았습니다. 다시 연결하면서 모두 허용해 주세요.` : 'Google 계정에 연결했습니다.', null, 6000);
      }
    }
    if (meta.connected && tokenValid()) {
      syncNow();
      try { await loadCalendars(); } catch (e) { /* loadEvents에서 처리 */ }
      loadEvents();
    }
  })();

  setInterval(() => tick(false), 60000);

  if ('serviceWorker' in navigator && isWebOrigin) {
    navigator.serviceWorker.register('sw.js').catch(() => { /* 오프라인 실행 없이 계속 */ });
  }
})();
