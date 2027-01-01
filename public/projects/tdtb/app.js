/* ==========================================================================
   TDTB — to do, time blocked
   A minimal, local-first to-do list + three equal time-blocking tracks.
   No dependencies.

   Data model
   ----------
   task = {
     id, title, done, createdAt, completedAt, order,
     date: 'YYYY-MM-DD' | null,     // timed lanes: today, tomorrow, today + 2
     place: 'inbox',                // undated tasks live only in Inbox
     start: minutes from midnight | null,
     duration: minutes | null,
     priority: 1 | 2 | 3 | 4 | null, // P1 Critical, P2 High, P3 Normal, P4 Low
     color: legacy grove-tree tint key (tasks are coloured by lane, not by this)
   }

   Lanes are derived, never stored:
   - date = today                  -> Daily
   - date = today + 1              -> Tomorrow
   - date >= today + 2             -> Day after tomorrow
   - no date                       -> Inbox   (left side only, no time)
   When a day ends, any timed block still not ticked off is swept back to Inbox
   (sweepPastTasks) instead of rolling into Daily again.
   Old backups that stored timed blocks as place 'special' with no date are
   migrated to date = today + 2 on load.
   ========================================================================== */

(() => {
  'use strict';

  /* ------------------------------------------------------------------------
     Constants
     ------------------------------------------------------------------------ */
  const START_MIN = 6 * 60;          // 06:00
  const END_MIN = 24 * 60;           // 24:00
  const SNAP = 15;                   // minutes
  const DEFAULT_DUR = 30;
  const MAX_DURATION = END_MIN - START_MIN;
  const STORAGE_KEY = 'tdtb.state.v2';
  const DEVICE_KEY = 'tdtb.device.v1';
  const APP_VERSION = 8;
  // Must match CACHE in sw.js. The build watchdog reloads an open window when sw.js moves on.
  const APP_BUILD = 'tdtb-v46';
  const DEVICE_ID = getDeviceId();
  const TREE_MIN_MINUTES = 25;
  const GROVE_LEVEL_SIZE = 5;
  const GROVE_BIOME_IDS = ['meadow', 'cherry', 'autumn', 'snow', 'desert', 'bamboo', 'lavender', 'mushroom'];
  // Rigid biome unlock ladder. A focus session is a completed timed block of 25+ minutes — the same
  // blocks that plant a tree. `state.garden.sessions` is the lifetime high-water count of finished
  // focus sessions. Each biome opens at its own fixed count, in GROVE_BIOME_IDS order, and the
  // numbers never repeat, so every milestone unlocks exactly one next biome and nothing can be
  // skipped: Meadow 0 (home, open from the start), Cherry Grove 1, Autumn Woods 3, Snowy Taiga 6,
  // Desert 10, Bamboo Forest 15, Lavender Fields 21, Mushroom Hollow 28.
  const GROVE_BIOME_UNLOCK = { meadow: 0, cherry: 1, autumn: 3, snow: 6, desert: 10, bamboo: 15, lavender: 21, mushroom: 28 };
  const GROVE_MAX_SESSIONS = GROVE_BIOME_IDS.reduce((max, id) => Math.max(max, GROVE_BIOME_UNLOCK[id] || 0), 0);
  const GROVE_SPECIES_KINDS = ['oak', 'pine', 'round', 'blossom'];
  const GROVE_TREE_KINDS = ['oak', 'pine', 'round', 'blossom', 'cherry', 'maple', 'snowpine', 'cactus', 'bamboo', 'lavender', 'mushroom'];
  const GROVE_KIND_NAMES = {
    oak: 'Oak', pine: 'Pine', round: 'Round tree', blossom: 'Blossom',
    cherry: 'Cherry blossom', maple: 'Maple', snowpine: 'Snow pine', cactus: 'Cactus',
    bamboo: 'Bamboo', lavender: 'Lavender tree', mushroom: 'Giant mushroom'
  };
  // One field per biome, so the garden holds one field for each of its distinct biomes (8).
  const GROVE_MAX_FIELDS = GROVE_BIOME_IDS.length;
  const CAT_NAME_DEFAULT = 'Chai';
  const CAT_PREFS_KEY = 'tdtb.cat.prefs.v1';
  // Appearance is device-local (not part of the synced state). Monochrome (dark) is the default.
  const THEME_KEY = 'tdtb.theme.v1';
  const THEME_COLORS = { dark: '#1d1e20', light: '#ffffff' };
  // To-do list organisation is also device-local: { group, whenTab, priorityTab }.
  const TODO_VIEW_KEY = 'tdtb.todo.view.v3';
  // Whether the timeboard is hidden on desktop (device-local): 'hidden' or 'shown'.
  const BOARD_KEY = 'tdtb.board.v1';
  // Whether the Focus + Chai side rail is hidden on desktop (device-local): 'hidden' or 'shown'.
  const RAIL_KEY = 'tdtb.rail.v1';
  // Active task-view lens in the left sidebar (device-local): inbox / today / upcoming / anytime / completed.
  const NAV_KEY = 'tdtb.nav.v1';
  const TASK_VIEWS = ['inbox', 'today', 'upcoming', 'anytime', 'completed'];
  const TASK_VIEW_COPY = {
    inbox: ['Inbox', 'No time blocked'],
    today: ['Today', 'Today’s blocks and due tasks'],
    upcoming: ['Upcoming', 'Later blocks and due dates'],
    anytime: ['Anytime', 'Everything still open'],
    completed: ['Completed', 'Finished tasks']
  };

  const DAYS_LONG = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const MONTHS_LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const TIMED_LANES = ['today', 'tomorrow', 'after'];
  // One colour per lane: three green shades (Chartreuse Moss family) and charcoal grey for Inbox.
  // Lane colours are CSS custom properties so they follow the active theme
  // (see --lane-* in styles.css: softer greens on the light sheet, lifted on graphite).
  const LANES = {
    today:    { label: 'Daily',              short: 'Daily',     color: 'var(--lane-today)',    deep: 'var(--lane-today-deep)' },
    tomorrow: { label: 'Tomorrow',           short: 'Tomorrow',  color: 'var(--lane-tomorrow)', deep: 'var(--lane-tomorrow-deep)' },
    after:    { label: 'Day after tomorrow', short: 'Day after', color: 'var(--lane-after)',    deep: 'var(--lane-after-deep)' },
    inbox:    { label: 'Inbox',              short: 'Inbox',     color: 'var(--lane-inbox)',    deep: 'var(--lane-inbox-deep)' }
  };

  // Grove tree tint keys (pixel art). Tasks no longer pick a colour; these legacy
  // keys stay so existing trees, imported backups and trees planted from tasks
  // that still carry a legacy colour keep their palette.
  const COLORS = {
    red:    { name: 'Rose',   hex: '#d96b8a', deep: '#a84262' },
    green:  { name: 'Sage',   hex: '#35a08a', deep: '#1c6f5e' },
    blue:   { name: 'Slate',  hex: '#5b97d8', deep: '#2c5f9e' },
    yellow: { name: 'Ochre',  hex: '#dba94a', deep: '#7d5712' },
    gray:   { name: 'Iris',   hex: '#8a7fe8', deep: '#4a3fb5' }
  };
  const LEGACY_COLORS = {
    moss: 'green', lime: 'green', green: 'green',
    sky: 'blue', cyan: 'blue', teal: 'blue', lilac: 'blue', purple: 'blue', blue: 'blue',
    peach: 'yellow', sand: 'yellow', amber: 'yellow', orange: 'yellow', yellow: 'yellow',
    rose: 'red', pink: 'red', red: 'red',
    gray: 'gray', grey: 'gray'
  };

  function normalizeColorKey(raw) {
    if (Object.prototype.hasOwnProperty.call(COLORS, raw)) return raw;
    return LEGACY_COLORS[raw] || 'gray';
  }
  const DURATIONS = [15, 25, 30, 45, 60, 75, 90, 105, 120, 150, 180, 210, 240, 300, 360, 420, 480];

  // Priority: P1 Critical → P4 Low. Unset tasks have priority null (styled like P4 when needed).
  const PRIORITIES = {
    1: { id: 1, key: 'p1', short: 'P1', label: 'Critical', color: '#DC2626', background: '#FEE2E2' },
    2: { id: 2, key: 'p2', short: 'P2', label: 'High', color: '#EA580C', background: '#FFEDD5' },
    3: { id: 3, key: 'p3', short: 'P3', label: 'Normal', color: '#2563EB', background: '#DBEAFE' },
    4: { id: 4, key: 'p4', short: 'P4', label: 'Low', color: '#6B7280', background: '#E5E7EB' }
  };

  function normalizePriority(value) {
    if (value === null || value === undefined || value === '') return null;
    if (window.TDTBNatural && typeof window.TDTBNatural.normalizePriority === 'function') {
      return window.TDTBNatural.normalizePriority(value);
    }
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= 4 ? n : null;
  }

  function priorityInfo(value) {
    const n = normalizePriority(value);
    return n ? PRIORITIES[n] : null;
  }

  function priorityRank(task) {
    return task && task.priority ? task.priority : 3;
  }

  function priorityBadgeHTML(priority, cls = 'meta-prio', compact = false) {
    const info = priorityInfo(priority);
    if (!info) return '';
    const text = compact ? info.short : `${info.short} ${info.label}`;
    return `<span class="${cls}" style="color:${info.color};background:${info.background}">${esc(text)}</span>`;
  }

  // To-do organisation: view modes (List first, the default) and the tabs inside When / Priority.
  const TODO_GROUP_MODES = ['list', 'when', 'priority'];
  // `tab` is the short label shown in the tab row; `label` is the full name
  // used for the tooltip and screen readers.
  const TODO_WHEN_DEFS = [
    { key: 'overdue', tab: 'Late', label: 'Overdue', dot: 'var(--notice)' },
    { key: 'today', tab: 'Today', label: 'Today', dot: LANES.today.color },
    { key: 'tomorrow', tab: 'Tom', label: 'Tomorrow', dot: LANES.tomorrow.color },
    { key: 'after', tab: 'After', label: 'Day after', dot: LANES.after.color },
    { key: 'week', tab: 'Week', label: 'This week', dot: 'var(--accent)' },
    { key: 'later', tab: 'Later', label: 'Later', dot: 'var(--ink-4)' },
    { key: 'unscheduled', tab: 'No date', label: 'No date', dot: LANES.inbox.color }
  ];
  const TODO_PRIORITY_DEFS = [
    { key: 'p1', tab: 'P1', label: 'P1 Critical', dot: PRIORITIES[1].color },
    { key: 'p2', tab: 'P2', label: 'P2 High', dot: PRIORITIES[2].color },
    { key: 'p3', tab: 'P3', label: 'P3 Normal', dot: PRIORITIES[3].color },
    { key: 'p4', tab: 'P4', label: 'P4 Low', dot: PRIORITIES[4].color },
    { key: 'none', tab: 'No priority', label: 'No priority', dot: 'var(--ink-4)' }
  ];
  const TODO_WHEN_EMPTY = {
    overdue: ['Nothing overdue.', 'Inbox tasks past their date will appear here.'],
    today: ['Nothing today.', 'Timed blocks and tasks due today will appear here.'],
    tomorrow: ['Nothing tomorrow.', 'Timed blocks and tasks due tomorrow will appear here.'],
    after: ['Nothing for the day after.', 'Timed blocks and tasks due the day after tomorrow will appear here.'],
    week: ['Nothing else this week.', 'Tasks due in the next seven days will appear here.'],
    later: ['Nothing further out.', 'Tasks more than a week away will appear here.'],
    unscheduled: ['No undated tasks.', 'Inbox tasks without a target date will appear here.']
  };

  /* ------------------------------------------------------------------------
     Small utilities
     ------------------------------------------------------------------------ */
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const snap = (v, step = SNAP) => Math.round(v / step) * step;
  const pad2 = (n) => String(n).padStart(2, '0');
  const $ = (sel, root = document) => root.querySelector(sel);

  function sanitizeDuration(value) {
    const n = Number(value);
    if (n === TREE_MIN_MINUTES) return TREE_MIN_MINUTES;
    if (!Number.isFinite(n) || n <= 0) return DEFAULT_DUR;
    return clamp(snap(n), SNAP, MAX_DURATION);
  }

  function maxStartFor(duration) {
    return Math.max(START_MIN, Math.floor((END_MIN - (duration || DEFAULT_DUR)) / SNAP) * SNAP);
  }

  function clampSnapStart(value, duration) {
    return clamp(snap(value), START_MIN, maxStartFor(duration));
  }

  function esc(value) {
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function uid() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
    return 't' + Date.now().toString(36) + Math.random().toString(36).slice(2, 9);
  }

  function getDeviceId() {
    try {
      let id = localStorage.getItem(DEVICE_KEY);
      if (!id) {
        id = uid();
        localStorage.setItem(DEVICE_KEY, id);
      }
      return id;
    } catch (err) {
      return 'device-' + Math.random().toString(36).slice(2, 10);
    }
  }

  function truncate(text, max = 36) {
    return text.length > max ? text.slice(0, max - 1).trimEnd() + '…' : text;
  }

  function reducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  }

  function icon(name, extraClass = '') {
    return `<svg class="icon ${extraClass}" aria-hidden="true"><use href="#i-${name}"></use></svg>`;
  }

  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(value);
    return String(value).replace(/["\\]/g, '\\$&');
  }

  /* ------------------------------------------------------------------------
     Dates & times (local time, no UTC surprises)
     ------------------------------------------------------------------------ */
  function dateKey(date) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
  }
  function todayKey() { return dateKey(new Date()); }

  function addDaysKey(key, n) {
    const [y, m, d] = key.split('-').map(Number);
    const dt = new Date(y, m - 1, d, 12);
    dt.setDate(dt.getDate() + n);
    return dateKey(dt);
  }

  function dateFromKey(key) {
    const [y, m, d] = key.split('-').map(Number);
    return new Date(y, m - 1, d, 12);
  }

  function fmtDateShort(key) {
    const d = dateFromKey(key);
    return `${DAYS_SHORT[d.getDay()]}, ${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
  }

  function nowMinutes() {
    const now = new Date();
    return now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
  }

  function fmtTime(minutes, format = ui.format) {
    const m = Math.round(minutes);
    if (m >= END_MIN) return format === '12' ? '12:00 AM' : '24:00';
    const mm = clamp(m, 0, END_MIN - 1);
    const h = Math.floor(mm / 60);
    const min = mm % 60;
    if (format === '12') {
      const h12 = h % 12 || 12;
      return `${h12}:${pad2(min)} ${h < 12 ? 'AM' : 'PM'}`;
    }
    return `${pad2(h)}:${pad2(min)}`;
  }

  function fmtTimeRange(start, duration) {
    return `${fmtTime(start)} – ${fmtTime(start + duration)}`;
  }

  function fmtAxis(hour) {
    if (ui.format === '12') {
      const h12 = hour % 12 || 12;
      return `${h12} ${hour < 12 ? 'AM' : 'PM'}`;
    }
    return `${pad2(hour)}:00`;
  }

  function fmtDur(minutes) {
    const m = Math.max(0, Math.round(minutes));
    if (m < 60) return `${m}m`;
    const h = Math.floor(m / 60);
    const r = m % 60;
    return r ? `${h}h ${r}m` : `${h}h`;
  }

  function minToTimeInput(min) {
    const m = clamp(Math.round(min), 0, END_MIN);
    return `${pad2(Math.floor(m / 60))}:${pad2(m % 60)}`;
  }

  // Text shown in the Starts field — follows the 24H / 12H setting.
  function formatTimeInput(min) {
    return ui.format === '12' ? fmtTime(min, '12') : minToTimeInput(min);
  }

  // Generous parser for typed times: 9, 09:30, 930, 1730, 9.30, 9:30 pm, 930a...
  function parseTimeTyped(raw) {
    let s = String(raw == null ? '' : raw).trim().toLowerCase().replace(/\./g, ':').replace(/\s+/g, '');
    if (!s) return null;

    let suffix = null;
    const suffixMatch = /(am|pm|a|p)$/.exec(s);
    if (suffixMatch) {
      suffix = suffixMatch[1].charAt(0) === 'a' ? 'am' : 'pm';
      s = s.slice(0, suffixMatch.index);
    }
    if (!s || !/^\d{1,4}(:\d{1,2})?$/.test(s)) return null;

    let h;
    let m;
    if (!s.includes(':')) {
      if (s.length <= 2) {
        h = Number(s);
        m = 0;
      } else if (s.length === 3) {
        h = Number(s.slice(0, 1));
        m = Number(s.slice(1));
      } else {
        h = Number(s.slice(0, 2));
        m = Number(s.slice(2));
      }
    } else {
      const [hs, ms] = s.split(':');
      if (!ms) return null;
      h = Number(hs);
      m = Number(ms.padEnd(2, '0'));
    }

    if (!Number.isFinite(h) || !Number.isFinite(m) || m < 0 || m > 59) return null;
    if (suffix) {
      if (h < 1 || h > 12) return null;
      h = (h % 12) + (suffix === 'pm' ? 12 : 0);
    }
    if (h < 0 || h > 24) return null;
    if (h === 24 && m > 0) return null;
    return h * 60 + m;
  }

  function fmtDueDate(key) {
    const today = todayKey();
    if (key === today) return 'Today';
    if (key === addDaysKey(today, 1)) return 'Tomorrow';
    if (key === addDaysKey(today, -1)) return 'Yesterday';
    const d = dateFromKey(key);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}${sameYear ? '' : ' ' + d.getFullYear()}`;
  }

  /* ------------------------------------------------------------------------
     Task helpers
     ------------------------------------------------------------------------ */
  function laneOf(task) {
    if (!task.date) return 'inbox';
    const today = todayKey();
    if (task.date <= today) return 'today';
    return task.date === addDaysKey(today, 1) ? 'tomorrow' : 'after';
  }

  function isTimedLane(lane) {
    return lane === 'today' || lane === 'tomorrow' || lane === 'after';
  }

  // The calendar date a timed lane stands for (day after tomorrow = today + 2).
  function laneDateKey(lane) {
    const today = todayKey();
    if (lane === 'tomorrow') return addDaysKey(today, 1);
    if (lane === 'after') return addDaysKey(today, 2);
    return today;
  }

  function getTask(id) {
    return state.tasks.find((t) => t.id === id) || null;
  }

  function nextOrder() {
    return state.tasks.reduce((max, t) => Math.max(max, Number(t.order) || 0), 0) + 1;
  }

  function cloneTasks() {
    return state.tasks.map((t) => ({ ...t }));
  }

  function cloneTrees() {
    return state.trees.map((t) => ({ ...t }));
  }

  function snapshotAll() {
    return { tasks: cloneTasks(), trees: cloneTrees() };
  }

  function groveLevelFor(count) {
    return 1 + Math.floor(count / GROVE_LEVEL_SIZE);
  }

  // A tree grows with the focus block it was earned from: 25-30 min is the smallest tree.
  function makeTree(task) {
    const minutes = clamp(Math.round(Number(task && task.duration) || DEFAULT_DUR), TREE_MIN_MINUTES, 24 * 60);
    const pick = state.trees.length % 4;
    const homeBiome = state.fields && state.fields[0] && GROVE_BIOMES[state.fields[0].biome] ? state.fields[0].biome : 'meadow';
    const kind = GROVE_BIOMES[homeBiome].trees[pick % GROVE_BIOMES[homeBiome].trees.length];
    return {
      id: uid(),
      taskId: task.id,
      plantedAt: Date.now(),
      color: normalizeColorKey(task.color),
      species: pick,
      kind,
      variant: pick,
      minutes,
      status: 'planted',
      field: null,
      tile: null
    };
  }

  // Garden fields (plots): the home field is always first (Meadow). Each biome can have at most one
  // field, so no two fields ever share a biome or its name; duplicate/biome-less entries are dropped.
  function normalizeFields(raw) {
    const fields = [{ id: 'home', biome: 'meadow' }];
    const seen = new Set(['home']);
    const usedBiomes = new Set(['meadow']);
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        if (fields.length >= GROVE_MAX_FIELDS) break;
        if (item.id === 'home') continue; // the home field is always rebuilt above
        if (!GROVE_BIOME_IDS.includes(item.biome) || usedBiomes.has(item.biome)) continue;
        let id = typeof item.id === 'string' && item.id ? item.id.slice(0, 48) : uid();
        if (seen.has(id)) id = uid();
        seen.add(id);
        usedBiomes.add(item.biome);
        fields.push({ id, biome: item.biome });
      }
    }
    return fields;
  }

  // Garden board: one row per synced device/pet, kept in the saved (and synced) state.
  function normalizeBoard(raw) {
    const rows = [];
    const seen = new Set();
    if (Array.isArray(raw)) {
      for (const item of raw) {
        if (!item || typeof item !== 'object') continue;
        const id = typeof item.id === 'string' && item.id ? item.id.slice(0, 64) : '';
        if (!id || seen.has(id)) continue;
        seen.add(id);
        rows.push({
          id,
          name: normalizeCatName(item.name),
          trees: clamp(Math.floor(Number(item.trees) || 0), 0, 1000000),
          minutes: clamp(Math.floor(Number(item.minutes) || 0), 0, 100000000),
          fields: clamp(Math.floor(Number(item.fields) || 1), 1, GROVE_MAX_FIELDS),
          updatedAt: Number.isFinite(Number(item.updatedAt)) ? Number(item.updatedAt) : 0
        });
      }
    }
    rows.sort((a, b) => b.trees - a.trees || b.minutes - a.minutes || b.fields - a.fields || a.name.localeCompare(b.name));
    return rows;
  }

  function ensureTreesForDone() {
    let changed = false;
    state.tasks.forEach((task) => {
      if (!task.done || !canPlantTree(task)) return;
      if (state.trees.some((tree) => tree.taskId === task.id)) return;
      state.trees.push(makeTree(task));
      changed = true;
    });
    return changed;
  }

  // End of day: a timed block that was never ticked off when its day ended does
  // not roll into Daily again — it drops back to Inbox as a plain, untimed task.
  function sweepPastTasks() {
    const today = todayKey();
    let moved = 0;
    state.tasks.forEach((task) => {
      if (task.done || !task.date || task.date >= today) return;
      task.date = null;
      task.place = 'inbox';
      task.start = null;
      task.duration = null;
      task.dueDate = null;
      moved += 1;
    });
    return moved;
  }

  function findNextFreeStart(lane, duration, earliest) {
    const dur = sanitizeDuration(duration || DEFAULT_DUR);
    const lastStart = maxStartFor(dur);
    const busy = state.tasks
      .filter((t) => !t.done && laneOf(t) === lane && t.start != null)
      .map((t) => [t.start, t.start + (t.duration || DEFAULT_DUR)]);
    const from = clamp(Math.ceil(earliest / SNAP) * SNAP, START_MIN, lastStart);
    for (let s = from; s <= lastStart; s += SNAP) {
      if (!busy.some(([bs, be]) => s < be && s + dur > bs)) return s;
    }
    return clamp(snap(earliest), START_MIN, lastStart);
  }

  function defaultStartFor(lane, duration) {
    const dur = sanitizeDuration(duration || DEFAULT_DUR);
    if (lane === 'today') {
      const earliest = Math.max(START_MIN, Math.ceil(nowMinutes() / SNAP) * SNAP);
      return findNextFreeStart('today', dur, earliest);
    }
    return findNextFreeStart(lane, dur, 9 * 60);
  }

  function normalizeTask(raw, index) {
    if (!raw || typeof raw !== 'object') return null;
    const title = String(raw.title == null ? '' : raw.title).replace(/\s+/g, ' ').trim().slice(0, 140);
    if (!title) return null;

    const color = normalizeColorKey(raw.color);
    const hasDate = typeof raw.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.date);
    const wantsAfter = !hasDate && (raw.place === 'special' || raw.place === 'after');
    const createdAt = Number.isFinite(Number(raw.createdAt)) ? Number(raw.createdAt) : Date.now() - (1000 - index);

    let date = null;
    let place = 'inbox';
    let start = null;
    let duration = null;
    let dueDate = null;

    // Daily, Tomorrow and Day after tomorrow are clocked blocks. Only Inbox is untimed.
    if (hasDate || wantsAfter) {
      const rawDur = Number(raw.duration);
      duration = sanitizeDuration(Number.isFinite(rawDur) && rawDur > 0 ? rawDur : DEFAULT_DUR);
      const rawStart = (raw.start === null || raw.start === undefined || raw.start === '') ? NaN : Number(raw.start);
      start = clamp(Number.isFinite(rawStart) ? snap(rawStart) : 9 * 60, START_MIN, maxStartFor(duration));
      // Legacy "Special" blocks (timed, no date) become Day-after-tomorrow blocks.
      date = hasDate ? raw.date : addDaysKey(todayKey(), 2);
      place = 'inbox';
    } else if (typeof raw.dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(raw.dueDate)) {
      // Optional target date for Inbox tasks (no time yet).
      dueDate = raw.dueDate;
    }

    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
      title,
      done: Boolean(raw.done),
      createdAt,
      completedAt: raw.done && Number.isFinite(Number(raw.completedAt)) ? Number(raw.completedAt) : (raw.done ? createdAt : null),
      place,
      date,
      start,
      duration,
      dueDate,
      priority: normalizePriority(raw.priority),
      color,
      order: Number.isFinite(Number(raw.order)) ? Number(raw.order) : index + 1
    };
  }

  // Garden progress: `sessions` is the lifetime count of finished focus sessions (25+ minute timed
  // blocks ticked off — one planted tree each). It is a high-water mark: it never decreases, so an
  // unlocked biome never re-locks when a task is un-ticked or a tree removed. Saves from before the
  // unlock ladder start at their tree count and at the highest threshold of any field they already
  // hold, so existing gardens keep every field and unlock nothing they had not earned.
  function normalizeGarden(raw, treeCount, fields) {
    const stored = raw && typeof raw === 'object' && Number.isFinite(Number(raw.sessions)) ? Math.floor(Number(raw.sessions)) : 0;
    let sessions = Math.max(0, stored, Number(treeCount) || 0);
    if (Array.isArray(fields)) {
      for (const field of fields) sessions = Math.max(sessions, GROVE_BIOME_UNLOCK[field && field.biome] || 0);
    }
    return { sessions: clamp(sessions, 0, GROVE_MAX_SESSIONS) };
  }

  // A tree is earned when a timed block of 25 minutes or more is completed.
  function canPlantTree(task) {
    return Boolean(task) &&
      task.start != null &&
      (task.duration || 0) >= TREE_MIN_MINUTES &&
      Boolean(task.date);
  }

  // A tree remembers what made it: kind/variant (species), minutes (size), status, and where it lives
  // (field id + [gx, gy] tile). Missing or legacy values are filled with quiet defaults.
  function normalizeTree(raw, index) {
    if (!raw || typeof raw !== 'object') return null;
    const species = [0, 1, 2, 3].includes(Number(raw.species)) ? Number(raw.species) : index % 4;
    const kind = typeof raw.kind === 'string' && GROVE_TREE_KINDS.includes(raw.kind) ? raw.kind : GROVE_SPECIES_KINDS[species];
    const rawMinutes = Number(raw.minutes);
    const minutes = Number.isFinite(rawMinutes) && rawMinutes > 0 ? clamp(Math.round(rawMinutes), TREE_MIN_MINUTES, 24 * 60) : 30;
    let tile = null;
    if (Array.isArray(raw.tile) && raw.tile.length === 2) {
      const gx = Number(raw.tile[0]);
      const gy = Number(raw.tile[1]);
      if (Number.isInteger(gx) && Number.isInteger(gy) && gx >= 0 && gx <= 20 && gy >= 0 && gy <= 20) tile = [gx, gy];
    }
    const field = tile && typeof raw.field === 'string' && raw.field ? raw.field.slice(0, 48) : null;
    if (!field) tile = null;
    return {
      id: typeof raw.id === 'string' && raw.id ? raw.id : uid(),
      taskId: typeof raw.taskId === 'string' ? raw.taskId : '',
      plantedAt: Number.isFinite(Number(raw.plantedAt)) ? Number(raw.plantedAt) : Date.now() - (1000 - index),
      color: normalizeColorKey(raw.color),
      species,
      kind,
      variant: [0, 1, 2, 3].includes(Number(raw.variant)) ? Number(raw.variant) : species,
      minutes,
      status: typeof raw.status === 'string' && raw.status ? raw.status.slice(0, 24) : 'planted',
      field,
      tile
    };
  }

  // The pet cat: name + bond XP + lifetime interaction counters. Never part of undo snapshots.
  function normalizeCatName(raw) {
    const name = typeof raw === 'string' ? raw.replace(/\s+/g, ' ').trim().slice(0, 16) : '';
    return name || CAT_NAME_DEFAULT;
  }

  function normalizeCat(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    const count = (v) => (Number.isFinite(Number(v)) ? clamp(Math.floor(Number(v)), 0, 999999) : 0);
    return {
      name: normalizeCatName(src.name),
      xp: count(src.xp),
      pets: count(src.pets),
      treats: count(src.treats),
      plays: count(src.plays),
      focus: count(src.focus)
    };
  }

  function normalizeState(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const rawTasks = Array.isArray(raw) ? raw : raw.tasks;
    if (!Array.isArray(rawTasks)) return null;

    const tasks = [];
    const seen = new Set();
    rawTasks.forEach((item, index) => {
      const task = normalizeTask(item, index);
      if (!task) return;
      if (seen.has(task.id)) task.id = uid();
      seen.add(task.id);
      tasks.push(task);
    });

    const hasStoredTrees = raw && !Array.isArray(raw) && Array.isArray(raw.trees);
    const trees = [];
    const seenTrees = new Set();
    if (hasStoredTrees) {
      raw.trees.forEach((item, index) => {
        const tree = normalizeTree(item, index);
        if (!tree) return;
        if (seenTrees.has(tree.id)) tree.id = uid();
        seenTrees.add(tree.id);
        trees.push(tree);
      });
    } else {
      // Older data without a grove: plant trees for qualifying completed blocks.
      tasks.forEach((task) => {
        if (!task.done || !canPlantTree(task)) return;
        if (trees.some((tree) => tree.taskId === task.id)) return;
        trees.push(normalizeTree({
          id: uid(),
          taskId: task.id,
          plantedAt: task.completedAt || Date.now(),
          color: normalizeColorKey(task.color),
          species: trees.length % 4,
          minutes: task.duration
        }, trees.length));
      });
    }

    const fields = normalizeFields(raw && !Array.isArray(raw) ? raw.fields : null);
    const fieldIds = new Set(fields.map((field) => field.id));
    // A saved spot only counts while its field still exists; placement is settled once the app is ready
    // (settleGrovePlacement also re-applies each field's biome species to the trees living there).
    trees.forEach((tree) => {
      if (!tree.tile || !tree.field || !fieldIds.has(tree.field)) { tree.field = null; tree.tile = null; }
    });
    const garden = normalizeGarden(raw && !Array.isArray(raw) ? raw.garden : null, trees.length, fields);
    const board = normalizeBoard(raw && !Array.isArray(raw) ? raw.board : null);
    const timeFormat = raw && raw.settings && raw.settings.timeFormat === '12' ? '12' : '24';
    const updatedAt = raw && !Array.isArray(raw) && Number.isFinite(Number(raw.updatedAt)) ? Number(raw.updatedAt) : 0;
    const writer = raw && !Array.isArray(raw) && typeof raw.writer === 'string' ? raw.writer : '';
    const cat = normalizeCat(raw && !Array.isArray(raw) ? raw.cat : null);
    return { version: APP_VERSION, updatedAt, writer, tasks, trees, fields, board, garden, cat, settings: { timeFormat } };
  }

  /* ------------------------------------------------------------------------
     Starter plan (first launch / "Restore starter plan")
     ------------------------------------------------------------------------ */
  function seedTasks() {
    const today = todayKey();
    const tomorrow = addDaysKey(today, 1);
    const after = addDaysKey(today, 2);
    const now = Date.now();
    const rows = [
      { title: 'Morning review & inbox triage', date: today, start: 8 * 60, duration: 30, color: 'blue', done: true, completedAt: now - 45 * 60 * 1000 },
      { title: 'Deep work — ship the launch draft', date: today, start: 9 * 60, duration: 90, color: 'green' },
      { title: 'Stand-up with the team', date: today, start: 11 * 60, duration: 30, color: 'blue' },
      { title: 'Design review — v2 dashboard', date: today, start: 13 * 60 + 30, duration: 90, color: 'yellow' },
      { title: 'Reply to pending emails', date: today, start: 16 * 60, duration: 45, color: 'gray' },
      { title: 'Plan the day & triage inbox', date: tomorrow, start: 9 * 60 + 30, duration: 45, color: 'blue' },
      { title: 'Client presentation prep', date: tomorrow, start: 11 * 60, duration: 90, color: 'red' },
      { title: 'Build sprint — core flow', date: tomorrow, start: 14 * 60, duration: 90, color: 'green' },
      { title: 'Renew domain & SSL certificates', date: after, start: 10 * 60, duration: 60, color: 'red' },
      { title: 'Book annual health checkup', date: after, start: 12 * 60 + 30, duration: 45, color: 'yellow' },
      { title: 'Research a backup laptop', date: after, start: 15 * 60 + 30, duration: 45, color: 'gray' },
      { title: 'Read "Make Time" notes', place: 'inbox', color: 'gray' },
      { title: 'Update portfolio case study', place: 'inbox', dueDate: addDaysKey(today, 4), color: 'gray' },
      { title: 'Buy a new desk lamp', place: 'inbox', dueDate: addDaysKey(today, 9), color: 'gray' }
    ];
    return rows.map((row, index) => normalizeTask({
      ...row,
      id: uid(),
      createdAt: now - (rows.length - index) * 60000,
      order: index + 1
    }, index));
  }

  /* ------------------------------------------------------------------------
     State & DOM refs
     ------------------------------------------------------------------------ */
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = normalizeState(JSON.parse(raw));
        if (parsed) {
          if (!parsed.updatedAt) parsed.updatedAt = Date.now();
          if (!parsed.writer) parsed.writer = DEVICE_ID;
          return parsed;
        }
      }
    } catch (err) {
      console.warn('TDTB: could not read local data', err);
    }
    return { version: APP_VERSION, updatedAt: Date.now(), writer: DEVICE_ID, tasks: seedTasks(), trees: [], fields: normalizeFields(null), board: normalizeBoard(null), garden: normalizeGarden(null, 0, null), cat: normalizeCat(null), settings: { timeFormat: '24' } };
  }

  let state = loadState();
  const ui = {
    format: state.settings.timeFormat === '12' ? '12' : '24',
    lastDayKey: todayKey(),
    boardLane: 'today',      // daily / tomorrow / after: the day shown on small single-lane screens
    boardHidden: readBoardHidden(), // desktop: timeboard hidden so the to-do list takes the workspace
    railHidden: readRailHidden(),   // desktop: Focus + Chai side rail hidden (device-local)
    railOpen: false,         // tablet drawer state for the side rail (781–1024 px)
    tasksOpen: false,        // to-do drawer (small screens only)
    taskView: readTaskView(), // left-nav lens: inbox / today / upcoming / anytime / completed
    theme: readStoredTheme(), // 'dark' (graphite, default) or 'light'
    todoView: readTodoView()  // to-do view mode and active tabs (device-local)
  };

  const mobileQuery = window.matchMedia ? window.matchMedia('(max-width: 780px)') : { matches: false };
  // Between phone and desktop the Focus + Chai rail turns into an overlay drawer.
  const railDrawerQuery = window.matchMedia ? window.matchMedia('(min-width: 781px) and (max-width: 1024px)') : { matches: false };
  function isMobileLayout() { return Boolean(mobileQuery.matches); }
  function isRailDrawerLayout() { return Boolean(railDrawerQuery.matches); }

  let HOUR_H = 64;
  let modalCtx = null;
  let activeDrag = null;
  let draftDrag = null;
  let nativeDragId = null;
  let suppressClickUntil = 0;
  let toastTimer = null;
  let deferredInstallPrompt = null;
  let saveFailedNotified = false;
  let resizeTimer = null;

  const sync = {
    supported: typeof window.showSaveFilePicker === 'function',
    handle: null,
    status: 'off',
    busy: false,
    writing: false,
    pendingWrite: false,
    writeTimer: null,
    pollTimer: null,
    retryTimer: null,
    lastPullAt: 0,
    lastSyncedAt: 0,
    lastError: '',
    readOnlyError: false
  };

  const grove = {
    rafId: 0,
    openAt: 0,
    celebrateId: null,
    lastPlantedAt: 0,
    world: null,
    assets: null,
    layerCanvas: null,
    moonCanvas: null,
    pulseTimer: null,
    // Fields, camera and pointer state for the multi-island canvas.
    worlds: [],
    worldKey: '',
    cameraX: 0,
    cameraTargetX: 0,
    fieldIndex: 0,
    drag: null,
    drop: null,
    selectedTreeId: null
  };

  const els = {};

  function cacheEls() {
    els.app = $('#app');
    els.liveClock = $('#liveClock');
    els.nowBtn = $('#nowBtn');
    els.boardToggle = $('#boardToggle');
    els.formatToggle = $('#formatToggle');
    els.themeToggle = $('#themeToggle');
    els.searchBtn = $('#searchBtn');
    els.helpBtn = $('#helpBtn');
    els.formatMenuLabel = $('#formatMenuLabel');
    els.formatMenuValue = $('#formatMenuValue');
    els.themeMenuLabel = $('#themeMenuLabel');
    els.themeMenuValue = $('#themeMenuValue');
    els.themeMenuIcon = $('#themeMenuIcon');
    els.quickAddBtn = $('#quickAddBtn');
    els.menuBtn = $('#menuBtn');
    els.menuPanel = $('#menuPanel');
    els.installItem = $('#installItem');
    els.syncItem = $('#syncItem');
    els.syncLabel = $('#syncLabel');
    els.syncSmall = $('#syncSmall');
    els.unsyncItem = $('#unsyncItem');
    els.menuNote = $('#menuNote');
    els.importFile = $('#importFile');

    els.tasksPanel = $('#tasksPanel');
    els.tasksClose = $('#tasksClose');
    els.tasksToggle = $('#tasksToggle');
    els.tasksToggleCount = $('#tasksToggleCount');
    els.tasksBackdrop = $('#tasksBackdrop');
    els.topbar = $('.topbar');
    els.tasksGroupSwitch = $('#tasksGroupSwitch');
    els.tasksBuckets = $('#tasksBuckets');
    els.tasksScroll = $('#tasksScroll');
    els.taskNav = $('#taskNav');
    els.tasksHeading = $('#tasksHeading');
    els.stage = $('#stage');
    els.railToggle = $('#railToggle');
    els.railBackdrop = $('#railBackdrop');
    els.railClose = $('#railClose');
    els.sideRail = $('#sideRail');
    els.focusCard = $('#focusCard');
    els.focusClock = $('#focusClock');
    els.focusState = $('#focusState');
    els.focusMinusBtn = $('#focusMinusBtn');
    els.focusPlusBtn = $('#focusPlusBtn');
    els.focusStartBtn = $('#focusStartBtn');
    els.focusEndBtn = $('#focusEndBtn');
    els.focusCopy = $('#focusCopy');
    els.focusProgress = $('#focusProgress');
    els.focusProgressTrack = $('#focusProgressTrack');

    els.subToday = $('#subToday');
    els.subTomorrow = $('#subTomorrow');
    els.subAfter = $('#subAfter');
    els.boardPanel = $('#boardPanel');
    els.laneSwitch = $('#laneSwitch');
    els.timeViewport = $('#timeViewport');
    els.timedArea = $('#timedArea');
    els.timedBg = $('#timedBg');
    els.timeAxis = $('#timeAxis');
    els.eventsToday = $('#eventsToday');
    els.eventsTomorrow = $('#eventsTomorrow');
    els.eventsAfter = $('#eventsAfter');
    els.nowLine = $('#nowLine');

    els.dragTip = $('#dragTip');
    els.dragTipText = $('#dragTipText');
    els.toastRegion = $('#toastRegion');

    els.taskDialog = $('#taskDialog');
    els.taskForm = $('#taskForm');
    els.modalTitle = $('#modalTitle');
    els.taskTitle = $('#taskTitle');
    els.titleError = $('#titleError');
    els.nlHint = $('#nlHint');
    els.nlPreview = $('#nlPreview');
    els.destGrid = $('#destGrid');
    els.prioRow = $('#prioRow');
    els.timedFields = $('#timedFields');
    els.taskStart = $('#taskStart');
    els.timeError = $('#timeError');
    els.taskDuration = $('#taskDuration');
    els.inboxFields = $('#inboxFields');
    els.calTitle = $('#calTitle');
    els.calGrid = $('#calGrid');
    els.calClear = $('#calClear');
    els.deleteTaskBtn = $('#deleteTaskBtn');
    els.completeTaskBtn = $('#completeTaskBtn');
    els.modalSubmit = $('#modalSubmit');

    els.groveBtn = $('#groveBtn');
    els.groveBtnCount = $('#groveBtnCount');
    els.groveDialog = $('#groveDialog');
    els.groveCard = $('#groveCard');
    els.groveTitleName = $('#groveTitleName');
    els.helpCatNames = document.querySelectorAll('.help-cat-name');
    els.groveCanvas = $('#groveCanvas');
    els.groveStage = $('#groveStage');
    els.groveTreesHud = $('#groveTreesHud');
    els.groveFocusHud = $('#groveFocusHud');
    els.grovePhase = $('#grovePhase');
    els.groveClock = $('#groveClock');
    els.groveBoardBtn = $('#groveBoardBtn');
    els.groveBelow = $('#groveBelow');
    els.groveLive = $('#groveLive');
    els.groveTreeTip = $('#groveTreeTip');
    els.groveTreeTipTitle = $('#groveTreeTipTitle');
    els.groveTreeTipText = $('#groveTreeTipText');
    els.groveFieldBar = $('.grove-fieldbar');
    els.groveFieldSelect = $('#groveFieldSelect');
    els.groveAddFieldBtn = $('#groveAddFieldBtn');
    els.fieldDialog = $('#fieldDialog');
    els.biomeList = $('#biomeList');
    els.fieldManage = $('#fieldManage');
    els.fieldCountNote = $('#fieldCountNote');
    els.boardDialog = $('#boardDialog');
    els.boardRows = $('#boardRows');
    els.boardNote = $('#boardNote');
    els.groveCallBtn = $('#groveCallBtn');
    els.groveCallLabel = $('#groveCallLabel');

    els.petPanel = $('#petPanel');
    els.catPanelClose = $('#catPanelClose');
    els.catPreview = $('#catPreview');
    els.catNameInput = $('#catNameInput');
    els.catRank = $('#catRank');
    els.catMood = $('#catMood');
    els.catXpText = $('#catXpText');
    els.catXpTrack = $('#catXpTrack');
    els.catXpFill = $('#catXpFill');
    els.catPetBtn = $('#catPetBtn');
    els.catPetCd = $('#catPetCd');
    els.catTreatBtn = $('#catTreatBtn');
    els.catTreatCd = $('#catTreatCd');
    els.catPlayBtn = $('#catPlayBtn');
    els.catPlayCd = $('#catPlayCd');
    els.catSoundToggle = $('#catSoundToggle');
    els.catSoundIcon = $('#catSoundIcon');
    els.catSoundState = $('#catSoundState');
    els.catRoamToggle = $('#catRoamToggle');
    els.catRoamState = $('#catRoamState');
    els.catPurrToggle = $('#catPurrToggle');
    els.catPurrState = $('#catPurrState');
    els.catActions = $('#catActions');
    els.catSession = $('#catSession');
    els.catFocusBtn = $('#catFocusBtn');
    els.catFocusLabel = $('#catFocusLabel');
    els.catFocusCd = $('#catFocusCd');
    els.catAwayBtn = $('#catAwayBtn');
    els.catAwayBox = $('#catAwayBox');
    els.catAwayTitle = $('#catAwayTitle');
    els.catAwayText = $('#catAwayText');
    els.catCallBtn = $('#catCallBtn');
    els.catToggles = $('#catToggles');
    els.catFx = $('#catFx');
    els.catPet = $('#catPet');
    els.catSprite = $('#catSprite');
    els.catSay = $('#catSay');
    els.catSayKicker = $('#catSayKicker');
    els.catSayText = $('#catSayText');
    els.catThought = $('#catThought');
    els.catFocusTime = $('#catFocusTime');
    els.catLive = $('#catLive');

    els.searchDialog = $('#searchDialog');
    els.searchInput = $('#searchInput');
    els.searchDate = $('#searchDate');
    els.searchClear = $('#searchClear');
    els.searchResults = $('#searchResults');
    els.searchStatus = $('#searchStatus');
    els.helpDialog = $('#helpDialog');
  }

  /* ------------------------------------------------------------------------
     Persistence
     ------------------------------------------------------------------------ */
  function buildStatePayload() {
    return {
      app: 'TDTB',
      version: APP_VERSION,
      exportedAt: new Date().toISOString(),
      updatedAt: state.updatedAt || Date.now(),
      writer: state.writer || DEVICE_ID,
      settings: { timeFormat: ui.format },
      tasks: state.tasks,
      trees: state.trees,
      fields: state.fields,
      board: state.board,
      garden: state.garden,
      cat: state.cat
    };
  }

  function saveState({ touch = true, skipSync = false } = {}) {
    if (touch) {
      // Keep every tree on a real plot and keep this device's board row current before writing.
      settleGrovePlacement();
      // Strictly monotonic so a local edit always wins over the remote revision it was based on.
      state.updatedAt = Math.max(Date.now(), (state.updatedAt || 0) + 1);
      state.writer = DEVICE_ID;
    }
    syncBoardEntry();
    state.settings.timeFormat = ui.format;
    let ok = true;
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({
        version: APP_VERSION,
        updatedAt: state.updatedAt,
        writer: state.writer,
        settings: state.settings,
        tasks: state.tasks,
        trees: state.trees,
        fields: state.fields,
        board: state.board,
        garden: state.garden,
        cat: state.cat
      }));
    } catch (err) {
      ok = false;
      console.warn('TDTB: could not save local data', err);
      if (!saveFailedNotified) {
        saveFailedNotified = true;
        showToast('Local saving is unavailable here — changes last until this tab closes.', { type: 'error', duration: 6000 });
      }
    }
    if (!skipSync) scheduleSyncWrite();
    return ok;
  }

  /* ------------------------------------------------------------------------
     JSON sync file (OneDrive folder, etc.) — File System Access API + IndexedDB
     ------------------------------------------------------------------------ */
  function idbOpenSync() {
    return new Promise((resolve, reject) => {
      if (!('indexedDB' in window)) { reject(new Error('IndexedDB unavailable')); return; }
      const req = indexedDB.open('tdtb-sync', 1);
      req.onupgradeneeded = () => {
        try { req.result.createObjectStore('kv'); } catch (err) { /* store exists */ }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB error'));
    });
  }

  async function idbGetSync(key) {
    const db = await idbOpenSync();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readonly');
      const req = tx.objectStore('kv').get(key);
      req.onsuccess = () => { db.close(); resolve(req.result); };
      req.onerror = () => { db.close(); reject(req.error); };
    });
  }

  async function idbSetSync(key, value) {
    const db = await idbOpenSync();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').put(value, key);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
      tx.onabort = () => { db.close(); reject(tx.error || new Error('IndexedDB transaction aborted')); };
    });
  }

  async function idbDelSync(key) {
    const db = await idbOpenSync();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('kv', 'readwrite');
      tx.objectStore('kv').delete(key);
      tx.oncomplete = () => { db.close(); resolve(); };
      tx.onerror = () => { db.close(); reject(tx.error); };
    });
  }

  async function syncPermission(handle, request = false) {
    if (!handle) return 'denied';
    try {
      if (typeof handle.queryPermission !== 'function') return 'granted';
      let result = await handle.queryPermission({ mode: 'readwrite' });
      if (result !== 'granted' && request && typeof handle.requestPermission === 'function') {
        result = await handle.requestPermission({ mode: 'readwrite' });
      }
      return result;
    } catch (err) {
      return 'denied';
    }
  }

  function syncName() {
    return (sync.handle && sync.handle.name) || 'sync file';
  }

  function updateSyncUI() {
    if (!els.syncItem) return;
    const st = sync.status;
    const active = st === 'connected' || st === 'saving';
    const warn = st === 'needs-permission' || st === 'error';
    els.menuBtn.classList.toggle('has-sync', active);
    els.menuBtn.classList.toggle('has-sync-warn', warn);
    els.unsyncItem.hidden = !(sync.handle && st !== 'off' && st !== 'unsupported');

    let label = 'Sync with OneDrive…';
    let small = '.json';
    let note = 'Saved on this device only.';
    let disabled = false;

    if (st === 'unsupported') {
      label = 'Sync needs Edge or Chrome';
      small = '';
      disabled = true;
    } else if (st === 'connecting') {
      label = 'Connecting sync file…';
      small = '';
    } else if (st === 'saving') {
      label = 'Sync file connected';
      small = 'saving…';
      note = `Saved locally + ${syncName()}`;
    } else if (st === 'connected') {
      label = 'Sync file connected';
      small = 'synced';
      note = `Saved locally + ${syncName()}`;
    } else if (st === 'needs-permission') {
      label = 'Reconnect sync file';
      small = 'paused';
      note = 'Sync paused — click to reconnect.';
    } else if (st === 'error') {
      label = 'Retry sync file';
      small = 'error';
      note = 'Sync error — click to retry.';
    }

    els.syncLabel.textContent = label;
    els.syncSmall.textContent = small;
    els.menuNote.textContent = note;
    els.syncItem.disabled = disabled;
  }

  function clearSyncTimers() {
    if (sync.writeTimer) { clearTimeout(sync.writeTimer); sync.writeTimer = null; }
    if (sync.retryTimer) { clearTimeout(sync.retryTimer); sync.retryTimer = null; }
    sync.pendingWrite = false;
  }

  function handleSyncFailure(err, { silent = false } = {}) {
    const name = (err && err.name) || '';
    const message = String((err && err.message) || err || '');
    sync.readOnlyError = false;
    if (name === 'NotAllowedError' || name === 'SecurityError') {
      sync.status = 'needs-permission';
      if (!silent) showToast('Sync paused — reconnect the sync file from the ⋯ menu.', { duration: 5200 });
    } else if (name === 'NotFoundError') {
      sync.status = 'needs-permission';
      if (!silent) showToast('Sync file was moved or removed — reconnect it from the ⋯ menu.', { duration: 5600 });
    } else {
      sync.status = 'error';
      if (!silent && sync.lastError !== message) {
        showToast('Sync couldn’t be written — it will retry.', { type: 'error', duration: 4200 });
      }
      sync.lastError = message;
    }
    updateSyncUI();
  }

  function scheduleSyncWrite(delay = 280) {
    if (!sync.handle) return;
    if (sync.status === 'error' && sync.readOnlyError) return;
    if (!(sync.status === 'connected' || sync.status === 'saving' || sync.status === 'error')) return;
    if (sync.writeTimer) clearTimeout(sync.writeTimer);
    if (sync.status !== 'saving') {
      sync.status = 'saving';
      updateSyncUI();
    }
    sync.writeTimer = setTimeout(() => {
      sync.writeTimer = null;
      writeSyncFile();
    }, delay);
  }

  async function writeSyncFile({ fromPull = false } = {}) {
    const handle = sync.handle;
    if (!handle) return false;
    if (sync.writing || (sync.busy && !fromPull)) {
      sync.pendingWrite = true;
      return false;
    }

    sync.writing = true;
    const json = JSON.stringify(buildStatePayload(), null, 2);
    if (sync.status !== 'saving') {
      sync.status = 'saving';
      updateSyncUI();
    }

    let ok = false;
    try {
      const perm = await syncPermission(handle, false);
      if (perm !== 'granted') {
        const denied = new Error('Write permission for the sync file is not granted.');
        denied.name = 'NotAllowedError';
        throw denied;
      }
      const writable = await handle.createWritable();
      await writable.write(json);
      await writable.close();
      sync.lastSyncedAt = Date.now();
      sync.lastError = '';
      sync.status = 'connected';
      ok = true;
    } catch (err) {
      handleSyncFailure(err, { silent: false });
    } finally {
      sync.writing = false;
      updateSyncUI();
      if (sync.pendingWrite) {
        sync.pendingWrite = false;
        if (sync.status === 'connected' || sync.status === 'saving') scheduleSyncWrite(100);
      }
    }
    return ok;
  }

  function adoptRemoteState(remote, { scroll = false } = {}) {
    clearSyncTimers();
    const updatedAt = remote.updatedAt || Date.now();
    const fields = normalizeFields(remote.fields);
    const trees = (remote.trees || []).map((t) => ({ ...t }));
    state = {
      version: APP_VERSION,
      updatedAt,
      writer: remote.writer || '',
      settings: { timeFormat: remote.settings.timeFormat === '12' ? '12' : '24' },
      tasks: remote.tasks.map((t) => ({ ...t })),
      trees,
      fields,
      board: normalizeBoard(remote.board),
      garden: normalizeGarden(remote.garden, trees.length, fields),
      cat: normalizeCat(remote.cat)
    };
    ui.format = state.settings.timeFormat;
    settleGrovePlacement();
    saveState({ touch: false, skipSync: true });
    renderAll();
    if (scroll) scrollBoardToInitial();
  }

  async function pullRemote({ manual = false, initial = false, allowWrite = true } = {}) {
    const handle = sync.handle;
    if (!handle) return false;
    if (sync.busy || sync.writing) {
      if (manual) showToast('Sync is busy — try again in a moment.');
      return false;
    }

    sync.busy = true;
    try {
      const perm = await syncPermission(handle, false);
      if (perm !== 'granted') {
        sync.status = 'needs-permission';
        updateSyncUI();
        if (manual) showToast('Reconnect the sync file to resume.');
        return false;
      }

      let text = '';
      try {
        const file = await handle.getFile();
        text = await file.text();
      } catch (err) {
        handleSyncFailure(err, { silent: !manual });
        return false;
      }

      if (!text.trim()) {
        if (allowWrite) await writeSyncFile({ fromPull: true });
        else scheduleSyncWrite(0);
        if (manual) showToast('Sync file is empty — saving this list now');
        return true;
      }

      let remote = null;
      try { remote = normalizeState(JSON.parse(text)); } catch (err) { remote = null; }
      if (!remote) {
        sync.status = 'error';
        sync.readOnlyError = true;
        sync.lastError = 'Remote file is not valid TDTB JSON';
        updateSyncUI();
        if (manual) showToast('Sync file isn’t valid TDTB JSON — nothing changed.', { type: 'error', duration: 5000 });
        return false;
      }

      sync.readOnlyError = false;
      const remoteUpdated = remote.updatedAt || 0;
      if (remoteUpdated > state.updatedAt) {
        adoptRemoteState(remote, { scroll: initial || manual });
        sync.status = 'connected';
        sync.lastError = '';
        sync.lastSyncedAt = Date.now();
        updateSyncUI();
        showToast('Synced from sync file');
        return true;
      }
      if (state.updatedAt > remoteUpdated || remote.tasks.length === 0) {
        sync.status = 'connected';
        if (allowWrite) await writeSyncFile({ fromPull: true });
        else scheduleSyncWrite(0);
        return true;
      }
      if (sync.status !== 'connected') {
        sync.status = 'connected';
        sync.lastError = '';
        updateSyncUI();
      }
      if (manual) showToast('Sync file is up to date');
      return true;
    } finally {
      sync.busy = false;
      if (sync.pendingWrite && !sync.writing && (sync.status === 'connected' || sync.status === 'saving')) {
        sync.pendingWrite = false;
        scheduleSyncWrite(80);
      }
    }
  }

  async function connectSyncHandle(handle, { fromPicker = false } = {}) {
    if (!handle) return false;
    const previousHandle = sync.handle;
    const previousStatus = sync.status;
    clearSyncTimers();
    sync.status = 'connecting';
    updateSyncUI();

    try {
      const perm = await syncPermission(handle, true);
      if (perm !== 'granted') {
        sync.handle = previousHandle;
        sync.status = previousHandle ? previousStatus : (sync.supported ? 'off' : 'unsupported');
        updateSyncUI();
        showToast('Read/write permission for the sync file was not granted.', { type: 'error', duration: 5000 });
        return false;
      }

      let text = '';
      let readOk = true;
      let readErrorName = '';
      try {
        const file = await handle.getFile();
        text = await file.text();
      } catch (err) {
        readOk = false;
        readErrorName = (err && err.name) || '';
      }

      let remote = null;
      if (text.trim()) {
        try { remote = normalizeState(JSON.parse(text)); } catch (err) { remote = null; }
      }

      if (text.trim() && !remote) {
        if (fromPicker) {
          sync.handle = previousHandle;
          sync.status = previousHandle ? previousStatus : (sync.supported ? 'off' : 'unsupported');
          updateSyncUI();
          showToast('That file isn’t a TDTB JSON sync file. Nothing changed.', { type: 'error', duration: 5200 });
          return false;
        }
        sync.handle = handle;
        sync.status = 'error';
        sync.readOnlyError = true;
        sync.lastError = 'Remote file is not valid TDTB JSON';
        updateSyncUI();
        showToast('The sync file isn’t valid TDTB JSON.', { type: 'error', duration: 5200 });
        return false;
      }

      if (!readOk && !text) {
        // A brand-new picker target may not exist on disk until the first write.
        const brandNew = fromPicker && readErrorName === 'NotFoundError';
        if (!brandNew) {
          sync.handle = previousHandle;
          sync.status = previousHandle ? previousStatus : (sync.supported ? 'off' : 'unsupported');
          updateSyncUI();
          showToast('Couldn’t read the sync file. Nothing changed.', { type: 'error', duration: 5000 });
          return false;
        }
      }

      let action = 'push';
      if (remote && remote.tasks.length > 0) {
        if (fromPicker) {
          const localCount = state.tasks.length;
          const remoteCount = remote.tasks.length;
          const loadRemote = window.confirm(
            `“${handle.name || 'Sync file'}” already has ${remoteCount} task${remoteCount === 1 ? '' : 's'}.\n\n` +
            `OK — load the sync file and replace this device’s list (${localCount} task${localCount === 1 ? '' : 's'}).\n` +
            `Cancel — keep this device’s list and overwrite the sync file.`
          );
          action = loadRemote ? 'pull' : 'push';
        } else {
          const remoteUpdated = remote.updatedAt || 0;
          if (remoteUpdated > state.updatedAt) action = 'pull';
          else if (state.updatedAt > remoteUpdated) action = 'push';
          else action = 'none';
        }
      } else if (remote && remote.tasks.length === 0 && !fromPicker) {
        const remoteUpdated = remote.updatedAt || 0;
        if (remoteUpdated > state.updatedAt) action = 'pull';
        else if (state.updatedAt > remoteUpdated) action = 'push';
        else action = 'none';
      }

      sync.handle = handle;
      sync.status = 'connected';
      sync.lastError = '';
      try { await idbSetSync('handle', handle); } catch (err) { /* still connected for this session */ }
      updateSyncUI();

      if (action === 'pull') {
        adoptRemoteState(remote, { scroll: true });
        sync.lastSyncedAt = Date.now();
        sync.status = 'connected';
        updateSyncUI();
        showToast(`Synced from “${syncName()}”`);
      } else if (action === 'push') {
        await writeSyncFile({ fromPull: true });
        showToast(`Syncing to “${syncName()}”`);
      } else {
        sync.lastSyncedAt = Date.now();
        updateSyncUI();
        showToast('Sync file connected');
      }
      return true;
    } catch (err) {
      sync.handle = previousHandle;
      sync.status = previousHandle ? previousStatus : (sync.supported ? 'off' : 'unsupported');
      updateSyncUI();
      showToast('Couldn’t connect the sync file.', { type: 'error', duration: 5000 });
      return false;
    }
  }

  async function connectSyncFile() {
    if (!sync.supported || typeof window.showSaveFilePicker !== 'function') {
      showToast('File sync needs Edge or Chrome on desktop.', { type: 'error', duration: 5000 });
      return;
    }
    let handle;
    try {
      handle = await window.showSaveFilePicker({
        id: 'tdtb-sync',
        suggestedName: 'TDTB-sync.json',
        types: [{ description: 'TDTB sync (JSON)', accept: { 'application/json': ['.json'] } }]
      });
    } catch (err) {
      if (err && (err.name === 'AbortError' || err.name === 'NotAllowedError')) return;
      showToast('Couldn’t open the file picker.', { type: 'error' });
      return;
    }
    await connectSyncHandle(handle, { fromPicker: true });
  }

  async function onSyncMenuClick() {
    if (sync.status === 'connecting') return;
    const hasHandle = Boolean(sync.handle);
    if (hasHandle && (sync.status === 'connected' || sync.status === 'saving' || sync.status === 'error')) {
      const perm = await syncPermission(sync.handle, true);
      if (perm !== 'granted') {
        sync.status = 'needs-permission';
        updateSyncUI();
        showToast('Sync permission was not granted.', { type: 'error' });
        return;
      }
      if (sync.status === 'error') {
        sync.status = 'connected';
        sync.lastError = '';
        sync.readOnlyError = false;
        updateSyncUI();
      }
      await pullRemote({ manual: true });
      return;
    }
    if (hasHandle && sync.status === 'needs-permission') {
      const perm = await syncPermission(sync.handle, true);
      if (perm !== 'granted') {
        updateSyncUI();
        showToast('Sync permission was not granted.', { type: 'error' });
        return;
      }
      sync.status = 'connected';
      sync.lastError = '';
      updateSyncUI();
      const ok = await pullRemote({ manual: true });
      if (ok) showToast('Sync resumed');
      return;
    }
    await connectSyncFile();
  }

  async function disconnectSync() {
    clearSyncTimers();
    const name = sync.handle && sync.handle.name;
    sync.handle = null;
    sync.status = sync.supported ? 'off' : 'unsupported';
    sync.lastError = '';
    sync.readOnlyError = false;
    try { await idbDelSync('handle'); } catch (err) { /* ignore */ }
    updateSyncUI();
    showToast(name ? `Disconnected “${name}” — local list kept` : 'Sync file disconnected');
  }

  async function pollSyncRemote() {
    if (!sync.handle) return;
    if (document.visibilityState === 'hidden') return;
    if (sync.status !== 'connected' && sync.status !== 'error') return;
    if (sync.busy || sync.writing) return;
    if (activeDrag || draftDrag || nativeDragId) return;
    const now = Date.now();
    if (now - sync.lastPullAt < 1200) return;
    sync.lastPullAt = now;
    await pullRemote({ manual: false, allowWrite: true });
  }

  async function initSync() {
    if (!sync.supported) {
      sync.status = 'unsupported';
      updateSyncUI();
      return;
    }
    sync.status = 'off';
    updateSyncUI();

    let handle = null;
    try { handle = await idbGetSync('handle'); } catch (err) { handle = null; }
    if (!handle) return;

    sync.handle = handle;
    const perm = await syncPermission(handle, false);
    if (perm === 'granted') {
      sync.status = 'connected';
      updateSyncUI();
      await pullRemote({ initial: true, allowWrite: true });
    } else {
      sync.status = 'needs-permission';
      updateSyncUI();
      showToast('Sync file paused — reconnect it from the ⋯ menu.', { duration: 5200 });
    }
  }

  /* ------------------------------------------------------------------------
     Geometry
     ------------------------------------------------------------------------ */
  function computeHourH() {
    return window.innerHeight < 740 ? 58 : 64;
  }
  function pxOf(minutes) {
    return (minutes * HOUR_H) / 60;
  }

  /* ------------------------------------------------------------------------
     Rendering — timeline skeleton
     ------------------------------------------------------------------------ */
  function buildTimedBackground() {
    const parts = [];
    parts.push(`<div class="off-hours" style="top:0;height:${pxOf(8 * 60 - START_MIN)}px"></div>`);
    parts.push(`<div class="work-band" style="top:${pxOf(8 * 60 - START_MIN)}px;height:${pxOf(12 * 60)}px"></div>`);
    parts.push(`<div class="off-hours" style="top:${pxOf(20 * 60 - START_MIN)}px;bottom:0"></div>`);
    for (let m = START_MIN; m <= END_MIN; m += 30) {
      parts.push(`<div class="grid-line${m % 60 === 0 ? '' : ' half'}" style="top:${pxOf(m - START_MIN)}px"></div>`);
    }
    return parts.join('');
  }

  function buildAxis() {
    const parts = [];
    for (let h = 6; h < 24; h++) {
      parts.push(`<span class="time-label${h === 6 ? ' first' : ''}" style="top:${pxOf((h - 6) * 60)}px">${fmtAxis(h)}</span>`);
    }
    return parts.join('');
  }

  function renderTimelineBase() {
    els.timedArea.style.setProperty('--total-h', `${pxOf(END_MIN - START_MIN)}px`);
    els.timedBg.innerHTML = buildTimedBackground();
    els.timeAxis.innerHTML = buildAxis();
  }

  /* ------------------------------------------------------------------------
     Rendering — timeboard
     ------------------------------------------------------------------------ */
  function layoutLaneEvents(tasks) {
    const map = new Map();
    let cluster = [];
    let colEnds = [];
    let clusterEnd = -1;

    const flush = () => {
      const cols = Math.max(1, colEnds.length);
      cluster.forEach(({ task, col }) => map.set(task.id, { col, cols }));
      cluster = [];
      colEnds = [];
      clusterEnd = -1;
    };

    for (const task of tasks) {
      const start = task.start;
      const end = task.start + (task.duration || DEFAULT_DUR);
      if (cluster.length && start >= clusterEnd) flush();
      let col = colEnds.findIndex((v) => v <= start);
      if (col === -1) {
        col = colEnds.length;
        colEnds.push(end);
      } else {
        colEnds[col] = end;
      }
      cluster.push({ task, col });
      clusterEnd = Math.max(clusterEnd, end);
    }
    if (cluster.length) flush();
    return map;
  }

  function eventHTML(task, layout, lane) {
    const color = LANES[lane];
    const l = layout || { col: 0, cols: 1 };
    const classes = ['event'];
    if (task.duration <= 15) classes.push('is-tiny');
    else if (task.duration <= 30) classes.push('is-compact');
    else if (task.duration <= 45) classes.push('is-short');
    // Today's blocks whose end time has passed fade a little so what is still ahead stands out.
    if (lane === 'today' && task.start + (task.duration || DEFAULT_DUR) <= nowMinutes()) classes.push('is-past');

    const widthPct = 100 / l.cols;
    const left = `calc(${(l.col * widthPct).toFixed(4)}% + 4px)`;
    const width = `calc(${widthPct.toFixed(4)}% - 8px)`;
    const range = fmtTimeRange(task.start, task.duration);
    const style = [
      `top:${pxOf(task.start - START_MIN)}px`,
      `height:${pxOf(task.duration)}px`,
      `left:${left}`,
      `width:${width}`,
      `--ev-color:${color.color}`,
      `--ev-deep:${color.deep}`
    ].join(';');
    const prio = priorityInfo(task.priority);
    const prioBadge = priorityBadgeHTML(task.priority, 'event-prio', true);
    const aria = `${task.title}${prio ? `, ${prio.short} ${prio.label}` : ''}. ${LANES[lane].label}, ${range}. Press Enter to edit.`;

    return `<div class="${classes.join(' ')}" role="button" tabindex="0" draggable="false" data-id="${task.id}" aria-label="${esc(aria)}" style="${style}">
      <div class="event-body"><span class="event-time">${esc(range)}${prioBadge ? ' ' + prioBadge : ''}</span><span class="event-title">${esc(task.title)}</span></div>
      <span class="event-resize" aria-hidden="true"></span>
    </div>`;
  }

  function eventLayer(lane) {
    if (lane === 'today') return els.eventsToday;
    if (lane === 'tomorrow') return els.eventsTomorrow;
    return els.eventsAfter;
  }

  function renderBoard() {
    const timed = { today: [], tomorrow: [], after: [] };
    for (const task of state.tasks) {
      if (task.done) continue;
      const lane = laneOf(task);
      if (isTimedLane(lane) && task.start != null) timed[lane].push(task);
    }

    for (const lane of TIMED_LANES) {
      timed[lane].sort((a, b) => a.start - b.start || (b.duration || 0) - (a.duration || 0) || a.order - b.order);
      const layout = layoutLaneEvents(timed[lane]);
      eventLayer(lane).innerHTML = timed[lane].map((task) => eventHTML(task, layout.get(task.id), lane)).join('');
    }

    syncPastEvents();
    renderNowLine();
  }

  // Keep the faded "time has passed" state on today's blocks current without
  // rebuilding the board (so a drag in progress is never interrupted).
  function syncPastEvents(now = new Date()) {
    if (!els.eventsToday) return;
    const min = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    els.eventsToday.querySelectorAll('.event').forEach((el) => {
      const task = getTask(el.dataset.id);
      if (!task) return;
      const end = (task.start || 0) + (task.duration || DEFAULT_DUR);
      el.classList.toggle('is-past', end <= min);
    });
  }

  function renderNowLine(now = new Date()) {
    const min = now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
    if (min < START_MIN || min >= END_MIN) {
      els.nowLine.hidden = true;
      return;
    }
    els.nowLine.hidden = false;
    els.nowLine.style.top = `${pxOf(min - START_MIN)}px`;
  }

  /* ------------------------------------------------------------------------
     Rendering — to-do list
     ------------------------------------------------------------------------ */
  function openCardHTML(task, doneView = false) {
    const lane = laneOf(task);
    const tone = LANES[lane];
    const checked = Boolean(task.done);
    let dot = 'is-inbox';
    let laneLabel = tone.short;
    let clock = '';

    if (isTimedLane(lane)) {
      dot = lane === 'today' ? 'is-today' : lane === 'tomorrow' ? 'is-tomorrow' : 'is-after';
      // Blocks dated past the day after tomorrow share the Day-after lane on the
      // board, but in the list they show their real date so "Later" makes sense.
      if (lane === 'after' && task.date && task.date > addDaysKey(todayKey(), 2)) laneLabel = fmtDueDate(task.date);
      clock = `<span class="meta-time">${esc(fmtTimeRange(task.start, task.duration || DEFAULT_DUR))}</span>`;
    } else if (task.dueDate) {
      const overdue = task.dueDate < todayKey();
      clock = `<span class="meta-time${overdue ? ' is-overdue' : ''}">${esc(fmtDueDate(task.dueDate))}</span>`;
    }
    let doneNote = '';
    if (doneView && task.completedAt) {
      doneNote = `<span class="meta-time meta-done">Done ${esc(fmtDueDate(dateKey(new Date(task.completedAt))))}</span>`;
    }

    const title = esc(task.title);
    const prioBadge = priorityBadgeHTML(task.priority, 'meta-prio');
    const toggleLabel = checked ? `Mark ${task.title} as not done` : `Mark ${task.title} as done`;
    return `<article class="task-card${checked ? ' is-done' : ''}" draggable="${checked ? 'false' : 'true'}" data-id="${task.id}" style="--card-color:${tone.color};--card-deep:${tone.deep}">
      <button class="checkbox" type="button" role="checkbox" aria-checked="${checked ? 'true' : 'false'}" draggable="false" data-action="toggle" aria-label="${esc(toggleLabel)}">${icon('check')}</button>
      <div class="task-main">
        <button class="task-title" type="button" draggable="false" data-action="edit">${title}</button>
        <div class="task-meta"><span class="meta-dot ${dot}"></span><span class="meta-lane">${laneLabel}</span>${clock}${doneNote}${prioBadge}</div>
      </div>
      <div class="task-actions">
        <button class="task-action" type="button" draggable="false" data-action="delete" aria-label="${esc(`Delete ${task.title}`)}">${icon('trash')}</button>
      </div>
    </article>`;
  }

  function emptyOpenHTML() {
    return `<div class="empty">
      <span class="empty-icon">${icon('check')}</span>
      <p class="empty-title">Nothing on your list.</p>
      <p class="empty-text">Use <b>Add task</b> in the top bar, or press <b>Q</b>.</p>
    </div>`;
  }

  function emptyViewHTML(viewKey) {
    const copy = {
      inbox: ['i-inbox', 'Inbox is clear.', 'Use <b>Add task</b> in the top bar, or press <b>Q</b>. New tasks land here until you block time for them.'],
      today: ['i-sun', 'Today is clear.', 'Timed blocks and tasks due today show up here.'],
      upcoming: ['i-calendar', 'Nothing coming up.', 'Later blocks and due dates show up here.'],
      anytime: ['i-list', 'Nothing on your list.', 'Use <b>Add task</b> in the top bar, or press <b>Q</b>.'],
      completed: ['i-check', 'Nothing completed yet.', 'Finished tasks collect here. Tick a task off and it moves in.']
    }[viewKey] || ['i-list', 'Nothing here.', 'Tasks that belong in this view will show up here.'];
    return `<div class="empty">
      <span class="empty-icon">${icon(copy[0])}</span>
      <p class="empty-title">${copy[1]}</p>
      <p class="empty-text">${copy[2]}</p>
    </div>`;
  }

  /* ------------------------------------------------------------------------
     Left-nav task views (device-local lens over the same tasks)
     ------------------------------------------------------------------------ */
  // Inbox: open tasks with no time blocked. Today: timed blocks dated today and
  // tasks due today or earlier. Upcoming: later timed blocks and due dates.
  // Anytime: every open task. Completed: finished tasks, newest first.
  function taskMatchesView(task, view = ui.taskView) {
    if (view === 'completed') return Boolean(task.done);
    if (task.done) return false;
    if (view === 'anytime') return true;
    const lane = laneOf(task);
    if (view === 'inbox') return lane === 'inbox';
    const today = todayKey();
    if (view === 'today') {
      if (lane === 'today') return true;
      return !task.date && Boolean(task.dueDate) && task.dueDate <= today;
    }
    if (view === 'upcoming') {
      if (lane === 'tomorrow' || lane === 'after') return true;
      return !task.date && Boolean(task.dueDate) && task.dueDate > today;
    }
    return false;
  }

  function taskViewTasks(view = ui.taskView) {
    return state.tasks.filter((task) => taskMatchesView(task, view));
  }

  function viewForTask(task) {
    if (!task || task.done) return 'completed';
    const lane = laneOf(task);
    if (lane === 'today') return 'today';
    if (lane === 'tomorrow' || lane === 'after') return 'upcoming';
    if (task.dueDate) return task.dueDate <= todayKey() ? 'today' : 'upcoming';
    return 'inbox';
  }

  function syncTaskNavUI() {
    const viewKey = normalizeTaskView(ui.taskView);
    const counts = { inbox: 0, today: 0, upcoming: 0, anytime: 0, completed: 0 };
    state.tasks.forEach((task) => {
      TASK_VIEWS.forEach((view) => { if (taskMatchesView(task, view)) counts[view] += 1; });
    });
    if (els.taskNav) {
      els.taskNav.querySelectorAll('[data-task-view]').forEach((btn) => {
        const key = btn.dataset.taskView;
        btn.setAttribute('aria-pressed', String(key === viewKey));
        const countEl = btn.querySelector('[data-nav-count]');
        if (countEl) countEl.textContent = counts[key] > 99 ? '99+' : String(counts[key] || 0);
      });
    }
    const copy = TASK_VIEW_COPY[viewKey] || TASK_VIEW_COPY.inbox;
    if (els.tasksHeading) els.tasksHeading.textContent = copy[0];
    if (els.tasksPanel) {
      els.tasksPanel.dataset.view = viewKey;
      els.tasksPanel.classList.toggle('is-completed-view', viewKey === 'completed');
    }
  }

  function setTaskView(view) {
    const next = normalizeTaskView(view);
    if (ui.taskView === next) return;
    ui.taskView = next;
    saveTaskView();
    renderTasks();
    if (els.tasksScroll) els.tasksScroll.scrollTop = 0;
  }

  /* ------------------------------------------------------------------------
     To-do list organisation — List, and When / Priority tabs
     ------------------------------------------------------------------------ */
  function normalizeTodoGroup(value) {
    return TODO_GROUP_MODES.includes(value) ? value : 'list';
  }

  function todoDefsFor(mode) {
    if (mode === 'when') return TODO_WHEN_DEFS;
    if (mode === 'priority') return TODO_PRIORITY_DEFS;
    return [];
  }

  function normalizeTodoBucket(mode, value) {
    const defs = todoDefsFor(mode);
    const key = value == null ? '' : String(value);
    if (defs.some((def) => def.key === key)) return key;
    return mode === 'priority' ? 'p1' : 'today';
  }

  function readTodoView() {
    const view = { group: 'list', whenTab: 'today', priorityTab: 'p1' };
    try {
      const raw = JSON.parse(localStorage.getItem(TODO_VIEW_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        view.group = normalizeTodoGroup(raw.group);
        view.whenTab = normalizeTodoBucket('when', raw.whenTab);
        view.priorityTab = normalizeTodoBucket('priority', raw.priorityTab);
      }
    } catch (err) { /* defaults */ }
    return view;
  }

  function saveTodoView() {
    try { localStorage.setItem(TODO_VIEW_KEY, JSON.stringify(ui.todoView)); } catch (err) { /* view still applies for this tab */ }
  }

  function normalizeTaskView(value) {
    return TASK_VIEWS.includes(value) ? value : 'inbox';
  }

  function readTaskView() {
    try { return normalizeTaskView(localStorage.getItem(NAV_KEY)); }
    catch (err) { return 'inbox'; }
  }

  function saveTaskView() {
    try { localStorage.setItem(NAV_KEY, ui.taskView); } catch (err) { /* view still applies for this tab */ }
  }

  function readRailHidden() {
    try { return localStorage.getItem(RAIL_KEY) === 'hidden'; }
    catch (err) { return false; }
  }

  function todoPriorityKey(task) {
    const n = normalizePriority(task && task.priority);
    return n ? `p${n}` : 'none';
  }

  // When tabs: Overdue, Today, Tomorrow, Day after, This week (next 7 days),
  // Later (beyond a week) and No date.
  function todoWhenKey(task) {
    const today = todayKey();
    const tomorrow = addDaysKey(today, 1);
    const after = addDaysKey(today, 2);
    const weekEnd = addDaysKey(today, 7);
    if (task.date) {
      if (task.date <= today) return 'today';
      if (task.date === tomorrow) return 'tomorrow';
      if (task.date === after) return 'after';
      if (task.date <= weekEnd) return 'week';
      return 'later';
    }
    if (task.dueDate) {
      if (task.dueDate < today) return 'overdue';
      if (task.dueDate === today) return 'today';
      if (task.dueDate === tomorrow) return 'tomorrow';
      if (task.dueDate === after) return 'after';
      if (task.dueDate <= weekEnd) return 'week';
      return 'later';
    }
    return 'unscheduled';
  }

  function todoBucketKey(task, mode) {
    return mode === 'priority' ? todoPriorityKey(task) : todoWhenKey(task);
  }

  function todoActiveBucket(mode = ui.todoView.group) {
    return mode === 'priority' ? ui.todoView.priorityTab : ui.todoView.whenTab;
  }

  function setTodoActiveBucket(mode, key) {
    if (mode === 'priority') ui.todoView.priorityTab = normalizeTodoBucket('priority', key);
    else if (mode === 'when') ui.todoView.whenTab = normalizeTodoBucket('when', key);
  }

  // When entering When/Priority, open the first tab that actually has tasks if
  // the remembered one is empty (When hides empty tabs; Priority can still be
  // parked on an empty one by clicking it).
  function ensureTodoBucketForMode(mode) {
    if (mode !== 'when' && mode !== 'priority') return false;
    const defs = todoDefsFor(mode);
    const current = todoActiveBucket(mode);
    const counts = {};
    state.tasks.forEach((task) => {
      if (task.done) return;
      const key = todoBucketKey(task, mode);
      counts[key] = (counts[key] || 0) + 1;
    });
    if (counts[current]) return false;
    const first = defs.find((def) => counts[def.key] > 0);
    if (!first) return false;
    setTodoActiveBucket(mode, first.key);
    return true;
  }

  function todoWhenRank(task) {
    const index = TODO_WHEN_DEFS.findIndex((def) => def.key === todoWhenKey(task));
    return index < 0 ? TODO_WHEN_DEFS.length : index;
  }

  // Flat List mode: priority first (unset reads as Normal), then entry order.
  function compareTodoList(a, b) {
    return priorityRank(a) - priorityRank(b) || a.order - b.order || a.createdAt - b.createdAt;
  }

  // Inside a When group: timed blocks by start, then undated/Inbox tasks by due date and priority.
  function compareTodoWithinWhen(a, b) {
    const aTimed = Boolean(a.date) && a.start != null;
    const bTimed = Boolean(b.date) && b.start != null;
    if (aTimed && bTimed) {
      return String(a.date).localeCompare(String(b.date)) || a.start - b.start ||
        priorityRank(a) - priorityRank(b) || a.order - b.order || a.createdAt - b.createdAt;
    }
    if (aTimed !== bTimed) return aTimed ? -1 : 1;
    return String(a.dueDate || '9999-12-31').localeCompare(String(b.dueDate || '9999-12-31')) ||
      priorityRank(a) - priorityRank(b) || a.order - b.order || a.createdAt - b.createdAt;
  }

  // Inside a Priority group: the same When order (Overdue → Today → … → No date), then time/priority.
  function compareTodoWithinPriority(a, b) {
    const when = todoWhenRank(a) - todoWhenRank(b);
    if (when) return when;
    const aTimed = Boolean(a.date) && a.start != null;
    const bTimed = Boolean(b.date) && b.start != null;
    if (aTimed && bTimed) {
      return String(a.date).localeCompare(String(b.date)) || a.start - b.start ||
        a.order - b.order || a.createdAt - b.createdAt;
    }
    if (aTimed !== bTimed) return aTimed ? -1 : 1;
    return String(a.dueDate || '9999-12-31').localeCompare(String(b.dueDate || '9999-12-31')) ||
      a.order - b.order || a.createdAt - b.createdAt;
  }

  function todoBucketsHTML(open) {
    const mode = ui.todoView.group;
    let defs = todoDefsFor(mode);
    if (!defs.length) return '';
    // In When, empty buckets are left out so only useful tabs remain and the
    // short labels always fit on one line. Priority keeps all five tabs.
    if (mode === 'when') {
      const present = new Set(open.map((task) => todoWhenKey(task)));
      defs = defs.filter((def) => present.has(def.key));
    }
    const active = todoActiveBucket(mode);
    return defs.map((def) => {
      const selected = def.key === active;
      const text = def.tab || def.label;
      return `<button class="bucket-tab" type="button" data-todo-bucket="${esc(def.key)}" aria-pressed="${selected}" aria-label="${esc(def.label)}" title="${esc(def.label)}"><span class="bucket-dot" style="background:${def.dot}" aria-hidden="true"></span><span>${esc(text)}</span></button>`;
    }).join('');
  }

  function emptyBucketHTML(mode, def) {
    let title = 'No tasks here.';
    let text = 'Tasks that belong here will show up in this tab.';
    if (mode === 'priority') {
      if (def.key === 'none') {
        title = 'No unprioritised tasks.';
        text = 'Tasks without a priority will appear here.';
      } else {
        title = `Nothing marked ${def.label}.`;
        text = `Tasks marked ${def.label} will appear here.`;
      }
    } else {
      const copy = TODO_WHEN_EMPTY[def.key];
      if (copy) { title = copy[0]; text = copy[1]; }
    }
    return `<div class="empty task-empty-bucket">
      <span class="empty-icon">${icon('list')}</span>
      <p class="empty-title">${esc(title)}</p>
      <p class="empty-text">${esc(text)}</p>
    </div>`;
  }

  function renderTodoBuckets(open) {
    if (!els.tasksBuckets) return;
    const mode = ui.todoView.group;
    const grouped = mode === 'when' || mode === 'priority';
    const html = grouped ? todoBucketsHTML(open) : '';
    els.tasksBuckets.hidden = !grouped || !html;
    els.tasksBuckets.setAttribute('aria-label', grouped ? `${mode === 'priority' ? 'Priority' : 'When'} tabs` : 'Tabs');
    els.tasksBuckets.innerHTML = html;
  }

  function syncTodoToolsUI() {
    if (els.tasksGroupSwitch) {
      els.tasksGroupSwitch.querySelectorAll('[data-todo-group]').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(btn.dataset.todoGroup === ui.todoView.group));
      });
    }
  }

  function setTodoGroup(mode) {
    const next = normalizeTodoGroup(mode);
    if (ui.todoView.group === next) return;
    ui.todoView.group = next;
    ensureTodoBucketForMode(next);
    saveTodoView();
    renderTasks();
    els.tasksScroll.scrollTop = 0;
  }

  function setTodoBucket(key) {
    const mode = ui.todoView.group;
    if (mode !== 'when' && mode !== 'priority') return;
    const next = normalizeTodoBucket(mode, key);
    if (todoActiveBucket(mode) === next) return;
    const hadFocus = Boolean(document.activeElement && document.activeElement.matches && document.activeElement.matches('[data-todo-bucket]'));
    setTodoActiveBucket(mode, next);
    saveTodoView();
    renderTasks();
    els.tasksScroll.scrollTop = 0;
    // The tabs are re-rendered, so keep keyboard focus on the chosen tab.
    if (hadFocus && els.tasksBuckets) {
      const btn = els.tasksBuckets.querySelector(`[data-todo-bucket="${cssEscape(next)}"]`);
      if (btn) btn.focus({ preventScroll: true });
    }
  }

  // Small screens show one daylane at a time; the day switcher on the board picks it.
  function syncBoardLaneUI() {
    if (!els.boardPanel || !els.laneSwitch) return;
    const lane = (ui.boardLane === 'tomorrow' || ui.boardLane === 'after') ? ui.boardLane : 'today';
    ui.boardLane = lane;
    els.boardPanel.dataset.laneView = lane;
    els.laneSwitch.querySelectorAll('[data-lane-tab]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.laneTab === lane));
    });
  }

  function setBoardLane(lane) {
    if (lane !== 'today' && lane !== 'tomorrow' && lane !== 'after') return;
    if (ui.boardLane === lane) return;
    ui.boardLane = lane;
    syncBoardLaneUI();
  }

  // Keep the covered top bar and board out of the tab order while a drawer is open.
  function syncDrawerInert() {
    const tasksDrawer = Boolean(ui.tasksOpen) && isMobileLayout();
    const railDrawer = Boolean(ui.railOpen) && isRailDrawerLayout();
    const covered = tasksDrawer || railDrawer;
    if (els.topbar) els.topbar.inert = covered;
    if (els.boardPanel) els.boardPanel.inert = covered;
  }

  // Small screens collapse the to-do list to an icon-only toggle that opens a drawer over the board.
  function syncTasksToggleUI() {
    if (!els.tasksToggle) return;
    const openCount = state.tasks.filter((task) => !task.done).length;
    const open = Boolean(ui.tasksOpen) && isMobileLayout();
    els.app.classList.toggle('tasks-open', open);
    els.tasksToggle.setAttribute('aria-expanded', String(open));
    els.tasksToggle.setAttribute('aria-label', `Open to-do list — ${openCount} open task${openCount === 1 ? '' : 's'}`);
    if (els.tasksToggleCount) {
      els.tasksToggleCount.textContent = openCount > 99 ? '99+' : String(openCount);
      els.tasksToggleCount.hidden = openCount === 0;
    }
    syncDrawerInert();
  }

  function setTasksOpen(open, options = {}) {
    const next = Boolean(open) && isMobileLayout();
    const was = Boolean(ui.tasksOpen);
    ui.tasksOpen = next;
    if (next && ui.railOpen) {
      ui.railOpen = false;
      applyRailVisibility();
    }
    syncTasksToggleUI();
    if (next && !was) {
      if (els.tasksClose) els.tasksClose.focus({ preventScroll: true });
    } else if (!next && was) {
      if (options.restoreFocus !== false && els.tasksToggle && isMobileLayout()) {
        els.tasksToggle.focus({ preventScroll: true });
      }
    }
  }

  // Focus + Chai side rail: inline on desktop, a drawer between 781–1024 px,
  // and stacked under the board on phones (where it is always available).
  function applyRailVisibility(persist = false) {
    const drawer = isRailDrawerLayout();
    const inlineHidden = Boolean(ui.railHidden) && !isMobileLayout() && !drawer;
    const drawerOpen = Boolean(ui.railOpen) && drawer;
    if (els.app) {
      els.app.classList.toggle('rail-hidden', inlineHidden);
      els.app.classList.toggle('rail-open', drawerOpen);
    }
    if (els.railToggle) {
      const expanded = drawer ? drawerOpen : !inlineHidden;
      const label = drawer
        ? (drawerOpen ? 'Close focus and Chai panel' : 'Open focus and Chai panel')
        : (inlineHidden ? 'Show focus and Chai panel' : 'Hide focus and Chai panel');
      els.railToggle.setAttribute('aria-expanded', String(expanded));
      els.railToggle.setAttribute('aria-label', label);
      els.railToggle.setAttribute('title', label);
    }
    syncDrawerInert();
    if (persist) {
      try { localStorage.setItem(RAIL_KEY, ui.railHidden ? 'hidden' : 'shown'); }
      catch (err) { /* visibility still applies for this tab */ }
    }
  }

  function setRailOpen(open, options = {}) {
    const next = Boolean(open) && isRailDrawerLayout();
    const was = Boolean(ui.railOpen);
    ui.railOpen = next;
    if (next && ui.tasksOpen) {
      ui.tasksOpen = false;
      syncTasksToggleUI();
    }
    applyRailVisibility();
    if (next && !was) {
      if (els.railClose) els.railClose.focus({ preventScroll: true });
    } else if (!next && was) {
      if (options.restoreFocus !== false && els.railToggle && isRailDrawerLayout()) {
        els.railToggle.focus({ preventScroll: true });
      }
    }
  }

  function toggleRail() {
    if (isMobileLayout()) return; // phones show the rail inline below the board
    if (isRailDrawerLayout()) setRailOpen(!ui.railOpen);
    else {
      ui.railHidden = !ui.railHidden;
      applyRailVisibility(true);
    }
  }

  // Only the things still to do: completing a task removes it from the list (the
  // toast's Undo brings it straight back); finished tasks stay in the saved data
  // so the grove still counts them. The list opens flat (List, sorted by
  // priority), and can switch to When or Priority tabs that each show one bucket.
  function renderTasks() {
    const viewKey = normalizeTaskView(ui.taskView);
    ui.taskView = viewKey;
    const inView = taskViewTasks(viewKey);
    let html = '';

    if (viewKey === 'completed') {
      const done = inView.slice().sort((a, b) => (b.completedAt || 0) - (a.completedAt || 0) || b.order - a.order);
      html = done.length ? done.map((task) => openCardHTML(task, true)).join('') : emptyViewHTML('completed');
    } else if (!inView.length) {
      html = emptyViewHTML(viewKey);
    } else {
      // Each nav view is its own window; inside it tasks stay in one flat list
      // (priority first, then entry order). The old List/When/Priority switch is gone.
      html = inView.slice().sort(compareTodoList).map((task) => openCardHTML(task)).join('');
    }

    els.tasksScroll.innerHTML = html;
    els.tasksScroll.dataset.todoView = viewKey;
    syncTaskNavUI();
    syncTasksToggleUI();
  }

  function updateLaneSubs() {
    const today = todayKey();
    els.subToday.textContent = `Today · ${fmtDateShort(today)}`;
    els.subTomorrow.textContent = fmtDateShort(addDaysKey(today, 1));
    els.subAfter.textContent = fmtDateShort(addDaysKey(today, 2));
  }

  function updateClock(now = new Date()) {
    els.liveClock.textContent = fmtTime(now.getHours() * 60 + now.getMinutes(), ui.format);
  }

  function syncFormatControls() {
    const is24 = ui.format === '24';
    const other = is24 ? '12-hour' : '24-hour';
    if (els.formatMenuLabel) els.formatMenuLabel.textContent = `Switch to ${other} time`;
    if (els.formatMenuValue) els.formatMenuValue.textContent = is24 ? '24H' : '12H';
    if (els.formatToggle) els.formatToggle.setAttribute('aria-label', `Switch to ${other} time`);
  }

  function readStoredTheme() {
    try { return localStorage.getItem(THEME_KEY) === 'light' ? 'light' : 'dark'; }
    catch (err) { return 'dark'; }
  }

  function applyTheme(theme, persist = false) {
    const next = theme === 'light' ? 'light' : 'dark';
    ui.theme = next;
    document.documentElement.dataset.theme = next;
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', THEME_COLORS[next]);
    const label = next === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
    if (els.themeMenuLabel) els.themeMenuLabel.textContent = label;
    if (els.themeMenuValue) els.themeMenuValue.textContent = next === 'dark' ? 'Dark' : 'Light';
    if (els.themeMenuIcon) els.themeMenuIcon.setAttribute('href', next === 'dark' ? '#i-sun' : '#i-moon');
    if (els.themeToggle) {
      els.themeToggle.setAttribute('aria-label', label);
      els.themeToggle.setAttribute('title', label);
    }
    if (persist) {
      try { localStorage.setItem(THEME_KEY, next); } catch (err) { /* theme still applies for this tab */ }
    }
  }

  function toggleTheme() {
    applyTheme(ui.theme === 'light' ? 'dark' : 'light', true);
  }

  // The timeboard can be hidden on desktop with the top-bar Board pill; the
  // to-do panel then takes the workspace. Small screens never hide it because
  // their to-do list is already a drawer over the board.
  function readBoardHidden() {
    try { return localStorage.getItem(BOARD_KEY) === 'hidden'; }
    catch (err) { return false; }
  }

  function applyBoardVisibility(persist = false) {
    const hidden = Boolean(ui.boardHidden) && !isMobileLayout();
    if (els.app) els.app.classList.toggle('board-hidden', hidden);
    if (els.boardPanel) els.boardPanel.hidden = hidden;
    if (els.boardToggle) {
      const label = hidden ? 'Show timeboard' : 'Hide timeboard';
      els.boardToggle.setAttribute('aria-pressed', String(!hidden));
      els.boardToggle.setAttribute('aria-label', label);
      els.boardToggle.setAttribute('title', label);
    }
    if (hidden && ui.railOpen) {
      ui.railOpen = false;
      applyRailVisibility();
    }
    if (persist) {
      try { localStorage.setItem(BOARD_KEY, ui.boardHidden ? 'hidden' : 'shown'); }
      catch (err) { /* visibility still applies for this tab */ }
    }
  }

  function toggleBoard() {
    // While Garden fills the board stage, the Board pill first leaves Garden so
    // the toggle always has a visible effect: hide the timeboard (centred list)
    // or show it again.
    if (isGroveOpen()) closeGrove();
    ui.boardHidden = !ui.boardHidden;
    applyBoardVisibility(true);
  }

  function renderAll() {
    HOUR_H = computeHourH();
    updateLaneSubs();
    syncFormatControls();
    renderTimelineBase();
    renderBoard();
    renderTasks();
    syncBoardLaneUI();
    updateGroveUI();
    updatePetUI();
    updateClock();
  }

  /* ------------------------------------------------------------------------
     Scrolling helpers
     ------------------------------------------------------------------------ */
  function scrollBoardToInitial() {
    const starts = state.tasks
      .filter((t) => !t.done && t.start != null && laneOf(t) !== 'inbox')
      .map((t) => t.start);
    const now = nowMinutes();
    let target;
    if (starts.length) target = Math.min(...starts);
    else if (now >= START_MIN && now < END_MIN) target = now;
    else target = 8 * 60;
    els.timeViewport.scrollTop = Math.max(0, pxOf(Math.max(START_MIN, target - 15) - START_MIN));
  }

  function revealTimedTask(task) {
    if (!task || task.start == null || laneOf(task) === 'inbox') return;
    if (isMobileLayout()) {
      const lane = laneOf(task);
      setBoardLane(lane);
      if (ui.tasksOpen) {
        setTasksOpen(false, { restoreFocus: false });
        const tab = els.laneSwitch ? els.laneSwitch.querySelector(`[data-lane-tab="${lane}"]`) : null;
        if (tab) tab.focus({ preventScroll: true });
      }
    }
    const vp = els.timeViewport;
    const startPx = pxOf(task.start - START_MIN);
    const endPx = startPx + pxOf(task.duration || DEFAULT_DUR);
    const viewTop = vp.scrollTop;
    const viewBottom = viewTop + vp.clientHeight;
    if (startPx < viewTop + 28 || endPx > viewBottom - 28) {
      const top = Math.max(0, startPx - Math.min(120, vp.clientHeight * 0.28));
      vp.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' });
    }
  }

  // A task the user just added, edited or moved should never land in a hidden
  // nav window: switch to the view it belongs to so the task stays visible.
  function ensureTaskInTodoView(task) {
    if (!task || task.done) return false;
    if (taskMatchesView(task, ui.taskView)) return false;
    ui.taskView = viewForTask(task);
    saveTaskView();
    syncTaskNavUI();
    renderTasks();
    return true;
  }

  function revealTaskCard(id) {
    if (!id) return;
    const task = getTask(id);
    if (!task || task.done) return;
    ensureTaskInTodoView(task);
    const card = els.tasksScroll.querySelector(`.task-card[data-id="${cssEscape(id)}"]`);
    if (!card) return;
    card.scrollIntoView({ block: 'nearest', behavior: reducedMotion() ? 'auto' : 'smooth' });
  }

  function jumpToNow() {
    if (isMobileLayout()) setBoardLane('today');
    const now = nowMinutes();
    if (now < START_MIN || now >= END_MIN) {
      showToast('It’s outside today’s 06:00–24:00 grid — showing the top of the day.');
      els.timeViewport.scrollTo({ top: 0, behavior: reducedMotion() ? 'auto' : 'smooth' });
      return;
    }
    const top = Math.max(0, pxOf(now - START_MIN) - els.timeViewport.clientHeight * 0.32);
    els.timeViewport.scrollTo({ top, behavior: reducedMotion() ? 'auto' : 'smooth' });
    els.nowLine.classList.remove('is-pulsing');
    void els.nowLine.offsetWidth;
    els.nowLine.classList.add('is-pulsing');
  }

  /* ------------------------------------------------------------------------
     Toasts & undo snapshots
     ------------------------------------------------------------------------ */
  function showToast(message, options = {}) {
    const { action = null, onAction = null, altAction = null, onAltAction = null, type = 'info', duration = 4600 } = options;
    if (!els.toastRegion) return;
    clearTimeout(toastTimer);
    els.toastRegion.innerHTML = '';

    const toast = document.createElement('div');
    toast.className = `toast${type === 'error' ? ' is-error' : ''}`;

    const msg = document.createElement('span');
    msg.className = 'toast-msg';
    msg.textContent = message;
    toast.appendChild(msg);

    const addAction = (labelText, handler, extraClass = '', withIcon = false) => {
      if (!labelText || typeof handler !== 'function') return;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `toast-action${extraClass ? ' ' + extraClass : ''}`;
      if (withIcon) btn.innerHTML = icon('undo');
      const label = document.createElement('span');
      label.textContent = labelText;
      btn.appendChild(label);
      btn.addEventListener('click', () => {
        clearTimeout(toastTimer);
        els.toastRegion.innerHTML = '';
        try {
          handler();
        } catch (err) {
          console.error('TDTB: toast action failed', err);
        }
      });
      toast.appendChild(btn);
    };

    addAction(altAction, onAltAction, 'is-view');
    addAction(action, onAction, '', true);

    els.toastRegion.appendChild(toast);
    toastTimer = setTimeout(() => {
      if (toast.parentNode === els.toastRegion) els.toastRegion.innerHTML = '';
    }, duration);
  }

  function restoreTasks(snapshot, message = 'Restored') {
    if (Array.isArray(snapshot)) {
      state.tasks = snapshot.map((t) => ({ ...t }));
    } else if (snapshot && Array.isArray(snapshot.tasks)) {
      state.tasks = snapshot.tasks.map((t) => ({ ...t }));
      state.trees = Array.isArray(snapshot.trees) ? snapshot.trees.map((t) => ({ ...t })) : [];
    }
    saveState();
    renderAll();
    showToast(message);
  }

  /* ------------------------------------------------------------------------
     Task mutations
     ------------------------------------------------------------------------ */
  function toggleDone(id) {
    const task = getTask(id);
    if (!task) return;
    const snapshot = snapshotAll();
    task.done = !task.done;
    task.completedAt = task.done ? Date.now() : null;

    let treePlanted = null;
    let treeRemoved = false;
    const sessionsBefore = groveSessions();

    if (task.done) {
      if (canPlantTree(task) && !state.trees.some((tree) => tree.taskId === task.id)) {
        const beforeGrids = groveFieldGridMap();
        const tree = makeTree(task);
        state.trees.push(tree);
        // Settle first so we know which field and plot took the tree (and whether that field grew).
        settleGrovePlacement();
        const fieldCount = state.trees.reduce((n, t) => n + (t.field === tree.field ? 1 : 0), 0);
        const beforeGrid = beforeGrids.get(tree.field) || GROVE_BASE_GRID;
        const expanded = Boolean(tree.field) && groveFieldGridForCount(fieldCount) > beforeGrid;
        grove.lastPlantedAt = performance.now();
        treePlanted = { tree, leveledUp: fieldCount > 0 && fieldCount % GROVE_LEVEL_SIZE === 0, expanded };
        pulseGroveButton();
      }
    } else {
      const before = state.trees.length;
      state.trees = state.trees.filter((tree) => tree.taskId !== task.id);
      treeRemoved = state.trees.length !== before;
    }

    saveState();
    renderAll();
    if (task.done) catCelebrate(treePlanted ? 'tree' : 'task');

    const short = truncate(task.title, 36);
    if (treePlanted) {
      const unplaced = !treePlanted.tree.field || !treePlanted.tree.tile;
      const canAddField = state.fields.length < GROVE_MAX_FIELDS;
      // A qualifying block is one focus session: if this one reached the next ladder milestone,
      // exactly that one biome unlocks (in sequence), and the toast says so.
      const unlocked = groveUnlocksBetween(sessionsBefore, groveSessions())[0] || null;
      const openPickerAfter = Boolean(unlocked && canAddField) || (unplaced && canAddField);
      const message = unlocked
        ? (unplaced
          ? `Tree planted \u2014 ${unlocked.name} unlocked! Add its field to plant this tree`
          : `Tree planted \u2014 ${unlocked.name} unlocked!`)
        : unplaced
          ? (canAddField ? 'Garden is full \u2014 add a field to plant this tree' : 'Every field is full \u2014 this tree waits for a free plot')
          : treePlanted.expanded
            ? 'Tree planted \u2014 the island grew!'
            : treePlanted.leveledUp
              ? 'Tree planted \u2014 the garden grew!'
              : 'Tree planted in your garden!';
      showToast(message, {
        action: 'Undo',
        onAction: () => restoreTasks(snapshot, 'Tree unplanted'),
        altAction: unlocked ? 'Add field' : unplaced ? (canAddField ? 'Add field' : 'View garden') : 'View garden',
        onAltAction: () => {
          openGrove(false);
          if (openPickerAfter) openFieldDialog();
        },
        duration: unlocked || unplaced ? 6400 : 5200
      });
    } else if (treeRemoved) {
      showToast('Back on the list \u2014 tree unplanted', {
        action: 'Undo',
        onAction: () => restoreTasks(snapshot, 'Completion undone')
      });
    } else {
      showToast(task.done ? `Done \u2014 \u201c${short}\u201d` : `Back on the list \u2014 \u201c${short}\u201d`, {
        action: 'Undo',
        onAction: () => restoreTasks(snapshot, 'Completion undone')
      });
    }
  }

  function deleteTask(id) {
    const task = getTask(id);
    if (!task) return;
    const snapshot = cloneTasks();
    state.tasks = state.tasks.filter((t) => t.id !== id);
    saveState();
    renderAll();
    showToast(`Deleted “${truncate(task.title, 36)}”`, {
      action: 'Undo',
      onAction: () => restoreTasks(snapshot, 'Task restored')
    });
  }

  function resetToSample() {
    const snapshot = snapshotAll();
    state.tasks = seedTasks();
    state.trees = [];
    ensureTreesForDone();
    settleGrovePlacement();
    saveState();
    renderAll();
    scrollBoardToInitial();
    showToast('Starter plan restored', {
      action: 'Undo',
      onAction: () => restoreTasks(snapshot, 'Previous list restored')
    });
  }

  function applyTimedDrop(taskId, laneKey, start, duration, snapshot) {
    const task = getTask(taskId);
    if (!task) return;
    const fromInbox = laneOf(task) === 'inbox';
    const dur = sanitizeDuration(duration || DEFAULT_DUR);
    const st = clamp(snap(start), START_MIN, maxStartFor(dur));

    task.date = laneDateKey(laneKey);
    task.place = 'inbox';
    task.start = st;
    task.duration = dur;
    task.dueDate = null;
    if (fromInbox || !COLORS[task.color]) task.color = 'green';

    saveState();
    renderAll();
    ensureTaskInTodoView(task);
    showToast(`Blocked in ${LANES[laneKey].label} · ${fmtTimeRange(st, dur)}`, {
      action: 'Undo',
      onAction: () => restoreTasks(snapshot, 'Move undone')
    });
  }

  function applyInboxDrop(taskId, snapshot) {
    const task = getTask(taskId);
    if (!task) { renderAll(); return; }
    if (laneOf(task) === 'inbox') { renderAll(); return; }
    task.date = null;
    task.place = 'inbox';
    task.start = null;
    task.duration = null;
    task.dueDate = null;
    saveState();
    renderAll();
    revealTaskCard(task.id);
    showToast('Moved to Inbox', {
      action: 'Undo',
      onAction: () => restoreTasks(snapshot, 'Move undone')
    });
  }

  /* ------------------------------------------------------------------------
     To-do list interactions
     ------------------------------------------------------------------------ */
  function onTasksClick(event) {
    const actionEl = event.target.closest('[data-action]');
    if (!actionEl || !els.tasksScroll.contains(actionEl)) return;
    const action = actionEl.dataset.action;
    const card = actionEl.closest('.task-card');
    const id = card ? card.dataset.id : null;

    switch (action) {
      case 'toggle':
        if (id) toggleDone(id);
        break;
      case 'edit':
        if (id) openTaskModal({ mode: 'edit', taskId: id });
        break;
      case 'delete':
        if (id) deleteTask(id);
        break;
      default:
        break;
    }
  }

  /* ------------------------------------------------------------------------
     Quick add / edit dialog
     ------------------------------------------------------------------------ */
  function buildDurationOptions() {
    els.taskDuration.innerHTML = DURATIONS.map((d) => `<option value="${d}">${fmtDur(d)}</option>`).join('');
  }

  function ensureDurationOption(duration) {
    const value = String(duration);
    if (![...els.taskDuration.options].some((opt) => opt.value === value)) {
      const opt = document.createElement('option');
      opt.value = value;
      opt.textContent = fmtDur(duration);
      els.taskDuration.appendChild(opt);
    }
  }

  function setStartError(show) {
    els.timeError.hidden = !show;
    els.taskStart.classList.toggle('has-error', Boolean(show));
    if (show) els.taskStart.setAttribute('aria-invalid', 'true');
    else els.taskStart.removeAttribute('aria-invalid');
  }

  function renderCalendar() {
    const c = modalCtx;
    if (!c) return;
    const today = todayKey();
    const now = new Date();
    if (!c.calMonth) c.calMonth = { y: now.getFullYear(), m: now.getMonth() };
    const { y, m } = c.calMonth;

    els.calTitle.textContent = `${MONTHS_LONG[m]} ${y}`;
    els.calClear.hidden = !c.dueDate;

    const first = new Date(y, m, 1, 12);
    const offset = (first.getDay() + 6) % 7; // Monday first
    const daysInMonth = new Date(y, m + 1, 0).getDate();
    const cells = Math.ceil((offset + daysInMonth) / 7) * 7;
    let html = '';
    for (let i = 0; i < offset; i++) html += '<span class="cal-blank" aria-hidden="true"></span>';
    for (let day = 1; day <= daysInMonth; day++) {
      const key = `${y}-${pad2(m + 1)}-${pad2(day)}`;
      const d = new Date(y, m, day, 12);
      const label = `${DAYS_LONG[d.getDay()]}, ${day} ${MONTHS_LONG[m]} ${y}`;
      const current = key === today ? ' aria-current="date"' : '';
      html += `<button class="cal-day${key === today ? ' is-today' : ''}" type="button" draggable="false" data-cal-day="${key}" aria-pressed="${c.dueDate === key}" aria-label="${label}"${current}>${day}</button>`;
    }
    for (let i = offset + daysInMonth; i < cells; i++) html += '<span class="cal-blank" aria-hidden="true"></span>';
    els.calGrid.innerHTML = html;
  }

  function focusCalendarDay(key) {
    const target = key ? els.calGrid.querySelector(`[data-cal-day="${key}"]`) : null;
    const fallback = target || els.calGrid.querySelector('.cal-day') || els.inboxFields.querySelector('[data-cal="next"]');
    if (fallback) fallback.focus({ preventScroll: true });
  }

  function onCalendarClick(event) {
    const c = modalCtx;
    if (!c) return;

    const nav = event.target.closest('[data-cal]');
    if (nav) {
      if (nav.dataset.cal === 'prev' || nav.dataset.cal === 'next') {
        let month = c.calMonth.m + (nav.dataset.cal === 'prev' ? -1 : 1);
        const year = c.calMonth.y + Math.floor(month / 12);
        month = ((month % 12) + 12) % 12;
        c.calMonth = { y: year, m: month };
        renderCalendar();
      }
      return;
    }

    if (event.target.closest('#calClear')) {
      c.dueDate = null;
      if (c.nlTouched) c.nlTouched.add('dueDate');
      renderCalendar();
      focusCalendarDay(todayKey());
      return;
    }

    const dayBtn = event.target.closest('[data-cal-day]');
    if (dayBtn) {
      const key = dayBtn.dataset.calDay;
      c.dueDate = c.dueDate === key ? null : key;
      if (c.nlTouched) c.nlTouched.add('dueDate');
      renderCalendar();
      focusCalendarDay(key);
    }
  }

  function syncPriorityUI() {
    if (!els.prioRow) return;
    const current = modalCtx ? normalizePriority(modalCtx.priority) : null;
    els.prioRow.querySelectorAll('[data-prio]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(Number(btn.dataset.prio) === current));
    });
  }

  function snapshotModalFields(c) {
    return {
      dest: c.dest,
      duration: c.duration,
      start: c.start,
      dueDate: c.dueDate,
      exactDate: c.exactDate || null,
      priority: normalizePriority(c.priority)
    };
  }

  function laneForDateKey(key) {
    const today = todayKey();
    if (!key || key <= today) return 'today';
    if (key === addDaysKey(today, 1)) return 'tomorrow';
    return 'after';
  }

  function parseNaturalRaw(raw, ignore) {
    const api = window.TDTBNatural;
    if (!api || typeof api.parseTaskInput !== 'function') {
      return {
        raw: String(raw == null ? '' : raw),
        title: String(raw == null ? '' : raw).replace(/\s+/g, ' ').trim(),
        date: null, hasDate: false, start: null, hasTime: false,
        duration: null, hasDuration: false, priority: null, hasPriority: false, tokens: []
      };
    }
    return api.parseTaskInput(raw, new Date(), ignore ? { ignore } : undefined);
  }

  function naturalTitleParse(c, raw) {
    return parseNaturalRaw(raw, c && c.nlIgnore ? c.nlIgnore : null);
  }

  function naturalSignature(parsed) {
    if (!parsed || !parsed.tokens || !parsed.tokens.length) return '';
    return parsed.tokens
      .map((t) => `${t.type}:${t.key || t.text}:${t.start}-${t.end}:${t.value == null ? '' : t.value}`)
      .join('|');
  }

  function naturalIgnoreMap(tokens) {
    const map = {};
    (tokens || []).forEach((t) => {
      const key = t.key || `${t.type}:${String(t.text || '').toLowerCase().replace(/\s+/g, ' ').trim()}`;
      map[key] = (map[key] || 0) + 1;
    });
    return map;
  }

  function clearTouchedForTokenType(c, type) {
    if (!c.nlTouched) return;
    if (type === 'priority') c.nlTouched.delete('priority');
    else if (type === 'date') { c.nlTouched.delete('dest'); c.nlTouched.delete('dueDate'); }
    else if (type === 'time') c.nlTouched.delete('start');
    else if (type === 'duration') c.nlTouched.delete('duration');
    else if (type === 'relative') { c.nlTouched.delete('dest'); c.nlTouched.delete('dueDate'); c.nlTouched.delete('start'); }
  }

  function applyParsedAttributes(next, parsed, touched) {
    const today = todayKey();
    const dur = next.duration || DEFAULT_DUR;

    if (parsed.hasPriority && !touched.has('priority')) next.priority = normalizePriority(parsed.priority);
    if (parsed.hasDuration && !touched.has('duration')) next.duration = sanitizeDuration(parsed.duration);

    const hasWhen = parsed.hasDate || parsed.hasTime;
    if (!hasWhen) return;

    if (touched.has('dest')) {
      if (parsed.hasTime && !touched.has('start') && next.dest !== 'inbox') {
        next.start = clamp(snap(parsed.start), START_MIN, maxStartFor(next.duration || DEFAULT_DUR));
      }
      return;
    }

    const dateKey = parsed.hasDate && parsed.date ? parsed.date : today;

    if (parsed.hasTime) {
      if (dateKey < today) {
        next.dest = 'inbox';
        next.dueDate = dateKey;
        next.exactDate = null;
        return;
      }
      const lane = laneForDateKey(dateKey);
      next.dest = lane;
      next.exactDate = dateKey;
      next.dueDate = null;
      if (!touched.has('start')) {
        next.start = clamp(snap(parsed.start), START_MIN, maxStartFor(dur));
      }
      return;
    }

    // Date without a clock time.
    if (dateKey < today) {
      next.dest = 'inbox';
      next.dueDate = dateKey;
      next.exactDate = null;
      return;
    }
    const lane = laneForDateKey(dateKey);
    if (dateKey <= addDaysKey(today, 2)) {
      const oldDest = next.dest;
      next.dest = lane;
      next.exactDate = dateKey;
      next.dueDate = null;
      if (oldDest !== lane && !touched.has('start')) next.start = defaultStartFor(lane, dur);
    } else if (parsed.hasDuration) {
      const oldDest = next.dest;
      next.dest = 'after';
      next.exactDate = dateKey;
      next.dueDate = null;
      if (oldDest !== 'after' && !touched.has('start')) next.start = defaultStartFor('after', dur);
    } else {
      next.dest = 'inbox';
      next.dueDate = dateKey;
      next.exactDate = null;
    }
  }

  function applyParsedToModal(c, parsed) {
    if (!c || !parsed) return;
    const prevTypes = c.nlTokenTypes || new Set();
    const curTypes = new Set(parsed.tokens.map((t) => t.type));
    curTypes.forEach((type) => { if (!prevTypes.has(type)) clearTouchedForTokenType(c, type); });
    c.nlTokenTypes = curTypes;
    c.nlSig = naturalSignature(parsed);

    const base = c.nlBase || snapshotModalFields(c);
    const touched = c.nlTouched || new Set();
    const next = {
      dest: touched.has('dest') ? c.dest : base.dest,
      duration: touched.has('duration') ? c.duration : base.duration,
      start: touched.has('start') ? c.start : base.start,
      dueDate: touched.has('dueDate') ? c.dueDate : base.dueDate,
      exactDate: touched.has('dest') ? (c.exactDate || null) : (base.exactDate || null),
      priority: touched.has('priority') ? normalizePriority(c.priority) : normalizePriority(base.priority)
    };

    applyParsedAttributes(next, parsed, touched);

    c.dest = next.dest;
    c.duration = sanitizeDuration(next.duration || DEFAULT_DUR);
    c.start = next.start;
    c.dueDate = next.dueDate;
    c.exactDate = next.exactDate;
    c.priority = normalizePriority(next.priority);

    if (c.dest === 'inbox' && c.dueDate) {
      const d = dateFromKey(c.dueDate);
      c.calMonth = { y: d.getFullYear(), m: d.getMonth() };
    }
    syncModalFields();
  }

  function fmtNaturalDate(key) {
    const today = todayKey();
    if (key === today) return 'Today';
    if (key === addDaysKey(today, 1)) return 'Tomorrow';
    if (key === addDaysKey(today, -1)) return 'Yesterday';
    if (key === addDaysKey(today, 2)) return 'Day after tomorrow';
    const d = dateFromKey(key);
    const sameYear = d.getFullYear() === new Date().getFullYear();
    return `${DAYS_SHORT[d.getDay()]}, ${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}${sameYear ? '' : ' ' + d.getFullYear()}`;
  }

  function renderNaturalPreview(parsed, raw) {
    if (!els.nlPreview || !els.nlHint) return;
    const hasTokens = parsed && parsed.tokens && parsed.tokens.length > 0;
    if (!hasTokens) {
      els.nlPreview.hidden = true;
      els.nlPreview.innerHTML = '';
      els.nlHint.hidden = false;
      return;
    }
    const chips = [];
    if (parsed.hasPriority) {
      const info = priorityInfo(parsed.priority);
      if (info) chips.push(`<span class="nl-chip" style="color:${info.color};background:${info.background};border-color:${info.color}">${info.short} ${esc(info.label)}</span>`);
    }
    if (parsed.hasDate && parsed.date) chips.push(`<span class="nl-chip is-date">${esc(fmtNaturalDate(parsed.date))}</span>`);
    if (parsed.hasTime && parsed.start != null) chips.push(`<span class="nl-chip is-time">${esc(fmtTime(clamp(snap(parsed.start), START_MIN, END_MIN)))}</span>`);
    if (parsed.hasDuration && parsed.duration) chips.push(`<span class="nl-chip is-time">${esc(fmtDur(sanitizeDuration(parsed.duration)))}</span>`);
    const shownTitle = parsed.title || String(raw || '').replace(/\s+/g, ' ').trim();
    els.nlPreview.innerHTML = chips.join('') + `<span class="nl-result">Title: <b>${esc(truncate(shownTitle, 48))}</b></span>`;
    els.nlPreview.hidden = false;
    els.nlHint.hidden = true;
  }

  function updateNaturalPreview() {
    const c = modalCtx;
    if (!c) return;
    const raw = els.taskTitle.value;
    const parsed = naturalTitleParse(c, raw);
    if (naturalSignature(parsed) !== c.nlSig) applyParsedToModal(c, parsed);
    renderNaturalPreview(parsed, raw);
  }

  function syncModalFields() {
    const c = modalCtx;
    if (!c) return;

    els.destGrid.querySelectorAll('[data-dest]').forEach((btn) => {
      btn.setAttribute('aria-pressed', String(btn.dataset.dest === c.dest));
    });
    syncPriorityUI();

    const timed = c.dest !== 'inbox';
    els.timedFields.hidden = !timed;
    els.inboxFields.hidden = timed;

    if (timed) {
      const dur = sanitizeDuration(c.duration || DEFAULT_DUR);
      let start = c.start == null ? defaultStartFor(c.dest, dur) : c.start;
      start = clamp(snap(start), START_MIN, maxStartFor(dur));
      c.duration = dur;
      c.start = start;
      ensureDurationOption(dur);
      els.taskDuration.value = String(dur);
      els.taskStart.value = formatTimeInput(start);
      els.taskStart.placeholder = ui.format === '12' ? '9:00 AM' : '09:00';
      setStartError(false);
    } else {
      renderCalendar();
    }
  }

  function openTaskModal(options = {}) {
    const mode = options.mode === 'edit' ? 'edit' : 'create';
    const now = new Date();
    let ctx;

    if (mode === 'edit') {
      const task = getTask(options.taskId);
      if (!task) return;
      const lane = laneOf(task);
      const timed = lane !== 'inbox';
      const duration = timed ? sanitizeDuration(task.duration || DEFAULT_DUR) : DEFAULT_DUR;
      const start = timed
        ? clamp(snap(task.start != null ? task.start : defaultStartFor(lane, duration)), START_MIN, maxStartFor(duration))
        : defaultStartFor('today', duration);
      const dueDate = !timed && task.dueDate ? task.dueDate : null;
      const dueMonth = dueDate ? dateFromKey(dueDate) : now;
      ctx = {
        mode,
        taskId: task.id,
        dest: lane,
        duration,
        start,
        dueDate,
        exactDate: timed && task.date ? task.date : null,
        priority: normalizePriority(task.priority),
        calMonth: { y: dueMonth.getFullYear(), m: dueMonth.getMonth() }
      };
    } else {
      const legacy = options.dest === 'special' ? 'after' : options.dest;
      const dest = ['inbox', 'today', 'tomorrow', 'after'].includes(legacy) ? legacy : 'today';
      const duration = sanitizeDuration(options.duration || DEFAULT_DUR);
      const timed = dest !== 'inbox';
      const providedStart = options.startMin != null ? clamp(snap(options.startMin), START_MIN, maxStartFor(duration)) : null;
      ctx = {
        mode,
        taskId: null,
        dest,
        duration,
        start: timed ? (providedStart != null ? providedStart : defaultStartFor(dest, duration)) : defaultStartFor('today', duration),
        dueDate: null,
        exactDate: null,
        priority: normalizePriority(options.priority),
        calMonth: { y: now.getFullYear(), m: now.getMonth() }
      };
    }

    const task = mode === 'edit' ? getTask(ctx.taskId) : null;
    ctx.nlBase = snapshotModalFields(ctx);
    ctx.nlTouched = new Set();
    ctx.nlTokenTypes = new Set();
    ctx.nlSig = '';
    ctx.nlIgnore = task ? naturalIgnoreMap(parseNaturalRaw(task.title, null).tokens) : null;

    modalCtx = ctx;
    setMenuOpen(false);

    els.modalTitle.textContent = mode === 'edit' ? 'Edit task' : 'What’s on your mind?';
    els.modalSubmit.textContent = mode === 'edit' ? 'Save' : 'Add task';
    els.deleteTaskBtn.hidden = mode !== 'edit';
    if (els.completeTaskBtn) els.completeTaskBtn.hidden = mode !== 'edit';
    els.taskTitle.value = task ? task.title : '';
    els.taskTitle.classList.remove('has-error');
    els.taskTitle.removeAttribute('aria-invalid');
    els.titleError.hidden = true;
    setStartError(false);
    els.taskDialog.dataset.mode = mode;

    syncModalFields();
    renderNaturalPreview(naturalTitleParse(ctx, els.taskTitle.value), els.taskTitle.value);

    if (!els.taskDialog.open) els.taskDialog.showModal();
    els.taskTitle.focus();
    requestAnimationFrame(() => {
      els.taskTitle.focus();
      if (mode === 'edit') els.taskTitle.select();
    });
  }

  function closeTaskModal() {
    if (els.taskDialog.open) els.taskDialog.close();
  }

  function showTitleError() {
    els.titleError.hidden = false;
    els.taskTitle.setAttribute('aria-invalid', 'true');
    els.taskTitle.classList.remove('has-error');
    void els.taskTitle.offsetWidth;
    els.taskTitle.classList.add('has-error');
    els.taskTitle.focus();
  }

  function applyFormToTask(task, ctx) {
    const lane = ctx.dest;
    task.priority = normalizePriority(ctx.priority);
    if (lane === 'inbox') {
      task.date = null;
      task.place = 'inbox';
      task.start = null;
      task.duration = null;
      task.dueDate = ctx.dueDate || null;
      task.color = 'gray';
      return;
    }

    task.dueDate = null;
    const dur = sanitizeDuration(ctx.duration || DEFAULT_DUR);
    let start = ctx.start == null ? defaultStartFor(lane, dur) : ctx.start;
    start = clamp(snap(start), START_MIN, maxStartFor(dur));
    task.date = ctx.exactDate || laneDateKey(lane);
    task.place = 'inbox';
    task.start = start;
    task.duration = dur;
    task.color = 'green';
  }

  function onDestClick(dest) {
    const c = modalCtx;
    if (!c || c.dest === dest) return;
    const prev = c.dest;
    c.dest = dest;
    c.exactDate = null;
    if (c.nlTouched) c.nlTouched.add('dest');

    if (dest !== 'inbox') {
      if (prev === 'inbox') c.start = defaultStartFor(dest, c.duration || DEFAULT_DUR);
    }
    syncModalFields();
  }

  function onSubmitTask(event) {
    event.preventDefault();
    const c = modalCtx;
    if (!c) return;

    const rawTitle = els.taskTitle.value;
    const parsed = naturalTitleParse(c, rawTitle);
    if (naturalSignature(parsed) !== c.nlSig) applyParsedToModal(c, parsed);
    const title = String(parsed.title || rawTitle).replace(/\s+/g, ' ').trim();
    if (!title) {
      showTitleError();
      return;
    }

    if (c.dest !== 'inbox') {
      const parsedStart = parseTimeTyped(els.taskStart.value);
      if (parsedStart == null) {
        setStartError(true);
        els.taskStart.focus();
        return;
      }
      c.start = clamp(snap(parsedStart), START_MIN, maxStartFor(c.duration || DEFAULT_DUR));
      setStartError(false);
    }

    const snapshot = cloneTasks();

    if (c.mode === 'edit') {
      const task = getTask(c.taskId);
      if (!task) { closeTaskModal(); return; }
      task.title = title;
      applyFormToTask(task, c);
      saveState();
      closeTaskModal();
      renderAll();
      ensureTaskInTodoView(task);
      if (laneOf(task) === 'inbox') revealTaskCard(task.id);
      else revealTimedTask(task);
      showToast(`Updated “${truncate(title, 36)}”`, {
        action: 'Undo',
        onAction: () => restoreTasks(snapshot, 'Edit undone')
      });
      return;
    }

    const timed = c.dest !== 'inbox';
    const task = {
      id: uid(),
      title,
      done: false,
      createdAt: Date.now(),
      completedAt: null,
      place: 'inbox',
      date: null,
      start: null,
      duration: null,
      dueDate: null,
      priority: normalizePriority(c.priority),
      color: 'green',
      order: nextOrder()
    };
    applyFormToTask(task, c);
    state.tasks.push(task);
    saveState();
    closeTaskModal();
    renderAll();
    ensureTaskInTodoView(task);

    if (timed) revealTimedTask(task);
    else revealTaskCard(task.id);

    const where = LANES[c.dest].label;
    const prio = priorityInfo(task.priority);
    const suffix = timed ? ` · ${fmtTimeRange(task.start, task.duration)}` : (task.dueDate ? ` · ${fmtDueDate(task.dueDate)}` : '');
    showToast(`Added to ${where}${suffix}${prio ? ` · ${prio.short} ${prio.label}` : ''}`, {
      action: 'Undo',
      onAction: () => {
        state.tasks = snapshot.map((t) => ({ ...t }));
        saveState();
        renderAll();
        showToast('Task removed');
      }
    });
  }

  function deleteFromModal() {
    const c = modalCtx;
    if (!c || c.mode !== 'edit') return;
    const task = getTask(c.taskId);
    if (!task) { closeTaskModal(); return; }
    const snapshot = cloneTasks();
    state.tasks = state.tasks.filter((t) => t.id !== task.id);
    saveState();
    closeTaskModal();
    renderAll();
    showToast(`Deleted “${truncate(task.title, 36)}”`, {
      action: 'Undo',
      onAction: () => restoreTasks(snapshot, 'Task restored')
    });
  }

  // "Complete" in the edit dialog (used for timeboard blocks): mark the task done
  // without saving the other form fields; the task leaves the list and the board,
  // and the usual toast offers Undo / View grove.
  function completeFromModal() {
    const c = modalCtx;
    if (!c || c.mode !== 'edit') return;
    const task = getTask(c.taskId);
    if (!task) { closeTaskModal(); return; }
    closeTaskModal();
    toggleDone(task.id);
  }

  /* ------------------------------------------------------------------------
     Drag readout & drop hints
     ------------------------------------------------------------------------ */
  function showDragTip(x, y, text, color) {
    const tip = els.dragTip;
    tip.hidden = false;
    tip.style.setProperty('--tip-color', color || LANES.today.color);
    els.dragTipText.textContent = text;
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    let nx = x + 16;
    let ny = y + 18;
    if (nx + w > window.innerWidth - 8) nx = x - w - 12;
    if (ny + h > window.innerHeight - 8) ny = y - h - 12;
    nx = Math.max(8, nx);
    ny = Math.max(8, ny);
    tip.style.transform = `translate3d(${Math.round(nx)}px, ${Math.round(ny)}px, 0)`;
  }

  function hideDragTip() {
    els.dragTip.hidden = true;
    els.dragTip.style.transform = 'translate3d(-9999px, -9999px, 0)';
  }

  function clearDropHints() {
    els.timedArea.querySelectorAll('.drop-ghost').forEach((g) => g.remove());
    els.tasksPanel.classList.remove('is-drop-target');
    hideDragTip();
  }

  function createGhost(laneEl, laneKey, start, duration) {
    const layer = laneEl.querySelector('.lane-events') || laneEl;
    const ghost = document.createElement('div');
    const tone = laneKey === 'tomorrow' ? ' is-tomorrow' : laneKey === 'after' ? ' is-after' : '';
    ghost.className = `drop-ghost${tone}${duration <= 30 ? ' is-small' : ''}`;
    ghost.dataset.start = String(start);
    ghost.dataset.duration = String(duration);
    ghost.style.top = `${pxOf(start - START_MIN)}px`;
    ghost.style.height = `${pxOf(duration)}px`;
    ghost.innerHTML = `<span class="drop-ghost-text">${esc(fmtTimeRange(start, duration))}</span>`;
    layer.appendChild(ghost);
    return ghost;
  }

  function previewDropDuration(task) {
    if (task.start != null && Number.isFinite(Number(task.duration)) && Number(task.duration) > 0) {
      return clamp(snap(Number(task.duration)), SNAP, MAX_DURATION);
    }
    return DEFAULT_DUR;
  }

  function computeDropStart(laneEl, clientY, duration) {
    const rect = laneEl.getBoundingClientRect();
    const raw = START_MIN + ((clientY - rect.top) / HOUR_H) * 60;
    return clamp(snap(raw), START_MIN, END_MIN - duration);
  }

  function autoScrollTimeViewport(clientY) {
    const rect = els.timeViewport.getBoundingClientRect();
    if (clientY > rect.top && clientY < rect.top + 46) els.timeViewport.scrollTop -= 12;
    else if (clientY < rect.bottom && clientY > rect.bottom - 46) els.timeViewport.scrollTop += 12;
  }

  /* ------------------------------------------------------------------------
     Native drag & drop (to-do cards -> any lane, timed cards -> Inbox)
     ------------------------------------------------------------------------ */
  function finishNativeDrag(suppressClick = true) {
    nativeDragId = null;
    document.body.classList.remove('is-native-dragging');
    document.querySelectorAll('.is-dragging-native').forEach((el) => el.classList.remove('is-dragging-native'));
    clearDropHints();
    if (suppressClick) suppressClickUntil = performance.now() + 240;
  }

  function onNativeDragStart(event) {
    if (!event.target.closest) return;
    const card = event.target.closest('.task-card[draggable="true"]');
    if (!card || activeDrag) return;
    const task = getTask(card.dataset.id);
    if (!task) return;
    nativeDragId = task.id;
    clearDropHints();
    try {
      event.dataTransfer.effectAllowed = 'copyMove';
      event.dataTransfer.setData('text/plain', task.id);
    } catch (err) { /* ignore */ }
    document.body.classList.add('is-native-dragging');
    requestAnimationFrame(() => card.classList.add('is-dragging-native'));
  }

  function onNativeDragEnd() {
    if (!nativeDragId) {
      document.querySelectorAll('.is-dragging-native').forEach((el) => el.classList.remove('is-dragging-native'));
      clearDropHints();
      return;
    }
    finishNativeDrag(true);
  }

  function onTimeDragOver(event) {
    if (!nativeDragId || activeDrag) return;
    const task = getTask(nativeDragId);
    if (!task) return;
    const laneEl = event.target.closest ? event.target.closest('.lane') : null;
    if (!laneEl || !els.timedArea.contains(laneEl) || !isTimedLane(laneEl.dataset.lane)) {
      if (els.timedArea.querySelector('.drop-ghost')) clearDropHints();
      return;
    }
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';

    const laneKey = laneEl.dataset.lane;
    const dur = previewDropDuration(task);
    const start = computeDropStart(laneEl, event.clientY, dur);

    clearDropHints();
    createGhost(laneEl, laneKey, start, dur);
    showDragTip(
      event.clientX,
      event.clientY,
      `${LANES[laneKey].label} · ${fmtTime(start)} – ${fmtTime(start + dur)}`,
      LANES[laneKey].color
    );
    autoScrollTimeViewport(event.clientY);
  }

  function onTimeDrop(event) {
    if (!nativeDragId || activeDrag) return;
    const laneEl = event.target.closest ? event.target.closest('.lane') : null;
    if (!laneEl || !els.timedArea.contains(laneEl) || !isTimedLane(laneEl.dataset.lane)) return;
    event.preventDefault();

    const laneKey = laneEl.dataset.lane;
    const taskId = nativeDragId;
    const task = getTask(taskId);
    if (!task) { finishNativeDrag(); return; }
    const ghost = laneEl.querySelector('.drop-ghost');
    const dur = ghost ? Number(ghost.dataset.duration) : previewDropDuration(task);
    const start = ghost ? Number(ghost.dataset.start) : computeDropStart(laneEl, event.clientY, dur);
    const snapshot = cloneTasks();
    finishNativeDrag(true);
    applyTimedDrop(taskId, laneKey, start, dur, snapshot);
  }

  function onTasksDragOver(event) {
    if (!nativeDragId || activeDrag) return;
    const task = getTask(nativeDragId);
    if (!task) return;
    if (laneOf(task) === 'inbox') return;
    event.preventDefault();
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'move';
    clearDropHints();
    els.tasksPanel.classList.add('is-drop-target');
    showDragTip(event.clientX, event.clientY, 'Inbox', LANES.inbox.color);
  }

  function onTasksDrop(event) {
    if (!nativeDragId || activeDrag) return;
    const task = getTask(nativeDragId);
    if (!task) { finishNativeDrag(); return; }
    if (laneOf(task) === 'inbox') { finishNativeDrag(); return; }
    event.preventDefault();
    const taskId = nativeDragId;
    const snapshot = cloneTasks();
    finishNativeDrag(true);
    applyInboxDrop(taskId, snapshot);
  }

  /* ------------------------------------------------------------------------
     Pointer drag & resize for time blocks (all three lanes)
     ------------------------------------------------------------------------ */
  function onTimedPointerDown(event) {
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    if (performance.now() < suppressClickUntil) return;

    const el = event.target.closest ? event.target.closest('.event') : null;
    if (el && els.timedArea.contains(el)) {
      const task = getTask(el.dataset.id);
      if (!task) return;

      const mode = event.target.closest('.event-resize') ? 'resize' : 'move';
      const rect = el.getBoundingClientRect();
      const grabOffsetMin = clamp(((event.clientY - rect.top) / HOUR_H) * 60, 0, task.duration || DEFAULT_DUR);

      activeDrag = {
        pointerId: event.pointerId,
        id: task.id,
        mode,
        el,
        startClientX: event.clientX,
        startClientY: event.clientY,
        grabOffsetMin,
        origStart: task.start,
        origDuration: task.duration || DEFAULT_DUR,
        origLane: laneOf(task),
        previewStart: task.start,
        previewDuration: task.duration || DEFAULT_DUR,
        previewLane: laneOf(task),
        targetKind: null,
        targetLane: null,
        moved: false,
        scrollStart: els.timeViewport.scrollTop
      };

      try { el.setPointerCapture(event.pointerId); } catch (err) { /* ignore */ }
      event.preventDefault();
      return;
    }

    // Mouse / pen drag on an open lane draws a time block from start to end.
    // Touch is left untouched so a tap adds a block and dragging scrolls the grid.
    if (event.pointerType === 'touch') return;
    const laneEl = event.target.closest ? event.target.closest('.lane') : null;
    if (!laneEl || !els.timedArea.contains(laneEl) || !isTimedLane(laneEl.dataset.lane)) return;

    const rect = laneEl.getBoundingClientRect();
    const raw = START_MIN + ((event.clientY - rect.top) / HOUR_H) * 60;
    const anchor = clamp(Math.floor(raw / SNAP) * SNAP, START_MIN, END_MIN - SNAP);
    draftDrag = {
      pointerId: event.pointerId,
      laneEl,
      laneKey: laneEl.dataset.lane,
      anchor,
      start: anchor,
      end: anchor + SNAP,
      el: null,
      label: null,
      startClientX: event.clientX,
      startClientY: event.clientY,
      moved: false
    };
    try { laneEl.setPointerCapture(event.pointerId); } catch (err) { /* ignore */ }
    event.preventDefault();
  }

  function updateDraftPreview(event) {
    const d = draftDrag;
    if (!d) return;
    autoScrollTimeViewport(event.clientY);
    const rect = d.laneEl.getBoundingClientRect();
    const raw = START_MIN + ((event.clientY - rect.top) / HOUR_H) * 60;
    const current = clamp(snap(raw, SNAP), START_MIN, END_MIN);

    let start;
    let end;
    if (current >= d.anchor + SNAP) {
      start = d.anchor;
      end = current;
    } else if (current <= d.anchor) {
      start = current;
      end = d.anchor + SNAP;
    } else {
      start = d.anchor;
      end = d.anchor + SNAP;
    }
    start = clamp(start, START_MIN, END_MIN - SNAP);
    end = clamp(end, start + SNAP, END_MIN);
    d.start = start;
    d.end = end;
    const duration = end - start;

    if (!d.el) {
      const layer = d.laneEl.querySelector('.lane-events') || d.laneEl;
      const tone = d.laneKey === 'tomorrow' ? ' is-tomorrow' : d.laneKey === 'after' ? ' is-after' : '';
      d.el = document.createElement('div');
      d.el.className = `draft-block${tone}`;
      d.label = document.createElement('span');
      d.label.className = 'draft-label';
      d.el.appendChild(d.label);
      layer.appendChild(d.el);
    }
    d.el.style.top = `${pxOf(start - START_MIN)}px`;
    d.el.style.height = `${pxOf(duration)}px`;
    d.el.classList.toggle('is-small', duration <= SNAP);
    d.label.textContent = `${fmtTime(start)} – ${fmtTime(end)}${duration > SNAP ? ' · ' + fmtDur(duration) : ''}`;

    showDragTip(
      event.clientX,
      event.clientY,
      `${LANES[d.laneKey].label} · ${fmtTime(start)} – ${fmtTime(end)} · ${fmtDur(duration)}`,
      LANES[d.laneKey].color
    );
  }

  function updateEventLiveText(drag) {
    const timeEl = drag.el.querySelector('.event-time');
    if (timeEl) timeEl.textContent = fmtTimeRange(drag.previewStart, drag.previewDuration);
  }

  function updateResizeClasses(drag) {
    drag.el.classList.toggle('is-tiny', drag.previewDuration <= 15);
    drag.el.classList.toggle('is-compact', drag.previewDuration > 15 && drag.previewDuration <= 30);
    drag.el.classList.toggle('is-short', drag.previewDuration > 30 && drag.previewDuration <= 45);
  }

  function computeMoveStart(laneEl, clientY, grabOffsetMin, duration) {
    const rect = laneEl.getBoundingClientRect();
    const raw = START_MIN + ((clientY - rect.top) / HOUR_H) * 60 - grabOffsetMin;
    return clamp(snap(raw), START_MIN, maxStartFor(duration));
  }

  function onTimedPointerMove(event) {
    if (draftDrag && event.pointerId === draftDrag.pointerId) {
      const p = draftDrag;
      if (!p.moved) {
        if (Math.hypot(event.clientX - p.startClientX, event.clientY - p.startClientY) < 5) return;
        p.moved = true;
        document.body.classList.add('is-drafting');
      }
      event.preventDefault();
      updateDraftPreview(event);
      return;
    }

    const d = activeDrag;
    if (!d || event.pointerId !== d.pointerId) return;

    const dx = event.clientX - d.startClientX;
    const dy = event.clientY - d.startClientY;
    if (!d.moved) {
      if (Math.hypot(dx, dy) < 5) return;
      d.moved = true;
      document.body.classList.add('is-dragging');
      if (d.mode === 'resize') document.body.classList.add('is-resizing');
      d.el.classList.add('is-dragging');
      clearDropHints();
    }
    event.preventDefault();

    if (d.mode === 'resize') {
      autoScrollTimeViewport(event.clientY);
      const scrollDelta = els.timeViewport.scrollTop - d.scrollStart;
      const effectiveDy = dy + scrollDelta;
      const deltaMin = Math.round(((effectiveDy / HOUR_H) * 60) / SNAP) * SNAP;
      const rawDur = d.origDuration + deltaMin;
      const nextDur = clamp(Math.round(rawDur / SNAP) * SNAP, SNAP, END_MIN - d.origStart);
      d.previewDuration = nextDur;
      d.previewStart = d.origStart;
      d.previewLane = d.origLane;
      d.el.style.height = `${pxOf(nextDur)}px`;
      updateResizeClasses(d);
      updateEventLiveText(d);
      showDragTip(
        event.clientX,
        event.clientY,
        `${fmtTimeRange(d.origStart, nextDur)} · ${fmtDur(nextDur)}`,
        (LANES[d.origLane] || LANES.today).color
      );
      return;
    }

    // Move mode — all three lanes share one time grid.
    autoScrollTimeViewport(event.clientY);
    const under = document.elementFromPoint(event.clientX, event.clientY);
    const laneEl = under ? under.closest('.lane') : null;
    const tasksEl = under ? under.closest('#tasksPanel') : null;

    els.timedArea.querySelectorAll('.drop-ghost').forEach((g) => g.remove());
    els.tasksPanel.classList.remove('is-drop-target');
    d.el.classList.remove('is-dimmed');

    let targetKind = null;
    let targetLane = null;
    if (laneEl && els.timedArea.contains(laneEl) && isTimedLane(laneEl.dataset.lane)) {
      targetKind = 'lane';
      targetLane = laneEl.dataset.lane;
    } else if (tasksEl) {
      targetKind = 'inbox';
    }

    d.targetKind = targetKind;
    d.targetLane = targetLane;

    if (targetKind === 'lane') {
      const dur = d.origDuration;
      const start = computeMoveStart(laneEl, event.clientY, d.grabOffsetMin, dur);
      d.previewLane = targetLane;
      d.previewStart = start;
      if (targetLane === d.origLane) {
        d.el.style.top = `${pxOf(start - START_MIN)}px`;
        updateEventLiveText(d);
      } else {
        d.el.classList.add('is-dimmed');
        createGhost(laneEl, targetLane, start, dur);
      }
      showDragTip(
        event.clientX,
        event.clientY,
        `${LANES[targetLane].label} · ${fmtTime(start)} – ${fmtTime(start + dur)}`,
        LANES[targetLane].color
      );
    } else if (targetKind === 'inbox') {
      d.el.classList.add('is-dimmed');
      els.tasksPanel.classList.add('is-drop-target');
      showDragTip(event.clientX, event.clientY, 'Inbox', LANES.inbox.color);
    } else {
      hideDragTip();
    }
  }

  function cleanupActiveDrag() {
    const d = activeDrag;
    activeDrag = null;
    if (!d) return null;
    try { d.el.releasePointerCapture(d.pointerId); } catch (err) { /* ignore */ }
    document.body.classList.remove('is-dragging', 'is-resizing');
    d.el.classList.remove('is-dragging', 'is-dimmed');
    clearDropHints();
    return d;
  }

  function onTimedPointerUp(event) {
    if (draftDrag && event.pointerId === draftDrag.pointerId) {
      const p = draftDrag;
      draftDrag = null;
      try { p.laneEl.releasePointerCapture(p.pointerId); } catch (err) { /* ignore */ }
      document.body.classList.remove('is-drafting');
      hideDragTip();
      if (p.el) p.el.remove();
      suppressClickUntil = performance.now() + 320;
      if (p.moved) {
        openTaskModal({ mode: 'create', dest: p.laneKey, startMin: p.start, duration: p.end - p.start });
      } else {
        openTaskModal({ mode: 'create', dest: p.laneKey, startMin: p.anchor, duration: DEFAULT_DUR });
      }
      return;
    }

    const d = activeDrag;
    if (!d || event.pointerId !== d.pointerId) return;
    const moved = d.moved;
    const mode = d.mode;
    const taskId = d.id;
    const origStart = d.origStart;
    const origDuration = d.origDuration;
    const origLane = d.origLane;
    const previewStart = d.previewStart;
    const previewDuration = d.previewDuration;
    const targetKind = d.targetKind;
    const targetLane = d.targetLane;
    cleanupActiveDrag();

    if (!moved) {
      openTaskModal({ mode: 'edit', taskId });
      return;
    }

    suppressClickUntil = performance.now() + 260;
    const snapshot = cloneTasks();

    if (mode === 'resize') {
      if (previewDuration === origDuration) {
        renderAll();
        return;
      }
      const task = getTask(taskId);
      if (!task) { renderAll(); return; }
      task.duration = previewDuration;
      saveState();
      renderAll();
      showToast(`Resized — ${fmtDur(previewDuration)}`, {
        action: 'Undo',
        onAction: () => restoreTasks(snapshot, 'Resize undone')
      });
      return;
    }

    if (targetKind === 'lane' && isTimedLane(targetLane)) {
      if (targetLane === origLane && previewStart === origStart) {
        renderAll();
        return;
      }
      const task = getTask(taskId);
      if (!task) { renderAll(); return; }
      task.date = laneDateKey(targetLane);
      task.place = 'inbox';
      task.start = previewStart;
      task.duration = origDuration;
      task.dueDate = null;
      saveState();
      renderAll();
      const verb = targetLane === origLane ? `Moved in ${LANES[targetLane].label}` : `Moved to ${LANES[targetLane].label}`;
      showToast(`${verb} · ${fmtTimeRange(previewStart, origDuration)}`, {
        action: 'Undo',
        onAction: () => restoreTasks(snapshot, 'Move undone')
      });
      return;
    }

    if (targetKind === 'inbox') {
      applyInboxDrop(taskId, snapshot);
      return;
    }

    // No valid target — snap back.
    renderAll();
  }

  function onTimedPointerCancel(event) {
    if (draftDrag && event.pointerId === draftDrag.pointerId) {
      const p = draftDrag;
      draftDrag = null;
      try { p.laneEl.releasePointerCapture(p.pointerId); } catch (err) { /* ignore */ }
      document.body.classList.remove('is-drafting');
      if (p.el) p.el.remove();
      hideDragTip();
      return;
    }
    const d = activeDrag;
    if (!d || event.pointerId !== d.pointerId) return;
    cleanupActiveDrag();
    renderAll();
  }

  /* ------------------------------------------------------------------------
     Board click / keyboard
     ------------------------------------------------------------------------ */
  function onLaneClick(event) {
    if (performance.now() < suppressClickUntil) return;
    if (event.target.closest('.event')) return;
    const laneEl = event.target.closest('.lane');
    if (!laneEl || !els.timedArea.contains(laneEl)) return;
    const laneKey = laneEl.dataset.lane;
    if (!isTimedLane(laneKey)) return;

    const rect = laneEl.getBoundingClientRect();
    const raw = START_MIN + ((event.clientY - rect.top) / HOUR_H) * 60;
    const start = clamp(Math.floor(raw / SNAP) * SNAP, START_MIN, END_MIN - DEFAULT_DUR);
    openTaskModal({ mode: 'create', dest: laneKey, startMin: start, duration: DEFAULT_DUR });
  }

  function onTimedKeydown(event) {
    if (event.key !== 'Enter' && event.key !== ' ') return;
    const el = event.target.closest ? event.target.closest('.event') : null;
    if (!el) return;
    event.preventDefault();
    openTaskModal({ mode: 'edit', taskId: el.dataset.id });
  }

  /* ------------------------------------------------------------------------
     Filters, time format, menu, backup
     ------------------------------------------------------------------------ */
  function setMenuOpen(open, focusFirst = false) {
    els.menuPanel.hidden = !open;
    els.menuBtn.setAttribute('aria-expanded', String(open));
    if (open && focusFirst) {
      const first = els.menuPanel.querySelector('.menu-item:not([hidden]):not(:disabled)');
      if (first) first.focus();
    }
  }

  function toggleTimeFormat() {
    ui.format = ui.format === '24' ? '12' : '24';
    state.settings.timeFormat = ui.format;
    saveState();
    renderAll();
  }

  function exportBackup() {
    const blob = new Blob([JSON.stringify(buildStatePayload(), null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tdtb-backup-${todayKey()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
    showToast('Backup exported');
  }

  async function importBackupFile(file) {
    if (!file) return;
    let parsed;
    let backupHasCat = false;
    try {
      const text = await file.text();
      const raw = JSON.parse(text);
      parsed = normalizeState(raw);
      if (!parsed) throw new Error('Unrecognised backup shape');
      backupHasCat = Boolean(raw && !Array.isArray(raw) && raw.cat && typeof raw.cat === 'object');
    } catch (err) {
      showToast('That file isn\u2019t a valid TDTB backup.', { type: 'error', duration: 5200 });
      return;
    }

    const snapshot = snapshotAll();
    const prevFormat = ui.format;
    state.tasks = parsed.tasks;
    state.trees = (parsed.trees || []).map((tree) => ({ ...tree }));
    state.fields = normalizeFields(parsed.fields);
    state.board = normalizeBoard(parsed.board);
    state.garden = normalizeGarden(parsed.garden, state.trees.length, state.fields);
    if (backupHasCat) state.cat = normalizeCat(parsed.cat);
    ensureTreesForDone();
    settleGrovePlacement();
    sweepPastTasks();
    ui.format = parsed.settings.timeFormat;
    state.settings.timeFormat = ui.format;
    saveState();
    renderAll();
    scrollBoardToInitial();

    showToast(`Imported ${parsed.tasks.length} task${parsed.tasks.length === 1 ? '' : 's'}`, {
      action: 'Undo',
      onAction: () => {
        ui.format = prevFormat;
        restoreTasks(snapshot, 'Import undone');
      }
    });
  }

  async function promptInstall() {
    if (!deferredInstallPrompt) {
      showToast('Use your browser menu → “Install this site as an app”.', { duration: 5400 });
      return;
    }
    const promptEvent = deferredInstallPrompt;
    deferredInstallPrompt = null;
    els.installItem.hidden = true;
    try {
      await promptEvent.prompt();
      await promptEvent.userChoice;
    } catch (err) { /* dismissed or unavailable */ }
  }

  /* ------------------------------------------------------------------------
     Gamification ? Pixel Grove (2.5D isometric canvas world)
     ------------------------------------------------------------------------ */
  // The grove lives on a fixed 13×13 master grid. A level uses a centred
  // 10×10, 11×11, 12×12 or 13×13 window of it, so existing trees and features
  // stay on the same screen pixels while the outer rings unlock.
  const GROVE_ORIGIN_X = 240;
  const GROVE_ORIGIN_Y = 46;
  const GROVE_TILE_D = 8;
  const GROVE_BASE_GRID = 10;
  const GROVE_MAX_GRID = 13;
  const GROVE_MASTER_GRID = 13;

  const PIXEL_COLORS = {
    yellow: '#f2d15c', yellowLight: '#ffe27a', yellowDark: '#c7a63a',
    green: '#8fd16a', greenLight: '#b7e88c', greenDark: '#5fa642', greenDeep: '#2f5e3b',
    blue: '#7fbcf5', blueLight: '#c2e3ff', blueDark: '#4c91d6', blueDeep: '#2f5d8c',
    red: '#ff7d73', redLight: '#ffa69d', redDark: '#b94a44',
    gray: '#aeb8b3', grayLight: '#d7ddd1', grayDark: '#68736f', grayDeep: '#3c4543', grayBlack: '#1c2322',
    white: '#f4f7ef',
    water: '#4f93db', waterLight: '#a9d6ff', waterEdge: '#2f5f96', waterSpark: '#dff1ff',
    pathEdge: '#b89333', sideLeft: '#4d5955', sideRight: '#323d3a',
    cliff1: '#2c3634', cliff2: '#232c2a', cliff3: '#1a2221'
  };

  // Forest Isometric Pack (CC0, KipperFalcon) sprites, recoloured to the five-colour palette,
  // plus the Garden's biome ground/tree sheets, ground props and butterfly sheet.
  const GROVE_ASSET_URLS = {
    atlas: 'assets/grove/atlas.png',
    trees: 'assets/grove/trees.png',
    rocks: 'assets/grove/rocks.png',
    ground: 'assets/grove/biome-ground.png',
    biomeTrees: 'assets/grove/biome-trees.png',
    biomeRocks: 'assets/grove/biome-rocks.png',
    peaks: 'assets/grove/peaks.png',
    props: 'assets/grove/props.png',
    critters: 'assets/grove/critters.png'
  };
  const GROVE_ASSETS_KEYS = ['atlas', 'trees', 'rocks', 'ground', 'biomeTrees', 'biomeRocks', 'peaks', 'props', 'critters'];
  const GROVE_TREE_COLORS = ['green', 'red', 'blue', 'yellow', 'gray'];

  // Garden biomes: one entry per floating field. groundRow / treeRow index the new PNG sheets,
  // propRow indexes the 16px props strip, trees lists the kinds that grow there by default.
  const GROVE_BIOMES = {
    meadow: { id: 'meadow', name: 'Meadow', blurb: 'Soft grass, wildflowers and broad trees.', trees: ['oak', 'pine', 'round', 'blossom'], groundRow: -1, treeRow: -1, propRow: 0, sw1: '#3f6b2a', sw2: '#8ccf66' },
    cherry: { id: 'cherry', name: 'Cherry Grove', blurb: 'Pink blossom canopies and drifting petals.', trees: ['cherry'], groundRow: 0, treeRow: 0, propRow: 1, sw1: '#a8507e', sw2: '#f2a4c8' },
    autumn: { id: 'autumn', name: 'Autumn Woods', blurb: 'Amber maples and a carpet of fallen leaves.', trees: ['maple'], groundRow: 1, treeRow: 1, propRow: 2, sw1: '#9c5026', sw2: '#e6a044' },
    snow: { id: 'snow', name: 'Snowy Taiga', blurb: 'Frosted pines under a quiet blanket of snow.', trees: ['snowpine'], groundRow: 2, treeRow: 2, propRow: 3, sw1: '#2f6076', sw2: '#dcecf4' },
    desert: { id: 'desert', name: 'Desert', blurb: 'Warm sand, hardy cacti and sun-baked stones.', trees: ['cactus'], groundRow: 3, treeRow: 3, propRow: 4, sw1: '#c0914a', sw2: '#f2d596' },
    bamboo: { id: 'bamboo', name: 'Bamboo Forest', blurb: 'Jade stalks and rustling bamboo leaves.', trees: ['bamboo'], groundRow: 4, treeRow: 4, propRow: 5, sw1: '#1f6b4a', sw2: '#9fe08a' },
    lavender: { id: 'lavender', name: 'Lavender Fields', blurb: 'Violet blooms and a soft purple haze.', trees: ['lavender'], groundRow: 5, treeRow: 5, propRow: 6, sw1: '#5a3f92', sw2: '#d6c2f2' },
    mushroom: { id: 'mushroom', name: 'Mushroom Hollow', blurb: 'Spotted toadstools on a mossy forest floor.', trees: ['mushroom'], groundRow: 6, treeRow: 6, propRow: 7, sw1: '#a33a48', sw2: '#f3e2c4' }
  };
  const GROVE_BIOME_TREE_ROW = { cherry: 0, maple: 1, snowpine: 2, cactus: 3, bamboo: 4, lavender: 5, mushroom: 6 };
  const GROVE_MEADOW_TREE_ROW = { pine: 0, oak: 1, round: 2, blossom: 3 };
  const GROVE_FIELD_GAP = 432;   // buffer px between neighbouring field centres (16px of open sky)
  const GROVE_FIELD_HALF = 236;  // widest reach of an island from its centre, for pan/hit tests
  const GROVE_TREE_SCALE_STEPS = [0.8, 0.92, 1.05, 1.25, 1.45, 1.65];
  // Gentle per-biome particle palettes for drifting leaves / petals.
  const GROVE_LEAF_COLORS = {
    meadow: ['#8fd16a', '#ff7d73', '#7fbcf5', '#f2d15c', '#d7ddd1'],
    cherry: ['#f8c2dc', '#f2a4c4', '#ffe2ef', '#e78fb6', '#fff0f6'],
    autumn: ['#e6903a', '#c9563f', '#f2b84e', '#a8422c', '#f6d27a'],
    snow: ['#f4f8fa', '#cfe2f0', '#b8d4e6', '#e8f2f8', '#ffffff'],
    desert: ['#e8c88a', '#d2a866', '#f4e0b0', '#c49458', '#ead8a8'],
    bamboo: ['#8fd16a', '#5fae6e', '#b7e08a', '#3f8a5c', '#d9f0b0'],
    lavender: ['#d6c2f2', '#b79ae0', '#efe4ff', '#9a7cc9', '#e6d6fb'],
    mushroom: ['#7ad0b8', '#e8d8a8', '#c45a6a', '#4fa89a', '#f2e6c8']
  };
  const GROVE_TREE_STATUS = { planted: 'Planted', moved: 'Moved' };

  // Master-grid layout (13×13). All coordinates below are master coordinates;
  // the level-1 window is [1..10], so these match the original 10×10 island.
  const GROVE_POND_TILES = [[8, 4], [9, 4], [8, 5], [9, 5]];
  const GROVE_POND_SPRITES = { '8,4': 46, '9,4': 47, '8,5': 54, '9,5': 55 };
  const GROVE_PATH_TILES = [[5, 5], [5, 6], [6, 6], [6, 7], [7, 7], [7, 8], [8, 8], [8, 9], [9, 9]];
  const GROVE_HERO_TILE = [7, 8];
  const GROVE_FIRE_TILE = [6, 9];
  const GROVE_RESERVED_TILES = [
    [6, 8], [8, 7], [6, 9], [9, 8], [7, 9], [6, 10], [7, 10], [8, 6], [9, 6], [10, 5]
  ];
  const GROVE_BASE_ROCKS = [[3, 6], [8, 3], [4, 8], [9, 7], [5, 3]];
  const GROVE_TOP_ROCKS = [[0, 0], [1, 0], [0, 1], [1, 1], [2, 0], [0, 2], [2, 1], [1, 2]];
  const GROVE_SEED_PLOT = [4, 6];
  const GROVE_BIOME_INDEX = { meadow: 0, cherry: 1, autumn: 2, snow: 3, desert: 4, bamboo: 5, lavender: 6, mushroom: 7 };
  const GROVE_ROCK_ROW = { cherry: 0, autumn: 1, snow: 2, desert: 3, bamboo: 4, lavender: 5, mushroom: 6 };

  /* ---------- Terrain: the home field keeps its crafted layout, every added field rolls its own ---------- */
  const GROVE_HOME_TERRAIN = {
    home: true, frozen: false, waterKind: 'pond',
    waterSet: new Set(GROVE_POND_TILES.map(([x, y]) => x + ',' + y)),
    pathList: GROVE_PATH_TILES.slice(),
    pathSet: new Set(GROVE_PATH_TILES.map(([x, y]) => x + ',' + y)),
    bridgeSet: new Set(),
    reserved: new Set(GROVE_RESERVED_TILES.map(([x, y]) => x + ',' + y)),
    rocks: [
      ...GROVE_TOP_ROCKS.map(([gx, gy], i) => ({ gx, gy, variant: i % 4 })),
      ...GROVE_BASE_ROCKS.map(([gx, gy], i) => ({ gx, gy, variant: (i + 1) % 4 }))
    ],
    peaks: []
  };
  const groveTerrainCache = new Map();

  function groveStringSeed(text) {
    let h = 2166136261 >>> 0;
    for (let i = 0; i < text.length; i++) {
      h ^= text.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return h >>> 0;
  }

  function groveRng(seed) {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Deterministic random terrain for one field, laid out on the full 13×13 master grid so growing
  // the island never moves what is already there. Each added field rolls its own features:
  // a pond, lake or oasis — or an actual river winding across the island; hills or mountains
  // (1–2 clusters of 2–4 tiles); and its own count and colour of stones. The biome decides what
  // is likely: Snowy Taiga gets frozen water and tall snowy peaks, Desert mostly gets dry mesas
  // and many sandstone stones (or a small oasis); Bamboo Forest, Lavender Fields and Mushroom
  // Hollow roll their own water, trails, hills and stones; every biome can also roll no hills at all.
  function groveTerrainFor(field) {
    if (!field || field.id === 'home') return GROVE_HOME_TERRAIN;
    const biome = GROVE_BIOMES[field.biome] ? field.biome : 'meadow';
    const cacheKey = field.id + '|' + biome;
    if (groveTerrainCache.has(cacheKey)) return groveTerrainCache.get(cacheKey);
    const rng = groveRng(groveStringSeed(cacheKey));
    const K = (x, y) => x + ',' + y;
    const waterSet = new Set();
    const pathSet = new Set();
    const bridgeSet = new Set();
    const reserved = new Set();
    const peakSet = new Set();
    const rockSet = new Set();
    const pathList = [];
    const peaks = [];
    const rocks = [];
    const addWater = (x, y) => {
      if (x < 1 || x > 11 || y < 1 || y > 11) return false;
      const k = K(x, y);
      if (waterSet.has(k)) return false;
      waterSet.add(k);
      return true;
    };

    // --- water body: pond / lake / oasis, or a river crossing the whole island
    const roll = rng();
    let waterKind = 'none';
    if (biome === 'meadow') waterKind = roll < 0.5 ? 'stream' : 'pond';
    else if (biome === 'cherry' || biome === 'lavender') waterKind = roll < 0.55 ? 'pond' : 'stream';
    else if (biome === 'autumn' || biome === 'bamboo') waterKind = roll < 0.5 ? 'stream' : 'pond';
    else if (biome === 'snow') waterKind = roll < 0.45 ? 'lake' : 'stream';
    else if (biome === 'mushroom') waterKind = roll < 0.5 ? 'lake' : 'pond';
    else waterKind = roll < 0.35 ? 'oasis' : 'none';
    const frozen = biome === 'snow';
    if (waterKind === 'pond' || waterKind === 'lake' || waterKind === 'oasis') {
      const target = waterKind === 'lake' ? 9 + Math.floor(rng() * 4) : waterKind === 'pond' ? 5 + Math.floor(rng() * 3) : 3 + Math.floor(rng() * 2);
      addWater(3 + Math.floor(rng() * 7), 3 + Math.floor(rng() * 7));
      const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
      let guard = 0;
      while (waterSet.size < target && guard++ < 48) {
        const parts = [...waterSet];
        const [bx, by] = parts[Math.floor(rng() * parts.length)].split(',').map(Number);
        const [dx, dy] = dirs[Math.floor(rng() * 4)];
        addWater(clamp(bx + dx, 2, 10), clamp(by + dy, 2, 10));
      }
    } else if (waterKind === 'stream') {
      // A river: left→right or back→front, 1–2 tiles wide, bending gently along a sine curve.
      const across = rng() < 0.5;
      const mid = 5 + rng() * 2;
      const amp = 1.1 + rng() * 1.3;
      const freq = 0.45 + rng() * 0.35;
      const phase = rng() * 6.283;
      const wideBias = rng() * 0.45;
      for (let a = 1; a <= 11; a++) {
        const b = clamp(Math.round(mid + Math.sin(phase + a * freq) * amp), 2, 10);
        const gx = across ? a : b;
        const gy = across ? b : a;
        addWater(gx, gy);
        if (rng() < wideBias) addWater(across ? gx : gx + 1, across ? gy + 1 : gy);
      }
    }

    // --- trail (every biome except Snowy Taiga and Desert): a short winding path; crossing the water makes a bridge
    if (biome !== 'snow' && biome !== 'desert' && rng() < 0.8) {
      let tx = 2 + Math.floor(rng() * 8);
      let ty = rng() < 0.5 ? 10 + Math.floor(rng() * 2) : 1 + Math.floor(rng() * 2);
      const upwards = ty > 5;
      const steps = 5 + Math.floor(rng() * 4);
      for (let i = 0; i < steps; i++) {
        const x = clamp(Math.round(tx), 1, 11);
        const y = clamp(Math.round(ty), 1, 11);
        const k = K(x, y);
        if (waterSet.has(k)) bridgeSet.add(k);
        else if (!pathSet.has(k) && !peakSet.has(k)) { pathSet.add(k); pathList.push([x, y]); }
        ty += upwards ? -1 : 1;
        if (rng() < 0.45) tx += rng() < 0.5 ? 1 : -1;
      }
    }

    // --- hills / mountains: optional for every biome. A cluster is a 2×2-tile peak or mountain
    // (anchored at gx, gy and covering gx..gx+1, gy..gy+1) with 1–2 single-tile shoulder hills.
    const noPeaks = { meadow: 0.48, cherry: 0.55, autumn: 0.42, snow: 0.32, desert: 0.4, bamboo: 0.5, lavender: 0.54, mushroom: 0.46 };
    const twoPeaks = { meadow: 0.14, cherry: 0.1, autumn: 0.16, snow: 0.2, desert: 0.2, bamboo: 0.14, lavender: 0.12, mushroom: 0.16 };
    const peakRoll = rng();
    const peakCount = peakRoll < (noPeaks[biome] || 0.45) ? 0 : (rng() < (twoPeaks[biome] || 0.15) ? 2 : 1);
    const peakBlocked = (tiles) => tiles.some(([x, y]) => {
      const k = K(x, y);
      return x < 1 || x > 11 || y < 1 || y > 11 || waterSet.has(k) || pathSet.has(k) || bridgeSet.has(k) || peakSet.has(k);
    });
    const peakAt = (x, y, size) => {
      const block = size > 0;
      if (block) {
        if (x < 2 || x > 9 || y < 2 || y > 9) return false;
      } else if (x < 2 || x > 10 || y < 2 || y > 10 || x + y < 8) {
        return false;
      }
      const tiles = block ? [[x, y], [x + 1, y], [x, y + 1], [x + 1, y + 1]] : [[x, y]];
      if (peakBlocked(tiles)) return false;
      tiles.forEach(([tx, ty]) => peakSet.add(K(tx, ty)));
      peaks.push({ gx: x, gy: y, size: clamp(Math.round(size), 0, 2) });
      return true;
    };
    for (let c = 0; c < peakCount; c++) {
      let placed = false;
      for (let attempt = 0; attempt < 16 && !placed; attempt++) {
        const cx = 2 + Math.floor(rng() * 8);
        const cy = 2 + Math.floor(rng() * 8);
        const mainSize = (biome === 'snow' || biome === 'desert') ? (rng() < 0.62 ? 2 : 1) : (rng() < 0.35 ? 2 : 1);
        if (!peakAt(cx, cy, mainSize)) continue;
        placed = true;
        // shoulder hills beside the 2×2 block (left, right, back or front)
        const ring = [[-1, 0], [2, 0], [0, -1], [0, 2], [-1, -1], [2, 2], [-1, 1], [1, 2], [2, -1], [-1, 2]];
        const extra = 1 + Math.floor(rng() * 2);
        for (let j = 0; j < extra; j++) {
          const [dx, dy] = ring[Math.floor(rng() * ring.length)];
          peakAt(cx + dx, cy + dy, 0);
        }
      }
    }

    // --- stones: each biome scatters its own count (desert the most, cherry/lavender the fewest)
    const rockRange = biome === 'desert' ? [7, 11] : biome === 'snow' ? [4, 7] : biome === 'autumn' || biome === 'mushroom' ? [4, 8]
      : biome === 'cherry' || biome === 'lavender' ? [3, 6] : [4, 7];
    const rockCount = rockRange[0] + Math.floor(rng() * (rockRange[1] - rockRange[0] + 1));
    for (let attempt = 0; attempt < rockCount * 8 && rocks.length < rockCount; attempt++) {
      const x = 1 + Math.floor(rng() * 11);
      const y = 1 + Math.floor(rng() * 11);
      const k = K(x, y);
      if (x + y < 4 || waterSet.has(k) || pathSet.has(k) || bridgeSet.has(k) || peakSet.has(k) || rockSet.has(k)) continue;
      rockSet.add(k);
      rocks.push({ gx: x, gy: y, variant: Math.floor(rng() * 4) });
    }

    // The gardener walks the currently selected field in any biome: pick a clear tile near the
    // front-centre (preferring a trail when one is equally close) and reserve it so trees and
    // props never sit under his feet.
    const heroCandidates = [];
    for (let gy = 2; gy <= 10; gy++) {
      for (let gx = 2; gx <= 10; gx++) {
        const k = K(gx, gy);
        if (waterSet.has(k) || bridgeSet.has(k) || peakSet.has(k) || rockSet.has(k)) continue;
        heroCandidates.push({ gx, gy, path: pathSet.has(k) ? 0 : 1, dist: Math.abs(gy - 8) * 2 + Math.abs(gx - 7) });
      }
    }
    heroCandidates.sort((a, b) => a.dist - b.dist || a.path - b.path || a.gy - b.gy || a.gx - b.gx);
    const heroTile = heroCandidates.length ? [heroCandidates[0].gx, heroCandidates[0].gy] : GROVE_HERO_TILE.slice();
    reserved.add(K(heroTile[0], heroTile[1]));

    const terrain = { home: false, frozen, waterKind, waterSet, pathList, pathSet, bridgeSet, reserved, rocks, peaks, hero: heroTile };
    groveTerrainCache.set(cacheKey, terrain);
    return terrain;
  }

  function groveGridSizeForLevel(level) {
    return Math.min(GROVE_MAX_GRID, GROVE_BASE_GRID + Math.max(0, level - 1));
  }

  function groveWindowForGrid(grid) {
    const lo = Math.floor((GROVE_MASTER_GRID - grid) / 2);
    return { lo, hi: lo + grid - 1 };
  }

  function loadGroveAssets() {
    if (grove.assets) return grove.assets;
    const assets = { loaded: false };
    GROVE_ASSETS_KEYS.forEach((key) => { assets[key] = null; });
    grove.assets = assets;
    const load = (key, src) => new Promise((resolve) => {
      const img = new Image();
      img.onload = () => { assets[key] = img; resolve(); };
      img.onerror = () => { assets[key] = null; resolve(); };
      img.src = src;
    });
    Promise.all(GROVE_ASSETS_KEYS.map((key) => load(key, GROVE_ASSET_URLS[key]))).then(() => {
      assets.loaded = true;
      if (els.groveDialog && els.groveDialog.open && reducedMotion()) startGroveLoop();
    });
    return assets;
  }

  /* ---------- Tree size, kind and placement helpers ---------- */

  // Size grows with the focus block: 25-30 min is the smallest tree, 2h+ the largest.
  function groveTreeScale(minutes) {
    const m = Number(minutes) || 30;
    if (m <= 30) return GROVE_TREE_SCALE_STEPS[0];
    if (m <= 45) return GROVE_TREE_SCALE_STEPS[1];
    if (m <= 60) return GROVE_TREE_SCALE_STEPS[2];
    if (m <= 90) return GROVE_TREE_SCALE_STEPS[3];
    if (m <= 120) return GROVE_TREE_SCALE_STEPS[4];
    return GROVE_TREE_SCALE_STEPS[5];
  }

  // A tree's base sits at tile centre + 2; an 80px sprite scaled by s needs y - 80*s >= 2.
  function groveMaxTreeScaleAt(gx, gy) {
    const baseY = GROVE_ORIGIN_Y + (gx + gy) * 8 + 8 + 2;
    return clamp((baseY - 2) / 80, 0.6, GROVE_TREE_SCALE_STEPS[5] + 0.01);
  }

  function groveTreeFitsTile(minutes, gx, gy) {
    return groveTreeScale(minutes) <= groveMaxTreeScaleAt(gx, gy) + 0.0001;
  }

  function groveKindOf(tree) {
    if (tree && typeof tree.kind === 'string' && GROVE_TREE_KINDS.includes(tree.kind)) return tree.kind;
    return GROVE_SPECIES_KINDS[((Number(tree && tree.species) || 0) % 4 + 4) % 4];
  }

  // Every tree grows the species of the biome it is planted in. The four single-species biomes always
  // use their own tree (cherry, maple, snow pine, cactus, bamboo, lavender, giant mushroom); Meadow
  // mixes its four original trees (oak, pine, round, blossom) by the tree's own species seed.
  function groveKindForBiome(biomeId, tree) {
    const biome = GROVE_BIOMES[biomeId] || GROVE_BIOMES.meadow;
    if (biome.trees.length === 1) return biome.trees[0];
    const idx = Math.abs(Number(tree && tree.species) || 0) % biome.trees.length;
    return biome.trees[idx];
  }

  function groveApplyBiomeKind(tree, biomeId) {
    if (!tree) return;
    const kind = groveKindForBiome(biomeId, tree);
    if (tree.kind !== kind) tree.kind = kind;
  }

  // Biome already in the garden? A biome can only hold one field, so no two fields share a name.
  function groveBiomeTaken(biomeId) {
    return (state.fields || []).some((field) => field.biome === biomeId);
  }

  /* ---------- Rigid biome unlock ladder (one next biome per focus-session milestone) ---------- */

  // Finished qualifying focus sessions: the stored high-water mark, never less than the tree count.
  function groveSessions() {
    const stored = state && state.garden ? Math.floor(Number(state.garden.sessions) || 0) : 0;
    const trees = state && Array.isArray(state.trees) ? state.trees.length : 0;
    return clamp(Math.max(stored, trees), 0, GROVE_MAX_SESSIONS);
  }

  function groveBiomeUnlockAt(biomeId) {
    return GROVE_BIOME_UNLOCK[biomeId] || 0;
  }

  // True once the ladder has reached this biome's fixed session count (never true for unknown ids).
  function groveBiomeUnlocked(biomeId) {
    return GROVE_BIOME_IDS.includes(biomeId) && groveSessions() >= groveBiomeUnlockAt(biomeId);
  }

  // The next biome still locked in ladder order plus the session count that opens it (null when all are open).
  function groveNextBiomeUnlock() {
    const sessions = groveSessions();
    for (const id of GROVE_BIOME_IDS) {
      const at = groveBiomeUnlockAt(id);
      if (sessions < at) return { id, biome: GROVE_BIOMES[id], at };
    }
    return null;
  }

  // Biomes whose threshold lies in (before, after]. Thresholds are strictly increasing, so stepping
  // one session (before -> before + 1) returns at most one biome — the one next in sequence.
  function groveUnlocksBetween(before, after) {
    return GROVE_BIOME_IDS
      .filter((id) => { const at = groveBiomeUnlockAt(id); return at > before && at <= after; })
      .map((id) => GROVE_BIOMES[id]);
  }

  // Every field grows on its own: 10×10 → 11×11 → 12×12 → 13×13 as its 5th, 10th and 15th tree arrive.
  function groveFieldGridForCount(count) {
    return groveGridSizeForLevel(groveLevelFor(Math.max(0, Number(count) || 0)));
  }

  // Current grid per field, keyed by field id, counted from the trees placed on that field.
  function groveFieldGridMap(fields = state.fields, trees = state.trees) {
    const counts = new Map();
    (fields || []).forEach((field) => counts.set(field.id, 0));
    (trees || []).forEach((tree) => {
      if (tree.field && counts.has(tree.field)) counts.set(tree.field, counts.get(tree.field) + 1);
    });
    const grids = new Map();
    (fields || []).forEach((field) => grids.set(field.id, groveFieldGridForCount(counts.get(field.id))));
    return grids;
  }

  function groveTileKey(gx, gy) { return gx + ',' + gy; }

  // Every tree ends up on a real plot (or waits unplaced if the garden is completely full). Each
  // field is sized by its own tree count; saved spots that are still valid (a real plot of that
  // size, free, roomy enough for the tree) are kept, and the rest are placed on the first fitting
  // free plot — a field's grid is bumped for an incoming tree so its 5th/10th/15th tree can grow
  // that island on the spot. Fields themselves are only created by the user's biome picker.
  function settleGrovePlacement() {
    if (!state || !Array.isArray(state.trees)) return;
    state.fields = normalizeFields(state.fields);
    const fields = state.fields;
    const trees = state.trees;
    const validIds = new Set(fields.map((field) => field.id));
    // Focus-session high-water mark: every planted tree is one completed focus session, and the
    // count never drops when a tree is removed — unlocked biomes stay unlocked.
    if (!state.garden || typeof state.garden !== 'object') state.garden = { sessions: 0 };
    state.garden.sessions = clamp(Math.max(Math.floor(Number(state.garden.sessions) || 0), trees.length), 0, GROVE_MAX_SESSIONS);

    for (const tree of trees) {
      if (tree.field && !validIds.has(tree.field)) { tree.field = null; tree.tile = null; }
    }

    const makeSpot = (field, grid) => {
      const terrain = groveTerrainFor(field);
      return {
        id: field.id, grid, terrain,
        leftoverSet: groveStageTiles(grid, terrain).leftoverSet,
        slots: buildGroveSlots(grid, terrain),
        used: new Set(), count: 0
      };
    };
    const resizeSpot = (spot, grid) => {
      if (grid === spot.grid) return;
      spot.grid = grid;
      spot.leftoverSet = groveStageTiles(grid, spot.terrain).leftoverSet;
      spot.slots = buildGroveSlots(grid, spot.terrain);
    };

    // A few passes settle it: fields are sized from their own trees, spots are validated, any
    // freed tree is re-placed (which can resize a field again), then we stop when nothing moved.
    for (let pass = 0; pass < 4; pass++) {
      let changed = false;
      const named = new Map(fields.map((field) => [field.id, 0]));
      for (const tree of trees) {
        if (tree.field && named.has(tree.field)) named.set(tree.field, named.get(tree.field) + 1);
      }
      const spots = fields.map((field) => makeSpot(field, groveFieldGridForCount(named.get(field.id))));

      // 1. Keep saved spots that are still valid; free the rest.
      for (const tree of trees) {
        const spot = tree.field && tree.tile ? spots.find((s) => s.id === tree.field) : null;
        const k = tree.tile ? groveTileKey(tree.tile[0], tree.tile[1]) : '';
        const ok = Boolean(spot) && spot.leftoverSet.has(k) && !spot.used.has(k) && groveTreeFitsTile(tree.minutes, tree.tile[0], tree.tile[1]);
        if (ok) {
          spot.used.add(k);
          spot.count += 1;
        } else if (tree.field || tree.tile) {
          tree.field = null;
          tree.tile = null;
          changed = true;
        }
      }

      // 2. Place unplaced trees on the first field with a fitting free plot. Fields are only ever
      //    added by the user through the biome picker (one way to choose a biome), so a tree with
      //    no room waits unplaced — it is planted as soon as a field is added or a plot frees up.
      for (const tree of trees) {
        if (tree.field && tree.tile) continue;
        for (const spot of spots) {
          const nextCount = spot.count + 1;
          const nextGrid = groveFieldGridForCount(nextCount);
          if (nextGrid > spot.grid) resizeSpot(spot, nextGrid);
          let tile = null;
          for (const [gx, gy] of spot.slots) {
            const k = groveTileKey(gx, gy);
            if (spot.used.has(k) || !groveTreeFitsTile(tree.minutes, gx, gy)) continue;
            tile = [gx, gy];
            break;
          }
          if (!tile) continue;
          spot.used.add(groveTileKey(tile[0], tile[1]));
          spot.count = nextCount;
          tree.field = spot.id;
          tree.tile = tile;
          changed = true;
          break;
        }
      }
      if (!changed) break;
    }

    // A tree always grows the species of the biome of the field it ends up in (a tree moved to another
    // field is transplanted into that biome's tree, and old saves' meadow-only trees are corrected here).
    const biomeByField = new Map(fields.map((field) => [field.id, field.biome]));
    for (const tree of trees) {
      if (tree.field && biomeByField.has(tree.field)) groveApplyBiomeKind(tree, biomeByField.get(tree.field));
    }
  }

  // Trees waiting for room (every field full or all 8 fields in use): counted as planted, shown once a plot opens.
  function groveUnplacedTrees() {
    return state.trees.filter((tree) => !tree.field || !tree.tile);
  }

  // Keep this device's row on the Garden board current (trees, focus minutes, fields, pet name).
  function syncBoardEntry() {
    if (!state || !Array.isArray(state.board)) return;
    const trees = Array.isArray(state.trees) ? state.trees.length : 0;
    const minutes = (state.trees || []).reduce((sum, t) => sum + (Number(t.minutes) || 30), 0);
    const fields = Array.isArray(state.fields) && state.fields.length ? state.fields.length : 1;
    const name = normalizeCatName(state.cat && state.cat.name);
    const prev = state.board.find((e) => e.id === DEVICE_ID);
    const same = prev && prev.name === name && prev.trees === trees && prev.minutes === minutes && prev.fields === fields;
    const entry = { id: DEVICE_ID, name, trees, minutes, fields, updatedAt: same ? prev.updatedAt : Date.now() };
    const rest = state.board.filter((e) => e.id !== DEVICE_ID);
    rest.push(entry);
    rest.sort((a, b) => b.trees - a.trees || b.minutes - a.minutes || b.fields - a.fields || a.name.localeCompare(b.name));
    state.board = rest;
  }

  function pixelHash(x, y, salt = 0) {
    const n = Math.sin(x * 127.1 + y * 311.7 + salt * 74.7 + 19.19) * 43758.5453;
    return n - Math.floor(n);
  }

  function hexToRgbTuple(color) {
    const str = String(color).trim();
    if (str.charAt(0) === '#') {
      const v = parseInt(str.slice(1), 16);
      return [(v >> 16) & 255, (v >> 8) & 255, v & 255];
    }
    const m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/.exec(str);
    if (m) return [Math.round(Number(m[1])), Math.round(Number(m[2])), Math.round(Number(m[3]))];
    return [0, 0, 0];
  }

  function mixHex(hex, targetHex, amount) {
    const a = hexToRgbTuple(hex);
    const b = hexToRgbTuple(targetHex);
    const c = a.map((v, i) => Math.round(v + (b[i] - v) * amount));
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  }

  function groveTreePalette(colorKey) {
    const base = (COLORS[colorKey] || COLORS.green).hex;
    return {
      base,
      light: mixHex(base, '#ffffff', 0.28),
      lighter: mixHex(base, '#ffffff', 0.5),
      dark: mixHex(base, '#000000', 0.28),
      deep: mixHex(base, '#000000', 0.45)
    };
  }

  // Tiles a peak footprint occupies: a 1-tile hill or a 2×2-tile block anchored at (gx, gy).
  function grovePeakTiles(peak) {
    if (!peak) return [];
    if (peak.size > 0) return [[peak.gx, peak.gy], [peak.gx + 1, peak.gy], [peak.gx, peak.gy + 1], [peak.gx + 1, peak.gy + 1]];
    return [[peak.gx, peak.gy]];
  }

  function groveStageTiles(grid, terrain) {
    const T = terrain || GROVE_HOME_TERRAIN;
    const size = clamp(grid, GROVE_BASE_GRID, GROVE_MAX_GRID);
    const { lo, hi } = groveWindowForGrid(size);
    const key = (x, y) => x + ',' + y;
    const valid = new Set();
    for (let gy = lo; gy <= hi; gy++) {
      for (let gx = lo; gx <= hi; gx++) valid.add(key(gx, gy));
    }
    // Only the features inside this field's current grid window count.
    const ponds = new Set([...T.waterSet].filter((k) => valid.has(k)));
    const pathList = T.pathList.filter(([x, y]) => valid.has(key(x, y)));
    const pathSet = new Set(pathList.map(([x, y]) => key(x, y)));
    const bridgeSet = new Set([...T.bridgeSet].filter((k) => valid.has(k)));
    const reserved = new Set([...T.reserved].filter((k) => valid.has(k)));
    const rocks = T.rocks.filter((r) => valid.has(key(r.gx, r.gy)));
    const peaks = T.peaks.filter((p) => valid.has(key(p.gx, p.gy)));
    const rockTiles = new Set(rocks.map((r) => key(r.gx, r.gy)));
    // A hill covers 1 tile; a peak or mountain covers its 2×2 block (anchor + right, front and front-right).
    const peakTiles = new Set();
    for (const p of peaks) {
      for (const [tx, ty] of grovePeakTiles(p)) peakTiles.add(key(tx, ty));
    }
    const blocked = new Set([...ponds, ...pathSet, ...bridgeSet, ...reserved, ...rockTiles, ...peakTiles]);
    const topClear = new Set();
    for (const k of valid) {
      const [x, y] = k.split(',').map(Number);
      // A mature sprite is 80px tall with its base at centerY + 2. Keep the
      // top two rows of the canvas clear so no canopy clips against the edge.
      if (GROVE_ORIGIN_Y + (x + y) * 8 - 72 < 2) {
        topClear.add(k);
        blocked.add(k);
      }
    }
    const bottom = [hi, hi];
    blocked.add(key(bottom[0], bottom[1]));
    const leftover = [...valid].filter((k) => !blocked.has(k)).map((k) => k.split(',').map(Number));
    const leftoverSet = new Set(leftover.map(([x, y]) => key(x, y)));
    return { grid: size, lo, hi, valid, pond: ponds, pathList, pathSet, bridgeSet, reserved, rocks, peaks, rockTiles, peakTiles, topClear, blocked, leftover, leftoverSet, bottom };
  }

  function buildGroveSlots(size, terrain) {
    // Expand the plot order one level-ring at a time. Existing trees keep
    // their exact plots; newly unlocked tiles are appended after them.
    const key = (x, y) => x + ',' + y;
    const slots = [];
    const used = new Set();
    for (let s = GROVE_BASE_GRID; s <= size; s++) {
      const stage = groveStageTiles(s, terrain);
      const candidates = stage.leftover.filter(([x, y]) => !used.has(key(x, y)));
      if (!slots.length && terrain && terrain.home) {
        const seedIndex = candidates.findIndex(([x, y]) => x === GROVE_SEED_PLOT[0] && y === GROVE_SEED_PLOT[1]);
        if (seedIndex >= 0) {
          const seed = candidates.splice(seedIndex, 1)[0];
          slots.push(seed);
          used.add(key(seed[0], seed[1]));
        }
      }
      // Farthest-point sampling spreads each new ring evenly around the trees already planted.
      while (candidates.length) {
        let bestIndex = 0;
        let bestScore = -1;
        for (let i = 0; i < candidates.length; i++) {
          let minDist = Infinity;
          for (const [sx, sy] of slots) {
            const dx = candidates[i][0] - sx;
            const dy = candidates[i][1] - sy;
            const d = dx * dx + dy * dy;
            if (d < minDist) minDist = d;
          }
          if (minDist > bestScore) { bestScore = minDist; bestIndex = i; }
        }
        const next = candidates.splice(bestIndex, 1)[0];
        slots.push(next);
        used.add(key(next[0], next[1]));
      }
    }
    return slots;
  }

  function buildGroveWorld(grid = groveGridSizeForLevel(groveLevelFor(state.trees.length)), biome = 'meadow', seed = 0, field = null) {
    const biomeId = GROVE_BIOMES[biome] ? biome : 'meadow';
    const terrain = field ? groveTerrainFor(field)
      : biomeId !== 'meadow' ? groveTerrainFor({ id: 'gen-' + seed + '-' + biomeId, biome: biomeId })
        : GROVE_HOME_TERRAIN;
    const stage = groveStageTiles(grid, terrain);
    const size = stage.grid;
    const key = (x, y) => x + ',' + y;
    const slots = buildGroveSlots(size, terrain);

    // Stones and peaks come from the field's terrain (the home field's rocks sit where they always did).
    const rocks = stage.rocks.map((r) => ({ gx: r.gx, gy: r.gy, variant: r.variant }))
      .sort((a, b) => (a.gx + a.gy) - (b.gx + b.gy) || a.gx - b.gx);
    const peaks = stage.peaks.slice().sort((a, b) => (a.gx + a.gy) - (b.gx + b.gy) || a.gx - b.gx);

    const ordered = [...stage.valid].map((k) => k.split(',').map(Number));
    ordered.sort((a, b) => (a[0] + a[1]) - (b[0] + b[1]) || a[0] - b[0]);

    const stars = Array.from({ length: 40 }, (_, i) => ({
      x: Math.floor(pixelHash(i, 1, 2) * 476) + 2,
      y: 2 + Math.floor(pixelHash(i, 2, 5) * 128),
      size: pixelHash(i, 3, 7) > 0.8 ? 2 : 1,
      phase: pixelHash(i, 4, 9) * 6.283,
      warm: pixelHash(i, 5, 11) > 0.62
    }));
    const fireflies = Array.from({ length: 12 }, (_, i) => ({
      x: 48 + pixelHash(i, 6, 3) * 384,
      y: 92 + pixelHash(i, 7, 8) * 118,
      phase: pixelHash(i, 8, 4) * 6.283,
      speed: 0.00045 + pixelHash(i, 9, 2) * 0.00055,
      tone: i % 3
    }));
    const leafCount = biomeId === 'cherry' || biomeId === 'autumn' || biomeId === 'lavender' ? 16
      : biomeId === 'bamboo' ? 12 : biomeId === 'meadow' || biomeId === 'mushroom' ? 8 : biomeId === 'snow' ? 6 : 5;
    const leaves = Array.from({ length: leafCount }, (_, i) => ({
      x: 80 + pixelHash(i, 10, 3) * 320,
      y: 74 + pixelHash(i, 11, 7) * 72,
      phase: pixelHash(i, 12, 5),
      speed: 0.000032 + pixelHash(i, 13, 9) * 0.000028,
      drift: 16 + pixelHash(i, 14, 2) * 26,
      tone: i % 5
    }));
    const rain = Array.from({ length: 74 }, (_, i) => ({
      x: pixelHash(i, 21, 3) * 540,
      phase: pixelHash(i, 22, 5),
      speed: 0.38 + pixelHash(i, 23, 7) * 0.34,
      len: 6 + Math.floor(pixelHash(i, 24, 9) * 8),
      alpha: 0.35 + pixelHash(i, 25, 11) * 0.5,
      tone: i % 3
    }));
    const snow = Array.from({ length: 72 }, (_, i) => ({
      x: pixelHash(i, 31, 3) * 480,
      phase: pixelHash(i, 32, 5),
      speed: 0.022 + pixelHash(i, 33, 7) * 0.036,
      sway: 5 + pixelHash(i, 34, 9) * 12,
      swaySpeed: 0.0008 + pixelHash(i, 35, 11) * 0.0016,
      size: pixelHash(i, 36, 13) > 0.72 ? 3 : 2,
      alpha: 0.45 + pixelHash(i, 37, 15) * 0.5,
      tone: i % 3
    }));
    // Splashes land inside a diamond that is always on the island's top surface, at every level.
    const splashes = Array.from({ length: 18 }, (_, i) => {
      let u = pixelHash(i, 41, 7) * 2 - 1;
      let v = pixelHash(i, 42, 9) * 2 - 1;
      const m = Math.abs(u) + Math.abs(v);
      if (m > 0.85) { u *= 0.85 / m; v *= 0.85 / m; }
      return { x: 240 + u * 125, y: 142 + v * 62, phase: pixelHash(i, 43, 11) * 6.283 };
    });

    // Ground dressing: the ecology of each field. More grass tufts, flowers, stones, mushrooms
    // and biome props scattered over the free grass (never on the pond or the path).
    const props = [];
    const propTiles = [...stage.valid].filter((k) => !stage.pond.has(k) && !stage.pathSet.has(k) && !stage.bridgeSet.has(k)
      && !stage.reserved.has(k) && !stage.rockTiles.has(k) && !stage.peakTiles.has(k));
    propTiles.sort();
    for (const k of propTiles) {
      const [gx, gy] = k.split(',').map(Number);
      const roll = pixelHash(gx + biomeId.length * 17, gy, 61 + seed * 7);
      const density = biomeId === 'desert' ? 0.34 : biomeId === 'snow' ? 0.44 : biomeId === 'meadow' ? 0.62 : biomeId === 'mushroom' ? 0.6 : biomeId === 'lavender' ? 0.58 : 0.56;
      if (roll > density) continue;
      // Tufts and flowers are most common (col 0-4); the rarer items (mushrooms, stones, bushes) fill 5-7.
      const pick = pixelHash(gx, gy, 62 + seed * 11);
      const col = pick < 0.72 ? Math.floor(pick / 0.18) : 5 + Math.floor(pixelHash(gx, gy, 63) * 3);
      props.push({
        gx, gy, col,
        ox: Math.floor(pixelHash(gx, gy, 64 + seed) * 7) - 3,
        oy: Math.floor(pixelHash(gx, gy, 65 + seed) * 3) - 1
      });
    }
    props.sort((a, b) => (a.gx + a.gy) - (b.gx + b.gy) || a.gx - b.gx);

    // Butterflies drift around each field's flowers by day.
    const butterflies = Array.from({ length: biomeId === 'desert' || biomeId === 'snow' ? 2 : 4 }, (_, i) => ({
      ax: 120 + pixelHash(i, 51 + seed, 3) * 220,
      ay: 128 + pixelHash(i, 52 + seed, 5) * 64,
      r1: 16 + pixelHash(i, 53 + seed, 7) * 24,
      r2: 8 + pixelHash(i, 54 + seed, 9) * 12,
      s1: 0.00048 + pixelHash(i, 55 + seed, 11) * 0.00042,
      ph: pixelHash(i, 56 + seed, 13) * 6.283,
      color: (i + seed) % 4
    }));

    return {
      grid: size, lo: stage.lo, hi: stage.hi, biome: biomeId, seed,
      home: Boolean(terrain.home), frozen: Boolean(terrain.frozen), waterKind: terrain.waterKind,
      valid: stage.valid, pond: stage.pond, pathList: stage.pathList, pathSet: stage.pathSet,
      bridgeSet: stage.bridgeSet, reserved: stage.reserved, topClear: stage.topClear, blocked: stage.blocked, bottom: stage.bottom,
      leftoverSet: stage.leftoverSet, rockTiles: stage.rockTiles, peakTiles: stage.peakTiles,
      ordered, slots, rocks, peaks, hero: terrain.hero || GROVE_HERO_TILE, fire: GROVE_FIRE_TILE,
      stars, fireflies, leaves, rain, snow, splashes, props, butterflies
    };
  }

  function groveTileTop(gx, gy) {
    return { x: GROVE_ORIGIN_X + (gx - gy) * 16, y: GROVE_ORIGIN_Y + (gx + gy) * 8 };
  }

  function groveTileCenter(gx, gy) {
    const top = groveTileTop(gx, gy);
    return { x: top.x, y: top.y + 8 };
  }

  function fillGroveDiamond(ctx, x, topY, color) {
    ctx.fillStyle = color;
    for (let r = 0; r < 16; r++) {
      const w = r < 8 ? (r + 1) * 4 : (16 - r) * 4;
      ctx.fillRect(x - (w >> 1), topY + r, w, 1);
    }
  }

  function groveGrassTile(gx, gy) {
    const roll = pixelHash(gx, gy, 31);
    if (roll < 0.16) return [1, 2, 12, 21][Math.floor(pixelHash(gx, gy, 32) * 4)];
    if (roll < 0.34) return [20, 21, 22][Math.floor(pixelHash(gx, gy, 33) * 3)];
    return [0, 10, 11, 12][Math.floor(pixelHash(gx, gy, 34) * 4)];
  }

  function grovePathTile(gx, gy) {
    const roll = pixelHash(gx, gy, 41);
    if (roll < 0.16) return 25;
    if (roll < 0.32) return 26;
    if (roll < 0.66) return 24;
    return 23;
  }

  function drawGroveAtlasTile(ctx, tile, x, topY) {
    const img = grove.assets && grove.assets.atlas;
    if (!img) return false;
    const sx = (tile % 10) * 32;
    const sy = Math.floor(tile / 10) * 32;
    ctx.drawImage(img, sx, sy, 32, 32, x - 16, topY, 32, 32);
    return true;
  }

  function drawGroveCliff(ctx, x, topY, side, gx, gy) {
    const P = PIXEL_COLORS;
    const tiers = [
      { h: 7, inset: 1, color: P.cliff1 },
      { h: 6, inset: 2, color: P.cliff2 },
      { h: 5, inset: 4, color: P.cliff3 }
    ];
    let cumulative = GROVE_TILE_D;
    for (const tier of tiers) {
      for (let i = tier.inset; i <= 7 - tier.inset; i++) {
        const colX = side === 'left' ? x - 16 + i * 2 : x + i * 2;
        const top = (side === 'left' ? topY + 8 + i : topY + 15 - i) + cumulative;
        ctx.fillStyle = tier.color;
        ctx.fillRect(colX, top, 2, tier.h + 1);
      }
      cumulative += tier.h;
    }
    if (pixelHash(gx + (side === 'right' ? 31 : 0), gy, 5) > 0.7) {
      const i = 3;
      const colX = side === 'left' ? x - 16 + i * 2 : x + i * 2;
      const top = (side === 'left' ? topY + 8 + i : topY + 15 - i) + GROVE_TILE_D + 3;
      ctx.fillStyle = pixelHash(gx, gy, 9) > 0.5 ? P.yellow : P.blueLight;
      ctx.fillRect(colX + 2, top, 2, 2);
    }
  }

  function drawGroveGrass(ctx, x, topY, gx, gy, world) {
    const P = PIXEL_COLORS;
    const tones = [P.green, '#85c961', '#99d976', '#8ccf66'];
    const base = tones[Math.floor(pixelHash(gx, gy, 3) * tones.length)];
    fillGroveDiamond(ctx, x, topY, base);

    const tuftX = x - 8 + Math.floor(pixelHash(gx, gy, 21) * 12);
    const tuftY = topY + 7 + Math.floor(pixelHash(gx, gy, 22) * 5);
    ctx.fillStyle = 'rgba(38, 84, 46, .35)';
    ctx.fillRect(tuftX, tuftY, 2, 2);
    ctx.fillRect(tuftX + 5, tuftY - 1, 2, 2);
    ctx.fillStyle = 'rgba(222, 248, 190, .36)';
    ctx.fillRect(tuftX - 3, tuftY - 2, 2, 1);

    if (world.pathSet.has(gx + ',' + gy) || world.pond.has(gx + ',' + gy)) return;
    const roll = pixelHash(gx, gy, 11);
    if (roll < 0.115) {
      const tone = [P.yellow, P.red, P.blueLight][Math.floor(pixelHash(gx, gy, 12) * 3)];
      const fx = x - 4 + Math.floor(pixelHash(gx, gy, 13) * 5);
      const fy = topY + 9 + Math.floor(pixelHash(gx, gy, 14) * 3);
      ctx.fillStyle = P.greenDeep;
      ctx.fillRect(fx + 1, fy, 1, 3);
      ctx.fillRect(fx + 5, fy + 1, 1, 2);
      ctx.fillStyle = tone;
      ctx.fillRect(fx, fy - 2, 3, 2);
      ctx.fillRect(fx + 4, fy - 1, 3, 2);
      ctx.fillStyle = P.yellowLight;
      ctx.fillRect(fx + 1, fy - 2, 1, 1);
      ctx.fillRect(fx + 5, fy - 1, 1, 1);
    } else if (roll < 0.165) {
      const rx = x - 2 + Math.floor(pixelHash(gx, gy, 15) * 4);
      const ry = topY + 10;
      ctx.fillStyle = P.grayDark;
      ctx.fillRect(rx - 3, ry - 1, 6, 3);
      ctx.fillStyle = P.grayLight;
      ctx.fillRect(rx - 2, ry - 2, 3, 1);
      ctx.fillStyle = P.grayDeep;
      ctx.fillRect(rx - 3, ry + 2, 6, 1);
    } else if (roll < 0.195) {
      const mx = x - 2 + Math.floor(pixelHash(gx, gy, 16) * 4);
      const my = topY + 10;
      ctx.fillStyle = P.grayLight;
      ctx.fillRect(mx, my - 1, 2, 3);
      ctx.fillStyle = P.red;
      ctx.fillRect(mx - 2, my - 3, 6, 2);
      ctx.fillRect(mx - 1, my - 4, 4, 1);
      ctx.fillStyle = P.yellowLight;
      ctx.fillRect(mx, my - 3, 1, 1);
      ctx.fillRect(mx + 2, my - 3, 1, 1);
    }
  }

  function drawGrovePath(ctx, x, topY, gx, gy) {
    const P = PIXEL_COLORS;
    fillGroveDiamond(ctx, x, topY, P.yellow);
    ctx.fillStyle = P.yellowLight;
    ctx.fillRect(x - 7, topY + 6, 4, 1);
    ctx.fillRect(x + 2, topY + 11, 3, 1);
    ctx.fillStyle = P.yellowDark;
    for (let r = 9; r < 16; r += 2) {
      const w = (16 - r) * 4;
      ctx.fillRect(x - (w >> 1), topY + r, 2, 1);
      ctx.fillRect(x + (w >> 1) - 2, topY + r, 2, 1);
    }
    ctx.fillStyle = 'rgba(120, 88, 24, .32)';
    ctx.fillRect(x - 1 + Math.floor(pixelHash(gx, gy, 4) * 4), topY + 9, 2, 1);
  }

  function drawGrovePond(ctx, x, topY, gx, gy, time) {
    const P = PIXEL_COLORS;
    fillGroveDiamond(ctx, x, topY, P.waterEdge);
    for (let r = 1; r < 15; r++) {
      const full = r < 8 ? (r + 1) * 4 : (16 - r) * 4;
      const w = full - 4;
      if (w > 0) {
        ctx.fillStyle = P.water;
        ctx.fillRect(x - (w >> 1), topY + r, w, 1);
      }
    }
    const shift = Math.floor(time / 260 + gx * 3 + gy * 2) % 5;
    ctx.fillStyle = P.waterLight;
    ctx.fillRect(x - 7 + shift, topY + 7, 4, 1);
    ctx.fillRect(x + 1 - ((shift + 2) % 4), topY + 11 + (gx % 2), 3, 1);
    ctx.fillStyle = P.waterSpark;
    if ((Math.floor(time / 620) + gx + gy) % 4 === 0) ctx.fillRect(x - 2, topY + 8, 2, 1);

    if (gx === 8 && gy === 4) {
      ctx.fillStyle = P.greenDeep;
      ctx.fillRect(x - 6, topY + 10, 9, 1);
      ctx.fillRect(x - 4, topY + 8, 5, 4);
      ctx.fillStyle = P.green;
      ctx.fillRect(x - 4, topY + 8, 5, 1);
      ctx.fillStyle = P.yellowLight;
      ctx.fillRect(x, topY + 8, 2, 2);
      ctx.fillStyle = P.red;
      ctx.fillRect(x, topY + 8, 1, 1);
    }
  }

  function drawGrovePondOverlay(ctx, x, topY, gx, gy, time) {
    const P = PIXEL_COLORS;
    const shift = Math.floor(time / 260 + gx * 3 + gy * 2) % 5;
    ctx.fillStyle = P.waterLight;
    ctx.fillRect(x - 7 + shift, topY + 9, 4, 1);
    ctx.fillRect(x + 1 - ((shift + 2) % 4), topY + 13 + (gx % 2), 3, 1);
    ctx.fillStyle = P.waterSpark;
    if ((Math.floor(time / 620) + gx + gy) % 4 === 0) ctx.fillRect(x - 2, topY + 10, 2, 1);
    if (gx === 8 && gy === 4) {
      ctx.fillStyle = P.greenDeep;
      ctx.fillRect(x - 6, topY + 12, 9, 1);
      ctx.fillRect(x - 4, topY + 10, 5, 4);
      ctx.fillStyle = P.green;
      ctx.fillRect(x - 4, topY + 10, 5, 1);
      ctx.fillStyle = P.yellowLight;
      ctx.fillRect(x, topY + 10, 2, 2);
      ctx.fillStyle = P.red;
      ctx.fillRect(x, topY + 10, 1, 1);
    }
  }

  const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
  const PIXEL_SKY = {
    night:     { top: '#070c18', mid: '#0c1a2c', low: '#142541', deep: '#0a1423' },
    lateNight: { top: '#08101f', mid: '#12223a', low: '#25304c', deep: '#101a2c' },
    sunrise:   { top: '#2a3f6c', mid: '#a8686e', low: '#f2c867', deep: '#7a5a63' },
    morning:   { top: '#2e6fb8', mid: '#6fb1e4', low: '#c9e5f7', deep: '#5a8fbe' },
    day:       { top: '#2774c8', mid: '#67b0ea', low: '#b9e1ff', deep: '#4c86c0' },
    afternoon: { top: '#3480c9', mid: '#86c2e9', low: '#f0d596', deep: '#5b8cb5' },
    sunset:    { top: '#3a4a7b', mid: '#c66a64', low: '#f2c66d', deep: '#6e4a5f' },
    dusk:      { top: '#17223f', mid: '#3a3856', low: '#8a5152', deep: '#1d2238' }
  };

  // Real date/time in India (IST, UTC+5:30), independent of the PC's timezone.
  function getIndiaTimeInfo(date = new Date()) {
    const utc = date.getTime();
    const ist = new Date(utc + IST_OFFSET_MS);
    const year = ist.getUTCFullYear();
    const month = ist.getUTCMonth();
    const day = ist.getUTCDate();
    const hours = ist.getUTCHours();
    const mins = ist.getUTCMinutes();
    const secs = ist.getUTCSeconds();
    const minutes = hours * 60 + mins + secs / 60;
    const dayOfYear = Math.floor((Date.UTC(year, month, day) - Date.UTC(year, 0, 1)) / 86400000) + 1;
    // Seasonal sunrise/sunset for India (no DST): earlier summer sunrises/sunsets, later in winter.
    const season = Math.cos((2 * Math.PI * (dayOfYear - 172)) / 365.25);
    const sunrise = 378 - 22 * season;   // about 05:56 in June to 06:40 in December
    const sunset = 1105 + 28 * season;   // about 18:53 in June to 17:57 in December
    const synodic = 29.530588853;
    const newMoon = Date.UTC(2000, 0, 6, 18, 14);
    let phase = (((utc - newMoon) / 86400000) % synodic) / synodic;
    phase = ((phase % 1) + 1) % 1;
    return { utc, year, month, day, hours, mins, minutes, sunrise, sunset, phase, dayOfYear };
  }

  function lerpRgb(a, b, t) {
    return [
      Math.round(a[0] + (b[0] - a[0]) * t),
      Math.round(a[1] + (b[1] - a[1]) * t),
      Math.round(a[2] + (b[2] - a[2]) * t)
    ];
  }

  function rgbCss(c) {
    return `rgb(${c[0]},${c[1]},${c[2]})`;
  }

  function computeGroveSky(info) {
    const minutes = info.minutes;
    const sunrise = info.sunrise;
    const sunset = info.sunset;
    const keys = [
      { t: 0, p: PIXEL_SKY.night },
      { t: sunrise - 85, p: PIXEL_SKY.lateNight },
      { t: sunrise, p: PIXEL_SKY.sunrise },
      { t: sunrise + 80, p: PIXEL_SKY.morning },
      { t: 720, p: PIXEL_SKY.day },
      { t: sunset - 100, p: PIXEL_SKY.afternoon },
      { t: sunset, p: PIXEL_SKY.sunset },
      { t: sunset + 65, p: PIXEL_SKY.dusk },
      { t: sunset + 150, p: PIXEL_SKY.night },
      { t: 1440, p: PIXEL_SKY.night }
    ];
    let a = keys[0];
    let b = keys[1];
    for (let i = 0; i < keys.length - 1; i++) {
      if (minutes >= keys[i].t && minutes <= keys[i + 1].t) { a = keys[i]; b = keys[i + 1]; break; }
    }
    const f = b.t === a.t ? 0 : clamp((minutes - a.t) / (b.t - a.t), 0, 1);
    const pal = {};
    for (const key of ['top', 'mid', 'low', 'deep']) {
      pal[key] = lerpRgb(hexToRgbTuple(a.p[key]), hexToRgbTuple(b.p[key]), f);
    }
    const bands = [];
    for (let i = 0; i < 14; i++) {
      let c;
      if (i <= 6) c = lerpRgb(pal.top, pal.mid, i / 6);
      else if (i <= 9) c = lerpRgb(pal.mid, pal.low, (i - 6) / 3);
      else c = lerpRgb(pal.low, pal.deep, (i - 9) / 5);
      bands.push(c);
    }

    const daylight = clamp((minutes - (sunrise - 45)) / 90, 0, 1) * clamp(((sunset + 45) - minutes) / 90, 0, 1);
    const twilight = clamp(
      Math.max(0, 1 - Math.abs(minutes - sunrise) / 75) + Math.max(0, 1 - Math.abs(minutes - sunset) / 75),
      0, 1
    );
    const dayLength = sunset - sunrise;
    const sunP = clamp((minutes - sunrise) / dayLength, 0, 1);
    const moonP = (((minutes - sunset + 1440) % 1440) / (1440 - dayLength));
    const sunVisible = minutes >= sunrise && minutes < sunset;
    const horizonY = 154;
    const sunPos = { x: 58 + 364 * sunP, y: horizonY - Math.sin(Math.PI * sunP) * 104 };
    const moonPos = { x: 52 + 376 * clamp(moonP, 0, 1), y: horizonY - Math.sin(Math.PI * clamp(moonP, 0, 1)) * 108 };

    const cloudBase = mixHex(mixHex('#223248', '#c6dae8', daylight), '#e6a27c', twilight * 0.62);
    const cloudHighlight = mixHex(mixHex('#34475f', '#eef6fb', daylight), '#ffd680', twilight * 0.55);

    let phaseLabel = 'Night';
    if (Math.abs(minutes - sunrise) <= 50) phaseLabel = 'Sunrise';
    else if (Math.abs(minutes - sunset) <= 45) phaseLabel = 'Sunset';
    else if (minutes > sunrise - 85 && minutes < sunrise - 50) phaseLabel = 'Dawn';
    else if (minutes > sunset + 45 && minutes < sunset + 150) phaseLabel = 'Dusk';
    else if (sunVisible) phaseLabel = 'Day';

    return {
      bands, daylight, twilight, sunVisible, sunPos, moonPos, phase: info.phase,
      starAlpha: clamp((1 - daylight) * 1.15, 0, 1),
      nightAlpha: (1 - daylight) * 0.34,
      twilightAlpha: twilight * 0.13,
      cloudBase, cloudHighlight, phaseLabel
    };
  }

  function updateGroveSkyStatus(info, sky) {
    if (!els.groveClock) return;
    const clock = `${pad2(info.hours)}:${pad2(info.mins)} IST`;
    if (els.groveClock.textContent !== clock) els.groveClock.textContent = clock;
    if (els.grovePhase.textContent !== sky.phaseLabel) els.grovePhase.textContent = sky.phaseLabel;
    if (els.grovePhase.parentElement) {
      els.grovePhase.parentElement.setAttribute('aria-label', `${sky.phaseLabel} in India, ${clock}`);
    }
  }

  /* ------------------------------------------------------------------------
     Occasional grove weather: short rain or snow showers, chosen by IST season
     ------------------------------------------------------------------------ */
  const GROVE_WEATHER = {
    firstMs: 7000,      // first shower starts 7s after opening the grove
    periodMs: 90000,    // then one shower opportunity every 90s
    durationMs: 24000,  // each shower lasts 24s, with soft fades
    fadeInMs: 5000,
    fadeOutMs: 6000
  };

  function groveWeatherKind(info, cycle) {
    const month = info.month;
    const winter = month === 10 || month === 11 || month === 0 || month === 1;
    const monsoon = month >= 5 && month <= 8;
    const seed = pixelHash(info.year * 13 + info.day * 7 + (month + 1) * 3, cycle + 5, 23);
    if (monsoon) return 'rain';
    if (winter) return seed < 0.8 ? 'snow' : 'rain';
    return seed < 0.6 ? 'rain' : 'snow';
  }

  function getGroveWeather(info, elapsed, still) {
    const idle = { active: false, type: null, intensity: 0, cycle: 0, label: '' };
    if (still) return idle;
    const t = elapsed - GROVE_WEATHER.firstMs;
    if (t < 0) return idle;
    const cycle = Math.floor(t / GROVE_WEATHER.periodMs);
    const local = t % GROVE_WEATHER.periodMs;
    if (local >= GROVE_WEATHER.durationMs) return { ...idle, cycle };
    const fadeIn = clamp(local / GROVE_WEATHER.fadeInMs, 0, 1);
    const fadeOut = clamp((GROVE_WEATHER.durationMs - local) / GROVE_WEATHER.fadeOutMs, 0, 1);
    const ramp = Math.min(fadeIn, fadeOut);
    const intensity = ramp * ramp * (3 - 2 * ramp);
    const type = groveWeatherKind(info, cycle);
    return { active: true, type, intensity, cycle, label: type === 'rain' ? 'Rain' : 'Snow' };
  }

  // Weather follows the field you are looking at: Snowy Taiga has a steady, gentle snowfall that
  // never stops, while every other biome only gets the occasional short shower (a desert shower
  // is always rain, never snow).
  function getGroveWeatherFor(biome, info, elapsed, still) {
    if (still) return { active: false, type: null, intensity: 0, cycle: 0, label: '', steady: false };
    if (biome === 'snow') {
      const swell = 0.5 + 0.5 * Math.sin(elapsed / 5600);
      return { active: true, type: 'snow', intensity: 0.44 + 0.2 * swell, cycle: -1, label: 'Snow', steady: true };
    }
    const weather = getGroveWeather(info, elapsed, still);
    if (weather.active && weather.type === 'snow' && biome === 'desert') return { ...weather, type: 'rain', label: 'Rain' };
    return weather;
  }

  function applyGroveWeatherToSky(sky, weather) {
    if (!weather || !weather.active) return sky;
    const w = weather.intensity;
    const rain = weather.type === 'rain';
    const day = sky.daylight;
    const baseTarget = rain
      ? lerpRgb([20, 30, 46], [82, 96, 116], day)
      : lerpRgb([54, 68, 92], [184, 196, 212], day);
    const highTarget = rain
      ? lerpRgb([34, 46, 64], [124, 138, 156], day)
      : lerpRgb([82, 96, 118], [224, 232, 240], day);
    sky.cloudBase = mixHex(sky.cloudBase, rgbCss(baseTarget), w * (rain ? 0.8 : 0.68));
    sky.cloudHighlight = mixHex(sky.cloudHighlight, rgbCss(highTarget), w * (rain ? 0.7 : 0.58));
    const bandTarget = rain
      ? lerpRgb([22, 32, 48], [96, 110, 130], day)
      : lerpRgb([44, 56, 78], [176, 190, 206], day);
    const bandAmount = w * (rain ? 0.26 : 0.15);
    sky.bands = sky.bands.map((c) => lerpRgb(c, bandTarget, bandAmount));
    sky.starAlpha *= 1 - w * (rain ? 0.85 : 0.65);
    return sky;
  }

  function drawGroveSun(ctx, x, y, time, daylight) {
    const P = PIXEL_COLORS;
    const cx = Math.round(x);
    const cy = Math.round(y);
    // Dithered glow
    const glowAlpha = (0.16 + daylight * 0.08).toFixed(3);
    for (let dy = -36; dy <= 36; dy += 2) {
      for (let dx = -36; dx <= 36; dx += 2) {
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 19 && dist < 33 && (((dx / 2 + dy / 2) & 1) === 0)) {
          ctx.fillStyle = `rgba(242, 209, 92, ${glowAlpha})`;
          ctx.fillRect(cx + dx, cy + dy, 2, 2);
        }
      }
    }
    // Rotating pixel rays
    const rayShift = Math.floor(time / 520) % 2;
    for (let i = 0; i < 8; i++) {
      const ang = (i * Math.PI) / 4 + (rayShift ? Math.PI / 8 : 0);
      for (let k = 0; k < 2; k++) {
        const rx = Math.round(cx + Math.cos(ang) * (25 + k * 5));
        const ry = Math.round(cy + Math.sin(ang) * (25 + k * 5));
        ctx.fillStyle = k === 0 ? P.yellowLight : P.yellow;
        ctx.fillRect(rx & ~1, ry & ~1, 2, 2);
      }
    }
    // Pixel disc
    for (let dy = -18; dy <= 18; dy += 2) {
      for (let dx = -18; dx <= 18; dx += 2) {
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > 17) continue;
        ctx.fillStyle = P.yellow;
        if (dist <= 11 && dx + dy < -2) ctx.fillStyle = P.yellowLight;
        if (dx + dy > 13) ctx.fillStyle = P.yellowDark;
        ctx.fillRect(cx + dx, cy + dy, 2, 2);
      }
    }
    ctx.fillStyle = P.white;
    ctx.fillRect(cx - 8, cy - 8, 4, 4);
    ctx.fillRect(cx - 10, cy - 4, 2, 2);
  }

  function drawGroveMoon(ctx, x, y, phase, twilight) {
    const cx = Math.round(x);
    const cy = Math.round(y);
    const illumination = 0.5 - 0.5 * Math.cos(2 * Math.PI * phase);
    if (illumination > 0.04) {
      const haloAlpha = (0.2 * (0.3 + 0.7 * illumination)).toFixed(3);
      for (let dy = -36; dy <= 36; dy += 2) {
        for (let dx = -36; dx <= 36; dx += 2) {
          const dist = Math.sqrt(dx * dx + dy * dy);
          if (dist > 18 && dist < 32 && (((dx / 2 + dy / 2) & 1) === 0)) {
            ctx.fillStyle = `rgba(215, 221, 209, ${haloAlpha})`;
            ctx.fillRect(cx + dx, cy + dy, 2, 2);
          }
        }
      }
    }
    if (!grove.moonCanvas) {
      grove.moonCanvas = document.createElement('canvas');
      grove.moonCanvas.width = 52;
      grove.moonCanvas.height = 52;
    }
    const mctx = grove.moonCanvas.getContext('2d');
    mctx.clearRect(0, 0, 52, 52);
    mctx.imageSmoothingEnabled = false;
    const mc = 26;
    const radius = 16;
    for (let dy = -20; dy <= 20; dy += 2) {
      for (let dx = -20; dx <= 20; dx += 2) {
        const dist = Math.sqrt(dx * dx + dy * dy);
        if (dist > radius) continue;
        mctx.fillStyle = '#e9e6d6';
        if (dist <= 10 && dx + dy < -3) mctx.fillStyle = '#fbf8e8';
        if (dx + dy > 12) mctx.fillStyle = '#b9b6a7';
        mctx.fillRect(mc + dx, mc + dy, 2, 2);
      }
    }
    mctx.fillStyle = '#b9b6a7';
    mctx.fillRect(mc - 8, mc - 6, 4, 4);
    mctx.fillRect(mc + 4, mc + 4, 6, 4);
    mctx.fillRect(mc - 2, mc + 9, 3, 3);
    mctx.fillRect(mc + 8, mc - 6, 3, 3);
    mctx.fillStyle = '#fbf8e8';
    mctx.fillRect(mc - 10, mc - 9, 3, 3);
    mctx.fillRect(mc + 2, mc + 1, 2, 2);

    // Real lunar phase: carve the unlit part with a moving shadow disc.
    const k = phase <= 0.5 ? phase * 2 : (1 - phase) * 2;
    const offset = Math.round(k * (radius * 2 + 3));
    const shadowCenter = phase <= 0.5 ? -offset : offset;
    for (let dy = -20; dy <= 20; dy += 2) {
      for (let dx = -20; dx <= 20; dx += 2) {
        const sx = dx - shadowCenter;
        if (sx * sx + dy * dy <= (radius + 0.5) * (radius + 0.5)) {
          mctx.clearRect(mc + dx, mc + dy, 2, 2);
        }
      }
    }
    ctx.drawImage(grove.moonCanvas, cx - 26, cy - 26);
  }

  function drawGroveSky(ctx, world, time, sky, weather) {
    const P = PIXEL_COLORS;
    const storm = weather && weather.active ? weather.intensity : 0;
    const rain = Boolean(weather && weather.type === 'rain');
    const bandH = 20;
    for (let i = 0; i < 14; i++) {
      ctx.fillStyle = rgbCss(sky.bands[i]);
      ctx.fillRect(0, i * bandH, 480, bandH);
    }
    for (let i = 1; i < 14; i++) {
      ctx.fillStyle = rgbCss(sky.bands[i]);
      for (let x = (i % 2) * 2; x < 480; x += 4) ctx.fillRect(x, i * bandH - 1, 2, 2);
    }

    if (sky.starAlpha > 0.03) {
      for (const star of world.stars) {
        const twinkle = (Math.sin(time * 0.0018 + star.phase) + 1) / 2;
        if (twinkle < 0.24) continue;
        ctx.globalAlpha = sky.starAlpha * (0.42 + twinkle * 0.58);
        ctx.fillStyle = star.warm ? P.yellowLight : (twinkle > 0.64 ? P.white : P.grayLight);
        ctx.fillRect(star.x, star.y, star.size, star.size);
        if (star.size === 2 && twinkle > 0.82) {
          ctx.fillRect(star.x - 2, star.y, 1, 1);
          ctx.fillRect(star.x + 3, star.y, 1, 1);
        }
      }
      ctx.globalAlpha = 1;
    }

    // Distant islets and low mist sit behind the sun / moon.
    drawGroveFarIslet(ctx, 58, 150, 0.82, 0, sky);
    drawGroveFarIslet(ctx, 434, 140, 0.62, 1, sky);
    drawGroveCloud(ctx, 18, 238, 0.56, false, sky.cloudBase, sky.cloudHighlight);
    drawGroveCloud(ctx, 366, 246, 0.62, false, sky.cloudBase, sky.cloudHighlight);

    if (storm > 0.004) ctx.globalAlpha = 1 - storm * (rain ? 0.68 : 0.48);
    if (sky.sunVisible) drawGroveSun(ctx, sky.sunPos.x, sky.sunPos.y, time, sky.daylight);
    else drawGroveMoon(ctx, sky.moonPos.x, sky.moonPos.y, sky.phase, sky.twilight);
    ctx.globalAlpha = 1;

    const clouds = [
      { base: 34, y: 30, scale: 1, speed: 0.0032 },
      { base: 262, y: 86, scale: 0.72, speed: 0.0022 },
      { base: 414, y: 118, scale: 0.55, speed: 0.0016 }
    ];
    if (storm > 0.004) {
      clouds.push({ base: 118, y: 14, scale: 0.96, speed: 0.0027, weather: true });
      clouds.push({ base: 336, y: 54, scale: 0.82, speed: 0.0021, weather: true });
    }
    for (const cloud of clouds) {
      const x = ((cloud.base + time * cloud.speed) % 560) - 70;
      ctx.globalAlpha = cloud.weather ? clamp(storm * 1.15, 0, 1) : 1;
      drawGroveCloud(ctx, Math.round(x), cloud.y, cloud.scale, true, sky.cloudBase, sky.cloudHighlight);
    }
    ctx.globalAlpha = 1;

    // A soft full-sky wash ties the overcast clouds, dimmed sun/moon and stars together.
    if (storm > 0.004) {
      ctx.fillStyle = rain
        ? `rgba(38, 52, 74, ${(0.14 * storm).toFixed(3)})`
        : `rgba(206, 220, 236, ${(0.08 * storm).toFixed(3)})`;
      ctx.fillRect(0, 0, 480, 280);
    }
  }

  function drawGroveCloud(ctx, x, y, scale, highlight, baseColor, highlightColor) {
    const blocks = [
      [0, 4, 44, 6], [8, 0, 26, 6], [22, 2, 18, 4], [4, 9, 34, 4]
    ];
    for (const [bx, by, bw, bh] of blocks) {
      const rx = Math.round(x + bx * scale);
      const ry = Math.round(y + by * scale);
      const rw = Math.max(2, Math.round(bw * scale));
      const rh = Math.max(2, Math.round(bh * scale));
      ctx.fillStyle = baseColor;
      ctx.fillRect(rx, ry, rw, rh);
      if (highlight) {
        ctx.fillStyle = highlightColor;
        ctx.fillRect(rx + 2, ry, Math.max(2, rw - 10), 2);
      }
    }
  }

  function drawGroveFarIslet(ctx, cx, cy, scale, variant, sky) {
    const P = PIXEL_COLORS;
    const day = sky ? sky.daylight : 0;
    const tw = sky ? sky.twilight : 0;
    const topA = mixHex(mixHex('#1c3438', '#5f9e78', day), '#e19876', tw * 0.45);
    const topB = mixHex(mixHex('#183034', '#4f8c69', day), '#d5846a', tw * 0.45);
    const cliffA = mixHex(mixHex('#101c22', '#3d6070', day), '#7a5860', tw * 0.35);
    const cliffB = mixHex(mixHex('#0d181e', '#31505f', day), '#684952', tw * 0.35);
    const cliffC = mixHex(mixHex('#0a1318', '#27424f', day), '#553c45', tw * 0.35);
    const pineDark = mixHex('#2e5547', '#3f7c5a', day);
    const pineLight = mixHex('#3d6d52', '#5a9e70', day);
    const topRows = [10, 22, 34, 46, 56, 62, 66, 66, 60, 46];
    for (let i = 0; i < topRows.length; i++) {
      const w = Math.round(topRows[i] * scale);
      ctx.fillStyle = i < 3 ? topA : topB;
      ctx.fillRect(cx - (w >> 1), cy + Math.round(i * 3 * scale), w, Math.max(2, Math.round(3 * scale)));
    }
    const baseY = cy + Math.round(topRows.length * 3 * scale) - 2;
    const tiers = [[64, 6, cliffA], [48, 7, cliffB], [30, 6, cliffC]];
    let y = baseY;
    for (const [w, h, col] of tiers) {
      ctx.fillStyle = col;
      ctx.fillRect(cx - Math.round((w * scale) >> 1), y, Math.round(w * scale), Math.max(2, Math.round(h * scale)));
      y += Math.max(2, Math.round(h * scale));
    }
    // Tiny dark pines
    const trees = variant === 0 ? [[-16, -18], [10, -14], [24, -12]] : [[-8, -20], [12, -18]];
    for (const [dx, dy] of trees) {
      const tx = Math.round(cx + dx * scale);
      const ty = Math.round(cy + dy * scale);
      ctx.fillStyle = mixHex('#3c4543', '#5c6f66', day);
      ctx.fillRect(tx - 1, ty, 2, Math.round(6 * scale));
      ctx.fillStyle = pineDark;
      ctx.fillRect(tx - 5, ty - 8, 10, 5);
      ctx.fillRect(tx - 3, ty - 12, 6, 5);
      ctx.fillStyle = pineLight;
      ctx.fillRect(tx - 4, ty - 7, 2, 2);
      ctx.fillRect(tx - 2, ty - 11, 2, 2);
    }
  }

  function drawGroveProps(ctx, world) {
    const img = grove.assets && grove.assets.props;
    if (!img) return;
    const biome = GROVE_BIOMES[world.biome] || GROVE_BIOMES.meadow;
    const row = biome.propRow;
    for (const p of world.props) {
      const c = groveTileCenter(p.gx, p.gy);
      ctx.drawImage(img, p.col * 16, row * 16, 16, 16, c.x - 8 + p.ox, c.y + 4 - 16 + p.oy, 16, 16);
    }
  }

  // Water surface painted over a ground tile (procedural, so rivers and lakes of any shape work).
  // Snowy Taiga water is frozen: pale ice with cracks and a slow glint.
  function drawGroveWaterSurface(ctx, x, topY, gx, gy, time, frozen) {
    const P = PIXEL_COLORS;
    if (frozen) {
      fillGroveDiamond(ctx, x, topY, '#6fadd0');
      for (let r = 1; r < 15; r++) {
        const full = r < 8 ? (r + 1) * 4 : (16 - r) * 4;
        const w = full - 4;
        if (w > 0) {
          ctx.fillStyle = '#bfe4f3';
          ctx.fillRect(x - (w >> 1), topY + r, w, 1);
        }
      }
      ctx.fillStyle = '#e8f6fc';
      ctx.fillRect(x - 8, topY + 6, 5, 1);
      ctx.fillRect(x + 1, topY + 9, 4, 1);
      ctx.fillStyle = 'rgba(255, 255, 255, .8)';
      ctx.fillRect(x - 3, topY + 6, 1, 1);
      ctx.fillRect(x - 2, topY + 7, 1, 1);
      ctx.fillRect(x - 1, topY + 7, 1, 1);
      ctx.fillRect(x - 1, topY + 8, 1, 1);
      ctx.fillRect(x, topY + 9, 1, 1);
      ctx.fillRect(x + 1, topY + 10, 1, 1);
      if ((Math.floor(time / 900) + gx * 2 + gy) % 5 === 0) {
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(x + 3 - (gx % 3), topY + 7, 2, 1);
      }
      return;
    }
    fillGroveDiamond(ctx, x, topY, P.waterEdge);
    for (let r = 1; r < 15; r++) {
      const full = r < 8 ? (r + 1) * 4 : (16 - r) * 4;
      const w = full - 4;
      if (w > 0) {
        ctx.fillStyle = P.water;
        ctx.fillRect(x - (w >> 1), topY + r, w, 1);
      }
    }
    const shift = Math.floor(time / 260 + gx * 3 + gy * 2) % 5;
    ctx.fillStyle = P.waterLight;
    ctx.fillRect(x - 7 + shift, topY + 7, 4, 1);
    ctx.fillRect(x + 1 - ((shift + 2) % 4), topY + 11 + (gx % 2), 3, 1);
    ctx.fillStyle = P.waterSpark;
    if ((Math.floor(time / 620) + gx + gy) % 4 === 0) ctx.fillRect(x - 2, topY + 8, 2, 1);
  }

  // A little wooden plank bridge where a trail crosses a river tile.
  function drawGroveBridge(ctx, x, topY) {
    const rows = [4, 6, 8, 10, 10, 10, 10, 10, 8, 6, 4];
    // subtle shadow on the water
    ctx.fillStyle = 'rgba(6, 10, 8, .22)';
    ctx.fillRect(x - 8, topY + 13, 16, 2);
    for (let r = 0; r < rows.length; r++) {
      const half = rows[r];
      const yy = topY + 2 + r;
      ctx.fillStyle = r === 0 || r === rows.length - 1 ? '#5c3f22' : (r % 2 === 0 ? '#b98a4e' : '#9a6f3c');
      ctx.fillRect(x - half, yy, half * 2, 1);
      if (r > 0 && r < rows.length - 1) {
        ctx.fillStyle = '#d8b070';
        ctx.fillRect(x - half + 1, yy, Math.max(2, half - 2), 1);
      }
      // plank gaps
      if (r === 2 || r === 4 || r === 6 || r === 8) {
        ctx.fillStyle = 'rgba(70, 44, 20, .55)';
        ctx.fillRect(x - half + 1, yy, half * 2 - 2, 1);
      }
    }
    // corner posts
    ctx.fillStyle = '#5c3f22';
    ctx.fillRect(x - 11, topY + 3, 2, 6);
    ctx.fillRect(x + 9, topY + 3, 2, 6);
    ctx.fillStyle = '#d8b070';
    ctx.fillRect(x - 11, topY + 3, 2, 1);
    ctx.fillRect(x + 9, topY + 3, 2, 1);
  }

  function drawGroveIsland(ctx, entry, time) {
    const P = PIXEL_COLORS;
    const world = entry.world;
    const biome = GROVE_BIOMES[world.biome] || GROVE_BIOMES.meadow;
    const atlas = grove.assets && grove.assets.atlas;
    const biomeGround = grove.assets && grove.assets.ground;
    for (const [gx, gy] of world.ordered) {
      const top = groveTileTop(gx, gy);
      const x = top.x;
      const y = top.y;
      const missingSouth = !world.valid.has((gx) + ',' + (gy + 1));
      const missingEast = !world.valid.has((gx + 1) + ',' + (gy));
      const k = gx + ',' + gy;
      const isPond = world.pond.has(k);
      const isPath = world.pathSet.has(k);

      if (atlas) {
        if (world.home) {
          // Home field: the original crafted Meadow look (atlas pond sprites + overlay).
          const tile = isPond ? (GROVE_POND_SPRITES[k] || 44) : isPath ? grovePathTile(gx, gy) : groveGrassTile(gx, gy);
          drawGroveAtlasTile(ctx, tile, x, y);
          if (isPond) drawGrovePondOverlay(ctx, x, y, gx, gy, time);
        } else {
          // Added fields: ground tile first, then water / ice / bridges painted on top.
          if (!isPond && biome.groundRow >= 0 && biomeGround) {
            // Biome ground sheet: 4 grass variants in columns 0-3, 4 path variants in columns 4-7.
            const col = Math.floor(pixelHash(gx, gy, isPath ? 43 : 34) * 4);
            ctx.drawImage(biomeGround, ((isPath ? 4 : 0) + col) * 32, biome.groundRow * 32, 32, 32, x - 16, y, 32, 32);
          } else if (!isPond) {
            drawGroveAtlasTile(ctx, isPath ? grovePathTile(gx, gy) : groveGrassTile(gx, gy), x, y);
          } else if (biome.groundRow >= 0 && biomeGround) {
            // ground under the water so the block keeps its sides
            const col = Math.floor(pixelHash(gx, gy, 34) * 4);
            ctx.drawImage(biomeGround, col * 32, biome.groundRow * 32, 32, 32, x - 16, y, 32, 32);
          } else {
            drawGroveAtlasTile(ctx, groveGrassTile(gx, gy), x, y);
          }
          if (isPond) {
            drawGroveWaterSurface(ctx, x, y, gx, gy, time, world.frozen);
            if (world.bridgeSet.has(k)) drawGroveBridge(ctx, x, y);
          }
        }
        continue;
      }

      // Procedural fallback when the tile atlas is unavailable (Meadow palette only).
      if (missingSouth) drawGroveCliff(ctx, x, y, 'left', gx, gy);
      if (missingEast) drawGroveCliff(ctx, x, y, 'right', gx, gy);

      // Side faces (pixel-stepped extrusion)
      for (let i = 0; i < 8; i++) {
        const lx = x - 16 + i * 2;
        const ly = y + 8 + i;
        ctx.fillStyle = P.sideLeft;
        ctx.fillRect(lx, ly, 2, GROVE_TILE_D + 1);
        ctx.fillStyle = P.greenDeep;
        ctx.fillRect(lx, ly, 2, 2);

        const rx = x + i * 2;
        const ry = y + 15 - i;
        ctx.fillStyle = P.sideRight;
        ctx.fillRect(rx, ry, 2, GROVE_TILE_D + 1);
        ctx.fillStyle = '#3a6a43';
        ctx.fillRect(rx, ry, 2, 2);
      }

      if (isPond) {
        if (world.home) drawGrovePond(ctx, x, y, gx, gy, time);
        else drawGroveWaterSurface(ctx, x, y, gx, gy, time, world.frozen);
        if (world.bridgeSet.has(k)) drawGroveBridge(ctx, x, y);
      } else if (isPath) drawGrovePath(ctx, x, y, gx, gy);
      else drawGroveGrass(ctx, x, y, gx, gy, world);
    }
    drawGroveProps(ctx, world);
  }

  function drawGroveTreeSprite(ctx, img, sx, sy, x, y, scale, sapling, age) {
    const w = 64 * scale;
    const h = 80 * scale;
    if (sapling) {
      const progress = clamp(age / 300, 0.12, 1);
      ctx.save();
      ctx.beginPath();
      ctx.rect(x - w / 2, y - h + (1 - progress) * h, w, h * progress);
      ctx.clip();
      ctx.drawImage(img, sx, sy, 64, 80, x - w / 2, y - h, w, h);
      ctx.restore();
    } else {
      ctx.drawImage(img, sx, sy, 64, 80, x - w / 2, y - h, w, h);
    }
  }

  // Trees scale with the focus block they were earned from and grow the species of the field's biome:
  // Cherry Grove cherries, Autumn maples, Snowy Taiga snow pines, Desert cacti, Bamboo Forest bamboo,
  // Lavender Fields lavender trees and Mushroom Hollow giant mushrooms come from biome-trees.png;
  // Meadow's oak, pine, round and blossom trees come from the original five-colour trees.png.
  // biomeId (the field being drawn) wins over the stored kind so a dragged or legacy tree still matches its field.
  function drawGroveTree(ctx, x, y, tree, index, time, age, biomeId) {
    const kind = biomeId ? groveKindForBiome(biomeId, tree) : groveKindOf(tree);
    // Guard against a tree at the very back: shrink just enough that its crown stays on the canvas.
    const scale = Math.min(groveTreeScale(tree.minutes), Math.max(0.6, (y - 2) / 80));
    const sapling = age !== null && age < 300;
    const treesImg = grove.assets && grove.assets.trees;
    const biomeTrees = grove.assets && grove.assets.biomeTrees;
    const shadow = (half) => {
      ctx.fillStyle = 'rgba(6, 10, 8, .36)';
      ctx.fillRect(x - half * scale, y - 2, half * 2 * scale, 3);
      ctx.fillRect(x - half * 0.6 * scale, y - 4, half * 1.2 * scale, 2);
      ctx.fillRect(x - half * 1.3 * scale, y + 1, half * 2.6 * scale, 1);
    };
    if (GROVE_BIOME_TREE_ROW[kind] !== undefined && biomeTrees) {
      const row = GROVE_BIOME_TREE_ROW[kind];
      const col = ((Number(tree.variant) || 0) % 4 + 4) % 4;
      shadow(kind === 'cactus' ? 9 : 12);
      drawGroveTreeSprite(ctx, biomeTrees, col * 64, row * 80, x, y, scale, sapling, age);
      return;
    }
    if (!treesImg) {
      ctx.save();
      ctx.translate(x, y);
      ctx.scale(scale, scale);
      drawGroveTreeProcedural(ctx, 0, 0, tree, index, time, sapling);
      ctx.restore();
      return;
    }
    const col = Math.max(0, GROVE_TREE_COLORS.indexOf(tree.color));
    const row = GROVE_MEADOW_TREE_ROW[kind] !== undefined ? GROVE_MEADOW_TREE_ROW[kind]
      : kind === 'cherry' || kind === 'lavender' ? 3 : kind === 'snowpine' || kind === 'bamboo' ? 0 : 2;
    shadow(13);
    drawGroveTreeSprite(ctx, treesImg, col * 64, row * 80, x, y, scale, sapling, age);
  }

  // Stones: meadow rocks keep the original sheet; each added biome has its own recoloured row
  // in biome-rocks.png (rosy stone, autumn brown, frosted ice-blue, sandstone).
  function drawGroveRock(ctx, x, y, index, biomeId) {
    const rocksImg = grove.assets && grove.assets.rocks;
    const biomeRocks = grove.assets && grove.assets.biomeRocks;
    const row = GROVE_ROCK_ROW[biomeId];
    const col = ((Number(index) || 0) % 4 + 4) % 4;
    ctx.fillStyle = 'rgba(6, 10, 8, .32)';
    ctx.fillRect(x - 9, y - 2, 18, 3);
    ctx.fillRect(x - 5, y - 4, 10, 2);
    if (row !== undefined && biomeRocks) {
      ctx.drawImage(biomeRocks, col * 32, row * 32, 32, 32, x - 16, y - 32, 32, 32);
    } else if (rocksImg) {
      ctx.drawImage(rocksImg, col * 32, 0, 32, 32, x - 16, y - 32, 32, 32);
    }
  }

  // Isometric hills / peaks / mountains from peaks.png: drawn so the sprite's diamond base sits
  // exactly on the tile grid (1 tile for a hill, the 2×2 block for a peak or mountain).
  // (x, y) is the base centre: the tile centre for hills, the 2×2 block centre for bigger peaks.
  function drawGrovePeak(ctx, x, y, biomeId, size) {
    const sheet = grove.assets && grove.assets.peaks;
    const row = GROVE_BIOME_INDEX[biomeId];
    if (!sheet || row === undefined) return;
    const col = clamp(Number(size) || 0, 0, 2);
    ctx.drawImage(sheet, col * 64, row * 72, 64, 72, x - 32, y - 56, 64, 72);
  }

  function drawGroveTreeProcedural(ctx, x, y, tree, index, time, sapling) {
    const P = PIXEL_COLORS;
    const c = groveTreePalette(tree.color);

    // Pixel shadow
    ctx.fillStyle = 'rgba(6, 10, 8, .36)';
    ctx.fillRect(x - 8, y - 1, 16, 3);
    ctx.fillRect(x - 5, y - 3, 10, 2);
    ctx.fillRect(x - 10, y + 2, 20, 1);

    if (sapling) {
      ctx.fillStyle = P.yellowDark;
      ctx.fillRect(x - 1, y - 6, 2, 6);
      ctx.fillStyle = c.base;
      ctx.fillRect(x - 5, y - 10, 5, 3);
      ctx.fillRect(x + 1, y - 12, 4, 3);
      ctx.fillRect(x - 2, y - 13, 4, 3);
      ctx.fillStyle = c.light;
      ctx.fillRect(x - 4, y - 10, 3, 2);
      ctx.fillRect(x + 2, y - 12, 2, 2);
      ctx.fillStyle = P.yellowLight;
      ctx.fillRect(x + 5, y - 16, 2, 2);
      return;
    }

    // Trunk (golden olive)
    ctx.fillStyle = '#6c6037';
    ctx.fillRect(x - 2, y - 13, 4, 13);
    ctx.fillStyle = '#ab9445';
    ctx.fillRect(x - 1, y - 13, 2, 12);
    ctx.fillStyle = P.yellowDark;
    ctx.fillRect(x - 2, y - 2, 2, 2);

    const sway = Math.sin(time * 0.0016 + index * 1.7) > 0.7 ? 1 : 0;
    const sx = x + sway;
    const species = Number(tree.species) % 4;

    if (species === 0) {
      // Oak: round pixel canopy
      const rows = [8, 14, 18, 24, 28, 28, 26, 22, 16, 10];
      const topY = y - 13 - rows.length * 3;
      rows.forEach((w, i) => {
        ctx.fillStyle = c.base;
        ctx.fillRect(sx - (w >> 1), topY + i * 3, w, 3);
      });
      ctx.fillStyle = c.light;
      ctx.fillRect(sx - 9, topY + 6, 5, 4);
      ctx.fillRect(sx - 11, topY + 12, 4, 3);
      ctx.fillRect(sx - 6, topY + 3, 4, 2);
      ctx.fillStyle = c.lighter;
      ctx.fillRect(sx - 8, topY + 6, 2, 2);
      ctx.fillRect(sx - 6, topY + 3, 2, 2);
      ctx.fillStyle = c.dark;
      ctx.fillRect(sx + 5, topY + 15, 7, 6);
      ctx.fillRect(sx + 2, topY + 22, 8, 4);
      ctx.fillRect(sx + 8, topY + 9, 4, 4);
      ctx.fillStyle = c.deep;
      ctx.fillRect(sx + 5, topY + 24, 6, 2);
      ctx.fillRect(sx + 9, topY + 18, 3, 3);
      ctx.fillStyle = tree.color === 'yellow' ? P.red : P.yellow;
      ctx.fillRect(sx - 2, topY + 10, 2, 2);
      ctx.fillRect(sx + 4, topY + 19, 2, 2);
    } else if (species === 1) {
      // Pine: three pixel tiers
      const tiers = [
        { top: y - 52, widths: [4, 8, 12], h: 4 },
        { top: y - 40, widths: [8, 14, 20], h: 4 },
        { top: y - 28, widths: [14, 22, 28], h: 4 }
      ];
      for (const tier of tiers) {
        tier.widths.forEach((w, i) => {
          const yy = tier.top + i * tier.h;
          ctx.fillStyle = c.base;
          ctx.fillRect(sx - (w >> 1), yy, w, tier.h + 1);
          if (w >= 8) {
            ctx.fillStyle = c.dark;
            ctx.fillRect(sx + (w >> 1) - 3, yy, 3, tier.h + 1);
            ctx.fillStyle = c.light;
            ctx.fillRect(sx - (w >> 1) + 1, yy, Math.min(3, (w >> 1) - 1), 2);
          }
        });
      }
      ctx.fillStyle = c.lighter;
      ctx.fillRect(sx - 2, y - 52, 2, 2);
      ctx.fillStyle = P.yellow;
      ctx.fillRect(sx - 5, y - 34, 2, 2);
      ctx.fillRect(sx + 3, y - 22, 2, 2);
    } else if (species === 2) {
      // Poplar: tall narrow canopy
      const rows = [6, 8, 10, 12, 14, 14, 12, 12, 10, 8, 6];
      const topY = y - 13 - rows.length * 4;
      rows.forEach((w, i) => {
        ctx.fillStyle = c.base;
        ctx.fillRect(sx - (w >> 1), topY + i * 4, w, 4);
      });
      ctx.fillStyle = c.light;
      ctx.fillRect(sx - 4, topY + 8, 3, 10);
      ctx.fillRect(sx - 3, topY + 4, 2, 4);
      ctx.fillStyle = c.dark;
      ctx.fillRect(sx + 2, topY + 18, 4, 14);
      ctx.fillRect(sx + 1, topY + 34, 4, 6);
      ctx.fillStyle = c.lighter;
      ctx.fillRect(sx - 2, topY + 2, 2, 4);
    } else {
      // Blossom / berry tree
      const rows = [6, 10, 14, 18, 22, 22, 20, 16, 10];
      const topY = y - 13 - rows.length * 3;
      rows.forEach((w, i) => {
        ctx.fillStyle = c.base;
        ctx.fillRect(sx - (w >> 1), topY + i * 3, w, 3);
      });
      ctx.fillStyle = c.light;
      ctx.fillRect(sx - 7, topY + 9, 5, 4);
      ctx.fillRect(sx - 4, topY + 6, 4, 3);
      ctx.fillStyle = c.lighter;
      ctx.fillRect(sx - 6, topY + 9, 2, 2);
      ctx.fillStyle = c.dark;
      ctx.fillRect(sx + 4, topY + 13, 6, 5);
      ctx.fillRect(sx + 1, topY + 21, 6, 3);
      const accent = (tree.color === 'yellow' || tree.color === 'gray') ? P.red : P.yellow;
      ctx.fillStyle = accent;
      for (const [dx, dy] of [[-5, 12], [3, 8], [6, 18], [-2, 20], [0, 13], [7, 12]]) {
        ctx.fillRect(sx + dx, topY + dy, 2, 2);
      }
    }
  }

  // A tiny blocky gardener inspired by Minecraft Steve: brown hair and tan face,
  // teal shirt, indigo trousers and dark shoes. He lives on the currently selected
  // field (in every biome) and patrols a few pixels back and forth, swinging his
  // arms and legs; reduced motion keeps him standing still.
  function drawGroveHero(ctx, x, y, time, still) {
    const unit = 2;
    const moving = !still;
    const cycle = time / 2300;
    const travel = moving ? Math.sin(cycle) : 0;
    const dx = Math.round(travel * 8);
    const facing = moving && Math.cos(cycle) < 0 ? -1 : 1;
    const walking = moving && Math.abs(Math.cos(cycle)) > 0.28;
    const stride = walking ? Math.round(Math.sin(time / 105)) : 0;
    const bob = moving ? (walking ? (stride !== 0 ? 1 : 0) : (Math.floor(time / 620) % 2)) : 0;

    // Ground shadow stays under his tile while the body steps left and right.
    ctx.fillStyle = 'rgba(6, 10, 8, .4)';
    ctx.fillRect(x - 8, y - 1, 16, 3);
    ctx.fillRect(x - 5, y - 3, 10, 2);

    const C = {
      hair: '#3b2a1e', skin: '#c98f5f', skinShade: '#ab7046', eyeW: '#f4f7ef', eyeB: '#3a55b0',
      mouth: '#6d4527', shirt: '#25a7a0', shirtShade: '#1b7f7a', pants: '#3c4fae', pantsShade: '#2c3b84', shoe: '#3c3c44'
    };
    ctx.save();
    ctx.translate(x + dx, y - bob);
    if (facing < 0) ctx.scale(-1, 1);
    const ox = -12;
    const oy = -32;
    const rect = (cx, cy, w, h, color) => {
      ctx.fillStyle = color;
      ctx.fillRect(ox + cx * unit, oy + cy * unit, w * unit, h * unit);
    };

    // Legs (indigo trousers + dark shoes), stepping opposite each other.
    const legShift = stride * 2;
    ctx.fillStyle = C.pants;
    ctx.fillRect(ox + 3 * unit - legShift, oy + 11 * unit, 3 * unit, 4 * unit);
    ctx.fillStyle = C.pantsShade;
    ctx.fillRect(ox + 3 * unit - legShift, oy + 11 * unit, unit, 4 * unit);
    ctx.fillStyle = C.shoe;
    ctx.fillRect(ox + 3 * unit - legShift, oy + 15 * unit, 3 * unit, unit);
    ctx.fillStyle = C.pants;
    ctx.fillRect(ox + 6 * unit + legShift, oy + 11 * unit, 3 * unit, 4 * unit);
    ctx.fillStyle = C.pantsShade;
    ctx.fillRect(ox + 8 * unit + legShift, oy + 11 * unit, unit, 4 * unit);
    ctx.fillStyle = C.shoe;
    ctx.fillRect(ox + 6 * unit + legShift, oy + 15 * unit, 3 * unit, unit);

    // Teal torso with a lighter top seam and darker hem.
    rect(3, 7, 6, 4, C.shirt);
    rect(3, 7, 6, 1, C.shirtShade);
    rect(3, 10, 6, 1, C.shirtShade);

    // Arms: teal short sleeves + tan forearms, swinging opposite the legs.
    const armLift = stride * unit;
    ctx.fillStyle = C.shirt;
    ctx.fillRect(ox + 1 * unit, oy + 7 * unit - armLift, 2 * unit, 2 * unit);
    ctx.fillStyle = C.skin;
    ctx.fillRect(ox + 1 * unit, oy + 9 * unit - armLift, 2 * unit, 2 * unit);
    ctx.fillStyle = C.shirt;
    ctx.fillRect(ox + 9 * unit, oy + 7 * unit + armLift, 2 * unit, 2 * unit);
    ctx.fillStyle = C.skin;
    ctx.fillRect(ox + 9 * unit, oy + 9 * unit + armLift, 2 * unit, 2 * unit);

    // Blocky head: brown hair cap and sideburns, tan face, white/blue Steve eyes.
    rect(2, 0, 8, 2, C.hair);
    rect(2, 2, 1, 5, C.hair);
    rect(9, 2, 1, 5, C.hair);
    rect(3, 2, 6, 5, C.skin);
    rect(3, 3, 1, 1, C.eyeW);
    rect(4, 3, 1, 1, C.eyeB);
    rect(5, 3, 2, 1, C.skin);
    rect(7, 3, 1, 1, C.eyeB);
    rect(8, 3, 1, 1, C.eyeW);
    rect(5, 4, 2, 1, C.skinShade);
    rect(3, 5, 2, 1, C.skin);
    rect(5, 5, 2, 1, C.mouth);
    rect(7, 5, 2, 1, C.skin);
    rect(3, 6, 6, 1, C.skinShade);
    rect(4, 6, 4, 1, C.mouth);

    ctx.restore();
  }

  function drawGroveCampfire(ctx, x, y, time) {
    const P = PIXEL_COLORS;
    ctx.fillStyle = 'rgba(6, 10, 8, .35)';
    ctx.fillRect(x - 9, y - 1, 18, 3);
    ctx.fillRect(x - 6, y - 3, 12, 2);
    ctx.fillStyle = P.grayDeep;
    ctx.fillRect(x - 10, y - 2, 4, 3);
    ctx.fillRect(x + 6, y - 2, 4, 3);
    ctx.fillRect(x - 4, y + 1, 8, 2);
    ctx.fillStyle = P.grayDark;
    ctx.fillRect(x - 7, y - 4, 5, 3);
    ctx.fillRect(x + 2, y - 4, 5, 3);
    ctx.fillStyle = P.grayLight;
    ctx.fillRect(x - 6, y - 4, 3, 1);
    ctx.fillRect(x + 3, y - 4, 3, 1);

    const f = Math.floor(time / 140) % 3;
    const fy = y - 12;
    ctx.fillStyle = P.red;
    ctx.fillRect(x - 4, fy + 4, 8, 5);
    ctx.fillRect(x - 2, fy + 1, 4, 4);
    ctx.fillRect(x - 3 + (f === 0 ? 1 : 0), fy - 2, 4, 4);
    ctx.fillStyle = P.yellow;
    ctx.fillRect(x - 2, fy + 5, 4, 4);
    ctx.fillRect(x - 1, fy + 2, 2, 4);
    ctx.fillRect(x, fy - 3 - (f === 1 ? 1 : 0), 2, 3);
    ctx.fillStyle = P.yellowLight;
    ctx.fillRect(x - 1, fy + 7, 2, 2);

    const sp = (time * 0.02) % 14;
    ctx.fillStyle = P.yellow;
    ctx.fillRect(Math.round(x + 2 - f * 2), Math.round(fy - 6 - sp * 0.5), 1, 1);
    ctx.fillStyle = P.red;
    ctx.fillRect(Math.round(x - 4 + f), Math.round(fy - 9 - sp * 0.3), 1, 1);
  }

  // Chai stays in exactly one place when sent away: the Chai card's preview room.
  // The garden never draws her on an island, so she can never appear in two places.
  // Kept as a compatibility helper for TDTBCat.runtime.groveCat (always null now).
  function groveCatPose() {
    return null;
  }

  function drawGroveCat(ctx, pose, time, still) {
    const x = Math.round(pose.x);
    const y = Math.round(pose.y);
    ctx.fillStyle = 'rgba(6, 10, 8, .34)';
    ctx.fillRect(x - 11, y - 1, 22, 3);
    ctx.fillRect(x - 7, y - 3, 14, 2);
    drawCatSpriteInto(ctx, pose.sheet, pose.frame, pose.facing, x, y, 1, -40, -48);
    const bob = still ? 0 : Math.round(Math.sin(time / 430) * 1.5);
    const fx = x - 6;
    const fy = Math.round(y - 48 + bob);
    drawCatSadFaceInto(ctx, fx, fy, 1);
    // A slow blue tear from the sad face's right eye.
    const tp = still ? 0.4 : (time / 1500) % 1;
    ctx.fillStyle = Math.floor(time / 1500) % 2 === 0 ? '#7fbcf5' : '#c2e3ff';
    ctx.fillRect(fx + 10, Math.round(fy + 6 + tp * 10), 1, 2);
  }

  function drawGroveButterflies(ctx, world, time) {
    const sheet = grove.assets && grove.assets.critters;
    if (!sheet) return;
    for (const b of world.butterflies) {
      const t = time * b.s1 + b.ph;
      const x = Math.round(b.ax + Math.sin(t) * b.r1 + Math.sin(t * 2.3 + 1) * 6);
      const y = Math.round(b.ay + Math.cos(t * 1.4) * b.r2 + Math.sin(t * 0.7) * 4);
      const frame = Math.floor(time / 150 + b.ph * 3) & 1;
      ctx.drawImage(sheet, (b.color * 2 + frame) * 8, 0, 8, 8, x - 4, y - 4, 8, 8);
    }
  }

  // A soft pixel diamond around one plot: selection (white, thin) or a drop target (coloured, filled).
  function drawGroveTileMarker(ctx, gx, gy, color, fill) {
    const top = groveTileTop(gx, gy);
    ctx.save();
    if (fill) {
      ctx.globalAlpha = 0.18;
      fillGroveDiamond(ctx, top.x, top.y, color);
    }
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = color;
    for (let i = 0; i <= 8; i += 2) {
      ctx.fillRect(top.x + i * 2 - 1, top.y + i, 3, 1);
      ctx.fillRect(top.x + i * 2 - 1, top.y + 16 - i, 3, 1);
      ctx.fillRect(top.x - i * 2 - 2, top.y + i, 3, 1);
      ctx.fillRect(top.x - i * 2 - 2, top.y + 16 - i, 3, 1);
    }
    ctx.restore();
  }

  // One field (island + its trees, rocks, gardener, markers) drawn in field-local buffer space.
  function drawGroveFieldLayer(ctx, entry, fieldIndex, treesHere, time, celebrateAge, still, sky, shiftX) {
    const P = PIXEL_COLORS;
    const world = entry.world;
    const isHome = fieldIndex === 0;
    drawGroveIsland(ctx, entry, time);

    const selected = grove.selectedTreeId ? treesHere.find((p) => p.tree.id === grove.selectedTreeId) : null;
    if (selected) drawGroveTileMarker(ctx, selected.gx, selected.gy, P.white, false);
    if (grove.drop && grove.drop.fieldIndex === fieldIndex) {
      drawGroveTileMarker(ctx, grove.drop.gx, grove.drop.gy, grove.drop.valid ? P.yellowLight : P.red, true);
    }

    const entities = [];
    world.rocks.forEach((rock, index) => {
      const c = groveTileCenter(rock.gx, rock.gy);
      entities.push({ type: 'rock', order: 0, depth: rock.gx + rock.gy + 0.01, x: c.x, y: c.y + 2, index: rock.variant, variant: rock.variant });
    });
    (world.peaks || []).forEach((peak) => {
      const c = groveTileCenter(peak.gx, peak.gy);
      const block = peak.size > 0;
      entities.push({
        type: 'peak', order: 0,
        depth: peak.gx + peak.gy + (block ? 0.98 : 0.03),
        x: c.x, y: c.y + (block ? 8 : 0), size: peak.size
      });
    });
    const draggingId = grove.drag && grove.drag.kind === 'tree' ? grove.drag.treeId : null;
    for (const p of treesHere) {
      if (p.tree.id === draggingId) continue;
      const c = groveTileCenter(p.gx, p.gy);
      entities.push({ type: 'tree', order: 1, depth: p.gx + p.gy, x: c.x, y: c.y + 2, tree: p.tree, index: p.index });
    }
    if (isHome) {
      const firePos = groveTileCenter(world.fire[0], world.fire[1]);
      entities.push({ type: 'fire', order: 2, depth: world.fire[0] + world.fire[1] + 0.15, x: firePos.x, y: firePos.y + 2 });
    }
    // One gardener, on the currently selected field only — he moves with the
    // biome selection and stands in every biome's island (never a second cat here).
    if (fieldIndex === grove.fieldIndex) {
      const heroPos = groveTileCenter(world.hero[0], world.hero[1]);
      entities.push({ type: 'hero', order: 3, depth: world.hero[0] + world.hero[1] + 0.25, x: heroPos.x, y: heroPos.y + 3 });
    }
    entities.sort((a, b) => a.depth - b.depth || a.x - b.x || a.order - b.order);

    for (const ent of entities) {
      if (ent.type === 'tree') {
        const age = grove.celebrateId === ent.tree.id ? celebrateAge : null;
        drawGroveTree(ctx, ent.x, ent.y, ent.tree, ent.index, time, still ? null : age, world.biome);
      } else if (ent.type === 'rock') {
        drawGroveRock(ctx, ent.x, ent.y, ent.index, world.biome);
      } else if (ent.type === 'peak') {
        drawGrovePeak(ctx, ent.x, ent.y, world.biome, ent.size);
      } else if (ent.type === 'fire') {
        drawGroveCampfire(ctx, ent.x, ent.y, time);
      } else if (ent.type === 'hero') {
        drawGroveHero(ctx, ent.x, ent.y, time, still);
      }
    }

    // The tree being dragged follows the pointer; it snaps onto a valid plot under it.
    if (draggingId && grove.drag) {
      const tree = state.trees.find((t) => t.id === draggingId);
      if (tree) {
        let gx = grove.drag.x - shiftX;
        let gy = grove.drag.y;
        if (grove.drop && grove.drop.valid && grove.drop.fieldIndex === fieldIndex) {
          const c = groveTileCenter(grove.drop.gx, grove.drop.gy);
          gx = c.x;
          gy = c.y + 2;
        }
        if (gx > -40 && gx < 520) {
          ctx.save();
          ctx.globalAlpha = 0.84;
          // The preview is drawn in the field under the pointer, so it already shows that biome's tree.
          drawGroveTree(ctx, Math.round(gx), Math.round(gy), tree, 0, time, null, world.biome);
          ctx.restore();
        }
      }
    }

    if (!still && sky && sky.daylight > 0.2) drawGroveButterflies(ctx, world, time);
  }

  // Fireflies + drifting leaves / petals / snow puffs, drawn in field-local buffer space.
  function drawGroveFieldAmbient(ctx, entry, time) {
    const P = PIXEL_COLORS;
    const world = entry.world;
    const leafColors = GROVE_LEAF_COLORS[world.biome] || GROVE_LEAF_COLORS.meadow;

    for (const f of world.fireflies) {
      const fx = Math.round(f.x + Math.sin(time * f.speed + f.phase) * 14);
      const fy = Math.round(f.y + Math.cos(time * f.speed * 1.3 + f.phase * 1.7) * 8);
      const glow = (Math.sin(time * 0.0022 + f.phase * 2) + 1) / 2;
      if (glow < 0.3) continue;
      ctx.globalAlpha = 0.35 + glow * 0.6;
      ctx.fillStyle = f.tone === 0 ? P.yellow : f.tone === 1 ? P.yellowLight : P.blueLight;
      ctx.fillRect(fx, fy, 2, 2);
      if (glow > 0.8) {
        ctx.globalAlpha *= 0.4;
        ctx.fillRect(fx - 2, fy - 2, 2, 2);
        ctx.fillRect(fx + 2, fy + 2, 2, 2);
      }
    }
    ctx.globalAlpha = 1;

    for (const leaf of world.leaves) {
      const t = (time * leaf.speed + leaf.phase) % 1;
      const lx = Math.round(leaf.x + Math.sin(t * Math.PI * 2 + leaf.phase * 6) * 10 + t * leaf.drift);
      const ly = Math.round(leaf.y + t * 110);
      ctx.globalAlpha = Math.sin(Math.PI * t) * 0.85;
      ctx.fillStyle = leafColors[leaf.tone % leafColors.length];
      ctx.fillRect(lx, ly, 2, 2);
      ctx.fillRect(lx + (Math.floor(t * 8) % 2 ? 1 : -1), ly + 1, 1, 1);
    }
    ctx.globalAlpha = 1;
  }

  function drawGroveSparkles(ctx, worlds, placements, cam, celebrateAge, still) {
    if (still || !grove.celebrateId || celebrateAge >= 1700) return;
    const P = PIXEL_COLORS;
    let fieldIndex = -1;
    let spot = null;
    for (let i = 0; i < worlds.length && fieldIndex < 0; i++) {
      const found = (placements.get(worlds[i].fieldId) || []).find((p) => p.tree.id === grove.celebrateId);
      if (found) { fieldIndex = i; spot = found; }
    }
    if (fieldIndex < 0 || !spot) return;
    const base = groveTileCenter(spot.gx, spot.gy);
    const bx = base.x + fieldIndex * GROVE_FIELD_GAP - cam;
    const by = base.y + 2 - 24;
    const prog = celebrateAge / 1700;
    for (let i = 0; i < 12; i++) {
      if (prog > 0.7 && i % 2) continue;
      const angle = (i / 12) * Math.PI * 2 + i * 0.7;
      const radius = 14 + prog * 24 + (i % 3) * 3;
      const px = Math.round(bx + Math.cos(angle) * radius);
      const py = Math.round(by + Math.sin(angle) * radius * 0.55 - prog * 12);
      ctx.fillStyle = i % 3 === 0 ? P.yellowLight : i % 3 === 1 ? P.greenLight : P.blueLight;
      ctx.fillRect(px, py, 2, 2);
    }
  }

  function drawGroveWeather(ctx, world, time, weather, still) {
    if (still || !weather || !weather.active || weather.intensity <= 0.01) return;
    const P = PIXEL_COLORS;
    const intensity = weather.intensity;

    if (weather.type === 'rain') {
      const count = Math.ceil(world.rain.length * intensity);
      for (let i = 0; i < count; i++) {
        const drop = world.rain[i];
        const travel = time * drop.speed + drop.phase * 340;
        const y = (travel % 340) - 30;
        const x = (((drop.x - travel * 0.26) % 540) + 540) % 540 - 30;
        ctx.globalAlpha = clamp(intensity * drop.alpha, 0, 1);
        ctx.fillStyle = drop.tone === 0 ? P.blueLight : drop.tone === 1 ? P.white : P.grayLight;
        for (let k = 0; k < drop.len; k += 2) {
          ctx.fillRect(Math.round(x - k * 0.26), Math.round(y + k), 1, 2);
        }
      }
      // Tiny splash ticks on the island surface.
      for (const sp of world.splashes) {
        const pulse = Math.sin(time * 0.007 + sp.phase);
        if (pulse < 0.5) continue;
        ctx.globalAlpha = clamp(intensity * (pulse - 0.5) * 2, 0, 1);
        ctx.fillStyle = P.waterLight;
        const sx = Math.round(sp.x);
        const sy = Math.round(sp.y);
        ctx.fillRect(sx, sy, 2, 1);
        ctx.fillRect(sx - 2, sy + 1, 1, 1);
        ctx.fillRect(sx + 3, sy + 1, 1, 1);
      }
    } else {
      const count = Math.ceil(world.snow.length * intensity);
      for (let i = 0; i < count; i++) {
        const f = world.snow[i];
        const travel = time * f.speed + f.phase * 300;
        const y = (travel % 300) - 10;
        const x = ((f.x + Math.sin(time * f.swaySpeed + f.phase * 6.283) * f.sway) % 480 + 480) % 480;
        ctx.globalAlpha = clamp(intensity * f.alpha, 0, 1);
        ctx.fillStyle = f.tone === 0 ? P.white : f.tone === 1 ? P.blueLight : P.grayLight;
        const ix = Math.round(x), iy = Math.round(y);
        ctx.fillRect(ix, iy, f.size, f.size);
        if (f.size >= 3) {
          ctx.globalAlpha *= 0.55;
          ctx.fillRect(ix - 1, iy + 1, 1, 1);
          ctx.fillRect(ix + 3, iy + 2, 1, 1);
        }
      }
    }
    ctx.globalAlpha = 1;
  }

  // Signature of what the worlds depend on: field list, biomes and every field's own grid size.
  function groveFieldSignature() {
    const grids = groveFieldGridMap();
    return (state.fields || []).map((f) => f.id + ':' + f.biome + ':' + (grids.get(f.id) || GROVE_BASE_GRID)).join('|');
  }

  // One cached world per field; only fields whose grid/biome changed are rebuilt.
  function ensureGroveWorlds() {
    if (!Array.isArray(state.fields) || !state.fields.length) state.fields = normalizeFields(null);
    const sig = groveFieldSignature();
    if (grove.worldKey === sig && grove.worlds.length === state.fields.length) return;
    const grids = groveFieldGridMap();
    const prev = new Map(grove.worlds.map((w) => [w.fieldId, w]));
    grove.worlds = state.fields.map((field, index) => {
      const biome = GROVE_BIOMES[field.biome] ? field.biome : 'meadow';
      const grid = grids.get(field.id) || GROVE_BASE_GRID;
      const cached = prev.get(field.id);
      if (cached && cached.biome === biome && cached.grid === grid) return cached;
      return { fieldId: field.id, biome, grid, world: buildGroveWorld(grid, biome, index, field) };
    });
    grove.worldKey = sig;
    grove.fieldIndex = clamp(grove.fieldIndex, 0, Math.max(0, state.fields.length - 1));
  }

  // Trees grouped by field id for drawing and hit-testing: [{ tree, index, gx, gy }].
  function groveTreePlacements() {
    const map = new Map();
    const ids = new Set((state.fields || []).map((f) => f.id));
    state.trees.forEach((tree, index) => {
      if (!tree.tile || !tree.field || !ids.has(tree.field)) return;
      if (!map.has(tree.field)) map.set(tree.field, []);
      map.get(tree.field).push({ tree, index, gx: tree.tile[0], gy: tree.tile[1] });
    });
    return map;
  }

  function drawGroveScene(ctx, time, celebrateAge, still) {
    ensureGroveWorlds();
    const worlds = grove.worlds;
    const baseWorld = worlds[0].world;
    const info = getIndiaTimeInfo(new Date());
    const elapsed = Math.max(0, time - grove.openAt);
    const viewBiome = (worlds[clamp(grove.fieldIndex, 0, worlds.length - 1)] || worlds[0]).biome;
    const weather = getGroveWeatherFor(viewBiome, info, elapsed, still);
    const sky = applyGroveWeatherToSky(computeGroveSky(info), weather);
    updateGroveSkyStatus(info, sky);
    if (els.groveStage) {
      const label = weather.active ? weather.type : 'clear';
      if (els.groveStage.dataset.weather !== label) els.groveStage.dataset.weather = label;
    }

    // Camera: eases to the chosen field, or follows the pointer while panning.
    const maxCam = Math.max(0, (worlds.length - 1) * GROVE_FIELD_GAP);
    grove.cameraTargetX = clamp(grove.cameraTargetX, 0, maxCam);
    const panning = Boolean(grove.drag && grove.drag.kind === 'pan');
    if (still || panning || Math.abs(grove.cameraX - grove.cameraTargetX) < 0.6) grove.cameraX = grove.cameraTargetX;
    else grove.cameraX += (grove.cameraTargetX - grove.cameraX) * 0.2;
    const cam = Math.round(grove.cameraX);
    grove.frameCam = cam;

    ctx.clearRect(0, 0, 480, 280);
    ctx.imageSmoothingEnabled = false;
    drawGroveSky(ctx, baseWorld, time, sky, weather);

    // Islands, trees, props and the keeper are lit separately from the sky.
    if (!grove.layerCanvas) {
      grove.layerCanvas = document.createElement('canvas');
      grove.layerCanvas.width = 480;
      grove.layerCanvas.height = 280;
    }
    const lctx = grove.layerCanvas.getContext('2d');
    lctx.clearRect(0, 0, 480, 280);
    lctx.imageSmoothingEnabled = false;
    const placements = groveTreePlacements();
    for (let i = 0; i < worlds.length; i++) {
      const shiftX = i * GROVE_FIELD_GAP - cam;
      if (shiftX <= -476 || shiftX >= 476) continue;
      lctx.save();
      lctx.translate(shiftX, 0);
      drawGroveFieldLayer(lctx, worlds[i], i, placements.get(worlds[i].fieldId) || [], time, celebrateAge, still, sky, shiftX);
      lctx.restore();
    }
    lctx.save();
    lctx.globalCompositeOperation = 'source-atop';
    if (sky.nightAlpha > 0.004) {
      lctx.fillStyle = `rgba(18, 34, 86, ${sky.nightAlpha.toFixed(3)})`;
      lctx.fillRect(0, 0, 480, 280);
    }
    if (sky.twilightAlpha > 0.004) {
      lctx.fillStyle = `rgba(255, 130, 98, ${sky.twilightAlpha.toFixed(3)})`;
      lctx.fillRect(0, 0, 480, 280);
    }
    if (weather.active && weather.intensity > 0.004) {
      const weatherRain = weather.type === 'rain';
      lctx.fillStyle = weatherRain
        ? `rgba(58, 76, 102, ${(0.14 * weather.intensity).toFixed(3)})`
        : `rgba(214, 228, 240, ${(0.10 * weather.intensity).toFixed(3)})`;
      lctx.fillRect(0, 0, 480, 280);
    }
    lctx.restore();
    ctx.drawImage(grove.layerCanvas, 0, 0);

    // Ambient life follows each visible field; weather and new-tree sparkles sit above everything.
    for (let i = 0; i < worlds.length; i++) {
      const shiftX = i * GROVE_FIELD_GAP - cam;
      if (shiftX <= -432 || shiftX >= 432) continue;
      ctx.save();
      ctx.translate(shiftX, 0);
      drawGroveFieldAmbient(ctx, worlds[i], time);
      ctx.restore();
    }
    drawGroveSparkles(ctx, worlds, placements, cam, celebrateAge, still);
    drawGroveWeather(ctx, baseWorld, time, weather, still);
  }

  function getGroveFocusMinutes() {
    return state.tasks.reduce((sum, task) => {
      const timed = task.start != null && Boolean(task.date);
      return sum + (task.done && timed ? (task.duration || 0) : 0);
    }, 0);
  }

  // Top-bar entry wording: the Garden and its tree count, never the cat's bond level.
  function groveButtonLabel() {
    const count = state.trees.length;
    return cat.away
      ? `Open Garden \u2014 ${state.cat.name} is away`
      : `Open Garden \u2014 ${count} tree${count === 1 ? '' : 's'} planted`;
  }

  function updateGroveUI() {
    if (!els.groveBtnCount) return;
    const count = state.trees.length;
    const focus = getGroveFocusMinutes();

    els.groveBtnCount.textContent = String(count);
    if (els.groveBtn) els.groveBtn.setAttribute('aria-label', groveButtonLabel());
    els.groveTreesHud.textContent = String(count).padStart(2, '0');
    els.groveFocusHud.textContent = fmtDur(focus);
    if (els.groveCanvas) els.groveCanvas.setAttribute('aria-label', groveCanvasLabel());
    if (els.groveClock) {
      const info = getIndiaTimeInfo();
      updateGroveSkyStatus(info, computeGroveSky(info));
    }
    syncGroveFieldBar();
    renderGroveTreeTip();
    updateGroveCallBtn();
  }

  // The canvas label describes the visible field, every field's biome and size, and names Chai only while away.
  function groveCanvasLabel() {
    const count = state.trees.length;
    const fields = state.fields && state.fields.length ? state.fields : normalizeFields(null);
    const grids = groveFieldGridMap(fields);
    const index = clamp(grove.fieldIndex, 0, fields.length - 1);
    const current = fields[index];
    const currentBiome = GROVE_BIOMES[current.biome] || GROVE_BIOMES.meadow;
    const grid = grids.get(current.id) || GROVE_BASE_GRID;
    const fieldNote = fields.length > 1
      ? ` ${fields.length} fields: ${fields.map((f) => {
          const g = grids.get(f.id) || GROVE_BASE_GRID;
          return `${(GROVE_BIOMES[f.biome] || GROVE_BIOMES.meadow).name} ${g} by ${g}`;
        }).join(', ')}.`
      : '';
    return `Pixel art floating island: ${currentBiome.name} field, ${grid} by ${grid} tiles, with ${count} planted tree${count === 1 ? '' : 's'} in ${fields.length} field${fields.length === 1 ? '' : 's'}.${fieldNote} Focus time completed: ${fmtDur(getGroveFocusMinutes())}. Drag a tree to move it to another plot or field.`;
  }

  // "Call back" in the grove only appears while Chai is away; clicking it sends Chai home.
  function updateGroveCallBtn() {
    if (!els.groveCallBtn) return;
    const away = Boolean(cat.away);
    const name = state.cat.name;
    if (els.groveCallBtn.hidden !== !away) {
      // Hiding a focused button drops focus to <body>, so remember it first.
      const hadFocus = document.activeElement === els.groveCallBtn;
      els.groveCallBtn.hidden = !away;
      if (els.groveCallLabel) els.groveCallLabel.textContent = `Call ${name} back`;
      els.groveCallBtn.setAttribute('aria-label', `Call ${name} back \u2014 ${name} walks home and returns to the screen`);
      if (els.groveCanvas) els.groveCanvas.setAttribute('aria-label', groveCanvasLabel());
      if (!away && hadFocus && els.groveDialog && els.groveDialog.open) {
        const done = els.groveDialog.querySelector('.grove-done-btn');
        if (done) done.focus({ preventScroll: true });
      }
      refreshGroveStatic();
    }
  }

  /* ---------- Fields, moving trees, the picker and the Garden board ---------- */

  function groveAnnounce(text) {
    if (!els.groveLive) return;
    els.groveLive.textContent = text;
  }

  // The one explicit biome selector: the label reads "Selected" and the dropdown
  // lists each field's biome as "<Name> biome", so the active choice is always
  // stated here even when the visitor pans or scrolls across the islands.
  function syncGroveFieldBar() {
    if (!els.groveFieldSelect) return;
    const fields = state.fields && state.fields.length ? state.fields : normalizeFields(null);
    const total = fields.length;
    const index = clamp(grove.fieldIndex, 0, total - 1);
    const activeBiome = GROVE_BIOMES[fields[index].biome] || GROVE_BIOMES.meadow;
    const options = fields.map((field, i) => {
      const biome = GROVE_BIOMES[field.biome] || GROVE_BIOMES.meadow;
      return `<option value="${i}">${esc(biome.name)} biome</option>`;
    }).join('');
    if (els.groveFieldSelect.dataset.options !== options) {
      els.groveFieldSelect.innerHTML = options;
      els.groveFieldSelect.dataset.options = options;
    }
    const value = String(index);
    if (els.groveFieldSelect.value !== value) els.groveFieldSelect.value = value;
    els.groveFieldSelect.setAttribute('aria-label', `Selected biome: ${activeBiome.name}. Choose a biome to show its field`);
    els.groveFieldSelect.title = `${activeBiome.name} biome selected`;
    if (els.groveAddFieldBtn) {
      const full = total >= GROVE_MAX_FIELDS;
      els.groveAddFieldBtn.disabled = full;
      els.groveAddFieldBtn.title = full ? `All ${GROVE_MAX_FIELDS} biomes already have a field` : 'Add a field';
    }
    if (els.groveCanvas) els.groveCanvas.setAttribute('aria-label', groveCanvasLabel());
  }

  function groveGoToField(index, options = {}) {
    const total = (state.fields || []).length || 1;
    const next = clamp(index, 0, total - 1);
    const changed = next !== grove.fieldIndex;
    grove.fieldIndex = next;
    grove.cameraTargetX = next * GROVE_FIELD_GAP;
    if (options.instant || reducedMotion()) grove.cameraX = grove.cameraTargetX;
    // A selected tree stays selected across fields, so it can be tapped onto a plot in another field.
    syncGroveFieldBar();
    renderGroveTreeTip();
    if (changed || options.announce) {
      const f = state.fields[next];
      const biome = GROVE_BIOMES[f.biome] || GROVE_BIOMES.meadow;
      groveAnnounce(`${biome.name} biome selected`);
    }
    refreshGroveStatic();
  }

  // The info chip shown while a tree is selected or dragged.
  function renderGroveTreeTip() {
    if (!els.groveTreeTip) return;
    const drag = grove.drag && grove.drag.kind === 'tree' ? grove.drag : null;
    if (drag) {
      const tree = state.trees.find((t) => t.id === drag.treeId);
      els.groveTreeTip.hidden = false;
      let kindLabel = tree ? (GROVE_KIND_NAMES[groveKindOf(tree)] || 'Tree') : '';
      if (tree && grove.drop && grove.drop.valid) {
        const dropField = state.fields[grove.drop.fi];
        if (dropField) kindLabel = GROVE_KIND_NAMES[groveKindForBiome(dropField.biome, tree)] || kindLabel;
      }
      if (els.groveTreeTipTitle) els.groveTreeTipTitle.textContent = tree ? `${kindLabel} \u00b7 ${tree.minutes} min` : 'Move tree';
      if (els.groveTreeTipText) els.groveTreeTipText.textContent = grove.drop && grove.drop.valid
        ? (tree && grove.drop.fi !== state.fields.findIndex((f) => f.id === tree.field) ? 'Release to transplant it here' : 'Release to plant it here')
        : (grove.drop && grove.drop.reason) || 'Find a free plot';
      return;
    }
    const tree = grove.selectedTreeId ? state.trees.find((t) => t.id === grove.selectedTreeId) : null;
    if (!tree) { els.groveTreeTip.hidden = true; return; }
    els.groveTreeTip.hidden = false;
    if (els.groveTreeTipTitle) els.groveTreeTipTitle.textContent = `${GROVE_KIND_NAMES[groveKindOf(tree)] || 'Tree'} \u00b7 ${tree.minutes} min \u00b7 ${groveTreeScale(tree.minutes)}\u00d7`;
    if (els.groveTreeTipText) els.groveTreeTipText.textContent = 'Drag to move, or tap a free plot';
  }

  // Buffer-space helpers: client point -> 480x280 canvas coords, and the nearest plot.
  function groveCanvasPoint(clientX, clientY) {
    const cv = els.groveCanvas;
    if (!cv) return null;
    const r = cv.getBoundingClientRect();
    if (!r.width || !r.height) return null;
    return { x: (clientX - r.left) * 480 / r.width, y: (clientY - r.top) * 280 / r.height };
  }

  function groveTileAt(bufferX, bufferY) {
    const worlds = grove.worlds || [];
    if (!worlds.length) return null;
    const cam = Math.round(grove.cameraX);
    const worldX = bufferX + cam;
    const fi = clamp(Math.floor((worldX + GROVE_FIELD_GAP / 2) / GROVE_FIELD_GAP), 0, worlds.length - 1);
    const localX = worldX - fi * GROVE_FIELD_GAP;
    // A plot's centre is at x = 240 + (gx - gy) * 16, y = 46 + (gx + gy) * 8 + 8.
    const tx = (localX - GROVE_ORIGIN_X) / 16;
    const ty = (bufferY - GROVE_ORIGIN_Y) / 8;
    const gx = Math.round((tx + ty - 1) / 2);
    const gy = Math.round((ty - tx - 1) / 2);
    const top = groveTileTop(gx, gy);
    const inside = Math.abs(localX - top.x) / 16 + Math.abs(bufferY - (top.y + 8)) / 8 <= 1.12 && Math.abs(localX - GROVE_ORIGIN_X) <= 216;
    return { fi, gx, gy, inside };
  }

  // Why a tree may (not) be planted on a plot: '' means the plot is free and roomy enough.
  function grovePlaceError(tree, fi, gx, gy) {
    const field = state.fields[fi];
    const entry = grove.worlds[fi];
    if (!field || !entry || !entry.world.leftoverSet.has(groveTileKey(gx, gy))) return 'Not a tree plot';
    if (!groveTreeFitsTile(tree.minutes, gx, gy)) return 'Needs a roomier plot towards the front';
    if (state.trees.some((t) => t.id !== tree.id && t.field === field.id && t.tile && t.tile[0] === gx && t.tile[1] === gy)) return 'That plot is taken';
    return '';
  }

  function groveDropTest(tree, bufferX, bufferY) {
    const hit = groveTileAt(bufferX, bufferY);
    if (!hit) return null;
    const error = hit.inside ? grovePlaceError(tree, hit.fi, hit.gx, hit.gy) : 'Drop on a free plot';
    return { ...hit, valid: !error, reason: error };
  }

  // Top-most (front-most) tree whose canopy or trunk contains the buffer point.
  function groveTreeAt(bufferX, bufferY) {
    ensureGroveWorlds();
    const cam = Math.round(grove.cameraX);
    const placements = groveTreePlacements();
    let best = null;
    for (let fi = 0; fi < grove.worlds.length; fi++) {
      const shift = fi * GROVE_FIELD_GAP - cam;
      for (const p of placements.get(grove.worlds[fi].fieldId) || []) {
        const c = groveTileCenter(p.gx, p.gy);
        const bx = c.x + shift;
        const by = c.y + 2;
        const s = groveTreeScale(p.tree.minutes);
        const halfW = 13 * s + 3;
        if (bufferX < bx - halfW || bufferX > bx + halfW || bufferY < by - 68 * s || bufferY > by + 5) continue;
        const depth = p.gx + p.gy;
        const dist = Math.abs(bufferX - bx) + Math.abs(bufferY - by);
        if (!best || depth > best.depth || (depth === best.depth && dist < best.dist)) {
          best = { fi, tree: p.tree, depth, dist, x: bx, y: by };
        }
      }
    }
    return best;
  }

  function moveGroveTree(treeId, fi, gx, gy) {
    const tree = state.trees.find((t) => t.id === treeId);
    const field = state.fields[fi];
    if (!tree || !field) return false;
    if (grovePlaceError(tree, fi, gx, gy)) return false;
    if (tree.field === field.id && tree.tile && tree.tile[0] === gx && tree.tile[1] === gy) return false;
    tree.field = field.id;
    tree.tile = [gx, gy];
    tree.status = 'moved';
    // Moving a tree into another biome transplants it into that biome's own species.
    groveApplyBiomeKind(tree, field.biome);
    grove.selectedTreeId = tree.id;
    saveState();
    updateGroveUI();
    refreshGroveStatic();
    const biome = GROVE_BIOMES[field.biome] || GROVE_BIOMES.meadow;
    groveAnnounce(`${GROVE_KIND_NAMES[groveKindOf(tree)] || 'Tree'} moved to ${biome.name}, field ${fi + 1}`);
    return true;
  }

  function onGrovePointerDown(event) {
    if (!els.groveCanvas || !els.groveDialog || !els.groveDialog.open) return;
    if (event.pointerType === 'mouse' && event.button !== 0) return;
    const pt = groveCanvasPoint(event.clientX, event.clientY);
    if (!pt) return;
    if (event.target !== els.groveCanvas) return;
    ensureGroveWorlds();
    const hit = groveTreeAt(pt.x, pt.y);
    try { els.groveCanvas.setPointerCapture(event.pointerId); } catch (err) { /* ignore */ }
    event.preventDefault();
    if (hit) {
      grove.drag = { kind: 'tree', pointerId: event.pointerId, treeId: hit.tree.id, startX: event.clientX, startY: event.clientY, x: pt.x, y: pt.y, moved: false };
      grove.drop = null;
    } else {
      grove.drag = { kind: 'pan', pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, startCamX: grove.cameraTargetX, rectWidth: els.groveCanvas.getBoundingClientRect().width || 480, moved: false, startBuffer: pt };
    }
  }

  function onGrovePointerMove(event) {
    const d = grove.drag;
    if (!d || event.pointerId !== d.pointerId) return;
    const dxPx = event.clientX - d.startX;
    const dyPx = event.clientY - d.startY;
    if (d.kind === 'tree') {
      if (!d.moved && Math.abs(dxPx) + Math.abs(dyPx) < 5) return;
      const pt = groveCanvasPoint(event.clientX, event.clientY);
      if (!pt) return;
      d.moved = true;
      d.x = pt.x;
      d.y = pt.y;
      const tree = state.trees.find((t) => t.id === d.treeId);
      grove.drop = tree ? groveDropTest(tree, pt.x, pt.y) : null;
      renderGroveTreeTip();
      refreshGroveStatic();
    } else {
      if (!d.moved && Math.abs(dxPx) < 4) return;
      d.moved = true;
      const shift = dxPx * 480 / (d.rectWidth || 480);
      const maxCam = Math.max(0, (grove.worlds.length - 1) * GROVE_FIELD_GAP);
      grove.cameraTargetX = clamp(d.startCamX - shift, 0, maxCam);
      grove.cameraX = grove.cameraTargetX;
      const fi = clamp(Math.round(grove.cameraTargetX / GROVE_FIELD_GAP), 0, Math.max(0, grove.worlds.length - 1));
      if (fi !== grove.fieldIndex) { grove.fieldIndex = fi; syncGroveFieldBar(); }
      refreshGroveStatic();
    }
  }

  function onGrovePointerEnd(event) {
    const d = grove.drag;
    if (!d || event.pointerId !== d.pointerId) return;
    try { els.groveCanvas.releasePointerCapture(event.pointerId); } catch (err) { /* ignore */ }
    grove.drag = null;
    if (d.kind === 'tree') {
      const tree = state.trees.find((t) => t.id === d.treeId);
      const drop = grove.drop;
      grove.drop = null;
      if (!tree) { renderGroveTreeTip(); return; }
      if (!d.moved) {
        // A tap selects the tree (another tap deselects it).
        grove.selectedTreeId = grove.selectedTreeId === tree.id ? null : tree.id;
        groveAnnounce(grove.selectedTreeId
          ? `${GROVE_KIND_NAMES[groveKindOf(tree)] || 'Tree'}, ${tree.minutes} minutes. Drag it or tap a free plot to move it.`
          : 'Tree deselected');
      } else if (drop && drop.valid) {
        if (!moveGroveTree(tree.id, drop.fi, drop.gx, drop.gy)) {
          grove.selectedTreeId = tree.id;
          groveAnnounce('Tree stays where it was');
        }
      } else {
        grove.selectedTreeId = tree.id;
        groveAnnounce(`${GROVE_KIND_NAMES[groveKindOf(tree)] || 'Tree'} stays here \u2014 ${drop && drop.reason ? drop.reason : 'not a plot'}`);
      }
      renderGroveTreeTip();
      refreshGroveStatic();
      return;
    }
    // Pan finished.
    if (d.moved) {
      const total = grove.worlds.length;
      grove.fieldIndex = clamp(Math.round(grove.cameraTargetX / GROVE_FIELD_GAP), 0, Math.max(0, total - 1));
      grove.cameraTargetX = grove.fieldIndex * GROVE_FIELD_GAP;
      syncGroveFieldBar();
      const f = state.fields[grove.fieldIndex];
      if (f) groveAnnounce(`${(GROVE_BIOMES[f.biome] || GROVE_BIOMES.meadow).name} biome selected`);
      refreshGroveStatic();
      return;
    }
    // A tap on the ground: move the selected tree here when it is a free plot, else deselect.
    if (grove.selectedTreeId) {
      const tree = state.trees.find((t) => t.id === grove.selectedTreeId);
      const tile = groveTileAt(d.startBuffer.x, d.startBuffer.y);
      if (tree && tile && tile.inside) {
        if (!grovePlaceError(tree, tile.fi, tile.gx, tile.gy)) {
          moveGroveTree(tree.id, tile.fi, tile.gx, tile.gy);
          renderGroveTreeTip();
          return;
        }
      }
      grove.selectedTreeId = null;
      groveAnnounce('Selection cleared');
    }
    renderGroveTreeTip();
    refreshGroveStatic();
  }

  function onGrovePointerCancel(event) {
    const d = grove.drag;
    if (!d || event.pointerId !== d.pointerId) return;
    grove.drag = null;
    grove.drop = null;
    renderGroveTreeTip();
    refreshGroveStatic();
  }

  function onGroveWheel(event) {
    if (!els.groveDialog || !els.groveDialog.open) return;
    if (!grove.worlds || grove.worlds.length <= 1) return;
    const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY) ? event.deltaX : event.deltaY;
    if (!delta) return;
    event.preventDefault();
    const maxCam = (grove.worlds.length - 1) * GROVE_FIELD_GAP;
    grove.cameraTargetX = clamp(grove.cameraTargetX + delta * 0.9, 0, maxCam);
    grove.cameraX = grove.cameraTargetX;
    const fi = clamp(Math.round(grove.cameraTargetX / GROVE_FIELD_GAP), 0, grove.worlds.length - 1);
    if (fi !== grove.fieldIndex) {
      grove.fieldIndex = fi;
      syncGroveFieldBar();
      const f = state.fields[fi];
      if (f) groveAnnounce(`${(GROVE_BIOMES[f.biome] || GROVE_BIOMES.meadow).name} biome selected`);
    }
    clearTimeout(grove.wheelTimer);
    grove.wheelTimer = setTimeout(() => {
      if (!els.groveDialog || !els.groveDialog.open || (grove.drag && grove.drag.kind === 'pan')) return;
      grove.fieldIndex = clamp(Math.round(grove.cameraTargetX / GROVE_FIELD_GAP), 0, grove.worlds.length - 1);
      grove.cameraTargetX = grove.fieldIndex * GROVE_FIELD_GAP;
      syncGroveFieldBar();
      renderGroveTreeTip();
      refreshGroveStatic();
    }, 180);
    refreshGroveStatic();
  }

  // ---- Add-field picker ----
  function renderFieldOptions() {
    if (!els.biomeList) return;
    const total = state.fields.length;
    const full = total >= GROVE_MAX_FIELDS;
    // Only unlocked biomes are listed: future biomes (and their session requirements) stay hidden
    // until their milestone opens them. Already-planted fields always stay visible.
    const visible = GROVE_BIOME_IDS.filter((id) => groveBiomeUnlocked(id) || groveBiomeTaken(id));
    els.biomeList.innerHTML = visible.map((id) => {
      const b = GROVE_BIOMES[id];
      const taken = groveBiomeTaken(id); // one field per biome: a used biome can never be picked again
      const disabled = full || taken;
      return `<button class="biome-option${taken ? ' is-taken' : ''}" type="button" data-biome="${esc(id)}"${disabled ? ' disabled' : ''}>
        <span class="biome-swatch" style="--sw1:${b.sw1};--sw2:${b.sw2}" aria-hidden="true"></span>
        <span class="biome-copy"><span class="biome-name">${esc(b.name)}</span><span class="biome-blurb">${esc(b.blurb)}</span></span>
        <span class="biome-count">${taken ? 'In garden' : 'New'}</span>
      </button>`;
    }).join('');
    if (els.fieldCountNote) {
      els.fieldCountNote.textContent = full
        ? `${total} of ${GROVE_MAX_FIELDS} fields used \u2014 every biome has its field.`
        : `${total} of ${GROVE_MAX_FIELDS} fields used \u2014 one field per biome.`;
    }
    if (els.fieldManage) {
      const removable = state.fields.map((f, index) => ({ f, index })).filter(({ f, index }) => index > 0 && !state.trees.some((t) => t.field === f.id));
      if (removable.length) {
        els.fieldManage.hidden = false;
        els.fieldManage.innerHTML = `<span class="field-manage-label">Remove an empty field</span>` + removable.map(({ f, index }) => {
          const b = GROVE_BIOMES[f.biome] || GROVE_BIOMES.meadow;
          return `<button class="biome-remove" type="button" data-remove-field="${esc(f.id)}" aria-label="Remove empty ${esc(b.name)} field, field ${index + 1}">${esc(b.name)}</button>`;
        }).join('');
      } else {
        els.fieldManage.hidden = true;
        els.fieldManage.innerHTML = '';
      }
    }
  }

  function openFieldDialog() {
    if (!els.fieldDialog || els.fieldDialog.open) return;
    if (state.fields.length >= GROVE_MAX_FIELDS) {
      groveAnnounce(`Every biome already has a field \u2014 the garden holds ${GROVE_MAX_FIELDS} fields`);
      return;
    }
    renderFieldOptions();
    els.fieldDialog.showModal();
    requestAnimationFrame(() => {
      const first = els.biomeList && els.biomeList.querySelector('.biome-option:not(:disabled)');
      const card = els.fieldDialog.querySelector('.field-card');
      if (first) first.focus({ preventScroll: true });
      else if (card) card.focus({ preventScroll: true });
    });
  }

  function closeFieldDialog() {
    if (els.fieldDialog && els.fieldDialog.open) els.fieldDialog.close();
  }

  function addGroveField(biomeId) {
    // The picker is the only way a field (and its biome) is created: one field per biome, never a duplicate,
    // and only after the rigid focus-session ladder has unlocked that biome.
    if (!GROVE_BIOMES[biomeId] || groveBiomeTaken(biomeId) || !groveBiomeUnlocked(biomeId)) return false;
    const biome = biomeId;
    if (state.fields.length >= GROVE_MAX_FIELDS) return false;
    const field = { id: uid(), biome };
    state.fields.push(field);
    const index = state.fields.length - 1;
    saveState();
    grove.fieldIndex = index;
    grove.cameraTargetX = index * GROVE_FIELD_GAP;
    if (reducedMotion()) grove.cameraX = grove.cameraTargetX;
    grove.selectedTreeId = null;
    closeFieldDialog();
    updateGroveUI();
    ensureGroveWorlds();
    refreshGroveStatic();
    const b = GROVE_BIOMES[biome];
    groveAnnounce(`${b.name} field added \u2014 ${b.name} biome selected`);
    return true;
  }

  function removeGroveField(fieldId) {
    const index = state.fields.findIndex((f) => f.id === fieldId);
    if (index <= 0) return false;
    if (state.trees.some((t) => t.field === fieldId)) return false;
    state.fields.splice(index, 1);
    if (grove.fieldIndex > index) grove.fieldIndex -= 1;
    grove.fieldIndex = clamp(grove.fieldIndex, 0, state.fields.length - 1);
    grove.cameraTargetX = grove.fieldIndex * GROVE_FIELD_GAP;
    grove.cameraX = grove.cameraTargetX;
    saveState();
    updateGroveUI();
    ensureGroveWorlds();
    renderFieldOptions();
    refreshGroveStatic();
    groveAnnounce('Field removed');
    return true;
  }

  // ---- Garden board (synced leaderboard) ----
  function openBoardDialog() {
    if (!els.boardDialog || els.boardDialog.open) return;
    syncBoardEntry();
    renderGroveBoard();
    els.boardDialog.showModal();
    requestAnimationFrame(() => {
      const card = els.boardDialog.querySelector('.board-card');
      if (card) card.focus({ preventScroll: true });
    });
  }

  function closeBoardDialog() {
    if (els.boardDialog && els.boardDialog.open) els.boardDialog.close();
  }

  function renderGroveBoard() {
    if (!els.boardRows) return;
    const rows = (state.board || []).slice().sort((a, b) => b.trees - a.trees || b.minutes - a.minutes || b.fields - a.fields || a.name.localeCompare(b.name));
    if (!rows.length) {
      els.boardRows.innerHTML = '<li class="board-empty">No rows yet \u2014 plant a tree and your pet appears here.</li>';
    } else {
      els.boardRows.innerHTML = rows.map((row, i) => {
        const me = row.id === DEVICE_ID;
        const label = `Number ${i + 1}: ${row.name}, ${row.trees} tree${row.trees === 1 ? '' : 's'}, ${fmtDur(row.minutes)} focus, ${row.fields} field${row.fields === 1 ? '' : 's'}${me ? ', this device' : ''}`;
        return `<li class="board-row${me ? ' is-me' : ''}" aria-label="${esc(label)}">
          <span class="board-rank">${i + 1}</span>
          <span class="board-pet"><b>${esc(row.name)}</b>${me ? '<small>This device</small>' : ''}</span>
          <span class="board-stat">${row.trees}</span>
          <span class="board-stat">${esc(fmtDur(row.minutes))}</span>
          <span class="board-stat">${row.fields}</span>
        </li>`;
      }).join('');
    }
    if (els.boardNote) {
      els.boardNote.textContent = rows.length <= 1
        ? 'Only this device is on the board so far \u2014 open the same sync file on another device and its pet joins here.'
        : `${rows.length} pets on the board \u00b7 saved in your tasks file`;
    }
  }

  // Calm mode draws a single still frame; redraw it when the cat's away/awake pose changed.
  function refreshGroveStatic() {
    if (!els.groveCanvas || !els.groveDialog || !els.groveDialog.open || !reducedMotion()) return;
    const ctx = els.groveCanvas.getContext('2d');
    if (ctx) drawGroveScene(ctx, 0, 99999, true);
  }

  function pulseGroveButton() {
    if (!els.groveBtn) return;
    els.groveBtn.classList.remove('just-planted');
    void els.groveBtn.offsetWidth;
    els.groveBtn.classList.add('just-planted');
    clearTimeout(grove.pulseTimer);
    grove.pulseTimer = setTimeout(() => els.groveBtn.classList.remove('just-planted'), 800);
  }

  function stopGroveLoop() {
    if (grove.rafId) {
      cancelAnimationFrame(grove.rafId);
      grove.rafId = 0;
    }
  }

  function startGroveLoop() {
    stopGroveLoop();
    const canvas = els.groveCanvas;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.imageSmoothingEnabled = false;
    const still = reducedMotion();

    if (still) {
      drawGroveScene(ctx, 0, 99999, true);
      return;
    }

    drawGroveScene(ctx, performance.now(), grove.celebrateId ? 0 : 99999, false);
    const frame = (ts) => {
      if (!els.groveDialog.open) { grove.rafId = 0; return; }
      const age = grove.celebrateId ? performance.now() - grove.openAt : 99999;
      drawGroveScene(ctx, ts, age, false);
      grove.rafId = requestAnimationFrame(frame);
    };
    grove.rafId = requestAnimationFrame(frame);
  }

  function isGroveOpen() {
    return Boolean(els.groveDialog && els.groveDialog.open);
  }

  // Garden is a dedicated, non-modal view in the centre stage. The garden canvas
  // and Chai's card are separate panels: the island here, the cat in the side rail.
  // The top-bar Focus pill is the single control for hiding/showing that rail.
  function openGrove(celebrate = false) {
    if (!els.groveDialog) return;
    if (els.groveDialog.open) return;
    if (isMobileLayout() && ui.tasksOpen) setTasksOpen(false, { restoreFocus: false });
    if (isRailDrawerLayout() && ui.railOpen) setRailOpen(false, { restoreFocus: false });
    cat.panelOpen = true;
    cat.previewLast = 0;
    grove.drag = null;
    grove.drop = null;
    grove.selectedTreeId = null;
    ensureGroveWorlds();
    updateGroveUI();
    const newest = state.trees.length ? state.trees[state.trees.length - 1] : null;
    const recent = Boolean(newest) && grove.lastPlantedAt > 0 && (performance.now() - grove.lastPlantedAt < 20000);
    grove.celebrateId = (celebrate || recent) && newest ? newest.id : null;
    // If the newest tree landed on a field of its own, open the garden there so it is visible.
    const newestField = newest ? state.fields.findIndex((f) => f.id === newest.field) : -1;
    if (celebrate && newestField >= 0 && newestField !== grove.fieldIndex) grove.fieldIndex = newestField;
    grove.fieldIndex = clamp(grove.fieldIndex, 0, Math.max(0, state.fields.length - 1));
    grove.cameraTargetX = grove.fieldIndex * GROVE_FIELD_GAP;
    grove.cameraX = grove.cameraTargetX;
    grove.openAt = performance.now();
    // Non-modal show(): the dialog stays in the flow of the stage, so it reads
    // as a view rather than a pop-up and .open stays true for all the garden code.
    els.groveDialog.show();
    if (els.app) els.app.classList.add('grove-open');
    if (els.groveBtn) els.groveBtn.setAttribute('aria-expanded', 'true');
    syncTaskNavUI();
    updatePetUI();
    drawCatPreview(performance.now());
    startGroveLoop();
  }

  function onGroveClosed() {
    stopGroveLoop();
    grove.celebrateId = null;
    grove.drag = null;
    grove.drop = null;
    grove.selectedTreeId = null;
    clearTimeout(grove.wheelTimer);
    if (els.app) els.app.classList.remove('grove-open');
    cat.previewLast = 0;
    if (els.groveBtn) els.groveBtn.setAttribute('aria-expanded', 'false');
    syncTaskNavUI();
    updatePetUI();
    // Non-modal dialogs do not restore focus the way showModal() did, so return
    // focus to the single Garden entry in the top bar.
    const active = document.activeElement;
    const focusLost = !active || active === document.body || (els.groveDialog && els.groveDialog.contains(active));
    if (focusLost && els.groveBtn && els.groveBtn.offsetParent !== null) els.groveBtn.focus({ preventScroll: true });
  }

  function closeGrove() {
    if (els.groveDialog && els.groveDialog.open) els.groveDialog.close();
  }

  function toggleGrove() {
    if (isGroveOpen()) closeGrove();
    else openGrove(false);
  }

  /* ------------------------------------------------------------------------
     Chai the pixel cat — autonomous desktop pet + pet panel
     ------------------------------------------------------------------------ */
  const CAT_CELL = { w: 80, h: 64 };
  // Hit box in source pixels (tight around the cat's body); feet baseline is y = 48.
  const CAT_HIT = { x: 22, y: 16, w: 36, h: 32 };
  const CAT_SHEETS = {
    idle:   { url: 'assets/cat/sprites/idle.png',     frames: 8,  fps: 8,  loop: true },
    walk:   { url: 'assets/cat/sprites/walk.png',     frames: 12, fps: 14, loop: true },
    run:    { url: 'assets/cat/sprites/run.png',      frames: 8,  fps: 16, loop: true },
    jump:   { url: 'assets/cat/sprites/jump.png',     frames: 3,  fps: 10, loop: false },
    pounce: { url: 'assets/cat/sprites/run-jump.png', frames: 3,  fps: 10, loop: false },
    attack: { url: 'assets/cat/sprites/attack.png',   frames: 8,  fps: 18, loop: false },
    hurt:   { url: 'assets/cat/sprites/hurt.png',     frames: 4,  fps: 10, loop: false },
    sleep:  { url: 'assets/cat/sprites/sleep.png',    frames: 8,  fps: 3,  loop: true }
  };
  const CAT_SOUND_URLS = {
    purr: 'assets/cat/sounds/purr.wav',
    soft: 'assets/cat/sounds/meow-soft.wav',
    hungry: 'assets/cat/sounds/meow-hungry.wav',
    purrmeow: 'assets/cat/sounds/meow-purr.wav',
    mrrp: 'assets/cat/sounds/mrrp.wav',
    kitten: 'assets/cat/sounds/kitten.wav',
    chirp: 'assets/cat/sounds/chirp.mp3'
  };
  const CAT_BOND_TITLES = ['Shy Stranger', 'Curious Kitten', 'Snack Buddy', 'Sunbeam Napper', 'Purr Machine', 'Zoomies Captain', 'Lap Cat', 'House Royalty', 'Garden Guardian', 'Soul Cat'];
  const CAT_BOND_XP = [0, 20, 60, 120, 200, 300, 420, 560, 720, 900];
  const CAT_FOCUS_MINUTES_MIN = 25;
  const CAT_FOCUS_MINUTES_MAX = 120;
  const CAT_FOCUS_STEP_MIN = 5;
  const CAT_FOCUS_MS = CAT_FOCUS_MINUTES_MIN * 60 * 1000;
  const CAT_FOCUS_XP = 15;

  function normalizeFocusMinutes(value) {
    const n = Number(value);
    if (!Number.isFinite(n)) return CAT_FOCUS_MINUTES_MIN;
    return clamp(Math.round(n / CAT_FOCUS_STEP_MIN) * CAT_FOCUS_STEP_MIN, CAT_FOCUS_MINUTES_MIN, CAT_FOCUS_MINUTES_MAX);
  }

  function focusMinutes() {
    return normalizeFocusMinutes(cat && cat.prefs ? cat.prefs.focusMinutes : CAT_FOCUS_MINUTES_MIN);
  }

  function focusDurationMs() {
    return focusMinutes() * 60 * 1000;
  }

  // Periodic "time to time" facts the cat shares while idling. Short, accurate, one category at a time.
  const CAT_TRIVIA = {
    history: {
      label: 'History',
      facts: [
        'Cleopatra lived closer to the iPhone\u2019s launch than to the building of the Great Pyramid.',
        'Oxford University is older than the Aztec Empire.',
        'The fax machine was invented before the American Civil War.',
        'The shortest war in history lasted about 38 minutes: the Anglo-Zanzibar War of 1896.',
        'Australia once declared war on emus. The birds won: the Great Emu War of 1932.',
        'The first Olympic Games were held in 776 BC in Greece.',
        'The Eiffel Tower was meant to be temporary and was nearly torn down after 20 years.',
        'Before alarm clocks, people paid \u201cknocker-uppers\u201d to tap on their windows to wake them.',
        'The U.S. bought Alaska from Russia for $7.2 million in 1867.',
        'Vikings reached North America around 1000 AD, about 500 years before Columbus.'
      ]
    },
    tech: {
      label: 'Technology',
      facts: [
        'The first computer bug was a real moth, found in a Harvard relay in 1947.',
        'The first computer mouse was carved out of wood.',
        'IBM\u2019s first hard drive (1956) weighed over a ton and held about 5 MB.',
        'Ray Tomlinson picked the @ sign for email in 1971.',
        'Nokia\u2019s famous ringtone comes from a 19th-century classical guitar piece.',
        'The first text message, sent in 1992, said \u201cMerry Christmas\u201d.',
        'Bluetooth is named after a 10th-century Viking king, Harald Bluetooth.',
        'The world\u2019s first website is still online at info.cern.ch.',
        'The first floppy disk was 8 inches wide and held only 80 KB.',
        'The first iPhone had one button and no app store.',
        'The word \u201crobot\u201d comes from the Czech \u201crobota\u201d, meaning forced labor.'
      ]
    },
    fun: {
      label: 'Fun fact',
      facts: [
        'Honey never spoils: pots found in ancient Egyptian tombs were still edible.',
        'Bananas are berries, but strawberries are not.',
        'A day on Venus is longer than a year on Venus.',
        'Octopuses have three hearts and blue blood.',
        'Wombat poop is cube-shaped.',
        'A group of flamingos is called a \u201cflamboyance\u201d.',
        'The plastic tip on a shoelace is called an aglet.',
        'The dot over the lowercase \u201ci\u201d and \u201cj\u201d is called a tittle.',
        'There are more possible chess games than atoms in the observable universe.',
        'The unicorn is Scotland\u2019s national animal.',
        'Hot water can sometimes freeze faster than cold water. It is called the Mpemba effect.'
      ]
    },
    cs: {
      label: 'Computer science',
      facts: [
        'The word \u201calgorithm\u201d comes from Al-Khwarizmi, a 9th-century Persian scholar.',
        'Ada Lovelace published the first computer program in 1843, for a machine never built.',
        'In binary, 1 + 1 = 10.',
        'The first \u201cHello, World!\u201d appeared in a 1972 Bell Labs tutorial by Brian Kernighan.',
        'The internet has 13 root DNS server names, but hundreds of machines answer to them.',
        'A missing overbar in code sent NASA\u2019s Mariner 1 off course in 1962.',
        'Linux began in 1991 as one student\u2019s hobby project; now it runs most web servers.',
        'A \u201cbit\u201d is short for binary digit. A \u201cbyte\u201d is usually 8 bits.',
        'NAND gates are universal: you can build any computer chip out of just NAND gates.',
        'The web and the internet are different: the web is one service that runs on the internet.',
        'Claude Shannon founded information theory in 1948 by measuring information in bits.'
      ]
    },
    cow: {
      label: 'Cow say',
      facts: [
        'Cows have best friends and get stressed when they are separated.',
        'Cows can see almost all the way around: about 330 degrees.',
        'Cows form tight friendships and have a clear social pecking order.',
        'A cow chews around 40,000 times a day.',
        'Cows respond to their own names, and each one has a distinct moo.',
        'A group of cows is a herd; a group of kittens is a kindle.',
        'Cows have one stomach with four compartments.',
        'Cows tend to face north or south while grazing, probably sensing Earth\u2019s magnetic field.',
        'Cats cannot taste anything sweet. They lack the receptor for it.',
        'Cats sweat only through their paw pads.',
        'A cat\u2019s nose print is unique, like a human fingerprint.',
        'Cats have 32 muscles in each ear and can swivel them about 180 degrees.'
      ]
    }
  };
  const CAT_FACT_ORDER = ['history', 'tech', 'fun', 'cs', 'cow'];

  const CAT_LINES = {
    pet: ['Purrrr\u2026', 'More. I demand more.', 'Okay, five more minutes of this.', 'You have been chosen.', 'Mrrrp! Right there.', 'Head scritches unlocked.', 'I like this human.', 'Purrfect.', 'Ten out of ten, would headbutt again.', 'My engine is running.'],
    near: ['Careful\u2026 I bite.', 'Easy, human. I have boundaries.', 'One more and you will hear about it.'],
    swat: ['Swat! Boundaries, human.', 'The paw has spoken.', 'One at a time, please!', 'Hisss\u2014 just kidding. Mostly.'],
    cooldown: ['Gimme a second, human.', 'I am recharging my patience.', 'No touch. Only vibes.'],
    treat: ['Is that a FISH?!', 'Nom nom nom.', 'Emergency snack deployed.', 'Best human. Ever.', 'Crunch crunch\u2026 purrrr.', 'I accept this tribute.'],
    play: ['A butterfly! Hold my tuna.', 'Target acquired.', 'Today\u2019s lunch: butterfly flamb\u00e9.'],
    playCalm: ['A butterfly! I caught it in my imagination.'],
    caught: ['Got it! Did you see that?', 'Butterfly: 0. Chai: 1.', 'Tasty air. Worth it.', 'Victory is mine! Purrr.'],
    busy: ['Again in a sec!', 'Let me finish this first.'],
    celebrate: ['You did it! Extra headbutts!', 'Task done? No way, you are amazing!', 'Yay! Now celebrate with snacks.', 'That\u2019s my human!', 'Check! I supervised the whole thing.'],
    tree: ['A new tree! I helped. Obviously.', 'Tree planted! I shall nap under it.', 'Garden grew! I can smell the leaves from here.'],
    nap: ['Nap time. Do not disturb.', 'I will just close my eyes for a sec\u2026', 'Zzz\u2026 chasing laser pointers\u2026', 'Do not wake me unless it is tuna.'],
    wake: ['Mrow? I was having a good dream.', 'Five more minutes\u2026 oh, it\u2019s you!', 'Mrrrp! I\u2019m up, I\u2019m up.'],
    zoom: ['ZOOMIES!!', 'Full speed! No brakes!', 'Catch me if you can!'],
    musing: ['I wonder what birds taste like.', 'If I fits, I sits.', 'You have tasks. I have naps.', 'I could knock that off the table.', 'The red dot is out there somewhere.', 'Sunbeam check: pending.', 'I am the reason the internet was invented.', 'Plotting world domination. Later.'],
    groom: ['A little self-care never hurts.', 'Gotta keep the floof clean.', 'Mirror, mirror, who is the cutest?'],
    stay: ['Fine, I will stay right here.', 'Okay, I will guard this spot.'],
    levelup: ['Our bond grew! We are officially besties.', 'My heart grew three sizes today!', 'More love, same cat. Even better.'],
    leave: ['Oh\u2026 okay. I will go sit over there.', 'Sad face\u2026 call me back soon, okay?', 'Mrrp\u2026 going away for a little while.', 'Fine. I will be in my sad corner.'],
    back: ['I came back! Did you miss me?', 'Mrrp! I am back, and my sad face is gone.', 'You called! I ran the whole way.'],
    focusDone: ['Focus complete! You did it. I am so proud!', 'Ding! Focus nap done. Stretch, sip water, you earned it.', 'Focus session complete! My purr worked, right?'],
    focusCancel: ['Mrrp? Okay, nap cancelled. I am up.', 'Up already? Fine, I am awake.'],
    soundHint: [
      'Psst \u2014 I can purr out loud too. Turn Sound on in the Pet panel.',
      'I have a voice, you know. Open the Pet panel and switch Sound on to hear me.',
      'Sound is off. Click Pet \u2192 Sound if you would like to hear my meows.'
    ]
  };

  const CAT_MOODS = {
    idle: ['Chilling by your side', 'Watching you work', 'Practising being adorable'],
    walk: ['Patrolling the screen', 'On a tiny adventure'],
    zoom: ['Zoomies in progress!', 'Full throttle!'],
    hop: ['Boing! Boing!'],
    nap: ['Napping \u2014 do not disturb', 'Recharging the purr engine'],
    groom: ['Grooming the floof', 'Self-care o\u2019clock'],
    hunt: ['Hunting a butterfly', 'Stealth mode: on'],
    pet: ['Feeling loved', 'Purring at maximum capacity'],
    treat: ['Snack o\u2019clock', 'Munching happily'],
    celebrate: ['Celebrating you!', 'So proud of you!'],
    swat: ['Swatting hands away', 'Boundaries: enforced'],
    focus: ['Deep in a focus nap', 'Sleeping so you can focus', 'Do not disturb \u2014 focusing'],
    leave: ['Leaving with a tiny sad face'],
    away: ['Away \u2014 missing you a little', 'Sulking, cutely']
  };

  function pickLine(list) {
    if (!Array.isArray(list) || !list.length) return '';
    let line = list[Math.floor(Math.random() * list.length)];
    if (list.length > 1 && line === cat.lastLine) line = list[(list.indexOf(line) + 1) % list.length];
    cat.lastLine = line;
    return line;
  }
  const catRand = (a, b) => a + Math.random() * (b - a);

  function catLevelFor(xp) {
    let level = 1;
    for (let i = 0; i < CAT_BOND_XP.length; i++) if (xp >= CAT_BOND_XP[i]) level = i + 1;
    return level;
  }

  function catBondInfo() {
    const xp = state.cat.xp;
    const level = catLevelFor(xp);
    const cur = CAT_BOND_XP[level - 1];
    const maxed = level >= CAT_BOND_XP.length;
    const next = maxed ? cur : CAT_BOND_XP[level];
    const span = Math.max(1, next - cur);
    return {
      xp, level, cur, next, maxed,
      title: CAT_BOND_TITLES[level - 1],
      into: xp - cur,
      span,
      pct: maxed ? 100 : clamp(((xp - cur) / span) * 100, 0, 100)
    };
  }

  function loadCatPrefs() {
    const prefs = { sound: false, soundChosen: false, roam: true, focusPurr: true, away: false, focusEndsAt: 0, returnX: -1, focusMinutes: CAT_FOCUS_MINUTES_MIN };
    try {
      const raw = JSON.parse(localStorage.getItem(CAT_PREFS_KEY) || 'null');
      if (raw && typeof raw === 'object') {
        prefs.focusMinutes = normalizeFocusMinutes(raw.focusMinutes);
        // Sound is off by default. Only an explicit choice made in the Pet panel (soundChosen) turns it on;
        // older saves written while sound was still default-on are treated as "not chosen" and start quiet.
        prefs.soundChosen = raw.soundChosen === true;
        prefs.sound = prefs.soundChosen && raw.sound === true;
        prefs.roam = raw.roam !== false;
        prefs.focusPurr = raw.focusPurr !== false;
        prefs.away = raw.away === true;
        const fe = Number(raw.focusEndsAt);
        prefs.focusEndsAt = Number.isFinite(fe) && fe > 0 ? fe : 0;
        // Fraction (0..1) of the roaming band where the cat was before it went away; -1 = not remembered.
        const rx = raw.returnX === null || raw.returnX === undefined || raw.returnX === '' ? NaN : Number(raw.returnX);
        prefs.returnX = Number.isFinite(rx) && rx >= 0 && rx <= 1 ? rx : -1;
      }
    } catch (err) { /* defaults */ }
    return prefs;
  }

  // Device-local: sound, roam, the constant focus-nap purr, whether the cat is away (and where to bring it back), and a running focus nap's end time.
  function saveCatPrefs() {
    const data = { sound: cat.prefs.sound, soundChosen: Boolean(cat.prefs.soundChosen), roam: cat.prefs.roam, focusPurr: cat.prefs.focusPurr !== false, away: Boolean(cat.prefs.away), focusMinutes: focusMinutes() };
    if (data.away && cat.prefs.returnX >= 0) data.returnX = Math.round(cat.prefs.returnX * 1000) / 1000;
    if (cat.focus && cat.focus.endsAt > Date.now()) data.focusEndsAt = cat.focus.endsAt;
    try { localStorage.setItem(CAT_PREFS_KEY, JSON.stringify(data)); } catch (err) { /* ignore */ }
  }

  const cat = {
    initialized: false, active: false, ready: false, reduced: false,
    sprites: {}, spriteLoaded: 0, spriteFailed: 0, spriteTotal: Object.keys(CAT_SHEETS).length,
    scale: 1.5, x: 0, y: 0, tx: 0, ty: 0, dir: -1,
    state: 'idle', stateStart: 0, stateEndsAt: 0, frameOrigin: 0,
    hop: null, walkSpeed: 0, afterWalk: '', zooms: [], zoomIdx: 0, zoomDustAt: 0,
    zzzAt: 0, treatFxAt: 0, hunt: null, butterfly: null, fx: [], previewFx: [], previewLast: 0,
    bubbleUntil: 0, bubbleAt: 0, bubbleText: '', bubbleKicker: '', nextMeowAt: 0, nextMuseAt: 0,
    hover: false, hoverSince: 0, hoverBubbleLeft: 0,
    petTimes: [], lastPetXpAt: 0, treatReadyAt: 0, playReadyAt: 0, petCooldownUntil: 0,
    pendingLevelUp: null, lastThink: '', lastLine: '',
    away: false, leave: null, focus: null, pendingFocusParty: false,
    factIdx: 0, factBags: {}, lastFact: '', lastFactCat: '', nextFactAt: 0, factsShown: 0,
    nextSoundHintAt: 0, soundHintsShown: 0,
    prefs: loadCatPrefs(),
    audio: { ctx: null, master: null, raw: {}, buffers: {}, loading: {}, failed: {}, purr: null, purrLoop: null, unlocked: false },
    panelOpen: false, lastPanelCd: 0, lastMood: '',
    rafId: 0, lastTs: 0, reducedTimer: 0
  };

  function catScaleFor(width) {
    return width < 560 ? 1.25 : 1.5;
  }

  function catBounds() {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const s = cat.scale;
    const half = 20 * s;
    const maxY = Math.max(80, h - 6);
    const band = Math.max(30, Math.min(56, Math.round(h * 0.055)));
    return {
      minX: 8 + half,
      maxX: Math.max(8 + half, w - 8 - half),
      minY: Math.max(40, maxY - band),
      maxY
    };
  }

  function clampCatToBounds() {
    const b = catBounds();
    cat.x = clamp(cat.x, b.minX, b.maxX);
    cat.y = clamp(cat.y, b.minY, b.maxY);
    cat.tx = clamp(cat.tx, b.minX, b.maxX);
    cat.ty = clamp(cat.ty, b.minY, b.maxY);
  }

  // Where Chai sleeps during a focus nap: tucked into the bottom-left corner of the screen,
  // just inside the roaming band so the thought-bubble timer stays on screen too.
  function catFocusSpot() {
    const b = catBounds();
    return { x: b.minX, y: b.maxY - 2 };
  }

  function applyCatGeometry() {
    const s = cat.scale;
    const btn = els.catPet;
    const cv = els.catSprite;
    if (!btn || !cv) return;
    btn.style.width = `${CAT_HIT.w * s}px`;
    btn.style.height = `${CAT_HIT.h * s}px`;
    cv.style.width = `${CAT_CELL.w * s}px`;
    cv.style.height = `${CAT_CELL.h * s}px`;
    cv.style.left = `${-CAT_HIT.x * s}px`;
    cv.style.top = `${-CAT_HIT.y * s}px`;
  }

  function resizeCatFx() {
    const cv = els.catFx;
    if (!cv) return;
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    cv.width = Math.round(w * dpr);
    cv.height = Math.round(h * dpr);
    const ctx = cv.getContext('2d');
    if (ctx) {
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.imageSmoothingEnabled = false;
      cv.__ctx = ctx;
    }
  }

  function drawCatSpriteInto(ctx, sheetName, frame, facing, x, y, scale, originX, originY) {
    const def = CAT_SHEETS[sheetName] || CAT_SHEETS.idle;
    const img = cat.sprites[sheetName] || cat.sprites.idle || cat.sprites.walk || null;
    if (!img) return;
    const f = clamp(Math.floor(frame) || 0, 0, def.frames - 1);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.translate(x, y);
    if (facing > 0) {
      // Source art faces left: mirror the cell (drawn at originX..originX+80*scale) around its centre.
      ctx.translate(2 * originX + CAT_CELL.w * scale, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(img, f * CAT_CELL.w, 0, CAT_CELL.w, CAT_CELL.h, originX, originY || 0, CAT_CELL.w * scale, CAT_CELL.h * scale);
    ctx.restore();
  }

  function drawCatSprite(sheetName, frame, facing) {
    const cv = els.catSprite;
    if (!cv) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, CAT_CELL.w, CAT_CELL.h);
    const def = CAT_SHEETS[sheetName] || CAT_SHEETS.idle;
    const img = cat.sprites[sheetName] || cat.sprites.idle || cat.sprites.walk || null;
    if (!img) return;
    const f = clamp(Math.floor(frame) || 0, 0, def.frames - 1);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (facing > 0) {
      ctx.translate(CAT_CELL.w, 0);
      ctx.scale(-1, 1);
    }
    ctx.drawImage(img, f * CAT_CELL.w, 0, CAT_CELL.w, CAT_CELL.h, 0, 0, CAT_CELL.w, CAT_CELL.h);
    ctx.restore();
  }

  /* ---------- Cat particles & overlay FX ---------- */
  const CAT_HEART = ['0110110', '1111111', '1111111', '0111110', '0011100', '0001000'];
  const CAT_FISH = ['001111110', '011111111', '111111111', '011111111', '001111110'];
  // 12x12 pixel sad face (matches the #i-sad icon in index.html): drooping frown, blue tear.
  const CAT_SAD = [
    '...dddddd...',
    '..dyyyyyyd..',
    '.dyhyyyyyyd.',
    'dyyyyyyyyyyd',
    'dyddyyyyddyd',
    'dyddyyyyddyd',
    'dyyyyyyyyybd',
    'dyyyddddyybd',
    'dyydyyyydybd',
    'dyyyyyyyyyyd',
    '.dyyyyyyyyd.',
    '..dddddddd..'
  ];
  const CAT_SAD_COLORS = { d: '#1c2322', y: '#f2d15c', h: '#ffe9a0', b: '#7fbcf5' };

  function drawCatSadFaceInto(ctx, x, y, px) {
    for (let r = 0; r < CAT_SAD.length; r++) {
      const row = CAT_SAD[r];
      for (let c = 0; c < row.length; c++) {
        const color = CAT_SAD_COLORS[row[c]];
        if (!color) continue;
        ctx.fillStyle = color;
        ctx.fillRect(Math.round(x + c * px), Math.round(y + r * px), px, px);
      }
    }
  }

  function drawPixelPattern(ctx, rows, x, y, size, color) {
    ctx.fillStyle = color;
    for (let r = 0; r < rows.length; r++) {
      const row = rows[r];
      let c = 0;
      while (c < row.length) {
        if (row[c] === '1') {
          let len = 1;
          while (c + len < row.length && row[c + len] === '1') len++;
          ctx.fillRect(Math.round(x + c * size), Math.round(y + r * size), len * size, size);
          c += len;
        } else c++;
      }
    }
  }

  function addCatFx(p) {
    if (cat.fx.length > 90) cat.fx.splice(0, cat.fx.length - 90);
    if (p.max == null) p.max = p.life;
    cat.fx.push(p);
  }

  function updateCatFx(dt) {
    const arr = cat.fx;
    for (let i = arr.length - 1; i >= 0; i--) {
      const p = arr[i];
      p.life -= dt;
      if (p.life <= 0) { arr.splice(i, 1); continue; }
      if (p.g) p.vy = (p.vy || 0) + p.g * dt;
      p.x += (p.vx || 0) * dt;
      p.y += (p.vy || 0) * dt;
      if (p.vx) p.vx *= Math.max(0, 1 - (p.drag == null ? 0.9 : p.drag) * dt);
      if (p.sway) p.x += Math.sin((p.max - p.life) * 4 + (p.phase || 0)) * p.sway * dt;
    }
  }

  function drawCatParticle(ctx, p) {
    const alpha = clamp((p.life / p.max) * 1.6, 0, 1);
    ctx.globalAlpha = alpha;
    if (p.kind === 'heart') {
      drawPixelPattern(ctx, CAT_HEART, p.x - 3.5 * p.size, p.y - 3 * p.size, p.size, p.color);
    } else if (p.kind === 'spark') {
      const sz = p.size;
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x - sz), Math.round(p.y - sz * 0.35), sz * 2, Math.max(1, Math.round(sz * 0.7)));
      ctx.fillRect(Math.round(p.x - sz * 0.35), Math.round(p.y - sz), Math.max(1, Math.round(sz * 0.7)), sz * 2);
    } else if (p.kind === 'zzz') {
      ctx.fillStyle = p.color;
      ctx.font = `700 ${Math.round(p.size)}px "Silkscreen", "IBM Plex Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Z', Math.round(p.x), Math.round(p.y));
    } else if (p.kind === 'crumb' || p.kind === 'dust' || p.kind === 'poof') {
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x), Math.round(p.y), p.size, p.size);
    } else if (p.kind === 'tear') {
      ctx.fillStyle = p.color;
      ctx.fillRect(Math.round(p.x), Math.round(p.y), Math.max(2, p.size - 1), p.size + 1);
      ctx.fillRect(Math.round(p.x - 1), Math.round(p.y - 1), p.size + 1, 2);
    } else if (p.kind === 'fish') {
      drawPixelPattern(ctx, CAT_FISH, p.x - 9, p.y - 5, 2, '#f2d15c');
      ctx.fillStyle = '#c7a63a';
      ctx.fillRect(Math.round(p.x - 14), Math.round(p.y - 5), 5, 3);
      ctx.fillRect(Math.round(p.x - 14), Math.round(p.y + 2), 5, 3);
      ctx.fillStyle = '#1c2322';
      ctx.fillRect(Math.round(p.x - 3), Math.round(p.y - 2), 2, 2);
    } else if (p.kind === 'slash') {
      ctx.strokeStyle = p.color;
      ctx.lineWidth = 3;
      ctx.lineCap = 'square';
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + p.len * 0.55 * (p.dir || 1), p.y - p.len);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  function drawCatButterfly(ctx, bf, now) {
    const flap = Math.floor(now / 85 + bf.phase * 3) % 2;
    const x = Math.round(bf.x);
    const y = Math.round(bf.y);
    const c1 = bf.color === 'yellow' ? '#ffe27a' : '#c2e3ff';
    const c2 = bf.color === 'yellow' ? '#f2d15c' : '#7fbcf5';
    const w = flap ? 3 : 5;
    const h = flap ? 3 : 4;
    ctx.fillStyle = '#2a2420';
    ctx.fillRect(x - 1, y - 2, 2, 7);
    ctx.fillRect(x - 2, y - 6, 1, 2);
    ctx.fillRect(x + 1, y - 6, 1, 2);
    ctx.fillStyle = c1;
    ctx.fillRect(x - 1 - w, y - 4, w, h);
    ctx.fillRect(x + 1, y - 4, w, h);
    ctx.fillStyle = c2;
    ctx.fillRect(x - 1 - w, y - 1, Math.max(2, w - 2), 2);
    ctx.fillRect(x + 1, y - 1, Math.max(2, w - 2), 2);
    ctx.fillRect(x - w, y + 1, Math.max(2, w - 1), flap ? 2 : 3);
    ctx.fillRect(x + 1, y + 1, Math.max(2, w - 1), flap ? 2 : 3);
  }

  function spawnCatHearts(n = 3) {
    if (cat.reduced) return;
    const s = cat.scale;
    for (let i = 0; i < n; i++) {
      const life = catRand(1.15, 1.75);
      addCatFx({
        kind: 'heart', x: cat.x + catRand(-17, 17) * s, y: cat.y - catRand(34, 46) * s,
        vx: catRand(-18, 18), vy: catRand(-40, -28), g: 6, drag: 0.5, life, max: life,
        size: 2, color: Math.random() < 0.3 ? '#f2d15c' : '#ff7d73', phase: Math.random() * 6, sway: 18
      });
    }
  }

  function spawnCatSparks(x, y, n = 5, color = '#ffe27a') {
    if (cat.reduced) return;
    for (let i = 0; i < n; i++) {
      const a = (Math.PI * 2 * i) / n + Math.random() * 0.7;
      const sp = catRand(34, 78);
      const life = catRand(0.45, 0.8);
      addCatFx({ kind: 'spark', x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp - 10, drag: 2.2, life, max: life, size: 2, color });
    }
  }

  function spawnCatDust() {
    if (cat.reduced) return;
    const s = cat.scale;
    const life = catRand(0.35, 0.55);
    addCatFx({
      kind: 'dust', x: cat.x - cat.dir * 16 * s + catRand(-4, 4), y: cat.y - catRand(1, 6),
      vx: -cat.dir * catRand(10, 24), vy: catRand(-16, -6), drag: 1.4, life, max: life,
      size: Math.random() < 0.5 ? 3 : 4, color: Math.random() < 0.5 ? '#aeb8b3' : '#d7ddd1'
    });
  }

  function spawnCatZzz() {
    if (cat.reduced) return;
    const s = cat.scale;
    addCatFx({
      kind: 'zzz', x: cat.x + catRand(12, 18) * s, y: cat.y - catRand(34, 38) * s, vx: 9, vy: -15,
      drag: 0, life: 2.3, max: 2.3, size: catRand(9, 12), color: Math.random() < 0.35 ? '#f2d15c' : '#d7ddd1',
      phase: Math.random() * 6, sway: 13
    });
  }

  function spawnCatCrumbs(n = 2) {
    if (cat.reduced) return;
    const s = cat.scale;
    for (let i = 0; i < n; i++) {
      const life = catRand(0.45, 0.75);
      addCatFx({
        kind: 'crumb', x: cat.x + cat.dir * 6 * s + catRand(-5, 5), y: cat.y - 17 * s + catRand(-3, 3),
        vx: cat.dir * catRand(4, 26) + catRand(-22, 22), vy: catRand(-52, -26), g: 260, drag: 0.6, life, max: life,
        size: Math.random() < 0.5 ? 2 : 3, color: Math.random() < 0.55 ? '#f2d15c' : '#ffe27a'
      });
    }
  }

  function spawnCatSwipe() {
    if (cat.reduced) return;
    const s = cat.scale;
    for (let i = 0; i < 3; i++) {
      addCatFx({
        kind: 'slash', x: cat.x + cat.dir * (13 + i * 7) * s, y: cat.y - (26 - i * 5) * s,
        vx: cat.dir * 26, vy: -8, drag: 2, life: 0.3 + i * 0.03, max: 0.34, len: 16 + i * 4, dir: cat.dir, color: i % 2 ? '#f2d15c' : '#ff7d73'
      });
    }
  }

  function butterflyBurst(x, y, color) {
    if (cat.reduced) return;
    const c = color === 'yellow' ? '#ffe27a' : '#c2e3ff';
    for (let i = 0; i < 8; i++) {
      const a = (Math.PI * 2 * i) / 8 + Math.random() * 0.5;
      const life = catRand(0.35, 0.55);
      addCatFx({ kind: 'poof', x, y, vx: Math.cos(a) * catRand(40, 90), vy: Math.sin(a) * catRand(30, 70) - 12, drag: 2.4, life, max: life, size: 3, color: i % 2 ? c : '#f4f7ef' });
    }
    spawnCatSparks(x, y, 5, '#ffe27a');
    const life = 1.3;
    addCatFx({ kind: 'heart', x, y: y - 8, vx: 0, vy: -34, drag: 0.5, life, max: life, size: 2, color: '#ff7d73' });
  }

  function drawCatFx(now) {
    const cv = els.catFx;
    const ctx = cv && cv.__ctx;
    if (!ctx) return;
    const W = window.innerWidth;
    const H = window.innerHeight;
    ctx.clearRect(0, 0, W, H);
    if (!cat.ready || cat.away || cat.state === 'away') return;
    const s = cat.scale;
    let lift = 0;
    if (cat.state === 'hunt' && cat.hunt) lift = Math.max(0, -(cat.hunt.offset || 0));
    else if ((cat.state === 'pet' || cat.state === 'celebrate' || cat.state === 'hop') && cat.hop) {
      lift = Math.sin(Math.PI * clamp((now - cat.hop.start) / cat.hop.dur, 0, 1)) * cat.hop.height;
    }
    const sh = clamp(1 - lift / 95, 0.45, 1);
    ctx.fillStyle = `rgba(0, 0, 0, ${(0.27 * sh).toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(cat.x, cat.y + 1, 18 * s * sh, 4.4 * s * sh, 0, 0, Math.PI * 2);
    ctx.fill();
    if (cat.butterfly && cat.hunt) drawCatButterfly(ctx, cat.butterfly, now);
    for (let i = 0; i < cat.fx.length; i++) drawCatParticle(ctx, cat.fx[i]);
  }

  /* ---------- Cat sounds (Web Audio, CC0 files bundled locally) ---------- */
  function loadCatSounds() {
    const A = cat.audio;
    // One quiet retry per clip: a local server can briefly refuse a burst of parallel requests.
    const load = (key, retried) => {
      fetch(CAT_SOUND_URLS[key])
        .then((res) => { if (!res.ok) throw new Error('HTTP ' + res.status); return res.arrayBuffer(); })
        .then((buf) => { A.raw[key] = buf; decodeCatSound(key); })
        .catch(() => {
          if (retried) { A.failed[key] = true; return; }
          setTimeout(() => load(key, true), 700);
        });
    };
    Object.keys(CAT_SOUND_URLS).forEach((key) => load(key, false));
  }

  function ensureCatAudio() {
    const A = cat.audio;
    if (A.ctx) return A.ctx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    try {
      A.ctx = new Ctx();
      A.master = A.ctx.createGain();
      A.master.gain.value = 1;
      A.master.connect(A.ctx.destination);
    } catch (err) {
      A.ctx = null;
      return null;
    }
    Object.keys(A.raw).forEach((key) => decodeCatSound(key));
    return A.ctx;
  }

  function decodeCatSound(key) {
    const A = cat.audio;
    if (!A.ctx || !A.raw[key] || A.buffers[key] || A.loading[key]) return;
    A.loading[key] = true;
    try {
      const p = A.ctx.decodeAudioData(A.raw[key].slice(0), (buf) => {
        A.buffers[key] = buf;
        A.loading[key] = false;
        if (key === 'purr') syncFocusPurr();
      }, () => { A.loading[key] = false; A.failed[key] = true; });
      if (p && typeof p.catch === 'function') p.catch(() => { A.loading[key] = false; A.failed[key] = true; });
    } catch (err) {
      A.loading[key] = false;
      A.failed[key] = true;
    }
  }

  function unlockCatAudio() {
    const A = cat.audio;
    const ctx = ensureCatAudio();
    A.unlocked = true;
    if (ctx && ctx.state === 'suspended') {
      const resuming = ctx.resume();
      if (resuming && typeof resuming.then === 'function') resuming.then(() => syncFocusPurr()).catch(() => {});
    }
    syncFocusPurr();
  }

  function catAudioRunning() {
    const A = cat.audio;
    return Boolean(A.ctx && A.ctx.state === 'running' && cat.prefs.sound);
  }

  function catPan() {
    return clamp(((cat.x / Math.max(1, window.innerWidth)) * 2 - 1) * 0.55, -0.6, 0.6);
  }

  function playCatSound(key, opts = {}) {
    if (!cat.prefs.sound) return false;
    const A = cat.audio;
    if (!A.ctx) return false;
    if (A.ctx.state === 'suspended') A.ctx.resume().catch(() => {});
    const buf = A.buffers[key];
    if (!buf) return false;
    try {
      const src = A.ctx.createBufferSource();
      src.buffer = buf;
      const rate = clamp(opts.rate == null ? 1 : opts.rate, 0.5, 2);
      src.playbackRate.value = rate;
      const gain = A.ctx.createGain();
      const vol = Math.max(0.0002, opts.volume == null ? 0.45 : opts.volume);
      const t0 = A.ctx.currentTime + (opts.delay || 0);
      const dur = buf.duration / rate;
      const end = t0 + dur;
      gain.gain.setValueAtTime(0.0001, t0);
      gain.gain.exponentialRampToValueAtTime(vol, t0 + 0.025);
      gain.gain.setValueAtTime(vol, Math.max(t0 + 0.03, end - 0.08));
      gain.gain.exponentialRampToValueAtTime(0.0001, end);
      src.connect(gain);
      let out = gain;
      if (typeof A.ctx.createStereoPanner === 'function') {
        const panner = A.ctx.createStereoPanner();
        panner.pan.value = clamp(opts.pan == null ? catPan() : opts.pan, -0.8, 0.8);
        gain.connect(panner);
        out = panner;
      }
      out.connect(A.master);
      src.start(t0);
      src.stop(end + 0.04);
      return true;
    } catch (err) {
      return false;
    }
  }

  function stopCatPurr(fade = 0.2) {
    const A = cat.audio;
    if (!A.ctx || !A.purr) return;
    const old = A.purr;
    A.purr = null;
    try {
      const t = A.ctx.currentTime;
      old.gain.gain.cancelScheduledValues(t);
      old.gain.gain.setValueAtTime(Math.max(0.0001, old.gain.gain.value), t);
      old.gain.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.03, fade));
      old.src.stop(t + fade + 0.05);
    } catch (err) { /* already stopped */ }
  }

  function startCatPurr(ms = 2000, volume = 0.3) {
    if (!cat.prefs.sound) return;
    const A = cat.audio;
    if (!A.ctx) return;
    if (A.ctx.state === 'suspended') A.ctx.resume().catch(() => {});
    const buf = A.buffers.purr;
    if (!buf) return;
    try {
      stopCatPurr(0.12);
      const t = A.ctx.currentTime;
      const secs = Math.max(0.8, ms / 1000);
      const src = A.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = A.ctx.createGain();
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(volume, t + 0.35);
      gain.gain.setValueAtTime(volume, t + Math.max(0.4, secs - 0.55));
      gain.gain.linearRampToValueAtTime(0.0001, t + secs);
      src.connect(gain);
      let out = gain;
      if (typeof A.ctx.createStereoPanner === 'function') {
        const panner = A.ctx.createStereoPanner();
        panner.pan.value = catPan();
        gain.connect(panner);
        out = panner;
      }
      out.connect(A.master);
      src.start(t);
      src.stop(t + secs + 0.08);
      A.purr = { src, gain };
      src.onended = () => { if (A.purr && A.purr.src === src) A.purr = null; };
    } catch (err) { /* audio unavailable */ }
  }

  // Constant purr for a focus nap: a dedicated looping channel so short purrs can still play over it.
  function stopFocusPurr(fade = 0.35) {
    const A = cat.audio;
    if (!A.ctx || !A.purrLoop) return;
    const old = A.purrLoop;
    A.purrLoop = null;
    try {
      const t = A.ctx.currentTime;
      old.gain.gain.cancelScheduledValues(t);
      old.gain.gain.setValueAtTime(Math.max(0.0001, old.gain.gain.value), t);
      old.gain.gain.exponentialRampToValueAtTime(0.0001, t + Math.max(0.05, fade));
      old.src.stop(t + fade + 0.06);
    } catch (err) { /* already stopped */ }
  }

  // Keep the focus purr in step with the nap, the Sound toggle and the Purr toggle.
  function syncFocusPurr() {
    const A = cat.audio;
    const want = Boolean(cat.focus && cat.state === 'focus' && cat.prefs.sound && cat.prefs.focusPurr && catAudioRunning());
    if (!want) { stopFocusPurr(); return; }
    if (A.purrLoop) return;
    const buf = A.buffers.purr;
    if (!buf) return; // still decoding; decodeCatSound() calls back here
    try {
      const t = A.ctx.currentTime;
      const src = A.ctx.createBufferSource();
      src.buffer = buf;
      src.loop = true;
      const gain = A.ctx.createGain();
      const vol = 0.15;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(vol, t + 1.6);
      src.connect(gain);
      let out = gain;
      if (typeof A.ctx.createStereoPanner === 'function') {
        const panner = A.ctx.createStereoPanner();
        panner.pan.value = -0.35; // the focus corner is bottom-left
        gain.connect(panner);
        out = panner;
      }
      out.connect(A.master);
      src.start(t);
      A.purrLoop = { src, gain };
      src.onended = () => { if (A.purrLoop && A.purrLoop.src === src) A.purrLoop = null; };
    } catch (err) { /* audio unavailable */ }
  }

  /* ---------- Cat UI helpers ---------- */
  const PREVIEW_W = 316;
  const PREVIEW_H = 138;
  const PREVIEW_CAT_X = 150;
  const PREVIEW_GROUND = 126;
  const PREVIEW_SCALE = 2;

  function speakCat(text, ms = 2600, opts = {}) {
    if (!text || !els.catSay) return;
    if (cat.focus) return; // while focusing only the thought-bubble timer talks; chatter waits
    const kicker = opts.kicker || '';
    if (els.catSayKicker) {
      els.catSayKicker.textContent = kicker;
      els.catSayKicker.hidden = !kicker;
    }
    if (els.catSayText) els.catSayText.textContent = text;
    else els.catSay.textContent = text;
    els.catSay.classList.toggle('is-fact', Boolean(kicker));
    els.catSay.classList.add('is-on');
    cat.bubbleText = text;
    cat.bubbleKicker = kicker;
    // Every bubble gets at least a comfortable reading time for its length (short replies stay up longer too).
    const readMs = clamp(2000 + text.length * 45, 2400, 5200);
    const total = Math.max(ms, readMs);
    cat.bubbleUntil = performance.now() + total;
    // If a new bubble appears while the pointer is already holding the cat, keep its full time for when the pointer leaves.
    if (cat.hover) cat.hoverBubbleLeft = Math.max(cat.hoverBubbleLeft || 0, total);
    cat.bubbleAt = performance.now();
    if (!opts.silent && els.catLive) {
      els.catLive.textContent = '';
      els.catLive.textContent = `${state.cat.name}: ${text}`;
    }
    updateCatSaySide();
  }

  function hideCatSay() {
    if (els.catSay) els.catSay.classList.remove('is-on');
    cat.bubbleUntil = 0;
    // A bubble that was held only because the pointer was over it releases that hold when it goes away.
    if (catHoverBubble) { catHoverBubble = false; refreshCatHover(); }
  }

  /* ---------- Hover hold: pointing at Chai or its speech bubble keeps the cat still and the bubble up ---------- */
  let catHoverEl = false;      // pointer is over the cat button itself
  let catHoverBubble = false;  // pointer is over the visible speech bubble (which itself stays click-through)

  function refreshCatHover(now = performance.now()) {
    const next = catHoverEl || catHoverBubble;
    if (next === cat.hover) return;
    if (next) {
      cat.hover = true;
      cat.hoverSince = now;
      const sayOn = Boolean(els.catSay && els.catSay.classList.contains('is-on'));
      // Remember the bubble's remaining time; it is kept alive (never hidden) for as long as the pointer stays.
      cat.hoverBubbleLeft = sayOn ? Math.max(0, cat.bubbleUntil - now) : 0;
    } else {
      cat.hover = false;
      cat.hoverSince = 0;
      // Give the bubble its remaining reading time back, with a short floor so it never vanishes right as the pointer leaves.
      if (els.catSay && els.catSay.classList.contains('is-on')) {
        cat.bubbleUntil = now + Math.max(cat.hoverBubbleLeft || 0, 1800);
      }
      cat.hoverBubbleLeft = 0;
    }
  }

  function catBubbleHit(x, y) {
    if (!els.catSay || !els.catSay.classList.contains('is-on')) return false;
    const r = els.catSay.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
  }

  // Drops any hover hold, e.g. when the cat leaves the screen.
  function clearCatHover(now = performance.now()) {
    if (!catHoverEl && !catHoverBubble) return;
    catHoverEl = false;
    catHoverBubble = false;
    refreshCatHover(now);
  }

  // Chatter the cat starts on its own is shown visually only, so screen readers
  // are not interrupted every few seconds; replies to the user stay announced.
  function speakAmbient(text, ms = 2400) {
    speakCat(text, ms, { silent: true });
  }

  function updateCatSaySide() {
    if (!els.catPet) return;
    const w = window.innerWidth;
    const nearRight = cat.x > w - 132;
    const nearLeft = cat.x < 132;
    els.catPet.classList.toggle('near-right', nearRight && !nearLeft);
    els.catPet.classList.toggle('near-left', nearLeft && !nearRight);
  }

  function pulsePetButton(clsName = 'just-petted') {
    // The top-bar entry is the merged Pixel Grove + Chai button now, so the pulse lands there.
    if (!els.groveBtn) return;
    els.groveBtn.classList.remove(clsName);
    void els.groveBtn.offsetWidth;
    els.groveBtn.classList.add(clsName);
    clearTimeout(cat.pulseTimer);
    cat.pulseTimer = setTimeout(() => els.groveBtn.classList.remove(clsName), 760);
  }

  function updatePetMood() {
    if (!els.catMood) return;
    const calm = cat.reduced && cat.state === 'idle' && !cat.focus;
    // While a focus nap is running (including the dash to the corner) the mood already reads as focusing.
    const key = cat.focus ? 'focus' : calm ? 'calm' : cat.state;
    let text;
    if (calm) {
      text = 'Chilling in calm mode';
    } else {
      const list = CAT_MOODS[key] || CAT_MOODS.idle;
      if (cat.lastMood !== key) {
        cat.lastMood = key;
        cat.moodPick = Math.floor(Math.random() * list.length);
      }
      text = list[(cat.moodPick || 0) % list.length];
    }
    els.catMood.textContent = text;
  }

  function updatePetCooldowns(now = performance.now()) {
    if (!els.catPetBtn) return;
    const locked = Boolean(cat.focus) || cat.away || cat.state === 'leave' || cat.state === 'away';
    const setCd = (btn, cdEl, readyAt) => {
      const left = Math.max(0, readyAt - now);
      const busy = !locked && left > 0;
      const off = locked || busy;
      if (btn.disabled !== off) btn.disabled = off;
      const label = busy ? `${Math.ceil(left / 1000)}s` : '';
      if (cdEl && cdEl.textContent !== label) cdEl.textContent = label;
    };
    setCd(els.catPetBtn, els.catPetCd, cat.petCooldownUntil);
    setCd(els.catTreatBtn, els.catTreatCd, cat.treatReadyAt);
    setCd(els.catPlayBtn, els.catPlayCd, cat.playReadyAt);
  }

  // The Focus timer card in the side rail mirrors Chai's focus nap (25 minutes by
  // default, adjustable in 5-minute steps with a 25-minute floor), so both agree.
  function syncFocusCardUI() {
    if (!els.focusCard) return;
    const name = state.cat.name;
    const focusing = Boolean(cat.focus);
    const away = Boolean(cat.away || cat.state === 'leave' || cat.state === 'away');
    const configured = focusDurationMs();
    const left = focusing ? catFocusRemaining() : configured;
    const clock = focusing ? (cat.focus.text || catFormatClock(left)) : catFormatClock(configured);
    if (els.focusClock && els.focusClock.textContent !== clock) els.focusClock.textContent = clock;
    const minutes = focusMinutes();
    if (els.focusMinusBtn) {
      els.focusMinusBtn.disabled = focusing || minutes <= CAT_FOCUS_MINUTES_MIN;
      els.focusMinusBtn.setAttribute('aria-label', minutes <= CAT_FOCUS_MINUTES_MIN ? 'Minimum focus time is 25 minutes' : 'Subtract 5 minutes');
    }
    if (els.focusPlusBtn) {
      els.focusPlusBtn.disabled = focusing || minutes >= CAT_FOCUS_MINUTES_MAX;
      els.focusPlusBtn.setAttribute('aria-label', minutes >= CAT_FOCUS_MINUTES_MAX ? 'Maximum focus time is 120 minutes' : 'Add 5 minutes');
    }
    const stateLabel = focusing ? 'Focusing' : away ? 'Away' : 'Ready';
    if (els.focusState) {
      if (els.focusState.textContent !== stateLabel) els.focusState.textContent = stateLabel;
      els.focusState.classList.toggle('is-active', focusing);
    }
    if (els.focusStartBtn) {
      els.focusStartBtn.hidden = focusing;
      els.focusStartBtn.disabled = away || cat.state === 'leave' || cat.state === 'away' || !cat.ready;
      els.focusStartBtn.setAttribute('aria-label', `Start a ${minutes} minute focus session with ${name}`);
    }
    if (els.focusEndBtn) els.focusEndBtn.hidden = !focusing;
    const dur = focusing && cat.focus.duration ? cat.focus.duration : configured;
    const pct = focusing ? clamp(1 - left / dur, 0, 1) * 100 : 0;
    if (els.focusProgress) els.focusProgress.style.width = `${pct.toFixed(1)}%`;
    if (els.focusProgressTrack) {
      els.focusProgressTrack.setAttribute('aria-valuenow', String(Math.round(pct)));
      els.focusProgressTrack.setAttribute('aria-valuetext', focusing ? `${clock} of focus left` : 'Focus session not running');
    }
  }

  function updatePetUI() {
    if (!els.petPanel) return;
    const info = catBondInfo();
    const name = state.cat.name;
    const away = Boolean(cat.away);
    const focusing = Boolean(cat.focus);
    if (els.groveBtn) {
      els.groveBtn.classList.toggle('is-away', away);
      els.groveBtn.setAttribute('aria-expanded', isGroveOpen() ? 'true' : 'false');
      els.groveBtn.setAttribute('aria-label', groveButtonLabel());
    }
    if (els.petPanel) els.petPanel.setAttribute('aria-label', `${name} the cat`);
    if (els.catPet) els.catPet.setAttribute('aria-label', `Pet ${name}`);
    if (els.catNameInput && document.activeElement !== els.catNameInput) els.catNameInput.value = name;
    // One naming system: the place is always "garden", the resident is always the cat's current name.
    if (els.groveTitleName) els.groveTitleName.textContent = name;
    if (els.helpCatNames) els.helpCatNames.forEach((el) => { el.textContent = name; });
    els.catRank.textContent = info.title;
    els.catXpText.textContent = info.maxed ? `${info.xp} XP \u00b7 Max` : `${info.into} / ${info.span} XP`;
    els.catXpTrack.setAttribute('aria-valuemin', '0');
    els.catXpTrack.setAttribute('aria-valuemax', '100');
    els.catXpTrack.setAttribute('aria-valuenow', String(Math.round(info.pct)));
    const nextTitle = CAT_BOND_TITLES[Math.min(info.level, CAT_BOND_TITLES.length - 1)];
    els.catXpTrack.setAttribute('aria-valuetext', info.maxed ? `Bond complete, ${info.xp} XP` : `${info.into} of ${info.span} XP toward ${nextTitle}`);
    els.catXpFill.style.width = `${info.pct.toFixed(1)}%`;
    // Panel modes: normal actions + toggles, a running focus nap, or the "away" card.
    if (els.catActions) els.catActions.hidden = away;
    if (els.catSession) els.catSession.hidden = away;
    if (els.catToggles) els.catToggles.hidden = away;
    if (els.groveBelow) els.groveBelow.hidden = away;
    if (els.catAwayBox) els.catAwayBox.hidden = !away;
    if (away) {
      if (els.catAwayTitle) els.catAwayTitle.textContent = `${name} is away`;
      if (els.catAwayText) els.catAwayText.textContent = `${name} wandered off with a tiny sad face. Call them back whenever you like.`;
      if (els.catCallBtn) els.catCallBtn.setAttribute('aria-label', `Call ${name} back`);
    }
    if (els.catFocusBtn) {
      els.catFocusBtn.classList.toggle('is-active', focusing);
      els.catFocusBtn.setAttribute('aria-pressed', focusing ? 'true' : 'false');
      els.catFocusBtn.disabled = away || cat.state === 'leave';
      if (focusing) {
        const txt = cat.focus.text || catFormatClock(catFocusRemaining());
        els.catFocusLabel.textContent = 'End focus';
        if (els.catFocusCd) els.catFocusCd.textContent = txt;
        els.catFocusBtn.setAttribute('aria-label', `End focus nap, ${txt} remaining`);
        els.catFocusBtn.title = 'End the focus nap early';
      } else {
        els.catFocusLabel.textContent = 'Focus nap';
        if (els.catFocusCd) els.catFocusCd.textContent = '25 min';
        els.catFocusBtn.setAttribute('aria-label', `${name} takes a 25 minute focus nap while you work`);
        els.catFocusBtn.title = `${name} sleeps for 25 minutes while you focus`;
      }
    }
    if (els.catAwayBtn) {
      els.catAwayBtn.disabled = focusing || away || cat.state === 'leave';
      els.catAwayBtn.setAttribute('aria-label', focusing ? 'Go away is unavailable during a focus nap' : `Send ${name} away`);
      els.catAwayBtn.title = focusing ? `${name} is focusing right now` : `Send ${name} away for a while`;
    }
    if (els.catThought) els.catThought.classList.toggle('is-on', focusing);
    if (els.catFocusTime) els.catFocusTime.textContent = focusing ? (cat.focus.text || catFormatClock(catFocusRemaining())) : catFormatClock(focusDurationMs());

    const soundOn = Boolean(cat.prefs.sound);
    els.catSoundToggle.setAttribute('aria-pressed', soundOn ? 'true' : 'false');
    els.catSoundState.textContent = soundOn ? 'On' : 'Off';
    if (els.catSoundIcon) els.catSoundIcon.setAttribute('href', soundOn ? '#i-sound' : '#i-mute');
    const purrOn = Boolean(cat.prefs.focusPurr);
    if (els.catPurrToggle) {
      els.catPurrToggle.setAttribute('aria-pressed', purrOn ? 'true' : 'false');
      els.catPurrToggle.title = focusing
        ? (purrOn ? 'Constant focus purr is on \u2014 click to turn it off' : 'Constant focus purr is off \u2014 click to turn it on')
        : 'Keep a constant purr going while Chai sleeps through a focus nap';
    }
    if (els.catPurrState) els.catPurrState.textContent = purrOn ? 'On' : 'Off';
    const roamAllowed = !cat.reduced && !focusing;
    els.catRoamToggle.setAttribute('aria-pressed', roamAllowed && cat.prefs.roam ? 'true' : 'false');
    els.catRoamToggle.disabled = !roamAllowed || away || cat.state === 'leave';
    els.catRoamState.textContent = focusing ? 'Off' : roamAllowed ? (cat.prefs.roam ? 'On' : 'Off') : 'Calm';
    els.catRoamToggle.title = focusing
      ? 'Roaming pauses during a focus nap'
      : roamAllowed ? 'Let your cat roam around the screen' : 'Reduced motion is on \u2014 your cat stays put';
    updatePetMood();
    updatePetCooldowns(performance.now());
    updateGroveCallBtn();
    syncFocusCardUI();
  }

  function addCatXp(amount) {
    const n = Math.max(0, Math.round(amount));
    if (!n) return;
    const before = catBondInfo().level;
    state.cat.xp = clamp(state.cat.xp + n, 0, 999999);
    const after = catBondInfo().level;
    if (after > before) {
      const at = performance.now() + 650;
      if (!cat.pendingLevelUp || after >= cat.pendingLevelUp.level) cat.pendingLevelUp = { level: after, at };
    }
  }

  function catLevelUp(level, now) {
    const info = catBondInfo();
    speakCat(`Bond grew: ${info.title}! ${pickLine(CAT_LINES.levelup)}`, 3600);
    spawnCatHearts(6);
    spawnCatSparks(cat.x, cat.y - 34 * cat.scale, 10, '#ffe27a');
    if (cat.prefs.sound) {
      playCatSound('purrmeow', { volume: 0.46, rate: catRand(1.02, 1.12) });
      startCatPurr(2600, 0.36);
    }
    pulsePetButton('just-petted');
    spawnPreviewFx('hearts', 4);
    if (!cat.reduced && (cat.state === 'idle' || cat.state === 'walk' || cat.state === 'hop' || cat.state === 'groom')) {
      setState('celebrate', 0, now);
      startCatHop(now, 0.44, 20 * (cat.scale / 1.5), 'jump', 1);
    }
    updatePetUI();
    redrawCatIfStatic(now);
  }

  function spawnPreviewFx(kind, n = 2) {
    if (!cat.panelOpen || cat.reduced) return;
    for (let i = 0; i < n; i++) {
      const heart = kind === 'hearts';
      const life = heart ? catRand(0.95, 1.45) : catRand(0.5, 0.8);
      cat.previewFx.push({
        kind: heart ? 'heart' : 'spark',
        x: PREVIEW_CAT_X + catRand(-30, 30), y: PREVIEW_GROUND - catRand(58, 78),
        vx: heart ? catRand(-7, 7) : 0, vy: heart ? catRand(-26, -16) : 0,
        life, max: life, size: heart ? 2 : 2, color: heart ? (Math.random() < 0.3 ? '#f2d15c' : '#ff7d73') : '#ffe27a'
      });
    }
    if (cat.previewFx.length > 24) cat.previewFx.splice(0, cat.previewFx.length - 24);
  }

  /* ---------- Focus nap: 25+ minute sleep with a thought-bubble countdown ---------- */
  function catFocusRemaining(wall = Date.now()) {
    return cat.focus ? Math.max(0, cat.focus.endsAt - wall) : 0;
  }

  function catFormatClock(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }

  // Wall-clock based (Date.now) so the nap survives reloads; called every frame and by housekeeping.
  function updateFocusTimer(wall = Date.now(), now = performance.now()) {
    if (!cat.focus) return;
    const left = cat.focus.endsAt - wall;
    if (left <= 0) { finishCatFocus(now); return; }
    const text = catFormatClock(left);
    if (text !== cat.focus.text) {
      cat.focus.text = text;
      if (els.catFocusTime) els.catFocusTime.textContent = text;
      if (els.catFocusCd) els.catFocusCd.textContent = text;
      if (els.catFocusBtn) els.catFocusBtn.setAttribute('aria-label', `End focus nap, ${text} remaining`);
    }
    syncFocusCardUI();
  }

  // Curls up in the focus corner: sleep sprite, thought-bubble timer, gentle purr.
  function enterCatFocusSleep(now) {
    const spot = catFocusSpot();
    cat.x = spot.x;
    cat.y = spot.y;
    cat.tx = spot.x;
    cat.ty = spot.y;
    clampCatToBounds();
    cat.afterWalk = '';
    cat.hop = null;
    cat.dir = Math.random() < 0.5 ? 1 : -1;
    setState('focus', 0, now);
    cat.zzzAt = now + 900;
    if (els.catThought) els.catThought.classList.add('is-on');
    if (cat.focus) {
      updateFocusTimer(Date.now(), now);
      syncFocusPurr();
    }
    updatePetUI();
    redrawCatIfStatic(now);
  }

  // +5 / -5 minutes on the Focus card; never below 25 minutes. The chosen length
  // is device-local (cat prefs) and applies to the next focus session.
  function adjustFocusMinutes(delta) {
    if (cat.focus) return false;
    const current = focusMinutes();
    const next = normalizeFocusMinutes(current + (Number(delta) || 0));
    if (next === current) return false;
    cat.prefs.focusMinutes = next;
    saveCatPrefs();
    cat.previewLast = 0;
    updatePetUI();
    return true;
  }

  function startCatFocus(now = performance.now()) {
    if (!cat.ready || cat.away || cat.focus || cat.state === 'leave' || cat.state === 'away') return false;
    cancelCatHunt();
    cat.hop = null;
    cat.afterWalk = '';
    stopCatPurr(0.1);
    cat.pendingFocusParty = false;
    const wall = Date.now();
    const durMs = focusDurationMs();
    // The chosen timer (25 minutes by default, in 5-minute steps) starts the moment Focus is clicked.
    cat.focus = { endsAt: wall + durMs, duration: durMs, startedAt: wall, text: '' };
    saveCatPrefs();
    hideCatSay();
    if (els.catThought) els.catThought.classList.add('is-on');
    if (els.catLive) els.catLive.textContent = `${state.cat.name}: Focus nap started for ${focusMinutes()} minutes.`;
    // Chai heads for the bottom-left focus corner: sleeps there straight away in calm mode,
    // otherwise scampers across the screen first (the thought-bubble timer travels with it).
    const spot = catFocusSpot();
    const dist = Math.hypot(spot.x - cat.x, spot.y - cat.y);
    if (cat.reduced || dist <= 2) {
      enterCatFocusSleep(now);
      return true;
    }
    cat.walkSpeed = 330 * (cat.scale / 1.5);
    cat.dir = spot.x >= cat.x ? 1 : -1;
    setState('walk', 0, now);
    cat.tx = spot.x;
    cat.ty = spot.y;
    cat.afterWalk = 'focus';
    updateFocusTimer(wall, now);
    updatePetUI();
    return true;
  }

  // Wakes the cat when the timer hits zero: bond XP, a nap counter, hearts and a celebration line.
  function catFocusParty(now = performance.now()) {
    cat.pendingFocusParty = false;
    if (cat.away || cat.state === 'away') return;
    const k = cat.scale / 1.5;
    if (!cat.reduced) {
      if (cat.state === 'hunt') cancelCatHunt();
      setState('celebrate', 0, now);
      startCatHop(now, 0.46, 22 * k, 'jump', 1);
      spawnCatHearts(6);
      spawnCatSparks(cat.x, cat.y - 32 * cat.scale, 10, '#ffe27a');
    } else {
      setState('idle', 0, now);
    }
    speakCat(pickLine(CAT_LINES.focusDone), 4400);
    if (cat.prefs.sound) {
      playCatSound('purrmeow', { volume: 0.44, rate: catRand(1.02, 1.12) });
      startCatPurr(3000, 0.34);
    }
    pulsePetButton();
    spawnPreviewFx('hearts', 4);
    updatePetUI();
    redrawCatIfStatic(now);
  }

  function finishCatFocus(now = performance.now()) {
    if (!cat.focus) return;
    cat.focus = null;
    stopFocusPurr(0.3);
    saveCatPrefs();
    state.cat.focus += 1;
    addCatXp(CAT_FOCUS_XP);
    saveState();
    if (els.catThought) els.catThought.classList.remove('is-on');
    if (els.catFocusTime) els.catFocusTime.textContent = '00:00';
    if (cat.pendingLevelUp) cat.pendingLevelUp.at = Math.max(cat.pendingLevelUp.at, now + 4500);
    updatePetUI();
    if (document.hidden) {
      cat.pendingFocusParty = true;
      redrawCatIfStatic(now);
    } else {
      catFocusParty(now);
    }
  }

  function cancelCatFocus(now = performance.now()) {
    if (!cat.focus) return false;
    cat.focus = null;
    cat.pendingFocusParty = false;
    stopFocusPurr(0.35);
    saveCatPrefs();
    if (els.catThought) els.catThought.classList.remove('is-on');
    if (cat.reduced) setState('idle', 0, now);
    else { setState('idle', 0, now); cat.stateEndsAt = now + catRand(2.6, 4.2) * 1000; }
    speakCat(pickLine(CAT_LINES.focusCancel), 2300);
    if (cat.prefs.sound && catAudioRunning()) playCatSound('mrrp', { volume: 0.3, rate: 1.02 });
    updatePetUI();
    redrawCatIfStatic(now);
    return true;
  }

  // Clicking the sleeping cat only stirs a purr and whispers the time left; it never wakes it.
  function catFocusNudge(now) {
    if (!cat.focus) return;
    spawnCatHearts(1);
    spawnPreviewFx('hearts', 1);
    if (cat.prefs.sound) startCatPurr(1300, 0.18);
    if (els.catLive) els.catLive.textContent = `${state.cat.name}: Zzz\u2026 ${cat.focus.text || catFormatClock(catFocusRemaining())} of focus left.`;
    redrawCatIfStatic(now);
  }

  /* ---------- Going away (sad face) and coming back ---------- */
  function catGoAway(now = performance.now()) {
    if (!cat.ready || cat.away || cat.focus || cat.state === 'leave' || cat.state === 'away') return false;
    // Remember where Chai was (as a fraction of the roaming band) so Call back returns it to that spot, not to a corner.
    const home = catBounds();
    cat.prefs.returnX = clamp((clamp(cat.x, home.minX, home.maxX) - home.minX) / Math.max(1, home.maxX - home.minX), 0, 1);
    cat.prefs.away = true;
    saveCatPrefs();
    const name = state.cat.name;
    cancelCatHunt();
    cat.hop = null;
    stopCatPurr(0.1);
    clearCatHover(now);
    if (cat.reduced) {
      cat.away = true;
      cat.fx.length = 0;
      setState('away', 0, now);
      if (els.catPet) {
        els.catPet.classList.remove('is-leaving');
        els.catPet.hidden = true;
      }
      stopCatLoop();
      drawCatFx(now);
      if (els.catLive) els.catLive.textContent = `${name}: ${pickLine(CAT_LINES.leave)}`;
      updatePetUI();
      if (cat.panelOpen) {
        drawCatPreview(now);
        const ae = document.activeElement;
        if (els.catCallBtn && (!ae || ae === document.body || !els.petPanel.contains(ae) || !ae.offsetParent)) {
          els.catCallBtn.focus({ preventScroll: true });
        }
      }
      return true;
    }
    hideCatSay();
    const b = catBounds();
    const s = cat.scale;
    const edge = cat.x < (b.minX + b.maxX) / 2 ? -1 : 1;
    cat.walkSpeed = 230 * (s / 1.5);
    cat.tx = edge < 0 ? Math.min(cat.x - 10, b.minX) - 60 * s : Math.max(cat.x + 10, b.maxX) + 60 * s;
    cat.ty = cat.y;
    cat.dir = edge;
    setState('leave', 0, now);
    if (els.catPet) els.catPet.classList.add('is-leaving');
    cat.leave = { edge, startedAt: now, nextTearAt: now + 160, announced: false };
    speakCat(pickLine(CAT_LINES.leave), 2600);
    if (cat.prefs.sound && catAudioRunning()) playCatSound('hungry', { volume: 0.26, rate: 0.92 });
    updatePetUI();
    redrawCatIfStatic(now);
    return true;
  }

  function updateLeave(dt, now) {
    const L = cat.leave;
    if (!L) { finishCatLeave(now); return; }
    const s = cat.scale;
    moveCatToward(dt, cat.tx, cat.y, cat.walkSpeed || 230);
    if (now >= L.nextTearAt) {
      L.nextTearAt = now + 230;
      const life = 0.85;
      // Tears fall from the right eye of the floating sad face above the cat.
      addCatFx({
        kind: 'tear', x: cat.x + 12, y: cat.y - (16 * s + 88), vx: cat.dir * 14 + catRand(-8, 8), vy: 14, g: 250, drag: 0.15,
        life, max: life, size: 3, color: Math.random() < 0.35 ? '#c2e3ff' : '#7fbcf5'
      });
    }
    const past = L.edge < 0 ? cat.x <= cat.tx + 1 : cat.x >= cat.tx - 1;
    if (past || now - L.startedAt > 3000) finishCatLeave(now);
  }

  function finishCatLeave(now = performance.now()) {
    cat.away = true;
    cat.prefs.away = true;
    saveCatPrefs();
    clearCatHover(now);
    cancelCatHunt();
    cat.hop = null;
    cat.leave = null;
    cat.fx.length = 0;
    stopCatPurr(0.15);
    setState('away', 0, now);
    hideCatSay();
    if (els.catPet) {
      els.catPet.classList.remove('is-leaving');
      els.catPet.hidden = true;
    }
    drawCatFx(now);
    drawCatNow(now);
    stopCatLoop();
    if (els.catLive) els.catLive.textContent = `${state.cat.name} is away.`;
    updatePetUI();
    if (cat.panelOpen) {
      drawCatPreview(now);
      const ae = document.activeElement;
      if (els.catCallBtn && (!ae || ae === document.body || !els.petPanel.contains(ae) || !ae.offsetParent)) {
        els.catCallBtn.focus({ preventScroll: true });
      }
    }
  }

  function catComeBack(now = performance.now()) {
    if (!cat.ready || !cat.away) return false;
    cat.away = false;
    cat.prefs.away = false;
    saveCatPrefs();
    cancelCatHunt();
    cat.hop = null;
    cat.fx.length = 0;
    const b = catBounds();
    const s = cat.scale;
    // Walk back to where Chai was before going away (centre if that spot was not remembered).
    const rx = cat.prefs.returnX >= 0 ? clamp(cat.prefs.returnX, 0, 1) : 0.5;
    const targetX = clamp(b.minX + (b.maxX - b.minX) * rx, b.minX, b.maxX);
    // Enter from whichever screen edge is closer to that spot.
    const side = targetX < (b.minX + b.maxX) / 2 ? -1 : 1;
    const startX = side < 0 ? -30 * s : window.innerWidth + 30 * s;
    cat.x = startX;
    cat.y = b.maxY - 2;
    cat.tx = targetX;
    cat.ty = cat.y;
    cat.dir = -side;
    if (els.catPet) {
      els.catPet.classList.remove('is-leaving');
      els.catPet.hidden = false;
    }
    if (cat.reduced) {
      cat.x = targetX;
      setState('idle', 0, now);
      speakCat(pickLine(CAT_LINES.back), 2800);
      pulsePetButton('just-petted');
      updatePetUI();
      redrawCatIfStatic(now);
      startCatLoop();
      return true;
    }
    cat.walkSpeed = 240 * (s / 1.5);
    setState('walk', 0, now);
    cat.afterWalk = 'return';
    updatePetUI();
    startCatLoop();
    return true;
  }

  function catReturnGreeting(now) {
    const k = cat.scale / 1.5;
    setState('celebrate', 0, now);
    startCatHop(now, 0.44, 18 * k, 'jump', 1);
    spawnCatHearts(5);
    spawnCatSparks(cat.x, cat.y - 30 * cat.scale, 8, '#ffe27a');
    speakCat(pickLine(CAT_LINES.back), 2800);
    if (cat.prefs.sound) {
      playCatSound('purrmeow', { volume: 0.42, rate: catRand(1.03, 1.12) });
      startCatPurr(2200, 0.32);
    }
    spawnPreviewFx('hearts', 3);
    pulsePetButton('just-petted');
    updatePetUI();
  }

  /* ---------- Periodic facts: history, technology, fun facts, computer science, cow say ---------- */
  function refillFactBag(id) {
    const arr = CAT_TRIVIA[id].facts.slice();
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const t = arr[i]; arr[i] = arr[j]; arr[j] = t;
    }
    // pop() takes from the end; keep the most recently shown fact away from the front of the queue.
    if (arr.length > 1 && arr[arr.length - 1] === cat.lastFact) {
      const t = arr[0]; arr[0] = arr[arr.length - 1]; arr[arr.length - 1] = t;
    }
    cat.factBags[id] = arr;
  }

  function nextCatFact() {
    const n = CAT_FACT_ORDER.length;
    for (let tries = 0; tries < n; tries++) {
      const id = CAT_FACT_ORDER[((cat.factIdx % n) + n) % n];
      cat.factIdx = (cat.factIdx + 1) % n;
      if (!cat.factBags[id] || !cat.factBags[id].length) refillFactBag(id);
      const bag = cat.factBags[id];
      let text = bag.pop();
      if (text && text === cat.lastFact && bag.length) {
        const alt = bag.pop();
        bag.push(text);
        text = alt;
      }
      if (text) return { id, label: CAT_TRIVIA[id].label, text };
    }
    return null;
  }

  // Shared quietly (no live-region announcement) so trivia never interrupts a screen reader.
  function catShowFact(now = performance.now(), force = false) {
    if (!cat.ready || cat.reduced || cat.away || cat.focus || cat.state === 'leave' || cat.state === 'away') return false;
    if (!force && now < cat.nextFactAt) return false;
    const f = nextCatFact();
    if (!f) return false;
    cat.nextFactAt = now + catRand(26000, 50000);
    cat.nextMuseAt = Math.max(cat.nextMuseAt || 0, now + 6500);
    // Trivia is small pixel text: give it a long, unhurried read (about 8.5 to 13.5 seconds depending on length).
    const ms = clamp(6500 + f.text.length * 75, 8000, 14000);
    speakCat(f.text, ms, { silent: true, kicker: f.label });
    cat.lastFact = f.text;
    cat.lastFactCat = f.id;
    cat.factsShown += 1;
    return true;
  }

  // While sound is off, once in a while Chai drops a quiet tip that sound can be switched on in the Pet panel.
  // The next tip is pushed out every time, and none appear once sound is on.
  function catShowSoundHint(now = performance.now(), force = false) {
    if (cat.prefs.sound) return false;
    if (!cat.ready || cat.reduced || cat.away || cat.focus || cat.state === 'leave' || cat.state === 'away') return false;
    if (!force && now < cat.nextSoundHintAt) return false;
    const text = pickLine(CAT_LINES.soundHint);
    cat.nextSoundHintAt = now + catRand(150000, 300000);
    cat.nextMuseAt = Math.max(cat.nextMuseAt || 0, now + 6500);
    cat.nextFactAt = Math.max(cat.nextFactAt || 0, now + 9500);
    speakCat(text, 6200, { silent: true, kicker: 'Tip' });
    cat.soundHintsShown += 1;
    return true;
  }

  /* ---------- Cat state machine ---------- */
  function setState(name, durMs = 0, now = performance.now()) {
    if (cat.state === 'hunt' && name !== 'hunt') cancelCatHunt();
    if (cat.state === 'nap' && name !== 'nap') stopCatPurr(0.18);
    if (name !== 'pet' && name !== 'celebrate' && name !== 'hop') cat.hop = null;
    cat.state = name;
    cat.stateStart = now;
    cat.stateEndsAt = durMs ? now + durMs : 0;
    cat.frameOrigin = now;
    cat.afterWalk = '';
    updateCatSaySide();
    updatePetMood();
    redrawCatIfStatic(now);
  }

  function animFrame(name, now, speedMul = 1) {
    const def = CAT_SHEETS[name] || CAT_SHEETS.idle;
    const elapsed = Math.max(0, now - cat.frameOrigin) / 1000;
    return Math.floor(elapsed * def.fps * speedMul) % def.frames;
  }

  function enterIdle(now, seconds, opts = {}) {
    const dur = Math.max(0.3, seconds);
    setState('idle', dur * 1000, now);
    if (!opts.quiet && !cat.reduced) catMuse(now);
  }

  function catMuse(now) {
    if (now < cat.nextMuseAt) return;
    if (Math.random() < 0.42) speakAmbient(pickLine(CAT_LINES.musing), 2800);
    cat.nextMuseAt = now + catRand(17000, 32000);
  }

  function catAutoMeow(now) {
    if (!cat.prefs.sound || !catAudioRunning() || now < cat.nextMeowAt) return;
    cat.nextMeowAt = now + catRand(21000, 42000);
    const roll = Math.random();
    const key = roll < 0.3 ? 'mrrp' : roll < 0.6 ? 'soft' : roll < 0.8 ? 'kitten' : 'chirp';
    playCatSound(key, { volume: catRand(0.2, 0.3), rate: catRand(0.95, 1.12) });
  }

  function startCatHop(now, dur, height, sheet, extraHops = 0) {
    cat.hop = { start: now, dur: Math.max(0.2, dur) * 1000, height, sheet: sheet || 'jump', left: Math.max(0, extraHops) };
  }

  function updateHopState(now) {
    if (!cat.hop) { enterIdle(now, catRand(2.2, 3.8), { quiet: true }); return; }
    const p = (now - cat.hop.start) / cat.hop.dur;
    if (p < 1) return;
    if (cat.hop.left > 0) {
      cat.hop.start = now;
      cat.hop.left -= 1;
      if (cat.state === 'celebrate') {
        spawnCatHearts(2);
        spawnCatSparks(cat.x, cat.y - 24 * cat.scale, 4, '#ffe27a');
      }
      return;
    }
    const wasCelebrate = cat.state === 'celebrate';
    cat.hop = null;
    if (wasCelebrate) spawnCatSparks(cat.x, cat.y - 22 * cat.scale, 5, '#ffe27a');
    enterIdle(now, (wasCelebrate ? 2.2 : 2.3) + catRand(0, 1.6), { quiet: true });
  }

  function moveCatToward(dt, tx, ty, speed) {
    const dx = tx - cat.x;
    const dy = ty - cat.y;
    const dist = Math.hypot(dx, dy);
    const step = speed * dt;
    if (dist <= step || dist < 0.01) { cat.x = tx; cat.y = ty; return true; }
    cat.x += (dx / dist) * step;
    cat.y += (dy / dist) * step;
    return false;
  }

  function startCatWalk(now, tx, ty, then = '') {
    const b = catBounds();
    const targetX = clamp(tx, b.minX, b.maxX);
    const targetY = clamp(ty, b.minY, b.maxY);
    cat.dir = targetX >= cat.x ? 1 : -1;
    cat.walkSpeed = 54 * (cat.scale / 1.5);
    setState('walk', 0, now);
    cat.tx = targetX;
    cat.ty = targetY;
    cat.afterWalk = then;
  }

  function updateWalk(dt, now) {
    const b = catBounds();
    cat.tx = clamp(cat.tx, b.minX, b.maxX);
    cat.ty = clamp(cat.ty, b.minY, b.maxY);
    const arrived = moveCatToward(dt, cat.tx, cat.ty, cat.walkSpeed || 54);
    if (!arrived) {
      if (now - cat.stateStart > 12000) {
        // Safety net: if the dash to the focus corner somehow stalls, curl up there anyway.
        if (cat.afterWalk === 'focus' && cat.focus) { cat.afterWalk = ''; enterCatFocusSleep(now); }
        else enterIdle(now, 2.4, { quiet: true });
      }
      return;
    }
    if (cat.afterWalk === 'return') { cat.afterWalk = ''; catReturnGreeting(now); return; }
    if (cat.afterWalk === 'nap') { startCatNap(now, true); return; }
    if (cat.afterWalk === 'focus') { cat.afterWalk = ''; if (cat.focus) enterCatFocusSleep(now); else enterIdle(now, 2.4, { quiet: true }); return; }
    enterIdle(now, catRand(2.4, 5.2));
  }

  function startCatZoom(now) {
    const b = catBounds();
    const range = b.maxX - b.minX;
    const fromLeft = cat.x < (b.minX + b.maxX) / 2;
    const far = fromLeft ? b.maxX - 6 : b.minX + 6;
    const back = fromLeft ? b.minX + 6 : b.maxX - 6;
    cat.zooms = [
      { x: far, y: cat.y },
      { x: back, y: catRand(b.minY, b.maxY) },
      { x: fromLeft ? b.minX + range * 0.55 : b.maxX - range * 0.55, y: catRand(b.minY, b.maxY) }
    ];
    cat.zoomIdx = 0;
    cat.dir = cat.zooms[0].x >= cat.x ? 1 : -1;
    cat.zoomDustAt = 0;
    setState('zoom', 0, now);
    if (Math.random() < 0.7) speakAmbient(pickLine(CAT_LINES.zoom), 1800);
  }

  function updateZoom(dt, now) {
    const b = catBounds();
    const t = cat.zooms[cat.zoomIdx];
    if (!t) { enterIdle(now, catRand(1.6, 2.8), { quiet: true }); return; }
    const tx = clamp(t.x, b.minX, b.maxX);
    const ty = clamp(t.y, b.minY, b.maxY);
    cat.dir = tx >= cat.x ? 1 : -1;
    const arrived = moveCatToward(dt, tx, ty, 205 * (cat.scale / 1.5));
    if (now >= cat.zoomDustAt) { cat.zoomDustAt = now + 75; spawnCatDust(); }
    if (!arrived) {
      if (now - cat.stateStart > 9000) enterIdle(now, 2, { quiet: true });
      return;
    }
    cat.zoomIdx += 1;
    if (cat.zoomIdx >= cat.zooms.length) {
      spawnCatDust();
      enterIdle(now, catRand(1.7, 3.0));
    }
  }

  function startCatNapPlan(now) {
    const b = catBounds();
    if (cat.prefs.roam && !cat.reduced && b.maxX - b.minX > 260) {
      const goLeft = Math.random() < 0.5;
      const spotX = goLeft ? b.minX + 14 : b.maxX - 14;
      if (Math.abs(spotX - cat.x) > 40) { startCatWalk(now, spotX, b.maxY - 2, 'nap'); return; }
    }
    startCatNap(now, true);
  }

  function startCatNap(now, announce = true) {
    const h = new Date().getHours();
    const night = h >= 22 || h < 6;
    const dur = night ? catRand(16, 30) : catRand(9, 18);
    cat.dir = Math.random() < 0.5 ? 1 : -1;
    setState('nap', dur * 1000, now);
    cat.zzzAt = now + 450;
    if (announce && Math.random() < 0.55) speakAmbient(pickLine(CAT_LINES.nap), 2400);
    if (cat.prefs.sound && catAudioRunning()) startCatPurr(5200, 0.2);
  }

  function updateNap(now) {
    if (now >= cat.zzzAt) { cat.zzzAt = now + 1000; spawnCatZzz(); }
    if (now >= cat.stateEndsAt) {
      if (Math.random() < 0.68) {
        speakAmbient(pickLine(CAT_LINES.wake), 2300);
        if (catAudioRunning()) playCatSound('mrrp', { volume: 0.3, rate: catRand(0.94, 1.06) });
      }
      enterIdle(now, catRand(1.8, 3.6), { quiet: true });
    }
  }

  function startCatGroom(now) {
    const dur = catRand(2.4, 4.2);
    setState('groom', dur * 1000, now);
    cat.groomAt = now + 300;
    if (Math.random() < 0.32) speakAmbient(pickLine(CAT_LINES.groom), 2200);
  }

  function updateGroom(now) {
    if (now >= cat.groomAt) {
      cat.groomAt = now + 420;
      const s = cat.scale;
      const life = 0.6;
      addCatFx({
        kind: 'spark', x: cat.x + cat.dir * catRand(-12, 14) * s, y: cat.y - catRand(18, 34) * s,
        vx: 0, vy: -12, drag: 1.2, life, max: life, size: 2, color: Math.random() < 0.5 ? '#ffe27a' : '#c2e3ff'
      });
    }
    if (now >= cat.stateEndsAt) enterIdle(now, catRand(2.4, 4.4), { quiet: true });
  }

  function cancelCatHunt() {
    cat.hunt = null;
    cat.butterfly = null;
  }

  function startCatHunt(now, { manual = false, maxPounces = 2 } = {}) {
    const b = catBounds();
    const s = cat.scale;
    const roamHunt = cat.prefs.roam && !cat.reduced;
    let dir = roamHunt ? (cat.x > (b.minX + b.maxX) / 2 ? -1 : 1) : (Math.random() < 0.5 ? -1 : 1);
    let anchorX;
    let phase = 'chase';
    if (roamHunt) {
      anchorX = clamp(cat.x + dir * catRand(120, 170), b.minX + 8, b.maxX - 8);
      if (Math.abs(anchorX - cat.x) < 70) {
        dir = -dir;
        anchorX = clamp(cat.x + dir * catRand(120, 170), b.minX + 8, b.maxX - 8);
      }
      if (Math.abs(anchorX - cat.x) < 40) {
        anchorX = clamp(cat.x + dir * 16 * s, b.minX + 8, b.maxX - 8);
        phase = 'crouch';
      }
    } else {
      anchorX = clamp(cat.x + dir * 16 * s, b.minX + 8, b.maxX - 8);
      phase = 'crouch';
    }
    const ground = clamp(cat.y, b.minY, b.maxY);
    cat.hunt = {
      phase, t: 0, phaseStart: now, startAt: now, timeoutAt: now + 11500, anchorX, dir,
      pounces: 0, maxPounces, manual, offset: 0, pounceDur: 440, fromX: cat.x, fromY: cat.y, toX: cat.x,
      height: 30 * (s / 1.5)
    };
    cat.butterfly = { x: anchorX, y: ground - (phase === 'crouch' ? 38 : 76) * (s / 1.5), phase: Math.random() * 6.28, color: Math.random() < 0.5 ? 'yellow' : 'blue' };
    setState('hunt', 0, now);
    cat.dir = dir;
  }

  function updateHunt(dt, now) {
    const H = cat.hunt;
    const bf = cat.butterfly;
    if (!H || !bf) { cancelCatHunt(); enterIdle(now, 2.2, { quiet: true }); return; }
    const s = cat.scale;
    const b = catBounds();
    const ground = clamp(cat.y, b.minY, b.maxY);
    const k = s / 1.5;
    H.t = now - H.phaseStart;
    H.offset = 0;
    if (H.phase === 'chase') {
      const desired = clamp(H.anchorX - H.dir * 26 * s, b.minX, b.maxX);
      const arrived = moveCatToward(dt, desired, cat.y, 132 * k);
      if (Math.abs(desired - cat.x) > 2) cat.dir = desired > cat.x ? 1 : -1;
      bf.y = ground - (72 + Math.sin(now / 260) * 7) * k;
      bf.x = H.anchorX + Math.sin(now / 190 + bf.phase) * 15;
      if (arrived || H.t > 1800) {
        H.phase = 'crouch';
        H.phaseStart = now;
        H.t = 0;
        H.dir = bf.x >= cat.x - 2 ? 1 : -1;
        cat.dir = H.dir;
      }
    } else if (H.phase === 'crouch') {
      bf.y = ground - (40 + Math.sin(now / 140) * 4) * k;
      bf.x = H.anchorX + Math.sin(now / 150 + bf.phase) * 7;
      if (H.t > (H.manual ? 380 : 460)) {
        H.phase = 'pounce';
        H.phaseStart = now;
        H.t = 0;
        H.fromX = cat.x;
        H.fromY = cat.y;
        H.toX = clamp(H.anchorX + H.dir * 15 * s, b.minX, b.maxX);
        H.pounceDur = 440;
      }
    } else if (H.phase === 'pounce') {
      const p = clamp(H.t / H.pounceDur, 0, 1);
      cat.x = H.fromX + (H.toX - H.fromX) * p;
      H.offset = -Math.sin(Math.PI * p) * H.height;
      bf.y = ground - (52 - p * 30) * k + Math.sin(now / 60) * 3;
      bf.x = H.anchorX + H.dir * 8 * s + Math.sin(now / 90 + bf.phase) * 6;
      if (p >= 1) {
        const caught = H.pounces + 1 >= H.maxPounces;
        const bx = bf.x;
        const by = bf.y;
        if (caught) {
          butterflyBurst(bx, by, bf.color);
          cat.hunt = null;
          cat.butterfly = null;
          addCatXp(H.manual ? 6 : 4);
          speakCat(pickLine(CAT_LINES.caught), 2400);
          playCatSound('kitten', { volume: 0.42, rate: catRand(1.08, 1.18) });
          if (cat.prefs.sound) startCatPurr(2200, 0.32);
          spawnCatHearts(3);
          spawnPreviewFx('hearts', 2);
          saveState();
          setState('celebrate', 0, now);
          startCatHop(now, 0.42, 14 * k, 'jump', 0);
          updatePetUI();
          return;
        }
        H.pounces += 1;
        H.phase = 'recover';
        H.phaseStart = now;
        H.t = 0;
        const side = bx > cat.x ? -1 : 1;
        let nx = clamp(cat.x + side * catRand(115, 150), b.minX + 4, b.maxX - 4);
        if (Math.abs(nx - cat.x) < 55) nx = clamp(cat.x - side * catRand(115, 150), b.minX + 4, b.maxX - 4);
        H.anchorX = nx;
        H.dir = nx >= cat.x ? 1 : -1;
      }
    } else if (H.phase === 'recover') {
      bf.y = ground - (74 + Math.sin(now / 240) * 8) * k;
      bf.x += ((H.anchorX + Math.sin(now / 180 + bf.phase) * 16) - bf.x) * Math.min(1, dt * 6);
      if (H.t > 420) { H.phase = 'chase'; H.phaseStart = now; H.dir = H.anchorX >= cat.x ? 1 : -1; cat.dir = H.dir; }
    }
    if (cat.hunt && now > H.timeoutAt) {
      spawnCatSparks(bf.x, bf.y, 4, '#c2e3ff');
      cancelCatHunt();
      enterIdle(now, 2.2, { quiet: true });
    }
  }

  /* ---------- Cat actions ---------- */
  function catLift(now) {
    if (cat.state === 'hunt' && cat.hunt) return Math.max(0, -(cat.hunt.offset || 0));
    if (cat.hop && (cat.state === 'hop' || cat.state === 'pet' || cat.state === 'celebrate')) {
      const p = clamp((now - cat.hop.start) / cat.hop.dur, 0, 1);
      return Math.sin(Math.PI * p) * cat.hop.height;
    }
    return 0;
  }

  function swatCat(now, line) {
    cat.petCooldownUntil = now + 3200;
    cat.petTimes = [];
    if (!cat.reduced) {
      setState('swat', 760, now);
      spawnCatSwipe();
      spawnCatSparks(cat.x + cat.dir * 22 * cat.scale, cat.y - 28 * cat.scale, 4, '#ff7d73');
    }
    speakCat(line || pickLine(CAT_LINES.swat), 2000);
    playCatSound('hungry', { volume: 0.32, rate: 1.12 });
    pulsePetButton('just-petted');
    updatePetUI();
    redrawCatIfStatic(now);
  }

  function petCat(now = performance.now()) {
    if (!cat.ready || cat.away || cat.state === 'leave' || cat.state === 'away') return false;
    if (cat.focus) { catFocusNudge(now); return false; }
    if (now < cat.petCooldownUntil) {
      speakCat(pickLine(CAT_LINES.cooldown), 1700);
      return false;
    }
    cat.petTimes = cat.petTimes.filter((t) => now - t < 4500);
    cat.petTimes.push(now);
    if (cat.petTimes.length >= 5) {
      swatCat(now, pickLine(CAT_LINES.swat));
      return false;
    }
    const wasNap = cat.state === 'nap';
    state.cat.pets += 1;
    if (now - cat.lastPetXpAt >= 900) {
      cat.lastPetXpAt = now;
      addCatXp(2);
    }
    saveState();
    if (!cat.reduced) {
      setState('pet', 2200, now);
      startCatHop(now, 0.5, 9 * (cat.scale / 1.5), 'jump', 0);
      spawnCatHearts(wasNap ? 5 : 3);
    }
    speakCat(wasNap ? 'Mrrrp! Okay, I am up. Purrrr\u2026' : pickLine(CAT_LINES.pet), 2300);
    if (cat.prefs.sound) {
      startCatPurr(2000, 0.34);
      if (Math.random() < 0.5) playCatSound('soft', { volume: 0.34, rate: catRand(0.98, 1.1), delay: 0.14 });
    }
    pulsePetButton();
    spawnPreviewFx('hearts', 3);
    updatePetUI();
    redrawCatIfStatic(now);
    return true;
  }

  function treatCat(now = performance.now()) {
    if (!cat.ready || cat.focus || cat.away || cat.state === 'leave' || cat.state === 'away') return false;
    if (now < cat.treatReadyAt) {
      speakCat(pickLine(CAT_LINES.busy), 1600);
      return false;
    }
    cat.treatReadyAt = now + 3600;
    state.cat.treats += 1;
    addCatXp(6);
    saveState();
    cancelCatHunt();
    const s = cat.scale;
    const k = s / 1.5;
    if (!cat.reduced) {
      const mouthX = cat.x + cat.dir * 9 * s;
      const mouthY = cat.y - 17 * s;
      const life = 0.5;
      addCatFx({ kind: 'fish', x: mouthX, y: mouthY - 74 * k, vx: 0, vy: 140 * k, g: 30, drag: 0, life, max: life });
      setState('treat', 2400, now);
      cat.treatFxAt = now + 560;
    } else {
      setState('treat', 2000, now);
    }
    speakCat(pickLine(CAT_LINES.treat), 2300);
    if (cat.prefs.sound) {
      playCatSound('mrrp', { volume: 0.36, rate: catRand(1.04, 1.16), delay: 0.05 });
      startCatPurr(2400, 0.34);
    }
    spawnPreviewFx('hearts', 2);
    pulsePetButton();
    updatePetUI();
    redrawCatIfStatic(now);
    return true;
  }

  function updateTreat(now) {
    if (now >= cat.treatFxAt) {
      cat.treatFxAt = now + 230;
      spawnCatCrumbs(2);
      if (cat.prefs.sound && Math.random() < 0.3) playCatSound('chirp', { volume: 0.3, rate: catRand(0.9, 1.1) });
    }
    if (now >= cat.stateEndsAt) enterIdle(now, catRand(2.2, 3.6));
  }

  function playWithCat(now = performance.now()) {
    if (!cat.ready || cat.focus || cat.away || cat.state === 'leave' || cat.state === 'away') return false;
    if (now < cat.playReadyAt) {
      speakCat(pickLine(CAT_LINES.busy), 1600);
      return false;
    }
    if (cat.state === 'swat') return false;
    cat.playReadyAt = now + 7000;
    state.cat.plays += 1;
    addCatXp(2);
    saveState();
    const calm = cat.reduced;
    if (!calm) {
      startCatHunt(now, { manual: true, maxPounces: 2 });
    } else {
      setState('hunt', 0, now);
      cancelCatHunt();
    }
    speakCat(calm ? pickLine(CAT_LINES.playCalm) : pickLine(CAT_LINES.play), 2300);
    if (cat.prefs.sound && !calm) playCatSound('chirp', { volume: 0.4, rate: catRand(1.05, 1.2) });
    pulsePetButton();
    updatePetUI();
    redrawCatIfStatic(now);
    return true;
  }

  // Called from toggleDone(): the cat celebrates every completion, more for a new tree.
  // A sleeping (focus nap) or away cat still earns the bond XP quietly and celebrates later.
  function catCelebrate(kind = 'task', now = performance.now()) {
    if (!cat.ready) return;
    const big = kind === 'tree';
    addCatXp(big ? 12 : 4);
    saveState();
    if (cat.away || cat.state === 'leave' || cat.state === 'away' || cat.focus) {
      updatePetUI();
      redrawCatIfStatic(now);
      return;
    }
    if (!cat.reduced) {
      if (cat.state === 'hunt') cancelCatHunt();
      if (cat.state !== 'swat') {
        setState('celebrate', 0, now);
        startCatHop(now, 0.44, (big ? 26 : 20) * (cat.scale / 1.5), 'jump', big ? 2 : 1);
        spawnCatHearts(big ? 6 : 4);
        spawnCatSparks(cat.x, cat.y - 34 * cat.scale, big ? 10 : 6, '#ffe27a');
      }
    }
    speakCat(big ? pickLine(CAT_LINES.tree) : pickLine(CAT_LINES.celebrate), 3000);
    if (cat.prefs.sound) {
      playCatSound(big ? 'purrmeow' : 'soft', { volume: 0.42, rate: catRand(1.02, 1.12) });
      startCatPurr(2400, 0.32);
    }
    pulsePetButton();
    spawnPreviewFx('hearts', big ? 4 : 2);
    updatePetUI();
    redrawCatIfStatic(now);
  }

  /* ---------- Cat brain, loop and housekeeping ---------- */
  function catThink(now) {
    const hour = new Date().getHours();
    const night = hour >= 22 || hour < 6;
    const roam = cat.prefs.roam && !cat.reduced;
    const b = catBounds();
    if (!roam) {
      enterIdle(now, 99999, { quiet: true });
      return;
    }
    const roll = Math.random();
    const napCut = night ? 0.34 : 0.11;
    const groomCut = napCut + 0.12;
    const huntCut = groomCut + 0.11;
    const zoomCut = huntCut + 0.09;
    const hopCut = zoomCut + 0.10;
    if (roll < napCut) { startCatNapPlan(now); return; }
    if (roll < groomCut) { startCatGroom(now); return; }
    if (roll < huntCut) { startCatHunt(now, { manual: false, maxPounces: 2 }); return; }
    if (roll < zoomCut) { startCatZoom(now); return; }
    if (roll < hopCut) {
      setState('hop', 0, now);
      startCatHop(now, 0.42, 15 * (cat.scale / 1.5), 'jump', Math.random() < 0.4 ? 1 : 0);
      if (Math.random() < 0.35) speakAmbient(Math.random() < 0.5 ? 'Boing!' : 'Hop hop!', 1300);
      return;
    }
    // A stroll to a spot within comfortable walking reach, so it usually arrives instead of timing out.
    const reach = 54 * (cat.scale / 1.5) * 7.6;
    const side = Math.random() < 0.5 ? -1 : 1;
    let tx = clamp(cat.x + side * catRand(90, reach), b.minX, b.maxX);
    if (Math.abs(tx - cat.x) < 45) tx = clamp(cat.x - side * catRand(90, reach), b.minX, b.maxX);
    const ty = Math.random() < 0.3 ? catRand(b.minY, b.maxY) : b.maxY - catRand(0, 6);
    startCatWalk(now, tx, ty);
    if (Math.random() < 0.22) speakAmbient(Math.random() < 0.5 ? 'On patrol.' : 'Exploring over here.', 1700);
  }

  function catSheetFor(now) {
    switch (cat.state) {
      case 'walk':
        // Dashing to the focus corner uses the run sheet; ordinary strolls use the walk sheet.
        if (cat.afterWalk === 'focus') return ['run', animFrame('run', now)];
        return ['walk', animFrame('walk', now)];
      case 'zoom':
        return ['run', animFrame('run', now)];
      case 'hunt': {
        const H = cat.hunt;
        if (H && H.phase === 'pounce') {
          const p = clamp(H.t / H.pounceDur, 0, 1);
          return ['pounce', Math.min(2, Math.floor(p * 3))];
        }
        if (H && H.phase === 'crouch') {
          return ['idle', Math.floor((now - H.phaseStart) / 170) % 2 === 0 ? 0 : 2];
        }
        return ['walk', animFrame('walk', now, 1.25)];
      }
      case 'nap':
        return ['sleep', animFrame('sleep', now)];
      case 'focus':
        return ['sleep', animFrame('sleep', now, 0.7)];
      case 'leave':
        return ['run', animFrame('run', now)];
      case 'away':
        return ['idle', 0];
      case 'groom': {
        const cyc = ((now - cat.stateStart) / 1000) % 1.5;
        if (cyc < 0.6) return ['attack', 1 + (Math.floor((cyc / 0.6) * 3) % 3)];
        return ['idle', animFrame('idle', now)];
      }
      case 'hop':
      case 'pet':
      case 'celebrate': {
        if (cat.hop) {
          const p = clamp((now - cat.hop.start) / cat.hop.dur, 0, 1);
          return [cat.hop.sheet || 'jump', Math.min(2, Math.floor(p * 3))];
        }
        return ['idle', animFrame('idle', now)];
      }
      case 'treat': {
        const t = now - cat.stateStart;
        if (t < 540) return ['idle', 0];
        if (t < 1740) return ['attack', 1 + (Math.floor((t - 540) / 120) % 3)];
        return ['idle', animFrame('idle', now)];
      }
      case 'swat': {
        const p = clamp((now - cat.stateStart) / 420, 0, 1);
        return ['attack', Math.min(7, Math.floor(p * 8))];
      }
      default:
        return ['idle', animFrame('idle', now)];
    }
  }

  // States that are direct reactions to something you did (pet, treat, celebrate, focus). They keep playing while
  // the pointer rests on the cat; every other state (idle, walk, zoom, hunt, groom, nap, leave) is held on hover.
  const CAT_HOVER_RUN = { pet: 1, swat: 1, treat: 1, celebrate: 1, hop: 1, focus: 1 };

  function catHeldByHover() {
    return Boolean(cat.hover) && !CAT_HOVER_RUN[cat.state];
  }

  function updateCat(now, dt) {
    if (!cat.ready) return;
    updateCatFx(dt);
    // Pointing at Chai keeps it where it is: no strolling off, no new activity, no new chatter, and the current
    // bubble stays up for as long as the pointer stays. The focus countdown always keeps ticking.
    const held = catHeldByHover();
    if (held) {
      // Chai stops travelling but stays alive: the sprite animation keeps playing in place (see drawCatNow).
      if (cat.focus) updateFocusTimer(Date.now(), now);
      else if (cat.state === 'nap' && now >= cat.zzzAt) { cat.zzzAt = now + 1000; spawnCatZzz(); }
      if (cat.bubbleUntil) cat.bubbleUntil = Math.max(cat.bubbleUntil, now + 250);
      if (cat.panelOpen) updatePetCooldowns(now);
      return;
    }
    switch (cat.state) {
      case 'idle':
        catAutoMeow(now);
        // A sound tip (only while sound is off), then a fact or musing, surfaces between activities and waits for any current bubble to finish.
        if (!cat.prefs.sound && now >= cat.nextSoundHintAt) {
          if (now >= cat.bubbleUntil) catShowSoundHint(now);
          else cat.nextSoundHintAt = now + 1200;
        }
        if (now >= cat.nextFactAt) {
          if (now >= cat.bubbleUntil) catShowFact(now);
          else cat.nextFactAt = now + 1200;
        }
        if (now >= cat.stateEndsAt) catThink(now);
        break;
      case 'focus':
        updateFocusTimer(Date.now(), now);
        if (cat.focus && now >= cat.zzzAt) { cat.zzzAt = now + 2400; spawnCatZzz(); }
        break;
      case 'leave':
        updateLeave(dt, now);
        break;
      case 'away':
        break;
      case 'walk':
        updateWalk(dt, now);
        break;
      case 'zoom':
        updateZoom(dt, now);
        break;
      case 'hop':
      case 'celebrate':
        updateHopState(now);
        break;
      case 'pet':
        if (cat.hop && now - cat.hop.start >= cat.hop.dur) cat.hop = null;
        if (now >= cat.stateEndsAt) enterIdle(now, catRand(2.2, 3.8), { quiet: true });
        break;
      case 'nap':
        updateNap(now);
        break;
      case 'groom':
        updateGroom(now);
        break;
      case 'hunt':
        updateHunt(dt, now);
        break;
      case 'treat':
        updateTreat(now);
        break;
      case 'swat':
        if (now >= cat.stateEndsAt) enterIdle(now, 2.6, { quiet: true });
        break;
      default:
        enterIdle(now, 2.4, { quiet: true });
    }
    if (cat.pendingLevelUp && now >= cat.pendingLevelUp.at && !cat.away && !cat.focus && !cat.hover && cat.state !== 'leave' && cat.state !== 'away') {
      const lv = cat.pendingLevelUp.level;
      cat.pendingLevelUp = null;
      catLevelUp(lv, now);
    }
    if (cat.bubbleUntil) {
      if (cat.hover) cat.bubbleUntil = Math.max(cat.bubbleUntil, now + 250);
      else if (now > cat.bubbleUntil) hideCatSay();
    }
    if (cat.panelOpen) updatePetCooldowns(now);
  }

  function drawCatNow(now) {
    if (!cat.ready || !els.catPet) return;
    // Even while held by the pointer (not travelling), the sprite clock keeps running so the animation
    // continues in place: an idle cat keeps breathing and flicking its tail, a paused walk steps on the spot.
    let sheet;
    let frame = 0;
    if (cat.reduced) {
      sheet = (cat.state === 'nap' || cat.state === 'focus') ? 'sleep' : 'idle';
    } else {
      const picked = catSheetFor(now);
      sheet = picked[0];
      frame = picked[1];
    }
    drawCatSprite(sheet, frame, cat.dir);
    const s = cat.scale;
    const left = cat.x - CAT_HIT.x * s;
    const top = cat.y - CAT_HIT.h * s - catLift(now);
    els.catPet.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`;
  }

  function drawCatOverlay(now) {
    drawCatNow(now);
    drawCatFx(now);
    if (cat.panelOpen) drawCatPreview(now);
  }

  function redrawCatIfStatic(now) {
    if (!cat.reduced) return;
    drawCatNow(now);
    drawCatFx(now);
    if (cat.panelOpen) drawCatPreview(now);
  }

  function catFrame(ts) {
    cat.rafId = 0;
    if (!cat.active || cat.reduced || document.hidden) { cat.lastTs = 0; return; }
    const now = typeof ts === 'number' ? ts : performance.now();
    const dt = cat.lastTs ? Math.min(0.05, Math.max(0.001, (now - cat.lastTs) / 1000)) : 0.016;
    cat.lastTs = now;
    updateCat(now, dt);
    drawCatOverlay(now);
    cat.rafId = requestAnimationFrame(catFrame);
  }

  function startCatLoop() {
    cat.active = true;
    cat.lastTs = 0;
    if (cat.rafId) return;
    if (cat.reduced) { redrawCatIfStatic(performance.now()); return; }
    if (!document.hidden) cat.rafId = requestAnimationFrame(catFrame);
  }

  function stopCatLoop() {
    if (cat.rafId) cancelAnimationFrame(cat.rafId);
    cat.rafId = 0;
    cat.lastTs = 0;
  }

  // Runs even in reduced-motion mode (no animation, just timers, cooldown labels and static redraws).
  function catHousekeep() {
    const now = performance.now();
    const wall = Date.now();
    if (cat.panelOpen) updatePetCooldowns(now);
    // A hovered bubble is never hidden by the clock; it stays up until the pointer leaves.
    if (cat.bubbleUntil) {
      if (cat.hover) cat.bubbleUntil = Math.max(cat.bubbleUntil, now + 250);
      else if (now > cat.bubbleUntil) hideCatSay();
    }
    if (!cat.ready) return;
    // The focus countdown is wall-clock based, so it keeps ticking in calm mode and hidden tabs.
    if (cat.focus) updateFocusTimer(wall, now);
    if (cat.pendingFocusParty && !document.hidden && !cat.focus) catFocusParty(now);
    if (cat.reduced) {
      const resting = cat.state === 'focus' || cat.focus || cat.state === 'leave' || cat.state === 'away' || cat.away || catHeldByHover();
      const limit = cat.state === 'hunt' ? cat.stateStart + 2600 : cat.stateEndsAt;
      if (!resting && cat.state !== 'idle' && limit > 0 && now >= limit) {
        enterIdle(now, 99999, { quiet: true });
      }
      if (!cat.focus && !cat.hover && cat.pendingLevelUp && now >= cat.pendingLevelUp.at && !cat.away && cat.state !== 'away' && cat.state !== 'leave') {
        const lv = cat.pendingLevelUp.level;
        cat.pendingLevelUp = null;
        catLevelUp(lv, now);
      }
      if (cat.panelOpen) drawCatPreview(now);
    }
  }

  /* ---------- Pet panel preview scene (a tiny cozy room) ---------- */
  function hexMix(a, b, t) {
    const pa = [parseInt(a.slice(1, 3), 16), parseInt(a.slice(3, 5), 16), parseInt(a.slice(5, 7), 16)];
    const pb = [parseInt(b.slice(1, 3), 16), parseInt(b.slice(3, 5), 16), parseInt(b.slice(5, 7), 16)];
    const k = clamp(t, 0, 1);
    return `rgb(${Math.round(pa[0] + (pb[0] - pa[0]) * k)}, ${Math.round(pa[1] + (pb[1] - pa[1]) * k)}, ${Math.round(pa[2] + (pb[2] - pa[2]) * k)})`;
  }

  function previewWindowPalette() {
    const info = getIndiaTimeInfo(new Date());
    const m = info.minutes;
    const sr = info.sunrise;
    const ss = info.sunset;
    const nightTop = '#131f38';
    const nightLow = '#2a3d63';
    const dayTop = '#4f9be4';
    const dayLow = '#bfe1f8';
    if (m < sr - 40 || m > ss + 55) return { top: nightTop, low: nightLow, night: true };
    if (m < sr + 30) {
      const t = (m - (sr - 40)) / 70;
      return {
        top: t < 0.5 ? hexMix(nightTop, '#6b6fa8', t * 2) : hexMix('#6b6fa8', dayTop, (t - 0.5) * 2),
        low: t < 0.45 ? hexMix(nightLow, '#f2c867', t / 0.45) : hexMix('#f2c867', dayLow, (t - 0.45) / 0.55),
        night: t < 0.3
      };
    }
    if (m < ss - 40) return { top: dayTop, low: dayLow, night: false };
    const t = (m - (ss - 40)) / 95;
    return {
      top: t < 0.5 ? hexMix(dayTop, '#6b6fa8', t * 2) : hexMix('#6b6fa8', nightTop, (t - 0.5) * 2),
      low: t < 0.45 ? hexMix(dayLow, '#f2c867', t / 0.45) : hexMix('#f2c867', nightLow, Math.min(1, (t - 0.45) / 0.55)),
      night: t > 0.78
    };
  }

  function drawCatPreview(now) {
    const cv = els.catPreview;
    if (!cv || (els.petPanel && els.petPanel.hidden)) return;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    const dt = cat.previewLast ? Math.min(0.05, Math.max(0.001, (now - cat.previewLast) / 1000)) : 0.016;
    cat.previewLast = now;
    ctx.imageSmoothingEnabled = false;
    const rect = (x, y, w, h, color) => { ctx.fillStyle = color; ctx.fillRect(x, y, w, h); };

    // Walls, wainscot, floor
    rect(0, 0, PREVIEW_W, PREVIEW_H, '#2a3732');
    for (let x = 0; x < PREVIEW_W; x += 16) rect(x, 0, 1, 100, 'rgba(255,255,255,.028)');
    rect(0, 84, PREVIEW_W, 22, '#24312c');
    rect(0, 82, PREVIEW_W, 2, '#36463f');
    rect(0, 104, PREVIEW_W, 34, '#1b2420');
    rect(0, 104, PREVIEW_W, 3, '#131a17');
    for (let y = 112; y < PREVIEW_H; y += 8) rect(0, y, PREVIEW_W, 1, 'rgba(255,255,255,.03)');
    for (let x = 12; x < PREVIEW_W; x += 46) rect(x, 107, 1, 31, 'rgba(0,0,0,.16)');

    // Window with real IST sky
    rect(14, 12, 82, 68, '#42544c');
    rect(16, 14, 78, 64, '#33443d');
    const sky = previewWindowPalette();
    const sx = 22, sy = 20, sw = 66, sh = 52;
    rect(sx, sy, sw, sh, sky.top);
    rect(sx, sy + 22, sw, 16, hexMix('#000000', sky.low, 0.35));
    rect(sx, sy + 34, sw, 18, sky.low);
    for (let i = 0; i < 3; i++) rect(sx, sy + 20 + i * 7, sw, 1, hexMix(sky.top, sky.low, (i + 1) / 4));
    if (sky.night) {
      const stars = [[28, 24], [40, 31], [52, 25], [64, 33], [73, 24], [80, 40], [34, 40], [58, 44]];
      for (let i = 0; i < stars.length; i++) {
        rect(stars[i][0], stars[i][1], i % 3 === 0 ? 2 : 1, i % 3 === 0 ? 2 : 1, i % 4 === 0 ? '#ffe27a' : '#d7ddd1');
      }
      rect(66, 26, 10, 10, '#f2e3a0');
      rect(69, 25, 7, 12, '#f2e3a0');
      rect(74, 25, 5, 12, sky.top);
      rect(74, 25, 5, 3, hexMix('#000000', sky.top, 0.2));
    } else {
      rect(70, 26, 12, 12, '#ffe27a');
      rect(68, 28, 16, 8, '#ffe27a');
      rect(70, 24, 12, 16, '#ffe27a');
      rect(73, 28, 6, 6, '#fff3b8');
    }
    // Clouds drifting slowly
    if (!cat.reduced) {
      const cx = sx + ((now / 90) % (sw + 30)) - 24;
      ctx.save();
      ctx.beginPath();
      ctx.rect(sx, sy, sw, sh);
      ctx.clip();
      rect(cx, sy + 14, 18, 5, sky.night ? 'rgba(215,221,209,.35)' : 'rgba(255,255,255,.85)');
      rect(cx + 5, sy + 11, 9, 4, sky.night ? 'rgba(215,221,209,.35)' : 'rgba(255,255,255,.85)');
      ctx.restore();
    }
    rect(54, sy, 3, sh, '#42544c');
    rect(sx, 44, sw, 3, '#42544c');
    rect(10, 80, 90, 5, '#4c6158');
    rect(10, 85, 90, 2, 'rgba(0,0,0,.28)');

    // Wall picture: a tiny fish portrait
    rect(132, 14, 36, 28, '#42544c');
    rect(135, 17, 30, 22, '#20302b');
    rect(143, 24, 14, 7, '#f2d15c');
    rect(146, 26, 8, 3, '#ffe9a0');
    rect(141, 23, 3, 4, '#c7a63a');
    rect(141, 28, 3, 4, '#c7a63a');
    rect(153, 26, 2, 2, '#1c2322');

    // Plant in the right corner
    rect(282, 100, 22, 20, '#8e3b36');
    rect(280, 98, 26, 4, '#c9534a');
    rect(280, 116, 26, 2, 'rgba(0,0,0,.28)');
    const leaf = (x, y, w, h, c) => rect(x, y, w, h, c);
    leaf(291, 90, 3, 9, '#3e8e56');
    leaf(286, 84, 4, 8, '#66c26a');
    leaf(296, 82, 4, 9, '#66c26a');
    leaf(290, 74, 4, 9, '#66c26a');
    leaf(284, 76, 4, 7, '#3e8e56');
    leaf(299, 75, 4, 8, '#3e8e56');
    leaf(291, 66, 4, 9, '#66c26a');
    leaf(295, 69, 4, 6, '#8bd48a');

    // Floor things behind the cushion
    rect(42, 120, 12, 12, '#f2d15c');
    rect(44, 118, 8, 16, '#f2d15c');
    rect(42, 124, 12, 3, '#c7a63a');
    rect(44, 120, 3, 3, '#fff3b8');
    rect(38, 131, 20, 2, 'rgba(0,0,0,.3)');
    // Food bowl
    rect(246, 118, 32, 4, '#7fbcf5');
    rect(249, 122, 26, 8, '#4c86c0');
    rect(252, 130, 20, 2, 'rgba(0,0,0,.3)');
    rect(253, 115, 5, 4, '#f2d15c');
    rect(260, 114, 5, 5, '#c7a63a');
    rect(267, 116, 5, 3, '#f2d15c');

    // Rug + cushion
    ctx.fillStyle = 'rgba(0,0,0,.26)';
    ctx.beginPath();
    ctx.ellipse(160, 129, 88, 8, 0, 0, Math.PI * 2);
    ctx.fill();
    rect(102, 118, 96, 12, '#a8433d');
    rect(108, 115, 84, 15, '#b84c45');
    rect(112, 113, 76, 17, '#c9534a');
    rect(114, 113, 72, 3, '#de6c60');
    rect(112, 128, 76, 3, '#7e332f');
    rect(148, 122, 4, 2, '#7e332f');
    rect(148, 117, 4, 2, '#7e332f');

    // Chai lives on screen and in the Garden; the preview room stays empty while
    // she is home. Only after "Go away" does she move into this preview, sitting
    // sadly on the cushion (the ambient cat meanwhile sulks by the garden pond).
    if (cat.away) {
      if (!cat.reduced) updatePreviewFx(dt);
      const bob = cat.reduced ? 0 : Math.sin(now / 520) * 2;
      const frame = cat.reduced ? 0 : Math.floor((now / 1000) * 8) % 8;
      ctx.fillStyle = 'rgba(0,0,0,.32)';
      ctx.beginPath();
      ctx.ellipse(PREVIEW_CAT_X, PREVIEW_GROUND + 1, 26, 4.5, 0, 0, Math.PI * 2);
      ctx.fill();
      drawCatSpriteInto(ctx, 'idle', frame, 1, 70, 30, PREVIEW_SCALE, 0, 0);
      drawCatSadFaceInto(ctx, PREVIEW_CAT_X - 14, 18 + bob, 2);
      const tp = cat.reduced ? 0.3 : (now / 1400) % 1;
      ctx.fillStyle = 'rgba(127,188,245,.9)';
      ctx.fillRect(PREVIEW_CAT_X + 10, Math.round(52 + bob + tp * 12), 2, 4);
      for (let i = 0; i < cat.previewFx.length; i++) drawCatParticle(ctx, cat.previewFx[i]);
    }

    // Soft vignette + top light
    const grad = ctx.createLinearGradient(0, 0, 0, PREVIEW_H);
    grad.addColorStop(0, 'rgba(255,255,255,.07)');
    grad.addColorStop(0.35, 'rgba(255,255,255,0)');
    grad.addColorStop(1, 'rgba(0,0,0,.22)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, PREVIEW_W, PREVIEW_H);
    ctx.globalAlpha = 1;
  }

  function updatePreviewFx(dt) {
    const arr = cat.previewFx;
    for (let i = arr.length - 1; i >= 0; i--) {
      const p = arr[i];
      p.life -= dt;
      if (p.life <= 0) { arr.splice(i, 1); continue; }
      if (p.g) p.vy = (p.vy || 0) + p.g * dt;
      p.x += (p.vx || 0) * dt;
      p.y += (p.vy || 0) * dt;
      if (p.vx) p.vx *= Math.max(0, 1 - 0.5 * dt);
    }
  }

  /* ---------- Chai card open/close (delegates to the shared Pixel Grove dialog) ---------- */
  function openPetPanel() {
    if (!els.groveDialog) return;
    if (!els.groveDialog.open) openGrove(false);
  }

  function closePetPanel() {
    closeGrove();
  }

  function commitCatName() {
    if (!els.catNameInput) return;
    const name = normalizeCatName(els.catNameInput.value);
    const changed = name !== state.cat.name;
    if (els.catNameInput.value !== name) els.catNameInput.value = name;
    if (!changed) return;
    state.cat.name = name;
    saveState();
    updatePetUI();
    speakCat(`Mrrp! I am ${name}.`, 2100);
  }

  // First sprite is in: settle into the remembered state (away, a running focus nap, or normal idle).
  function bootCatAfterSprites() {
    cat.ready = true;
    const now = performance.now();
    const wall = Date.now();
    if (cat.prefs.away) {
      cat.away = true;
      cat.fx.length = 0;
      setState('away', 0, now);
      if (els.catPet) {
        els.catPet.classList.remove('is-leaving');
        els.catPet.hidden = true;
      }
      drawCatFx(now);
      drawCatNow(now);
      updatePetUI();
      if (cat.panelOpen) drawCatPreview(now);
      return;
    }
    if (els.catPet) {
      els.catPet.classList.remove('is-leaving');
      els.catPet.hidden = false;
    }
    enterIdle(now, cat.reduced ? 99999 : catRand(2.6, 4.6), { quiet: true });
    const savedEnd = Number(cat.prefs.focusEndsAt) || 0;
    const configuredDur = focusDurationMs();
    if (savedEnd > wall && savedEnd <= wall + configuredDur + 5000) {
      // Resume a focus nap that was running when the page closed or reloaded: asleep in the focus corner.
      cat.focus = { endsAt: savedEnd, duration: configuredDur, startedAt: savedEnd - configuredDur, text: '' };
      cancelCatHunt();
      hideCatSay();
      enterCatFocusSleep(now);
    } else if (savedEnd) {
      // The nap ran out while the app was closed; just clear it.
      cat.prefs.focusEndsAt = 0;
      saveCatPrefs();
    }
    updatePetUI();
    if (document.hidden) return;
    startCatLoop();
    if (cat.panelOpen) drawCatPreview(now);
  }

  function loadCatSprites() {
    Object.keys(CAT_SHEETS).forEach((name) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => {
        cat.sprites[name] = img;
        cat.spriteLoaded += 1;
        if (!cat.ready) bootCatAfterSprites();
      };
      img.onerror = () => {
        // One quiet retry with the same URL (still matches the offline cache) before giving up.
        if (!img.__retried) {
          img.__retried = true;
          setTimeout(() => { img.src = CAT_SHEETS[name].url; }, 700);
          return;
        }
        cat.spriteFailed += 1;
        if (cat.spriteLoaded === 0 && cat.spriteFailed >= cat.spriteTotal && els.catPet) {
          // No cat art available: keep the panel, hide the roaming cat.
          els.catPet.hidden = true;
        }
      };
      img.src = CAT_SHEETS[name].url;
    });
  }

  function mountCatMotionPreference() {
    if (!window.matchMedia) return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    const apply = () => {
      const next = Boolean(mq.matches);
      if (next === cat.reduced) { updatePetUI(); return; }
      cat.reduced = next;
      const now = performance.now();
      if (next) {
        cancelCatHunt();
        stopCatPurr(0.08);
        cat.hop = null;
        cat.fx.length = 0;
        cat.previewFx.length = 0;
        stopCatLoop();
        // Calm mode freezes the cat, but it stays away / keeps focusing / keeps leaving.
        if (cat.state === 'leave') { finishCatLeave(now); return; }
        if (cat.focus) {
          // Mid-dash to the focus corner when calm mode was switched on: settle straight into the corner.
          const spot = catFocusSpot();
          cat.x = spot.x;
          cat.y = spot.y;
          cat.tx = spot.x;
          cat.ty = spot.y;
          clampCatToBounds();
          cat.afterWalk = '';
          setState('focus', 0, now);
        } else {
          setState(cat.away ? 'away' : 'idle', 0, now);
        }
        updatePetUI();
        redrawCatIfStatic(now);
      } else {
        updatePetUI();
        if (!cat.away) {
          if (!cat.focus) enterIdle(now, catRand(1.6, 3), { quiet: true });
          startCatLoop();
        }
      }
    };
    if (typeof mq.addEventListener === 'function') mq.addEventListener('change', apply);
    else if (typeof mq.addListener === 'function') mq.addListener(apply);
  }

  function onCatResize() {
    const nextScale = catScaleFor(window.innerWidth);
    if (nextScale !== cat.scale) {
      cat.scale = nextScale;
      applyCatGeometry();
    }
    resizeCatFx();
    clampCatToBounds();
    if (cat.panelOpen) drawCatPreview(performance.now());
    if (cat.ready) {
      if (cat.reduced) redrawCatIfStatic(performance.now());
    }
  }

  function bindCatEvents() {
    if (!els.petPanel) return;
    if (els.catPetBtn) els.catPetBtn.addEventListener('click', () => { unlockCatAudio(); petCat(); });
    if (els.catTreatBtn) els.catTreatBtn.addEventListener('click', () => { unlockCatAudio(); treatCat(); });
    if (els.catPlayBtn) els.catPlayBtn.addEventListener('click', () => { unlockCatAudio(); playWithCat(); });
    if (els.catFocusBtn) els.catFocusBtn.addEventListener('click', () => {
      unlockCatAudio();
      if (cat.focus) cancelCatFocus();
      else startCatFocus();
    });
    if (els.catAwayBtn) els.catAwayBtn.addEventListener('click', () => {
      unlockCatAudio();
      catGoAway();
    });
    if (els.catCallBtn) els.catCallBtn.addEventListener('click', () => {
      unlockCatAudio();
      const hadFocus = Boolean(els.petPanel && els.petPanel.contains(document.activeElement));
      if (!catComeBack()) return;
      if (hadFocus && cat.panelOpen) {
        const target = els.catFocusBtn && !els.catFocusBtn.disabled ? els.catFocusBtn : els.catAwayBtn;
        if (target) target.focus({ preventScroll: true });
      }
    });
    if (els.catSoundToggle) els.catSoundToggle.addEventListener('click', () => {
      unlockCatAudio();
      cat.prefs.sound = !cat.prefs.sound;
      cat.prefs.soundChosen = true;
      saveCatPrefs();
      if (cat.prefs.sound) {
        startCatPurr(1400, 0.3);
        syncFocusPurr();
        setCatTimeout(() => { if (cat.prefs.sound) playCatSound('soft', { volume: 0.38, rate: 1.04 }); }, 60);
      } else {
        stopCatPurr(0.1);
        stopFocusPurr(0.15);
        cat.nextSoundHintAt = performance.now() + catRand(45000, 90000);
      }
      updatePetUI();
    });
    if (els.catPurrToggle) els.catPurrToggle.addEventListener('click', () => {
      unlockCatAudio();
      cat.prefs.focusPurr = !cat.prefs.focusPurr;
      saveCatPrefs();
      syncFocusPurr();
      updatePetUI();
    });
    if (els.catRoamToggle) els.catRoamToggle.addEventListener('click', () => {
      if (cat.reduced || cat.focus || cat.away || cat.state === 'leave' || cat.state === 'away') return;
      cat.prefs.roam = !cat.prefs.roam;
      saveCatPrefs();
      const now = performance.now();
      cancelCatHunt();
      cat.hop = null;
      if (!cat.prefs.roam) {
        enterIdle(now, 99999, { quiet: true });
        speakCat(pickLine(CAT_LINES.stay), 2000);
      } else {
        enterIdle(now, catRand(1.2, 2.2), { quiet: true });
        speakCat('Roam mode on! Off I go.', 1900);
      }
      updatePetUI();
    });
    if (els.catNameInput) {
      els.catNameInput.maxLength = 16;
      els.catNameInput.addEventListener('change', commitCatName);
      els.catNameInput.addEventListener('blur', commitCatName);
      els.catNameInput.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') {
          event.preventDefault();
          els.catNameInput.blur();
        } else if (event.key === 'Escape') {
          // Revert the name without letting Escape close the shared Grove dialog.
          event.preventDefault();
          event.stopPropagation();
          els.catNameInput.value = state.cat.name;
          els.catNameInput.blur();
        }
      });
    }
    if (els.catPet) {
      els.catPet.addEventListener('click', (event) => {
        event.preventDefault();
        unlockCatAudio();
        petCat();
      });
      // Ambient shortcut: double-clicking the floating cat opens the same Pixel Grove + Chai surface as the top bar.
      els.catPet.addEventListener('dblclick', (event) => {
        event.preventDefault();
        unlockCatAudio();
        openGrove(false);
      });
      // Hover hold: the cat button (plus its ::before halo) counts as "on the cat".
      els.catPet.addEventListener('pointerenter', (event) => {
        if (event.pointerType === 'touch') return;
        catHoverEl = true;
        refreshCatHover();
      });
      els.catPet.addEventListener('pointerleave', (event) => {
        if (event.pointerType === 'touch') return;
        catHoverEl = false;
        refreshCatHover();
      });
    }
    // The speech bubble is click-through (pointer-events: none), so hovering it is detected by position:
    // pointing anywhere over the visible bubble holds it up and keeps the cat still, just like hovering the cat.
    document.addEventListener('pointermove', (event) => {
      if (event.pointerType === 'touch') return;
      const over = catBubbleHit(event.clientX, event.clientY);
      if (over !== catHoverBubble) { catHoverBubble = over; refreshCatHover(); }
    }, { passive: true });
    // Pointer left the window entirely: release every hover hold.
    document.addEventListener('pointerout', (event) => {
      if (event.relatedTarget) return;
      clearCatHover();
    });
    // First gesture anywhere unlocks Web Audio. The Chai card now lives in a native <dialog>, which
    // handles Escape, focus trapping and outside-click dismissal on its own.
    document.addEventListener('pointerdown', () => { unlockCatAudio(); }, true);
    document.addEventListener('keydown', () => { unlockCatAudio(); }, true);
    window.addEventListener('resize', onCatResize);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) { stopCatLoop(); return; }
      if (cat.pendingFocusParty && !cat.focus) catFocusParty(performance.now());
      if (cat.ready && !cat.reduced && !cat.away) startCatLoop();
    });
  }

  let catTimeoutId = 0;
  function setCatTimeout(fn, ms) {
    clearTimeout(catTimeoutId);
    catTimeoutId = setTimeout(fn, ms);
  }

  function initCat() {
    if (cat.initialized) return;
    cat.initialized = true;
    // The Chai card lives in the side rail now, so its preview scene is always
    // "open" (the rail itself may be collapsed or stacked on small screens).
    cat.panelOpen = true;
    cat.reduced = reducedMotion();
    cat.scale = catScaleFor(window.innerWidth);
    applyCatGeometry();
    resizeCatFx();
    const b = catBounds();
    cat.x = clamp(window.innerWidth * 0.7, b.minX, b.maxX);
    cat.dir = Math.random() < 0.5 ? 1 : -1;
    cat.y = b.maxY - 2;
    cat.tx = cat.x;
    cat.ty = cat.y;
    const now = performance.now();
    cat.nextMuseAt = now + catRand(9000, 15000);
    cat.nextMeowAt = now + catRand(7000, 13000);
    cat.nextFactAt = now + catRand(11000, 17000);
    cat.nextSoundHintAt = now + catRand(35000, 60000);
    cat.factIdx = Math.floor(Math.random() * CAT_FACT_ORDER.length);
    if (els.catPet) els.catPet.hidden = true;
    loadCatSounds();
    loadCatSprites();
    bindCatEvents();
    mountCatMotionPreference();
    setInterval(catHousekeep, 250);
    updatePetUI();

    window.TDTBCat = Object.freeze({
      get state() {
        const info = catBondInfo();
        return {
          name: state.cat.name, xp: state.cat.xp, level: info.level, title: info.title,
          pets: state.cat.pets, treats: state.cat.treats, plays: state.cat.plays, focus: state.cat.focus
        };
      },
      get runtime() {
        const now = performance.now();
        const bubbleOn = Boolean(els.catSay && els.catSay.classList.contains('is-on'));
        return {
          ready: cat.ready, state: cat.state, x: cat.x, y: cat.y, dir: cat.dir, scale: cat.scale,
          reduced: cat.reduced, active: cat.active, panelOpen: cat.panelOpen,
          spritesLoaded: cat.spriteLoaded, spritesFailed: cat.spriteFailed,
          soundsDecoded: Object.keys(cat.audio.buffers), soundsFailed: Object.keys(cat.audio.failed),
          soundsRaw: Object.keys(cat.audio.raw), audioState: cat.audio.ctx ? cat.audio.ctx.state : 'none',
          fxCount: cat.fx.length, hasButterfly: Boolean(cat.butterfly),
          petCooldown: Math.max(0, Math.round(cat.petCooldownUntil - now)),
          treatCooldown: Math.max(0, Math.round(cat.treatReadyAt - now)),
          playCooldown: Math.max(0, Math.round(cat.playReadyAt - now)),
          bubble: bubbleOn ? cat.bubbleText : '',
          bubbleKicker: bubbleOn ? cat.bubbleKicker : '',
          fact: cat.lastFact, factCategory: cat.lastFactCat, factsShown: cat.factsShown,
          nextFactIn: Math.max(0, Math.round(cat.nextFactAt - now)),
          soundHintsShown: cat.soundHintsShown,
          nextSoundHintIn: cat.prefs.sound ? 0 : Math.max(0, Math.round(cat.nextSoundHintAt - now)),
          away: cat.away, leaving: cat.state === 'leave', focus: Boolean(cat.focus),
          hover: Boolean(cat.hover), bubbleLeft: Math.max(0, Math.round(cat.bubbleUntil - now)),
          focusRemaining: catFocusRemaining(), focusDone: state.cat.focus, focusMinutes: focusMinutes(),
          thought: Boolean(els.catThought && els.catThought.classList.contains('is-on')),
          focusTimer: els.catFocusTime ? els.catFocusTime.textContent : '',
          groveOpen: Boolean(els.groveDialog && els.groveDialog.open),
          groveCallVisible: Boolean(els.groveCallBtn && !els.groveCallBtn.hidden),
          groveCat: (() => {
            if (!els.groveDialog || !els.groveDialog.open) return null;
            const pose = groveCatPose(now, cat.reduced);
            return pose ? { x: Math.round(pose.x), y: Math.round(pose.y), sad: Boolean(pose.sad), sheet: pose.sheet, facing: pose.facing } : null;
          })(),
          focusPurrPlaying: Boolean(cat.audio && cat.audio.purrLoop),
          prefs: { sound: cat.prefs.sound, soundChosen: Boolean(cat.prefs.soundChosen), roam: cat.prefs.roam, focusPurr: cat.prefs.focusPurr !== false, away: Boolean(cat.prefs.away), focusMinutes: focusMinutes() }
        };
      },
      pet: () => petCat(),
      treat: () => treatCat(),
      play: () => playWithCat(),
      celebrate: (kind) => catCelebrate(kind || 'task'),
      focus: () => startCatFocus(),
      endFocus: () => cancelCatFocus(),
      // Test helper: move the end of a running focus nap (set 0 to finish it on the next tick).
      setFocusLeft: (ms) => {
        if (!cat.focus) return false;
        cat.focus.endsAt = Date.now() + Math.max(0, Number(ms) || 0);
        cat.focus.text = '';
        saveCatPrefs();
        updateFocusTimer();
        return true;
      },
      away: () => catGoAway(),
      back: () => catComeBack(),
      fact: () => catShowFact(performance.now(), true),
      soundHint: () => catShowSoundHint(performance.now(), true),
      openPanel: () => openPetPanel(),
      closePanel: () => closePetPanel(),
      force: (name) => {
        const t = performance.now();
        if (name === 'walk') {
          const bb = catBounds();
          startCatWalk(t, cat.x > (bb.minX + bb.maxX) / 2 ? bb.minX + 20 : bb.maxX - 20, cat.y);
        } else if (name === 'zoom') startCatZoom(t);
        else if (name === 'nap') startCatNap(t, true);
        else if (name === 'groom') startCatGroom(t);
        else if (name === 'hunt') startCatHunt(t, { manual: true, maxPounces: 2 });
        else if (name === 'hop') { setState('hop', 0, t); startCatHop(t, 0.42, 15, 'jump', 1); }
        else if (name === 'swat') swatCat(t);
        else if (name === 'idle') enterIdle(t, 3, { quiet: true });
        else if (name === 'focus') startCatFocus(t);
        else if (name === 'away') catGoAway(t);
        else if (name === 'back') catComeBack(t);
        else if (name === 'fact') catShowFact(t, true);
      }
    });
  }

  // __CAT_PART_E3_END__
  /* ------------------------------------------------------------------------
     Clock tick, day rollover, resize
     ------------------------------------------------------------------------ */
  function tick() {
    const now = new Date();
    const key = dateKey(now);
    if (key !== ui.lastDayKey) {
      ui.lastDayKey = key;
      const moved = sweepPastTasks();
      renderAll();
      scrollBoardToInitial();
      if (moved) saveState();
      showToast(moved
        ? `A new day — ${moved} unfinished block${moved === 1 ? '' : 's'} moved to Inbox.`
        : 'A new day — fresh start.');
      return;
    }
    updateClock(now);
    renderNowLine(now);
    syncPastEvents(now);
  }

  function onResize() {
    clearTimeout(resizeTimer);
    resizeTimer = setTimeout(() => {
      const anchorMin = (els.timeViewport.scrollTop / HOUR_H) * 60 + START_MIN;
      const prevH = HOUR_H;
      HOUR_H = computeHourH();
      renderAll();
      if (HOUR_H !== prevH) {
        els.timeViewport.scrollTop = Math.max(0, pxOf(anchorMin - START_MIN));
      }
    }, 140);
  }

  /* ------------------------------------------------------------------------
     Date-wise search board & "How it works" help
     ------------------------------------------------------------------------ */
  function taskSearchDate(task) {
    return task.date || task.dueDate || null;
  }

  function fmtSearchDate(key) {
    if (!key) return 'No date';
    const today = todayKey();
    const d = dateFromKey(key);
    const base = `${DAYS_SHORT[d.getDay()]}, ${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`;
    const year = d.getFullYear() !== new Date().getFullYear() ? ` ${d.getFullYear()}` : '';
    if (key === today) return `Today \u00b7 ${base}${year}`;
    if (key === addDaysKey(today, 1)) return `Tomorrow \u00b7 ${base}${year}`;
    if (key === addDaysKey(today, 2)) return `Day after \u00b7 ${base}${year}`;
    return `${base}${year}`;
  }

  function searchRowHTML(task) {
    const timed = Boolean(task.date) && task.start != null;
    const when = timed ? fmtTime(task.start) : 'Inbox';
    const prio = priorityInfo(task.priority);
    const label = `${when}: ${task.title}${prio ? ` (${prio.short} ${prio.label})` : ''}${task.done ? ' \u2014 done' : ''}`;
    return `<button class="search-row${task.done ? ' is-done' : ''}" type="button" data-task-id="${esc(task.id)}" aria-label="${esc(label)}">
      <span class="search-row-time">${esc(when)}</span>
      <span class="search-row-title">${esc(task.title)}</span>
      ${priorityBadgeHTML(task.priority, 'search-prio', true)}
      ${task.done ? icon('check') : ''}
    </button>`;
  }

  function syncSearchDayButtons() {
    if (!els.searchDialog) return;
    const today = todayKey();
    const offsets = { today: 0, tomorrow: 1, after: 2 };
    els.searchDialog.querySelectorAll('[data-search-day]').forEach((btn) => {
      const key = addDaysKey(today, offsets[btn.dataset.searchDay] || 0);
      btn.setAttribute('aria-pressed', String(els.searchDate.value === key));
    });
  }

  function renderSearchResults() {
    if (!els.searchResults) return;
    const query = (els.searchInput.value || '').trim().toLowerCase();
    const dateFilter = els.searchDate.value || '';
    if (els.searchClear) els.searchClear.hidden = !(query || dateFilter);
    syncSearchDayButtons();

    const groups = new Map();
    for (const task of state.tasks) {
      if (dateFilter && taskSearchDate(task) !== dateFilter) continue;
      if (query && !task.title.toLowerCase().includes(query)) continue;
      const key = taskSearchDate(task) || '';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(task);
    }

    // Today first, then the upcoming days, then past days (newest first), undated last.
    const today = todayKey();
    const dated = [...groups.keys()].filter(Boolean);
    const order = [];
    if (groups.has(today)) order.push(today);
    dated.filter((k) => k > today).sort().forEach((k) => order.push(k));
    dated.filter((k) => k < today).sort().reverse().forEach((k) => order.push(k));
    if (groups.has('')) order.push('');

    let html = '';
    let total = 0;
    for (const key of order) {
      const list = groups.get(key).slice().sort((a, b) => {
        const aTimed = Boolean(a.date) && a.start != null;
        const bTimed = Boolean(b.date) && b.start != null;
        if (aTimed && bTimed) return a.start - b.start || Number(a.done) - Number(b.done) || a.order - b.order;
        if (aTimed !== bTimed) return aTimed ? -1 : 1;
        return Number(a.done) - Number(b.done) || a.order - b.order || a.createdAt - b.createdAt;
      });
      total += list.length;
      html += `<section class="search-group">
        <div class="search-group-head"><span>${esc(fmtSearchDate(key || null))}</span><b>${list.length}</b></div>
        ${list.map(searchRowHTML).join('')}
      </section>`;
    }

    if (!html) {
      const emptyText = dateFilter
        ? (query ? `No tasks on ${fmtSearchDate(dateFilter)} match \u201c${query}\u201d.` : `Nothing is planned for ${fmtSearchDate(dateFilter)}.`)
        : 'Try a different word, or pick another day.';
      html = `<div class="empty search-empty">
        <span class="empty-icon">${icon('search')}</span>
        <p class="empty-title">No matching tasks.</p>
        <p class="empty-text">${esc(emptyText)}</p>
      </div>`;
    }
    els.searchResults.innerHTML = html;
    els.searchResults.scrollTop = 0;
    if (els.searchStatus) els.searchStatus.textContent = `${total} task${total === 1 ? '' : 's'} found.`;
  }

  function openSearchDialog() {
    if (!els.searchDialog || els.searchDialog.open) return;
    setMenuOpen(false);
    els.searchInput.value = '';
    els.searchDate.value = '';
    renderSearchResults();
    els.searchDialog.showModal();
    requestAnimationFrame(() => els.searchInput.focus());
  }

  function closeSearchDialog() {
    if (els.searchDialog && els.searchDialog.open) els.searchDialog.close();
  }

  function openHelp(options = {}) {
    if (!els.helpDialog || els.helpDialog.open) return;
    setMenuOpen(false);
    els.helpDialog.showModal();
    const card = els.helpDialog.querySelector('.help-card');
    const target = options.focusId ? els.helpDialog.querySelector(`#${options.focusId}`) : null;
    requestAnimationFrame(() => {
      if (card) card.focus({ preventScroll: true });
      // Small screens scroll the dialog to centre an over-tall card; start at the title instead.
      if (!target) els.helpDialog.scrollTop = 0;
      else if (target.scrollIntoView) target.scrollIntoView({ block: 'nearest' });
    });
  }

  function closeHelp() {
    if (els.helpDialog && els.helpDialog.open) els.helpDialog.close();
  }

  /* ------------------------------------------------------------------------
     Wiring
     ------------------------------------------------------------------------ */
  function bindEvents() {
    // Header — the top-bar Add task button is the single explicit way to add a task.
    els.quickAddBtn.addEventListener('click', () => openTaskModal({ mode: 'create' }));
    els.groveBtn.addEventListener('click', toggleGrove);
    if (els.searchDialog) {
      els.searchDialog.addEventListener('click', (event) => { if (event.target === els.searchDialog) closeSearchDialog(); });
      els.searchDialog.querySelectorAll('[data-search-close]').forEach((btn) => btn.addEventListener('click', closeSearchDialog));
      els.searchInput.addEventListener('input', renderSearchResults);
      els.searchDate.addEventListener('input', renderSearchResults);
      els.searchDate.addEventListener('change', renderSearchResults);
      els.searchClear.addEventListener('click', () => {
        els.searchInput.value = '';
        els.searchDate.value = '';
        renderSearchResults();
        els.searchInput.focus();
      });
      els.searchDialog.querySelectorAll('[data-search-day]').forEach((btn) => btn.addEventListener('click', () => {
        const offsets = { today: 0, tomorrow: 1, after: 2 };
        const key = addDaysKey(todayKey(), offsets[btn.dataset.searchDay] || 0);
        els.searchDate.value = els.searchDate.value === key ? '' : key;
        renderSearchResults();
      }));
      els.searchResults.addEventListener('click', (event) => {
        const row = event.target.closest('[data-task-id]');
        if (!row) return;
        closeSearchDialog();
        openTaskModal({ mode: 'edit', taskId: row.dataset.taskId });
      });
    }
    if (els.helpDialog) {
      els.helpDialog.addEventListener('click', (event) => { if (event.target === els.helpDialog) closeHelp(); });
      els.helpDialog.querySelectorAll('[data-help-close]').forEach((btn) => btn.addEventListener('click', closeHelp));
    }
    els.groveDialog.addEventListener('click', (event) => { if (event.target === els.groveDialog) closeGrove(); });
    els.groveDialog.addEventListener('close', onGroveClosed);
    els.groveDialog.querySelectorAll('[data-grove-close]').forEach((btn) => btn.addEventListener('click', closeGrove));

    // Garden canvas: drag a tree to move it, drag the ground (or wheel) to pan, tap to select.
    if (els.groveCanvas) {
      els.groveCanvas.addEventListener('pointerdown', onGrovePointerDown);
      els.groveCanvas.addEventListener('pointermove', onGrovePointerMove);
      els.groveCanvas.addEventListener('pointerup', onGrovePointerEnd);
      els.groveCanvas.addEventListener('pointercancel', onGrovePointerCancel);
      els.groveCanvas.addEventListener('wheel', onGroveWheel, { passive: false });
    }
    if (els.groveFieldSelect) els.groveFieldSelect.addEventListener('change', () => {
      groveGoToField(Number(els.groveFieldSelect.value) || 0, { announce: true });
    });
    if (els.groveAddFieldBtn) els.groveAddFieldBtn.addEventListener('click', openFieldDialog);
    if (els.groveBoardBtn) els.groveBoardBtn.addEventListener('click', openBoardDialog);
    if (els.fieldDialog) {
      els.fieldDialog.addEventListener('click', (event) => { if (event.target === els.fieldDialog) closeFieldDialog(); });
      els.fieldDialog.querySelectorAll('[data-field-close]').forEach((btn) => btn.addEventListener('click', closeFieldDialog));
      els.fieldDialog.addEventListener('close', () => {
        if (els.groveDialog && els.groveDialog.open && els.groveAddFieldBtn && !els.groveAddFieldBtn.disabled) els.groveAddFieldBtn.focus({ preventScroll: true });
      });
      if (els.biomeList) els.biomeList.addEventListener('click', (event) => {
        const opt = event.target.closest('[data-biome]');
        if (opt && !opt.disabled) addGroveField(opt.dataset.biome);
      });
      if (els.fieldManage) els.fieldManage.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-remove-field]');
        if (!btn) return;
        const fieldId = btn.dataset.removeField;
        if (removeGroveField(fieldId)) {
          const next = els.fieldManage.querySelector('[data-remove-field]');
          if (next) next.focus({ preventScroll: true });
          else {
            const first = els.biomeList && els.biomeList.querySelector('.biome-option:not(:disabled)');
            if (first) first.focus({ preventScroll: true });
          }
        }
      });
    }
    if (els.boardDialog) {
      els.boardDialog.addEventListener('click', (event) => { if (event.target === els.boardDialog) closeBoardDialog(); });
      els.boardDialog.querySelectorAll('[data-board-close]').forEach((btn) => btn.addEventListener('click', closeBoardDialog));
      els.boardDialog.addEventListener('close', () => {
        if (els.groveDialog && els.groveDialog.open && els.groveBoardBtn) els.groveBoardBtn.focus({ preventScroll: true });
      });
    }
    if (els.groveCallBtn) els.groveCallBtn.addEventListener('click', () => {
      unlockCatAudio();
      if (!cat.away) return;
      // Calling back removes Chai from the island at once (catComeBack() clears the away flag and refreshes the
      // grove through updatePetUI -> updateGroveCallBtn) while the cat runs home on the screen behind the dialog.
      catComeBack();
    });
    els.nowBtn.addEventListener('click', jumpToNow);
    if (els.boardToggle) els.boardToggle.addEventListener('click', toggleBoard);

    els.menuBtn.addEventListener('click', (event) => {
      event.stopPropagation();
      setMenuOpen(els.menuPanel.hidden, true);
    });
    els.menuPanel.addEventListener('click', (event) => {
      const item = event.target.closest('[data-menu]');
      if (!item) return;
      const action = item.dataset.menu;
      setMenuOpen(false);
      if (action === 'search') openSearchDialog();
      else if (action === 'help') openHelp();
      else if (action === 'format') toggleTimeFormat();
      else if (action === 'theme') toggleTheme();
      else if (action === 'sync') onSyncMenuClick();
      else if (action === 'unsync') disconnectSync();
      else if (action === 'export') exportBackup();
      else if (action === 'import') els.importFile.click();
      else if (action === 'reset') resetToSample();
      else if (action === 'install') promptInstall();
    });
    els.menuPanel.addEventListener('keydown', (event) => {
      const items = [...els.menuPanel.querySelectorAll('.menu-item:not([hidden]):not(:disabled)')];
      if (event.key === 'Escape') {
        event.preventDefault();
        setMenuOpen(false);
        els.menuBtn.focus();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        if (!items.length) return;
        const index = items.indexOf(document.activeElement);
        const dir = event.key === 'ArrowDown' ? 1 : -1;
        const next = index === -1 ? 0 : (index + dir + items.length) % items.length;
        items[next].focus();
      } else if (event.key === 'Tab') {
        setMenuOpen(false);
      }
    });
    document.addEventListener('click', (event) => {
      if (!els.menuPanel.hidden && !event.target.closest('.menu-wrap')) setMenuOpen(false);
    });
    els.importFile.addEventListener('change', () => {
      const file = els.importFile.files && els.importFile.files[0];
      els.importFile.value = '';
      importBackupFile(file);
    });

    // To-do list
    els.tasksScroll.addEventListener('click', onTasksClick);
    if (els.tasksGroupSwitch) {
      els.tasksGroupSwitch.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-todo-group]');
        if (btn) setTodoGroup(btn.dataset.todoGroup);
      });
    }
    if (els.tasksBuckets) {
      els.tasksBuckets.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-todo-bucket]');
        if (btn) setTodoBucket(btn.dataset.todoBucket);
      });
    }
    if (els.tasksToggle) els.tasksToggle.addEventListener('click', () => setTasksOpen(!ui.tasksOpen));
    if (els.tasksClose) els.tasksClose.addEventListener('click', () => setTasksOpen(false));
    if (els.tasksBackdrop) els.tasksBackdrop.addEventListener('click', () => setTasksOpen(false));
    // Left navigation: filtered task views.
    if (els.taskNav) {
      els.taskNav.addEventListener('click', (event) => {
        const viewBtn = event.target.closest('[data-task-view]');
        if (viewBtn) setTaskView(viewBtn.dataset.taskView);
      });
    }
    // Side rail: desktop show/hide, tablet drawer, focus timer controls.
    if (els.railToggle) els.railToggle.addEventListener('click', toggleRail);
    if (els.railClose) els.railClose.addEventListener('click', () => setRailOpen(false));
    if (els.railBackdrop) els.railBackdrop.addEventListener('click', () => setRailOpen(false));
    if (els.focusMinusBtn) els.focusMinusBtn.addEventListener('click', () => adjustFocusMinutes(-CAT_FOCUS_STEP_MIN));
    if (els.focusPlusBtn) els.focusPlusBtn.addEventListener('click', () => adjustFocusMinutes(CAT_FOCUS_STEP_MIN));
    if (els.focusStartBtn) els.focusStartBtn.addEventListener('click', () => {
      unlockCatAudio();
      startCatFocus();
    });
    if (els.focusEndBtn) els.focusEndBtn.addEventListener('click', () => {
      unlockCatAudio();
      cancelCatFocus();
    });
    if (els.laneSwitch) {
      els.laneSwitch.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-lane-tab]');
        if (btn) setBoardLane(btn.dataset.laneTab);
      });
    }
    const onLayoutModeChange = () => {
      if (!isMobileLayout()) setTasksOpen(false, { restoreFocus: false });
      else syncTasksToggleUI();
      if (!isRailDrawerLayout()) ui.railOpen = false;
      applyBoardVisibility();
      applyRailVisibility();
    };
    if (typeof mobileQuery.addEventListener === 'function') mobileQuery.addEventListener('change', onLayoutModeChange);
    if (typeof railDrawerQuery.addEventListener === 'function') railDrawerQuery.addEventListener('change', onLayoutModeChange);

    // Board interactions — click an empty slot or drag across one to add a timed block there.
    els.timedArea.addEventListener('click', onLaneClick);
    els.timedArea.addEventListener('keydown', onTimedKeydown);
    els.timedArea.addEventListener('pointerdown', onTimedPointerDown);
    window.addEventListener('pointermove', onTimedPointerMove, { passive: false });
    window.addEventListener('pointerup', onTimedPointerUp);
    window.addEventListener('pointercancel', onTimedPointerCancel);

    // Native drag & drop
    document.addEventListener('dragstart', onNativeDragStart);
    document.addEventListener('dragend', onNativeDragEnd);
    els.timeViewport.addEventListener('dragover', onTimeDragOver);
    els.timeViewport.addEventListener('drop', onTimeDrop);
    els.tasksPanel.addEventListener('dragover', onTasksDragOver);
    els.tasksPanel.addEventListener('drop', onTasksDrop);

    // Dialog
    els.taskForm.addEventListener('submit', onSubmitTask);
    els.taskDialog.addEventListener('click', (event) => {
      if (event.target === els.taskDialog) closeTaskModal();
    });
    els.taskDialog.addEventListener('close', () => {
      modalCtx = null;
      els.taskDialog.dataset.mode = '';
    });
    els.taskDialog.querySelectorAll('[data-close]').forEach((btn) => {
      btn.addEventListener('click', closeTaskModal);
    });
    els.taskTitle.addEventListener('input', () => {
      if (els.taskTitle.value.trim()) {
        els.titleError.hidden = true;
        els.taskTitle.classList.remove('has-error');
        els.taskTitle.removeAttribute('aria-invalid');
      }
      updateNaturalPreview();
    });
    els.destGrid.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-dest]');
      if (btn) onDestClick(btn.dataset.dest);
    });
    if (els.prioRow) {
      els.prioRow.addEventListener('click', (event) => {
        const btn = event.target.closest('[data-prio]');
        if (!btn || !modalCtx) return;
        const value = normalizePriority(btn.dataset.prio);
        modalCtx.priority = modalCtx.priority === value ? null : value;
        if (modalCtx.nlTouched) modalCtx.nlTouched.add('priority');
        syncPriorityUI();
      });
    }
    els.taskDuration.addEventListener('change', () => {
      if (!modalCtx) return;
      const dur = sanitizeDuration(Number(els.taskDuration.value) || DEFAULT_DUR);
      modalCtx.duration = dur;
      if (modalCtx.nlTouched) modalCtx.nlTouched.add('duration');
      if (modalCtx.start != null) modalCtx.start = clampSnapStart(modalCtx.start, dur);
      syncModalFields();
    });
    els.taskStart.addEventListener('focus', () => {
      els.taskStart.select();
    });
    els.taskStart.addEventListener('input', () => {
      if (!modalCtx || modalCtx.dest === 'inbox') return;
      const parsed = parseTimeTyped(els.taskStart.value);
      if (parsed != null) {
        modalCtx.start = clampSnapStart(parsed, modalCtx.duration);
        if (modalCtx.nlTouched) modalCtx.nlTouched.add('start');
        setStartError(false);
      }
    });
    els.taskStart.addEventListener('change', () => {
      if (!modalCtx || modalCtx.dest === 'inbox') return;
      const parsed = parseTimeTyped(els.taskStart.value);
      if (parsed == null) {
        setStartError(true);
        return;
      }
      modalCtx.start = clampSnapStart(parsed, modalCtx.duration);
      if (modalCtx.nlTouched) modalCtx.nlTouched.add('start');
      setStartError(false);
      els.taskStart.value = formatTimeInput(modalCtx.start);
    });
    els.taskStart.addEventListener('keydown', (event) => {
      if (!modalCtx || modalCtx.dest === 'inbox') return;
      if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
      event.preventDefault();
      const maxStart = maxStartFor(modalCtx.duration);
      const parsed = parseTimeTyped(els.taskStart.value);
      const base = parsed != null ? clamp(snap(parsed), START_MIN, maxStart) : modalCtx.start;
      const next = clamp(base + (event.key === 'ArrowUp' ? SNAP : -SNAP), START_MIN, maxStart);
      modalCtx.start = clamp(snap(next), START_MIN, maxStart);
      if (modalCtx.nlTouched) modalCtx.nlTouched.add('start');
      els.taskStart.value = formatTimeInput(modalCtx.start);
      setStartError(false);
    });
    els.inboxFields.addEventListener('click', onCalendarClick);
    els.deleteTaskBtn.addEventListener('click', deleteFromModal);
    if (els.completeTaskBtn) els.completeTaskBtn.addEventListener('click', completeFromModal);

    // Small-screen drawers (to-do on phones, Focus + Chai on tablets): Escape closes
    // the drawer and Tab stays inside it while it is open.
    document.addEventListener('keydown', (event) => {
      const tasksDrawer = Boolean(ui.tasksOpen) && isMobileLayout();
      const railDrawer = Boolean(ui.railOpen) && isRailDrawerLayout();
      if (!tasksDrawer && !railDrawer) return;
      if (els.taskDialog.open || (els.searchDialog && els.searchDialog.open) ||
          (els.helpDialog && els.helpDialog.open) || (els.fieldDialog && els.fieldDialog.open) ||
          (els.boardDialog && els.boardDialog.open)) return;
      const panel = tasksDrawer ? els.tasksPanel : els.sideRail;
      if (event.key === 'Escape') {
        if (event.defaultPrevented || (els.menuPanel && !els.menuPanel.hidden)) return;
        event.preventDefault();
        if (tasksDrawer) setTasksOpen(false);
        else setRailOpen(false);
        return;
      }
      if (event.key !== 'Tab' || !panel) return;
      const items = [...panel.querySelectorAll('button:not([disabled]):not([hidden]), input:not([disabled]), select:not([disabled]), [href], [tabindex]:not([tabindex="-1"])')]
        .filter((el) => el.offsetParent !== null && !el.closest('[hidden]'));
      if (!items.length) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!panel.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    });

    // Escape leaves the dedicated Garden view (unless a modal dialog or menu is above it).
    document.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape' || event.defaultPrevented || !isGroveOpen()) return;
      if (els.taskDialog.open || (els.searchDialog && els.searchDialog.open) ||
          (els.helpDialog && els.helpDialog.open) || (els.fieldDialog && els.fieldDialog.open) ||
          (els.boardDialog && els.boardDialog.open)) return;
      if (els.menuPanel && !els.menuPanel.hidden) return;
      const target = event.target;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)) return;
      event.preventDefault();
      closeGrove();
    });

    // Q opens quick add, / opens search, ? opens this guide — outside of fields and dialogs.
    document.addEventListener('keydown', (event) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      const target = event.target;
      const typing = target && (
        target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' || target.isContentEditable
      );
      const dialogOpen = Boolean(
        els.taskDialog.open ||
        (els.groveDialog && els.groveDialog.open) ||
        (els.searchDialog && els.searchDialog.open) ||
        (els.helpDialog && els.helpDialog.open)
      );
      if (typing || dialogOpen) return;
      if (event.key === 'q' || event.key === 'Q') {
        event.preventDefault();
        openTaskModal({ mode: 'create' });
      } else if (event.key === '/') {
        event.preventDefault();
        openSearchDialog();
      } else if (event.key === '?') {
        event.preventDefault();
        openHelp();
      }
    });

    // Misc
    window.addEventListener('resize', onResize);
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) return;
      tick();
      pollSyncRemote();
    });
    window.addEventListener('focus', () => { pollSyncRemote(); });
    window.addEventListener('online', () => { pollSyncRemote(); });
    window.addEventListener('storage', (event) => {
      if (event.key !== STORAGE_KEY || !event.newValue) return;
      try {
        const parsed = normalizeState(JSON.parse(event.newValue));
        if (!parsed) return;
        state = parsed;
        ui.format = parsed.settings.timeFormat === '12' ? '12' : '24';
        settleGrovePlacement();
        renderAll();
      } catch (err) { /* ignore malformed cross-tab writes */ }
    });
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      deferredInstallPrompt = event;
      els.installItem.hidden = false;
    });
    window.addEventListener('appinstalled', () => {
      deferredInstallPrompt = null;
      els.installItem.hidden = true;
      showToast('TDTB installed as an app');
    });
  }

  function handlePwaLaunchParam() {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.get('quick') === '1') {
        url.searchParams.delete('quick');
        window.history.replaceState(null, '', url.pathname + (url.search ? url.search : '') + url.hash);
        openTaskModal({ mode: 'create' });
      }
    } catch (err) { /* restricted history environment */ }
  }

  // Keep an always-open window current: every few seconds (and whenever it regains focus) check
  // sw.js for a newer cache tag. When the build moved on, navigate once with a fresh cache-busting
  // query so the window reloads the latest HTML, scripts and service worker without a manual hard refresh.
  function watchForNewBuild() {
    if (!window.fetch) return;
    let checking = false;
    let reloaded = false;
    const check = () => {
      if (checking || reloaded || document.hidden) return;
      checking = true;
      fetch('sw.js', { cache: 'no-store' })
        .then((res) => (res.ok ? res.text() : ''))
        .then((text) => {
          const m = /const CACHE\s*=\s*'([^']+)'/.exec(text || '');
          if (!m || m[1] === APP_BUILD || reloaded) return;
          // Never loop if a deploy is half-written: at most two reloads per target build per tab.
          try {
            const key = 'tdtb.reloads.' + m[1];
            const count = Number(sessionStorage.getItem(key) || 0);
            if (count >= 2) return;
            sessionStorage.setItem(key, String(count + 1));
          } catch (err) { /* sessionStorage unavailable: reload once per page anyway */ }
          reloaded = true;
          try {
            const url = new URL(window.location.href);
            url.searchParams.set('v', String(Date.now()));
            window.location.replace(url.toString());
          } catch (err) {
            window.location.reload();
          }
        })
        .catch(() => {})
        .then(() => { checking = false; });
    };
    setInterval(check, 6000);
    window.addEventListener('focus', check);
    window.addEventListener('online', check);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  }

  function registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    if (window.location.protocol !== 'http:' && window.location.protocol !== 'https:') return;
    window.addEventListener('load', () => {
      // A window opened before a new build keeps its old scripts in memory. When a fresh sw.js
      // takes over, reload once so this window switches to the latest files too.
      const hadController = Boolean(navigator.serviceWorker.controller);
      let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (!hadController || reloaded) return;
        reloaded = true;
        window.location.reload();
      });
      navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).then((reg) => {
        // Always check sw.js for a newer cache version on every load.
        reg.update().catch(() => {});
      }).catch((err) => {
        console.warn('TDTB: service worker not registered', err);
      });
    });
  }

  function init() {
    cacheEls();
    applyTheme(ui.theme);
    loadGroveAssets();
    buildDurationOptions();
    HOUR_H = computeHourH();
    if (!Array.isArray(state.trees)) state.trees = [];
    state.cat = normalizeCat(state.cat);
    state.fields = normalizeFields(state.fields);
    state.board = normalizeBoard(state.board);
    state.garden = normalizeGarden(state.garden, state.trees.length, state.fields);
    settleGrovePlacement();
    ensureTreesForDone();
    settleGrovePlacement();
    // Blocks left unfinished when their day ended have already been swept into Inbox.
    const swept = sweepPastTasks();
    if (swept) state.updatedAt = Math.max(Date.now(), (state.updatedAt || 0) + 1);
    applyBoardVisibility();
    applyRailVisibility();
    bindEvents();
    renderAll();
    initCat();
    if (swept) showToast(`${swept} unfinished block${swept === 1 ? '' : 's'} moved to Inbox`, { duration: 5200 });

    if (!state.updatedAt) state.updatedAt = Date.now();
    if (!state.writer) state.writer = DEVICE_ID;
    saveState({ touch: false, skipSync: true });
    scrollBoardToInitial();

    // Test hook: inspect the generated terrain of every field without touching state.
    window.TDTBGarden = Object.freeze({
      build: APP_BUILD,
      fields: () => (state.fields || []).map((field) => {
        const t = groveTerrainFor(field);
        return {
          id: field.id, biome: field.biome, grid: groveFieldGridMap().get(field.id) || GROVE_BASE_GRID,
          home: Boolean(t.home), waterKind: t.waterKind, frozen: Boolean(t.frozen),
          waterTiles: [...t.waterSet].sort(), bridgeTiles: [...t.bridgeSet].sort(),
          pathTiles: t.pathList.map(([x, y]) => x + ',' + y).sort(),
          peaks: t.peaks.map((p) => `${p.gx},${p.gy}:${p.size}`).sort(),
          rocks: t.rocks.length,
          hero: t.hero || GROVE_HERO_TILE
        };
      }),
      // Free tree plots of a field, in the order the garden would fill them (optional grid override for tests).
      plots: (index, gridOverride) => {
        const field = (state.fields || [])[index];
        if (!field) return [];
        const grid = gridOverride || groveFieldGridMap().get(field.id) || GROVE_BASE_GRID;
        return groveStageTiles(grid, groveTerrainFor(field)).leftover.map(([x, y]) => [x, y]);
      },
      // Rigid biome unlock ladder: session count, next locked biome, and every biome's milestone/state.
      sessions: () => groveSessions(),
      nextUnlock: () => {
        const next = groveNextBiomeUnlock();
        return next ? { biome: next.id, name: next.biome.name, at: next.at } : null;
      },
      biomes: () => GROVE_BIOME_IDS.map((id) => ({
        id, name: GROVE_BIOMES[id].name, trees: GROVE_BIOMES[id].trees.slice(), taken: groveBiomeTaken(id),
        unlockAt: groveBiomeUnlockAt(id), unlocked: groveBiomeUnlocked(id)
      })),
      // Placed trees per field with their stored species, plus how many trees wait unplaced.
      trees: () => {
        const rows = (state.fields || []).map((f) => ({ field: f.id, biome: f.biome, kinds: {}, total: 0 }));
        const byId = new Map(rows.map((r) => [r.field, r]));
        let unplaced = 0;
        for (const tree of state.trees || []) {
          const row = tree.field ? byId.get(tree.field) : null;
          if (!row) { unplaced += 1; continue; }
          row.total += 1;
          row.kinds[tree.kind] = (row.kinds[tree.kind] || 0) + 1;
        }
        return { fields: rows, unplaced };
      }
    });

    window.TDTBSync = Object.freeze({
      connect: (handle) => {
        sync.supported = true;
        return connectSyncHandle(handle, { fromPicker: true });
      },
      syncNow: () => pullRemote({ manual: true }),
      disconnect: disconnectSync,
      status: () => ({
        status: sync.status,
        name: sync.handle ? sync.handle.name : null,
        supported: sync.supported,
        lastSyncedAt: sync.lastSyncedAt
      })
    });

    initSync();
    handlePwaLaunchParam();
    tick();
    setInterval(tick, 10000);
    setInterval(pollSyncRemote, 5000);
    registerServiceWorker();
    watchForNewBuild();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();

})();
