/* ==========================================================================
   TDTB — natural language for task titles
   A small, dependency-free, Chrono-style parser for the Add task field.

   Understands:
   - Days: today/tod/tdy, tomorrow/tom/tmrw/tmw/tmr, yesterday/yes/yest/yday,
     day after tomorrow, day before yesterday, weekdays (mon, next fri, last sun),
     month-day dates (25 Dec, Dec 25, 25/12, 2026-12-25)
   - Relative times: 40 min from now, in 2 hours, in 30 mins, 2 days ago,
     next week, next month, in half an hour
   - Clock times: 5pm, 5:30 pm, 17:30, at 5, 930am, noon, midnight,
     morning / afternoon / evening / night, tonight (20:00)
   - Durations: for 45m, 2h, 1h30m, for half an hour, 30 min
   - Priority: p1..p4, critical / urgent / asap, high / high importance /
     high priority / important, normal / medium, low / low priority

   Returned object:
   {
     raw, title,                       // title has recognised words removed
     date: 'YYYY-MM-DD' | null, hasDate,
     start: minutes from midnight | null, hasTime,
     duration: minutes | null, hasDuration,
     priority: 1..4 | null, hasPriority,
     tokens: [{ type, start, end, text, key, ... }]
   }

   `options.ignore` maps token keys ("date:tom") to a count of tokens that
   should be recognised (consumed) but not applied — used in Edit so words
   already in a saved title (for example a person named Tom) are left alone.
   ========================================================================== */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.TDTBNatural = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const PRIORITIES = {
    1: { id: 1, key: 'p1', short: 'P1', label: 'Critical', color: '#DC2626', background: '#FEE2E2' },
    2: { id: 2, key: 'p2', short: 'P2', label: 'High', color: '#EA580C', background: '#FFEDD5' },
    3: { id: 3, key: 'p3', short: 'P3', label: 'Normal', color: '#2563EB', background: '#DBEAFE' },
    4: { id: 4, key: 'p4', short: 'P4', label: 'Low', color: '#6B7280', background: '#E5E7EB' }
  };

  const MONTH_INDEX = {
    jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3,
    may: 4, jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7,
    sep: 8, sept: 8, september: 8, oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11
  };

  const WEEKDAY_INDEX = {
    sun: 0, sunday: 0, mon: 1, monday: 1, tue: 2, tues: 2, tuesday: 2,
    wed: 3, weds: 3, wednesday: 3, thu: 4, thur: 4, thurs: 4, thursday: 4,
    fri: 5, friday: 5, sat: 6, saturday: 6
  };

  const NUMBER_WORDS = {
    a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7,
    eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, fifteen: 15, twenty: 20,
    thirty: 30, forty: 40, fifty: 50, sixty: 60, ninety: 90
  };

  // Longest phrases first so "high importance" wins over "high", and
  // "yesterday" wins over "yes".
  const PRIORITY_PHRASES = [
    ['as soon as possible', 1], ['highest priority', 1], ['most important', 1], ['top priority', 1],
    ['high importance', 2], ['high priority', 2], ['very important', 2],
    ['normal importance', 3], ['normal priority', 3], ['medium priority', 3], ['med priority', 3],
    ['lowest priority', 4], ['low importance', 4], ['low priority', 4],
    ['critical', 1], ['highest', 1], ['urgent', 1], ['asap', 1],
    ['important', 2], ['hight', 2], ['high', 2],
    ['normal', 3], ['medium', 3],
    ['lowest', 4], ['someday', 4], ['low', 4]
  ].sort((a, b) => b[0].length - a[0].length);

  const PRIORITY_WORDS = {};
  PRIORITY_PHRASES.forEach(([phrase, value]) => { PRIORITY_WORDS[phrase] = value; });

  const AMOUNT_SRC = '(?:\\d+(?:\\.\\d+)?|half\\s+an?|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|fifteen|twenty|thirty|forty|fifty|sixty|ninety)';
  const UNIT_SRC = '(?:minutes?|mins?|min|months?|mos?|mo|m|hours?|hrs?|hr|h|days?|d|weeks?|wks?|wk|w|years?|yrs?|yr|y)';
  const MONTH_SRC = 'january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec';
  const WEEKDAY_SRC = 'sunday|sun|monday|mon|tuesday|tues|tue|wednesday|weds|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat';
  const RELDAY_SRC = 'day\\s+after\\s+tomorrow|day\\s+before\\s+yesterday|overmorrow|tomorrow|tmrrw|tmrw|tmw|tmr|tom|2morrow|2moro|2mrw|yesterday|ystrday|yest|yday|yes|today|tdy|tod|2day|tonight|tonite';
  const PREP_SRC = '(?:(?:on|by|due|before)\\s+)?';

  function escRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }

  const priorityAlt = PRIORITY_PHRASES
    .map(([phrase]) => escRe(phrase).replace(/\\?\s+/g, '[\\s-]+'))
    .join('|');
  const RE_PRIORITY = new RegExp('\\b(?:' + priorityAlt + '|p[\\s.-]?[1-4])\\b', 'g');
  const RE_REL_NOW = new RegExp('\\b(?:(in|after)\\s+)?(' + AMOUNT_SRC + ')\\s*(' + UNIT_SRC + ')\\b(?:\\s+(from\\s+now|later|ago))?', 'g');
  const RE_PERIOD = /\b(next|coming|last|past)\s+(week|month|year)\b/g;
  const RE_ISO_DATE = /\b(\d{4})-(\d{1,2})-(\d{1,2})\b/g;
  const RE_DAY_MONTH = new RegExp('\\b' + PREP_SRC + '(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(' + MONTH_SRC + ')(?:\\s*,?\\s*(\\d{4}))?\\b', 'g');
  const RE_MONTH_DAY = new RegExp('\\b' + PREP_SRC + '(' + MONTH_SRC + ')\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:\\s*,?\\s*(\\d{4}))?\\b', 'g');
  const RE_WEEKDAY = new RegExp('\\b' + PREP_SRC + '(?:(next|coming|this|last|past)\\s+)?(' + WEEKDAY_SRC + ')\\b', 'g');
  const RE_RELDAY = new RegExp('\\b' + PREP_SRC + '(' + RELDAY_SRC + ')\\b', 'g');
  const RE_SLASH_DATE = /\b(?:(?:on|by|due|before)\s+)?(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/g;
  const RE_PREP_DOT_DATE = /\b(?:on|by|due|before)\s+(\d{1,2})[.-](\d{1,2})(?:[.-](\d{2,4}))?\b/g;
  const RE_YEAR_DOT_DATE = /\b(\d{1,2})[.-](\d{1,2})[.-](\d{4})\b/g;
  const RE_TIME_12_COMPACT = /\b(?:(?:at|@)\s*)?(\d{3,4})\s*(am|pm|a\.m\.?|p\.m\.?)(?![a-z])/g;
  const RE_TIME_12 = /\b(?:(?:at|@)\s*)?(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.?|p\.m\.?)(?![a-z])/g;
  const RE_TIME_24 = /\b(?:(?:at|@)\s*)?(\d{1,2}):(\d{2})(?![a-z0-9])/g;
  const RE_TIME_DOT = /\b(?:at|@)\s*(\d{1,2})\.(\d{2})(?![a-z0-9])/g;
  const RE_TIME_AT = /\b(?:at|@)\s*(\d{1,2})(?![\d:.])(?![a-z])/g;
  const RE_TIME_WORD = /\b(?:(?:in\s+the|this|at)\s+)?(morning|afternoon|evening|night|noon|midday|midnight)\b/g;
  const RE_DUR_HM = /\b(?:for\s+)?(\d+(?:\.\d+)?)\s*(?:hours?|hrs?|hr|h)\s*(\d+)\s*(?:minutes?|mins?|min|m)\b/g;
  const RE_DURATION = new RegExp('\\b(?:(for|duration|lasts?)\\s+)?(' + AMOUNT_SRC + ')\\s*(hours?|hrs?|hr|h|minutes?|mins?|min|m)\\b', 'g');

  function pad2(n) { return String(n).padStart(2, '0'); }
  function keyOf(date) { return date.getFullYear() + '-' + pad2(date.getMonth() + 1) + '-' + pad2(date.getDate()); }
  function noonOf(date) { return new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12); }
  function addDays(date, n) {
    const d = noonOf(date);
    d.setDate(d.getDate() + Math.round(n));
    return d;
  }
  function addMonths(date, n) {
    const d = noonOf(date);
    const day = d.getDate();
    d.setDate(1);
    d.setMonth(d.getMonth() + Math.round(n));
    const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    d.setDate(Math.min(day, last));
    return d;
  }
  function makeDate(y, m, d) {
    if (!Number.isFinite(y) || !Number.isFinite(m) || !Number.isFinite(d)) return null;
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(y, m - 1, d, 12);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
    return dt;
  }

  function parseAmount(text) {
    const s = String(text || '').trim().toLowerCase().replace(/\s+/g, ' ');
    if (/^half\s+an?$/.test(s)) return 0.5;
    if (/^\d+(?:\.\d+)?$/.test(s)) return Number(s);
    if (Object.prototype.hasOwnProperty.call(NUMBER_WORDS, s)) return NUMBER_WORDS[s];
    return NaN;
  }

  function unitKind(raw) {
    const u = String(raw || '').toLowerCase();
    if (u === 'm' || u.indexOf('min') === 0) return 'minute';
    if (u === 'h' || u.indexOf('hr') === 0 || u.indexOf('hour') === 0) return 'hour';
    if (u === 'd' || u.indexOf('day') === 0) return 'day';
    if (u === 'w' || u.indexOf('week') === 0 || u.indexOf('wk') === 0) return 'week';
    if (u.indexOf('mo') === 0) return 'month';
    if (u === 'y' || u.indexOf('year') === 0 || u.indexOf('yr') === 0) return 'year';
    return '';
  }

  function parseTaskInput(input, now, options) {
    const raw = String(input == null ? '' : input);
    const lower = raw.toLowerCase();
    let nowDate = now instanceof Date ? now : (now ? new Date(now) : new Date());
    if (Number.isNaN(nowDate.getTime())) nowDate = new Date();
    const todayNoon = noonOf(nowDate);
    const todayKey = keyOf(todayNoon);

    const ignore = Object.assign({}, options && options.ignore ? options.ignore : {});
    const consumed = [];
    const tokens = [];

    function overlaps(start, end) {
      for (let i = 0; i < consumed.length; i++) {
        if (start < consumed[i][1] && end > consumed[i][0]) return true;
      }
      return false;
    }

    function addToken(type, start, end, fields) {
      const norm = lower.slice(start, end).replace(/\s+/g, ' ').trim();
      const key = type + ':' + norm;
      consumed.push([start, end]);
      if (ignore[key] > 0) {
        ignore[key] -= 1;
        return null;
      }
      const token = Object.assign({
        type,
        start,
        end,
        text: raw.slice(start, end),
        key: key
      }, fields || {});
      tokens.push(token);
      return token;
    }

    function eachMatch(re, handler) {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(lower))) {
        if (!m[0]) { re.lastIndex += 1; continue; }
        const start = m.index;
        const end = start + m[0].length;
        if (overlaps(start, end)) continue;
        handler(m, start, end);
      }
    }

    function prefixedRange(m) {
      // Full match range includes optional prepositions.
      return [m.index, m.index + m[0].length];
    }

    /* 1 — Priority ------------------------------------------------------- */
    eachMatch(RE_PRIORITY, (m, start, end) => {
      const norm = lower.slice(start, end).replace(/[\s-]+/g, ' ').trim();
      const pm = /^p[\s.-]?([1-4])$/.exec(norm);
      let value = null;
      if (pm) value = Number(pm[1]);
      else if (Object.prototype.hasOwnProperty.call(PRIORITY_WORDS, norm)) value = PRIORITY_WORDS[norm];
      if (!value) return;
      addToken('priority', start, end, { priority: value, value: value });
    });

    /* 2 — Relative durations and periods --------------------------------- */
    eachMatch(RE_REL_NOW, (m, start, end) => {
      const prefix = (m[1] || '').toLowerCase();
      const suffix = (m[4] || '').toLowerCase().replace(/\s+/g, ' ');
      if (!prefix && !suffix) return; // bare "30m" is a duration, handled later
      const amount = parseAmount(m[2]);
      if (!Number.isFinite(amount) || amount <= 0) return;
      const kindFinal = unitKind(m[3]);
      const sign = suffix === 'ago' ? -1 : 1;
      if (kindFinal === 'minute' || kindFinal === 'hour') {
        const minutes = amount * (kindFinal === 'hour' ? 60 : 1);
        const target = new Date(nowDate.getTime() + sign * minutes * 60000);
        addToken('relative', start, end, {
          date: keyOf(target),
          time: target.getHours() * 60 + target.getMinutes(),
          value: Math.round(minutes * sign)
        });
        return;
      }
      let targetDate = todayNoon;
      if (kindFinal === 'day') targetDate = addDays(todayNoon, sign * amount);
      else if (kindFinal === 'week') targetDate = addDays(todayNoon, sign * amount * 7);
      else if (kindFinal === 'month') targetDate = addMonths(todayNoon, sign * amount);
      else if (kindFinal === 'year') targetDate = addMonths(todayNoon, sign * amount * 12);
      else return;
      addToken('relative', start, end, {
        date: keyOf(targetDate),
        time: null,
        value: Math.round(amount * sign)
      });
    });

    eachMatch(RE_PERIOD, (m, start, end) => {
      const direction = (m[1] || '').toLowerCase();
      const unit = (m[2] || '').toLowerCase();
      const sign = (direction === 'last' || direction === 'past') ? -1 : 1;
      let target = todayNoon;
      if (unit === 'week') target = addDays(todayNoon, 7 * sign);
      else if (unit === 'month') target = addMonths(todayNoon, sign);
      else if (unit === 'year') target = addMonths(todayNoon, 12 * sign);
      addToken('date', start, end, { date: keyOf(target), value: keyOf(target) });
    });

    /* 3 — Explicit calendar dates ---------------------------------------- */
    eachMatch(RE_ISO_DATE, (m, start, end) => {
      const dt = makeDate(Number(m[1]), Number(m[2]), Number(m[3]));
      if (!dt) return;
      const key = keyOf(dt);
      addToken('date', start, end, { date: key, value: key });
    });

    function resolveMonthDate(day, monthName, yearText) {
      const month = MONTH_INDEX[monthName.toLowerCase()];
      if (month === undefined) return null;
      const explicitYear = Boolean(yearText);
      const year = explicitYear ? Number(yearText) : todayNoon.getFullYear();
      let dt = makeDate(year, month + 1, day);
      if (!dt) return null;
      if (!explicitYear && keyOf(dt) < todayKey) {
        dt = makeDate(year + 1, month + 1, day);
        if (!dt) return null;
      }
      return keyOf(dt);
    }

    eachMatch(RE_DAY_MONTH, (m, start, end) => {
      const key = resolveMonthDate(Number(m[1]), m[2], m[3]);
      if (!key) return;
      addToken('date', start, end, { date: key, value: key });
    });

    eachMatch(RE_MONTH_DAY, (m, start, end) => {
      const key = resolveMonthDate(Number(m[2]), m[1], m[3]);
      if (!key) return;
      addToken('date', start, end, { date: key, value: key });
    });

    /* 4 — Weekdays ------------------------------------------------------- */
    eachMatch(RE_WEEKDAY, (m, start, end) => {
      const modifier = (m[1] || '').toLowerCase();
      const targetIndex = WEEKDAY_INDEX[m[2].toLowerCase()];
      if (targetIndex === undefined) return;
      const todayIndex = todayNoon.getDay();
      let diff = (targetIndex - todayIndex + 7) % 7;
      if (modifier === 'next') {
        if (diff === 0) diff = 7;
      } else if (modifier === 'last' || modifier === 'past') {
        diff = diff === 0 ? -7 : diff - 7;
      }
      const key = keyOf(addDays(todayNoon, diff));
      addToken('date', start, end, { date: key, value: key });
    });

    /* 5 — Relative day words --------------------------------------------- */
    eachMatch(RE_RELDAY, (m, start, end) => {
      const word = (m[1] || '').replace(/\s+/g, ' ').toLowerCase();
      // Short aliases stay lowercase-only so names like "Call Tom" or "Yes" at the start of a title are not eaten.
      if ((word === 'tom' || word === 'yes') && raw.slice(start, end) !== raw.slice(start, end).toLowerCase()) return;
      let delta = 0;
      let defaultTime = null;
      if (word === 'day after tomorrow' || word === 'overmorrow') delta = 2;
      else if (word === 'day before yesterday') delta = -2;
      else if (word === 'tomorrow' || word === 'tmrrw' || word === 'tmrw' || word === 'tmw' || word === 'tmr' || word === 'tom' || word === '2morrow' || word === '2moro' || word === '2mrw') delta = 1;
      else if (word === 'yesterday' || word === 'ystrday' || word === 'yest' || word === 'yday' || word === 'yes') delta = -1;
      else if (word === 'tonight' || word === 'tonite') { delta = 0; defaultTime = 20 * 60; }
      else if (word === 'today' || word === 'tdy' || word === 'tod' || word === '2day') delta = 0;
      else return;
      const key = keyOf(addDays(todayNoon, delta));
      const fields = { date: key, value: key };
      if (defaultTime != null) fields.defaultTime = defaultTime;
      addToken('date', start, end, fields);
    });

    /* 6 — Numeric dates -------------------------------------------------- */
    function resolveNumericDate(a, b, yearText) {
      let day;
      let month;
      if (a > 12 && b <= 12) { day = a; month = b; }
      else if (a <= 12 && b > 12) { day = b; month = a; }
      else if (a <= 12 && b <= 12) { day = a; month = b; }
      else return null;
      const explicitYear = Boolean(yearText);
      let year = explicitYear ? Number(yearText) : todayNoon.getFullYear();
      if (explicitYear && yearText.length === 2) year += year >= 50 ? 1900 : 2000;
      let dt = makeDate(year, month, day);
      if (!dt) return null;
      if (!explicitYear && keyOf(dt) < todayKey) {
        dt = makeDate(year + 1, month, day);
        if (!dt) return null;
      }
      return keyOf(dt);
    }

    eachMatch(RE_SLASH_DATE, (m, start, end) => {
      const key = resolveNumericDate(Number(m[1]), Number(m[2]), m[3]);
      if (!key) return;
      addToken('date', start, end, { date: key, value: key });
    });
    eachMatch(RE_PREP_DOT_DATE, (m, start, end) => {
      const key = resolveNumericDate(Number(m[1]), Number(m[2]), m[3]);
      if (!key) return;
      addToken('date', start, end, { date: key, value: key });
    });
    eachMatch(RE_YEAR_DOT_DATE, (m, start, end) => {
      const key = resolveNumericDate(Number(m[1]), Number(m[2]), m[3]);
      if (!key) return;
      addToken('date', start, end, { date: key, value: key });
    });

    /* 7 — Clock times ---------------------------------------------------- */
    function addTime12(h, min, suffix, start, end) {
      if (h < 1 || h > 12 || min < 0 || min > 59) return;
      const isPm = suffix.charAt(0) === 'p';
      const hour24 = (h % 12) + (isPm ? 12 : 0);
      const value = hour24 * 60 + min;
      addToken('time', start, end, { time: value, value: value });
    }

    eachMatch(RE_TIME_12_COMPACT, (m, start, end) => {
      const digits = m[1];
      const h = digits.length === 3 ? Number(digits.slice(0, 1)) : Number(digits.slice(0, 2));
      const min = digits.length === 3 ? Number(digits.slice(1)) : Number(digits.slice(2));
      addTime12(h, min, m[2].toLowerCase(), start, end);
    });

    eachMatch(RE_TIME_12, (m, start, end) => {
      addTime12(Number(m[1]), m[2] == null ? 0 : Number(m[2]), m[3].toLowerCase(), start, end);
    });

    eachMatch(RE_TIME_24, (m, start, end) => {
      const h = Number(m[1]);
      const min = Number(m[2]);
      if (h > 23 || min > 59) return;
      const value = h * 60 + min;
      addToken('time', start, end, { time: value, value: value });
    });

    eachMatch(RE_TIME_DOT, (m, start, end) => {
      const h = Number(m[1]);
      const min = Number(m[2]);
      if (h > 23 || min > 59) return;
      const value = h * 60 + min;
      addToken('time', start, end, { time: value, value: value });
    });

    eachMatch(RE_TIME_AT, (m, start, end) => {
      let h = Number(m[1]);
      if (h > 24) return;
      // "at 5" reads as 17:00 (afternoon/evening); "at 9" stays 09:00.
      if (h >= 1 && h <= 6) h += 12;
      const value = h * 60;
      addToken('time', start, end, { time: value, value: value });
    });

    const TIME_WORDS = {
      morning: 9 * 60, afternoon: 14 * 60, evening: 18 * 60, night: 20 * 60,
      noon: 12 * 60, midday: 12 * 60, midnight: 0
    };
    eachMatch(RE_TIME_WORD, (m, start, end) => {
      const value = TIME_WORDS[m[1].toLowerCase()];
      if (value == null) return;
      addToken('time', start, end, { time: value, value: value });
    });

    /* 8 — Durations ------------------------------------------------------ */
    eachMatch(RE_DUR_HM, (m, start, end) => {
      const total = Math.round(Number(m[1]) * 60 + Number(m[2]));
      if (!Number.isFinite(total) || total <= 0 || total > 24 * 60) return;
      addToken('duration', start, end, { duration: total, value: total });
    });

    eachMatch(RE_DURATION, (m, start, end) => {
      const amount = parseAmount(m[2]);
      if (!Number.isFinite(amount) || amount <= 0) return;
      const kind = unitKind(m[3]);
      const minutes = Math.round(amount * (kind === 'hour' ? 60 : 1));
      if (!minutes || minutes > 24 * 60) return;
      addToken('duration', start, end, { duration: minutes, value: minutes });
    });

    /* 9 — Aggregate ------------------------------------------------------ */
    // "Call Tom tomorrow": when a longer date is also present, the ambiguous
    // short aliases (tom / yes) are read as names, not dates.
    const dateLike = tokens.filter((t) => t.type === 'date' || t.type === 'relative');
    if (dateLike.length > 1) {
      const ambiguous = new Set(['date:tom', 'date:yes']);
      const kept = tokens.filter((t) => !(ambiguous.has(t.key) && dateLike.some((other) => other !== t)));
      tokens.length = 0;
      kept.forEach((t) => tokens.push(t));
    }
    tokens.sort((a, b) => a.start - b.start || a.end - b.end);

    let date = null;
    let start = null;
    let duration = null;
    let priority = null;
    let hasDate = false;
    let hasTime = false;
    let hasDuration = false;
    let hasPriority = false;
    let defaultTime = null;
    let explicitTime = false;

    for (const t of tokens) {
      if (t.type === 'priority') {
        priority = t.priority;
        hasPriority = true;
      } else if (t.type === 'duration') {
        duration = t.duration;
        hasDuration = true;
      } else if (t.type === 'date' || t.type === 'relative') {
        if (t.date) { date = t.date; hasDate = true; }
        if (t.defaultTime != null) defaultTime = t.defaultTime;
      }
    }
    for (const t of tokens) {
      if (t.type === 'time') {
        start = t.time;
        hasTime = true;
        explicitTime = true;
      } else if (t.type === 'relative' && t.time != null) {
        start = t.time;
        hasTime = true;
        explicitTime = true;
      }
    }
    if (!explicitTime && defaultTime != null) {
      start = defaultTime;
      hasTime = true;
    }

    /* 10 — Clean title --------------------------------------------------- */
    let cleaned = '';
    let cursor = 0;
    for (const t of tokens) {
      cleaned += raw.slice(cursor, t.start) + ' ';
      cursor = t.end;
    }
    cleaned += raw.slice(cursor);
    cleaned = cleaned
      .replace(/\s+/g, ' ')
      .replace(/\s+([,.;!?])/g, '$1')
      .replace(/([,;])(?:\s*[,;])+/g, '$1')
      .trim();
    cleaned = cleaned.replace(/^[,;:\-–—]+\s*/, '').replace(/\s*[,;:\-–—]+$/, '').trim();

    return {
      raw: raw,
      title: cleaned,
      date: hasDate ? date : null,
      hasDate: hasDate,
      start: hasTime ? start : null,
      hasTime: hasTime,
      duration: hasDuration ? duration : null,
      hasDuration: hasDuration,
      priority: hasPriority ? priority : null,
      hasPriority: hasPriority,
      tokens: tokens
    };
  }

  function normalizePriority(value) {
    if (value === null || value === undefined || value === '') return null;
    if (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 4) return value;
    const s = String(value).trim().toLowerCase();
    const pm = /^p[\s.-]?([1-4])$/.exec(s);
    if (pm) return Number(pm[1]);
    if (/^(critical|urgent|asap)$/.test(s)) return 1;
    if (/^(high|hight|important)$/.test(s)) return 2;
    if (/^(normal|medium|med)$/.test(s)) return 3;
    if (/^(low|lowest|someday)$/.test(s)) return 4;
    const n = Number(s);
    if (Number.isInteger(n) && n >= 1 && n <= 4) return n;
    return null;
  }

  function priorityInfo(value) {
    const n = normalizePriority(value);
    return n ? PRIORITIES[n] : null;
  }

  return {
    parseTaskInput: parseTaskInput,
    normalizePriority: normalizePriority,
    priorityInfo: priorityInfo,
    PRIORITIES: PRIORITIES
  };
});
