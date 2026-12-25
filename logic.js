/* 하루수첩: 화면과 무관한 순수 로직 (브라우저와 Node 테스트에서 함께 사용) */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.HSLogic = api;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const DAY = 86400000;
  const WD = ['일', '월', '화', '수', '목', '금', '토'];
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parseYmd = (s) => {
    const p = String(s).split('-').map(Number);
    return new Date(p[0], p[1] - 1, p[2]);
  };
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const hm = (mins) => pad(Math.floor(mins / 60) % 24) + ':' + pad(mins % 60);

  /* ---------- 메모 데이터 ---------- */

  const DEFAULT_CATS = [
    { id: 'memo', name: '메모', check: false },
    { id: 'todo', name: '할 일', check: true },
    { id: 'need', name: '필요한 일', check: true },
    { id: 'goal', name: '목표', check: true },
    { id: 'idea', name: '아이디어', check: false },
  ];

  function emptyData() {
    return { schema: 1, categories: DEFAULT_CATS.map((c) => ({ ...c })), catsUpdatedAt: 0, memos: [] };
  }

  function cleanMemo(m) {
    if (!m || typeof m !== 'object' || typeof m.id !== 'string' || !m.id) return null;
    const created = +m.createdAt || 0;
    return {
      id: m.id,
      text: typeof m.text === 'string' ? m.text : '',
      cat: typeof m.cat === 'string' ? m.cat : 'memo',
      done: !!m.done,
      pinned: !!m.pinned,
      createdAt: created,
      updatedAt: +m.updatedAt || created,
      deleted: !!m.deleted,
    };
  }

  /* 저장소나 드라이브에서 읽은 값을 신뢰할 수 있는 형태로 정리한다. */
  function cleanData(d) {
    const out = emptyData();
    if (!d || typeof d !== 'object') return out;
    if (Array.isArray(d.categories)) {
      const seen = new Set();
      const cats = [];
      for (const c of d.categories) {
        if (!c || typeof c.id !== 'string' || !c.id || seen.has(c.id)) continue;
        const name = typeof c.name === 'string' ? c.name.trim().slice(0, 20) : '';
        if (!name) continue;
        seen.add(c.id);
        cats.push({ id: c.id, name, check: !!c.check });
      }
      if (cats.length) {
        out.categories = cats;
        out.catsUpdatedAt = +d.catsUpdatedAt || 0;
      }
    }
    if (Array.isArray(d.memos)) {
      const seen = new Map();
      for (const raw of d.memos) {
        const m = cleanMemo(raw);
        if (!m) continue;
        const prev = seen.get(m.id);
        if (!prev || m.updatedAt >= prev.updatedAt) seen.set(m.id, m);
      }
      out.memos = [...seen.values()];
    }
    return out;
  }

  /* 두 기기의 데이터를 합친다. 메모별로 나중에 수정된 쪽이 남는다. */
  function mergeData(local, remote, now) {
    const TOMB = 30 * DAY;
    const map = new Map();
    for (const m of remote.memos) map.set(m.id, m);
    for (const m of local.memos) {
      const r = map.get(m.id);
      if (!r || m.updatedAt >= r.updatedAt) map.set(m.id, m);
    }
    const memos = [...map.values()].filter((m) => !(m.deleted && now - m.updatedAt > TOMB));
    const fromRemote = remote.catsUpdatedAt > local.catsUpdatedAt;
    return {
      schema: 1,
      categories: (fromRemote ? remote : local).categories.map((c) => ({ ...c })),
      catsUpdatedAt: Math.max(local.catsUpdatedAt, remote.catsUpdatedAt),
      memos,
    };
  }

  /* 항상 같은 순서로 직렬화하여 내용 비교에 쓸 수 있게 한다. */
  function serialize(data) {
    const memos = [...data.memos]
      .sort((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
      .map((m) => ({
        id: m.id, text: m.text, cat: m.cat, done: m.done, pinned: m.pinned,
        createdAt: m.createdAt, updatedAt: m.updatedAt, deleted: m.deleted,
      }));
    return JSON.stringify({
      schema: 1,
      app: 'harusuchup',
      categories: data.categories.map((c) => ({ id: c.id, name: c.name, check: c.check })),
      catsUpdatedAt: data.catsUpdatedAt,
      memos,
    }, null, 1);
  }

  /* ---------- 일정 ---------- */

  function normEvent(ev, cal) {
    if (!ev || ev.status === 'cancelled' || !ev.start) return null;
    const allDay = !!ev.start.date;
    let start, end;
    if (allDay) {
      start = parseYmd(ev.start.date);
      end = ev.end && ev.end.date ? parseYmd(ev.end.date) : addDays(start, 1);
    } else {
      start = new Date(ev.start.dateTime);
      end = ev.end && ev.end.dateTime ? new Date(ev.end.dateTime) : new Date(start.getTime() + 3600000);
    }
    if (isNaN(start) || isNaN(end)) return null;
    let last = allDay ? addDays(end, -1) : new Date(end.getTime() - 1);
    if (last < start) last = start;
    const desc = typeof ev.description === 'string' ? ev.description : '';
    const holidayCal = !!cal.holiday;
    return {
      id: ev.id,
      calId: cal.id,
      title: ev.summary || '(제목 없음)',
      allDay,
      start: start.getTime(),
      end: end.getTime(),
      startYmd: ymd(start),
      endYmd: ymd(last),
      location: ev.location || '',
      description: desc,
      link: typeof ev.htmlLink === 'string' && ev.htmlLink.startsWith('https://') ? ev.htmlLink : '',
      color: cal.color || '',
      editable: !!cal.writable && !holidayCal && (!ev.eventType || ev.eventType === 'default'),
      recurring: !!ev.recurringEventId,
      /* 공휴일 캘린더에는 쉬지 않는 기념일도 들어 있으므로 설명으로 구분한다. */
      dayOff: holidayCal && !/기념일|Observance/i.test(desc),
    };
  }

  /* 날짜(YYYY-MM-DD)별 일정 목록. 여러 날에 걸친 일정은 각 날짜에 모두 넣는다. */
  function indexByDay(events, fromYmd, toYmd) {
    const map = new Map();
    for (const ev of events) {
      let d = parseYmd(ev.startYmd < fromYmd ? fromYmd : ev.startYmd);
      const lastYmd = ev.endYmd > toYmd ? toYmd : ev.endYmd;
      for (let i = 0; i < 400; i++) {
        const key = ymd(d);
        if (key > lastYmd) break;
        if (!map.has(key)) map.set(key, []);
        map.get(key).push(ev);
        d = addDays(d, 1);
      }
    }
    for (const list of map.values()) {
      list.sort((a, b) => (b.allDay - a.allDay) || (a.start - b.start) || (a.title < b.title ? -1 : 1));
    }
    return map;
  }

  /* 입력 폼 값을 Google 캘린더 API 본문으로 바꾼다. */
  function eventBody(f, tz, forPatch) {
    const body = { summary: f.title, location: f.location || '', description: f.description || '' };
    if (f.allDay) {
      const lastDay = f.endDate && f.endDate >= f.date ? f.endDate : f.date;
      body.start = { date: f.date };
      body.end = { date: ymd(addDays(parseYmd(lastDay), 1)) };
      if (forPatch) {
        body.start.dateTime = null; body.start.timeZone = null;
        body.end.dateTime = null; body.end.timeZone = null;
      }
    } else {
      const startMin = f.start;
      let endDate = f.endDate && f.endDate >= f.date ? f.endDate : f.date;
      let endMin = f.end == null ? startMin + 60 : f.end;
      if (endDate === f.date && endMin <= startMin) endMin = startMin + 60;
      if (endMin >= 1440) {
        endDate = ymd(addDays(parseYmd(endDate), Math.floor(endMin / 1440)));
        endMin = endMin % 1440;
      }
      body.start = { dateTime: f.date + 'T' + hm(startMin) + ':00', timeZone: tz };
      body.end = { dateTime: endDate + 'T' + hm(endMin) + ':00', timeZone: tz };
      if (forPatch) { body.start.date = null; body.end.date = null; }
    }
    return body;
  }

  /* ---------- "내일 오후 3시 회의" 같은 입력에서 날짜와 시간 읽기 ---------- */

  function toMinutes(mer, hStr, minStr, half, ref) {
    let h = +hStr;
    const min = half ? 30 : (minStr ? +minStr : 0);
    if (h > 24 || min > 59) return null;
    if (mer === '오후' || mer === '저녁' || mer === '밤' || mer === '낮') {
      if (h < 12) h += 12;
      else if (h === 12 && mer === '밤') h = 0;
    } else if (mer === '오전' || mer === '아침' || mer === '새벽') {
      if (h === 12) h = 0;
    } else if (ref != null) {
      /* 종료 시각에 오전·오후 표시가 없으면 시작 시각 뒤에 오는 가장 이른 시각으로 읽는다. */
      if (h < 12 && h * 60 + min <= ref && (h + 12) * 60 + min > ref) h += 12;
    } else if (h >= 1 && h <= 6) {
      h += 12;
    }
    if (h === 24) h = 0;
    return h * 60 + min;
  }

  function parseWhen(input, now) {
    let s = ' ' + String(input).trim().replace(/\s+/g, ' ') + ' ';
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let date = null, start = null, end = null;

    const cut = (from, len) => {
      let rest = s.slice(from + len);
      const tail = /^(에는|에|까지|부터|날)(?=\s|$)/.exec(rest);
      if (tail) rest = rest.slice(tail[0].length);
      s = s.slice(0, from) + ' ' + rest;
    };
    const valid = (y, mo, d) => {
      const x = new Date(y, mo - 1, d);
      return x.getMonth() === mo - 1 && x.getDate() === d ? x : null;
    };

    let m;
    if ((m = /(?:(\d{4})년\s*)?(\d{1,2})월\s*(\d{1,2})일/.exec(s))) {
      const y = m[1] ? +m[1] : today.getFullYear();
      let d = valid(y, +m[2], +m[3]);
      if (d) {
        if (!m[1] && d < addDays(today, -31)) d = valid(y + 1, +m[2], +m[3]) || d;
        date = d; cut(m.index, m[0].length);
      }
    } else if ((m = /(^|\s)(\d{1,2})\/(\d{1,2})(?=\s|$|[^\d\/])/.exec(s))) {
      let d = valid(today.getFullYear(), +m[2], +m[3]);
      if (d) {
        if (d < addDays(today, -31)) d = valid(today.getFullYear() + 1, +m[2], +m[3]) || d;
        date = d; cut(m.index + m[1].length, m[0].length - m[1].length);
      }
    } else if ((m = /(^|\s)(오늘|내일|모레|글피)(?=\s|$|[에은는도까부])/.exec(s))) {
      date = addDays(today, { 오늘: 0, 내일: 1, 모레: 2, 글피: 3 }[m[2]]);
      cut(m.index + m[1].length, m[2].length);
    } else if ((m = /(이번\s?주|다음\s?주|담주)?\s*([월화수목금토일])요일/.exec(s))) {
      const dow = WD.indexOf(m[2]);
      if (m[1]) {
        const monday = addDays(today, -((today.getDay() + 6) % 7));
        const week = /이번/.test(m[1]) ? 0 : 7;
        date = addDays(monday, week + ((dow + 6) % 7));
      } else {
        date = addDays(today, (dow - today.getDay() + 7) % 7);
      }
      cut(m.index, m[0].length);
    } else if ((m = /(^|\s)(\d{1,2})일(?!\s?(?:동안|간|후|뒤|전|째|차|치))(?=\s|$|[에은는도까부])/.exec(s))) {
      let d = valid(today.getFullYear(), today.getMonth() + 1, +m[2]);
      if (d && d < today) d = valid(today.getFullYear(), today.getMonth() + 2, +m[2]) || valid(today.getFullYear() + 1, 1, +m[2]);
      if (d) { date = d; cut(m.index + m[1].length, m[0].length - m[1].length); }
    }

    const TIME = /(오전|오후|아침|낮|저녁|밤|새벽)?\s?(\d{1,2})시(?:\s?(\d{1,2})분|\s?(반))?|(오전|오후)?\s?(\d{1,2}):(\d{2})(?!\d)/g;
    const read = (t, ref) => t[2] != null
      ? toMinutes(t[1], t[2], t[3], t[4], ref)
      : toMinutes(t[5], t[6], t[7], false, ref);
    const t1 = TIME.exec(s);
    if (t1) {
      const v1 = read(t1, null);
      if (v1 != null) {
        start = v1;
        let cutEnd = t1.index + t1[0].length;
        const t2 = TIME.exec(s);
        if (t2 && /^\s?(~|-|–|—|부터|에서)\s?$/.test(s.slice(cutEnd, t2.index))) {
          const v2 = read(t2, v1);
          if (v2 != null) { end = v2 <= v1 ? v2 + 1440 : v2; cutEnd = t2.index + t2[0].length; }
        }
        cut(t1.index, cutEnd - t1.index);
      }
    }

    const title = s.replace(/\s+/g, ' ').trim().replace(/^[,~\-–—]\s*/, '').replace(/\s*[,~\-–—]$/, '');
    return { title, date: date ? ymd(date) : null, start, end, matched: !!(date || start != null) };
  }

  return {
    DAY, WD, pad, ymd, parseYmd, addDays, hm,
    DEFAULT_CATS, emptyData, cleanMemo, cleanData, mergeData, serialize,
    normEvent, indexByDay, eventBody, parseWhen,
  };
});
