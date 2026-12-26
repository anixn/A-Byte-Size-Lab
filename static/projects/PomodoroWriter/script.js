// This is the complete script with working spellcheck toggle

// ---------- Theme (restored before first paint) ----------
const storedTheme = localStorage.getItem("pw:theme");
let isDarkTheme = storedTheme
  ? storedTheme === "dark"
  : !window.matchMedia("(prefers-color-scheme: light)").matches;
document.body.setAttribute("data-theme", isDarkTheme ? "dark" : "light");

// ---------- Editor font preference ----------
const FONT_STACKS = {
  sans: '"Roboto", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
  serif: '"Merriweather", Georgia, serif',
  mono: '"IBM Plex Mono", monospace',
};
const FONT_SIZES = { sm: "1.4rem", md: "1.6rem", lg: "1.9rem" };
let savedFontPref = {};
try {
  savedFontPref = JSON.parse(localStorage.getItem("pw:fontPref") || "{}") || {};
} catch {
  savedFontPref = {};
}
let fontPref = {
  family: FONT_STACKS[savedFontPref.family] ? savedFontPref.family : "sans",
  size: FONT_SIZES[savedFontPref.size] ? savedFontPref.size : "md",
};
document.documentElement.style.setProperty(
  "--editor-font",
  FONT_STACKS[fontPref.family],
);
document.documentElement.style.setProperty(
  "--editor-font-size",
  FONT_SIZES[fontPref.size],
);

function debounce(fn, ms) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), ms);
  };
}

function escapeHtml(value) {
  return String(value).replace(
    /[&<>"']/g,
    (ch) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[ch],
  );
}

const preview = document.getElementById("preview");
const statsDisplay = document.getElementById("statsDisplay");
const themeToggle = document.getElementById("themeToggle");
const spellToggle = document.getElementById("spellCheckToggle");
const spellPopover = document.getElementById("spellPopover");
const modeToggle = document.getElementById("modeToggle");
const openBtn = document.getElementById("openBtn");
const saveBtn = document.getElementById("saveBtn");
const fileInput = document.getElementById("fileInput");
const zenToggle = document.getElementById("zenToggle");
const saveIndicator = document.getElementById("saveIndicator");
const historyBtn = document.getElementById("historyBtn");
const historyModal = document.getElementById("historyModal");
const historyClose = document.getElementById("historyClose");
const historyList = document.getElementById("historyList");
const backupBtn = document.getElementById("backupBtn");
const helpBtn = document.getElementById("helpBtn");
const helpModal = document.getElementById("helpModal");
const helpClose = document.getElementById("helpClose");
const soundToggle = document.getElementById("soundToggle");
const typewriterToggle = document.getElementById("typewriterToggle");
const focusToggle = document.getElementById("focusToggle");
const fontToggle = document.getElementById("fontToggle");
const fontMenu = document.getElementById("fontMenu");
const fontFamilySelect = document.getElementById("fontFamilySelect");
const fontSizeSelect = document.getElementById("fontSizeSelect");
const zenTypewriterBtn = document.getElementById("zenTypewriterBtn");
const zenFocusBtn = document.getElementById("zenFocusBtn");
const zenExitBtn = document.getElementById("zenExitBtn");

let codemirror;
let isPreview = false;
let spellCheckEnabled = localStorage.getItem("pw:spell") !== "off";
let hasUnsavedChanges = false;
let isInitializing = true;

let spellDictionary = null;
let spellMarks = [];
const spellMisspelled = new Map();
const spellIgnored = new Set();
let spellAddedWords = loadSpellAddedWords();
let spellPopoverTarget = null;

const minutesElement = document.getElementById("minutes");
const secondsElement = document.getElementById("seconds");
const timerPhaseElement = document.getElementById("timer-phase");
const timerSummaryElement = document.getElementById("timerSummary");
const focusPane = document.getElementById("focus-pane");
const toggleTimerButton = document.getElementById("toggle-timer");
const resetButton = document.getElementById("reset");
const timerActionLabel = document.getElementById("timerActionLabel");
const decreaseTimeButton = document.getElementById("decrease-time");
const increaseTimeButton = document.getElementById("increase-time");
const pomodoroCountElement = document.getElementById("pomodoro-count");
const audioSelect = document.getElementById("audio-select");
const backgroundAudio = document.getElementById("background-audio");
const toggleMusicButton = document.getElementById("toggle-music");
let musicEnabled = localStorage.getItem("pw:music") !== "off";
try {
  const savedAudioTrack = localStorage.getItem("pw:audioTrack");
  if (
    savedAudioTrack &&
    [...audioSelect.options].some((option) => option.value === savedAudioTrack)
  ) {
    audioSelect.value = savedAudioTrack;
    backgroundAudio.src = savedAudioTrack;
  }
} catch {}

const DURATIONS = { work: 25 * 60, short: 5 * 60, long: 15 * 60 };
const LONG_EVERY = 4;
let phase = "work"; // "work" | "short" | "long"
let remaining = DURATIONS.work; // seconds
let deadline = null;
let timerInterval = null;
let isTimerRunning = false;
let lastTickRemaining = -1;
let sessionStartWords = 0;
let sessionStartTime = 0;

function loadPomodoroCount() {
  try {
    const s = JSON.parse(localStorage.getItem("pw:pomodoroStats") || "{}");
    return s.date === new Date().toDateString() ? s.count || 0 : 0;
  } catch {
    return 0;
  }
}
function persistPomodoroCount() {
  try {
    localStorage.setItem(
      "pw:pomodoroStats",
      JSON.stringify({
        date: new Date().toDateString(),
        count: pomodoroCount,
      }),
    );
  } catch {}
}
let pomodoroCount = loadPomodoroCount();

// Typewriter centering + focus dim
let typewriterOn = localStorage.getItem("pw:typewriter") === "on";
let focusOn = localStorage.getItem("pw:focus") === "on";
let dimMarks = [];
let lastPreviewed = null;
let mermaidRenderVersion = 0;

// Debounced editor work
const debouncedWordCount = debounce(() => updateStats(), 150);
const debouncedAssessment = debounce(() => updateAssessment(), 300);
const debouncedSpellcheck = debounce(() => refreshSpellcheck(), 250);
const debouncedPreview = debounce(() => {
  if (isPreview) processPreview();
}, 400);
const debouncedFocusRefresh = debounce(() => refreshFocus(), 120);

// History / snapshots
const HISTORY_LIMIT = 10;
const SNAPSHOT_INTERVAL = 5 * 60 * 1000; // 5 minutes
let lastSnapshotTime = 0;
let lastSnapshotText = null;

const taskInput = document.getElementById("taskInput");
const addTaskButton = document.getElementById("addTask");
const taskList = document.getElementById("taskList");
let tasks = [];

const minimizeBtn = document.getElementById("minimizeBtn");

const panelDefs = [
  {
    key: "focus",
    panel: focusPane,
    button: minimizeBtn,
    body: document.getElementById("focusPaneBody"),
    label: "focus pane",
  },
];
let collapsedPanels = loadCollapsedPanels();

const fkGradeSpan = document.getElementById("fkGrade");
const readingEaseSpan = document.getElementById("readingEase");
const readingEaseBandElement = document.getElementById("readingEaseBand");
const gradeBandElement = document.getElementById("gradeBand");
const readingEaseMeter = document.getElementById("readingEaseMeter");

function wrapSel(cm, before, after) {
  if (!cm.somethingSelected()) {
    const cursor = cm.getCursor();
    cm.replaceRange(before + after, cursor);
    cm.setCursor({ line: cursor.line, ch: cursor.ch + before.length });
    return;
  }
  const text = cm.getSelections().map((s) => before + s + after);
  cm.replaceSelections(text, "around");
}

document.addEventListener("DOMContentLoaded", () => {
  codemirror = CodeMirror.fromTextArea(document.getElementById("editor"), {
    mode: "markdown",
    lineNumbers: false,
    theme: isDarkTheme ? "gruvbox" : "default",
    autofocus: !window.matchMedia("(pointer: coarse)").matches,
    lineWrapping: true,
    inputStyle: "contenteditable", // Keep this for better cursor experience
    spellcheck: spellCheckEnabled,
    placeholder: "Start Writing …",
    styleActiveLine: true,
    cursorScrollMargin: 80,
    extraKeys: {
      F11: (cm) => cm.setOption("fullScreen", !cm.getOption("fullScreen")),
      Esc: (cm) => {
        if (cm.getOption("fullScreen")) cm.setOption("fullScreen", false);
      },
      "Ctrl-B": (cm) => wrapSel(cm, "**", "**"),
      "Ctrl-I": (cm) => wrapSel(cm, "*", "*"),
      "Ctrl-F": "findPersistent",
      "Shift-Ctrl-F": "replace",
      F3: "findNext",
      "Shift-F3": "findPrev",
      Enter: "newlineAndIndentContinueMarkdownList",
    },
  });

  // --- Initialize spellcheck (on by default, persisted via pw:spell) ---
  initializeSpellcheckEngine();
  applySpellcheckAttributes();

  codemirror.on("cursorActivity", (cm) => {
    if (typewriterOn) centerCursor(cm);
    debouncedFocusRefresh();
  });

  initializeApp();
});

function initializeApp() {
  const savedContent = localStorage.getItem("editorContent");
  if (savedContent) {
    codemirror.setValue(savedContent);
  }

  const mermaidExtension = {
    name: "mermaid",
    level: "block",
    start(src) {
      return src.match(/^```mermaid\s*\n/)?.index;
    },
    tokenizer(src) {
      const rule = /^```mermaid\s*\n([\s\S]+?)```/;
      const match = rule.exec(src);
      if (match) {
        return { type: "mermaid", raw: match[0], text: match[1].trim() };
      }
    },
    renderer(token) {
      return `<div class="mermaid">${escapeHtml(token.text)}</div>\n`;
    },
  };

  marked.use({ extensions: [mermaidExtension] });
  marked.setOptions({
    breaks: true,
    gfm: true,
    mangle: false,
    headerIds: false,
    highlight: (code, lang) => {
      if (lang && hljs.getLanguage(lang)) {
        return hljs.highlight(code, { language: lang }).value;
      }
      return hljs.highlightAuto(code).value;
    },
  });

  setupEventListeners();
  loadTasks();
  applyTheme(false);
  applyFontPref(false);
  applyTypewriterUI();
  initializePanels();
  if (typewriterOn) {
    requestAnimationFrame(() => centerCursor(codemirror));
  }
  applyFocusUI();
  updateSoundUI();
  syncMusicButton();
  updateStats();
  updateAssessment();
  refreshSpellcheck();
  updateTimerDisplay();
  updatePomodoroCount();

  if (!window.File || !window.FileReader) openBtn.style.display = "none";
  showStatus("Saved locally");
  isInitializing = false;
  lastPreviewed = null;
  refreshFocus();
  initHistory();
}

function setupEventListeners() {
  codemirror.on("change", () => {
    hasUnsavedChanges = true;
    debouncedWordCount();
    debouncedAssessment();
    debouncedSpellcheck();
    debouncedPreview();
    debouncedFocusRefresh();
    hideSpellPopover();

    clearTimeout(autoSaveTimeout);
    showStatus("Saving...");
    autoSaveTimeout = setTimeout(() => {
      saveToLocalStorage();
      hasUnsavedChanges = false; // data is persisted locally; no unload warning needed
      showStatus("Saved locally");
      maybeSnapshot();
    }, 1000);
  });

  codemirror.on("keypress", () => {
    playKeySound();
  });
  codemirror.on("scroll", hideSpellPopover);
  codemirror
    .getWrapperElement()
    .addEventListener("contextmenu", handleSpellContextMenu);
  document.addEventListener("mousedown", (e) => {
    if (!spellPopover.hidden && !spellPopover.contains(e.target)) {
      hideSpellPopover();
    }
  });
  window.addEventListener("resize", hideSpellPopover);

  document.addEventListener("keydown", (e) => {
    const mod = e.ctrlKey || e.metaKey;
    const key = e.key.toLowerCase();

    if (mod && key === "l") {
      e.preventDefault();
      toggleMode();
    }
    if (mod && key === "m") {
      e.preventDefault();
      toggleAllPanels();
    }
    if (mod && key === "s") {
      e.preventDefault();
      handleSave();
    }
    if (mod && key === "o") {
      e.preventDefault();
      fileInput.click();
    }
    if (mod && key === "k") {
      e.preventDefault();
      toggleSpellcheck();
    }
    // Zen on Alt+Z: leaves Ctrl+X free for Cut and Ctrl+Z free for Undo
    if (e.altKey && !e.ctrlKey && !e.metaKey && key === "z") {
      e.preventDefault();
      toggleZen();
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && key === "t") {
      e.preventDefault();
      toggleTypewriter();
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && key === "f") {
      e.preventDefault();
      toggleFocus();
    }
    if (e.key === "Escape") {
      if (e.target && e.target.closest && e.target.closest(".CodeMirror-dialog"))
        return;
      if (!spellPopover.hidden) {
        e.preventDefault();
        hideSpellPopover();
        return;
      }
      if (!fontMenu.hidden) {
        fontMenu.hidden = true;
        fontToggle.setAttribute("aria-expanded", "false");
        return;
      }
      if (!historyModal.hidden) {
        e.preventDefault();
        closeHistoryModal();
        return;
      }
      if (!helpModal.hidden) {
        e.preventDefault();
        closeHelpModal();
        return;
      }
      if (document.body.classList.contains("zen-mode")) {
        e.preventDefault();
        setZen(false);
      }
    }
    if (e.key === "?" && !mod && !e.altKey) {
      const target = e.target;
      const typing =
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable ||
          (target.closest && target.closest(".CodeMirror")));
      if (!typing) {
        e.preventDefault();
        openHelpModal();
      }
    }
  });

  modeToggle.addEventListener("click", toggleMode);
  themeToggle.addEventListener("click", toggleTheme);
  spellToggle.addEventListener("click", toggleSpellcheck);
  openBtn.addEventListener("click", () => fileInput.click());
  fileInput.addEventListener("change", handleFileOpen);
  saveBtn.addEventListener("click", handleSave);
  zenToggle.addEventListener("click", toggleZen);
  zenExitBtn.addEventListener("click", () => setZen(false));

  historyBtn.addEventListener("click", openHistoryModal);
  historyClose.addEventListener("click", closeHistoryModal);
  historyModal.addEventListener("click", (e) => {
    if (e.target === historyModal) closeHistoryModal();
  });
  backupBtn.addEventListener("click", () => {
    downloadMarkdown("pomodorowriter-backup.md", codemirror.getValue());
  });

  helpBtn.addEventListener("click", openHelpModal);
  helpClose.addEventListener("click", closeHelpModal);
  helpModal.addEventListener("click", (e) => {
    if (e.target === helpModal) closeHelpModal();
  });

  soundToggle.addEventListener("click", toggleKeySound);
  typewriterToggle.addEventListener("click", toggleTypewriter);
  zenTypewriterBtn.addEventListener("click", toggleTypewriter);
  focusToggle.addEventListener("click", toggleFocus);
  zenFocusBtn.addEventListener("click", toggleFocus);

  fontToggle.addEventListener("click", (e) => {
    e.stopPropagation();
    const willOpen = fontMenu.hidden;
    fontMenu.hidden = !willOpen;
    fontToggle.setAttribute("aria-expanded", String(willOpen));
  });
  fontFamilySelect.addEventListener("change", () => {
    fontPref.family = fontFamilySelect.value;
    applyFontPref(true);
  });
  fontSizeSelect.addEventListener("change", () => {
    fontPref.size = fontSizeSelect.value;
    applyFontPref(true);
  });
  document.addEventListener("click", (e) => {
    if (
      !fontMenu.hidden &&
      !(e.target.closest && e.target.closest(".font-menu-wrap"))
    ) {
      fontMenu.hidden = true;
      fontToggle.setAttribute("aria-expanded", "false");
    }
  });

  window.addEventListener("beforeunload", (e) => {
    if (hasUnsavedChanges) {
      e.preventDefault();
      e.returnValue = "";
    }
    if (codemirror) maybeSnapshot(true);
  });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden" && codemirror) maybeSnapshot(true);
  });

  toggleTimerButton.addEventListener("click", toggleTimer);
  resetButton.addEventListener("click", resetTimer);
  decreaseTimeButton.addEventListener("click", () => adjustTime(-5));
  increaseTimeButton.addEventListener("click", () => adjustTime(5));
  audioSelect.addEventListener("change", changeAudio);
  toggleMusicButton.addEventListener("click", toggleMusic);
  backgroundAudio.addEventListener("play", () => {
    toggleMusicButton.classList.add("music-playing");
    syncMusicButton();
  });
  backgroundAudio.addEventListener("pause", () => {
    toggleMusicButton.classList.remove("music-playing");
    syncMusicButton();
  });
  backgroundAudio.addEventListener("ended", () => {
    toggleMusicButton.classList.remove("music-playing");
    syncMusicButton();
  });
  backgroundAudio.addEventListener("error", () => {
    toggleMusicButton.classList.remove("music-playing");
    showStatus("Background music unavailable");
    syncMusicButton();
  });

  addTaskButton.addEventListener("click", () => addTask(taskInput.value));
  taskInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter") addTask(taskInput.value);
  });

  minimizeBtn.addEventListener("click", () => togglePanel("focus"));

  const headerEl = document.querySelector(".header");
  const toggleHeaderBtn = document.getElementById("toggleHeaderBtn");
  toggleHeaderBtn.addEventListener("click", () => {
    const collapsed = headerEl.classList.toggle("controls-collapsed");
    fontMenu.hidden = true;
    fontToggle.setAttribute("aria-expanded", "false");
    toggleHeaderBtn.textContent = collapsed ? "☰" : "❱";
    toggleHeaderBtn.setAttribute(
      "data-tooltip",
      collapsed ? "Show toolbar" : "Hide toolbar",
    );
    toggleHeaderBtn.setAttribute(
      "aria-label",
      collapsed ? "Show toolbar" : "Hide toolbar",
    );
    toggleHeaderBtn.setAttribute("aria-expanded", String(!collapsed));
  });
}

let autoSaveTimeout;

function saveToLocalStorage() {
  const content = codemirror.getValue();
  try {
    localStorage.setItem("editorContent", content);
  } catch {
    showStatus("Local storage full");
  }
}

let statusResetTimer = null;

function showStatus(message) {
  const indicator = document.getElementById("saveIndicator");
  const label = document.getElementById("saveLabel");
  indicator.setAttribute("data-tooltip", message);
  indicator.classList.toggle("saving", message === "Saving...");
  if (label) {
    label.textContent =
      message === "Saving..."
        ? "Saving…"
        : message === "Saved locally"
          ? "Saved"
          : message;
    label.title = message;
  }
  clearTimeout(statusResetTimer);
  if (message !== "Saving..." && message !== "Saved locally") {
    statusResetTimer = setTimeout(() => {
      indicator.setAttribute("data-tooltip", "Saved locally");
      if (label) {
        label.textContent = "Saved";
        label.title = "Saved locally";
      }
    }, 4000);
  }
}

// ---------- Theme ----------
function applyTheme(persist = true) {
  document.body.setAttribute("data-theme", isDarkTheme ? "dark" : "light");
  if (codemirror) {
    codemirror.setOption("theme", isDarkTheme ? "gruvbox" : "default");
  }
  themeToggle.textContent = isDarkTheme ? "Light Mode" : "Dark Mode";
  if (persist) {
    try {
      localStorage.setItem("pw:theme", isDarkTheme ? "dark" : "light");
    } catch {}
  }
  if (isPreview) {
    lastPreviewed = null;
    processPreview();
  }
}

function toggleTheme() {
  isDarkTheme = !isDarkTheme;
  applyTheme(true);
}

// ---------- Editor font ----------
function applyFontPref(persist = true) {
  document.documentElement.style.setProperty(
    "--editor-font",
    FONT_STACKS[fontPref.family] || FONT_STACKS.sans,
  );
  document.documentElement.style.setProperty(
    "--editor-font-size",
    FONT_SIZES[fontPref.size] || FONT_SIZES.md,
  );
  if (fontFamilySelect) fontFamilySelect.value = fontPref.family;
  if (fontSizeSelect) fontSizeSelect.value = fontPref.size;
  if (codemirror) {
    codemirror.refresh();
    scheduleTypewriterCenter();
  }
  if (persist) {
    try {
      localStorage.setItem("pw:fontPref", JSON.stringify(fontPref));
    } catch {}
  }
}

// ---------- Writing tool panels (collapse / restore) ----------
function loadCollapsedPanels() {
  try {
    const saved = JSON.parse(localStorage.getItem("pw:panels") || "{}") || {};
    if (typeof saved.focus === "boolean") return { focus: saved.focus };
    // Migrate the old separate Pomodoro + Readability panel state.
    return { focus: Boolean(saved.pomodoro && saved.assessment) };
  } catch {
    return { focus: false };
  }
}

function persistCollapsedPanels() {
  try {
    localStorage.setItem("pw:panels", JSON.stringify(collapsedPanels));
  } catch {}
}

function applyPanelCollapsed(key, collapsed, persist = true) {
  const def = panelDefs.find((item) => item.key === key);
  if (!def || !def.panel || !def.button || !def.body) return;
  const state = Boolean(collapsed);
  def.panel.classList.toggle("collapsed", state);
  def.body.hidden = state;
  def.button.setAttribute("aria-expanded", String(!state));
  def.button.setAttribute("aria-label", `${state ? "Expand" : "Collapse"} ${def.label}`);
  def.button.title = `${state ? "Expand" : "Collapse"} ${def.label} (Ctrl+M)`;
  collapsedPanels[key] = state;
  if (persist) persistCollapsedPanels();
}

function initializePanels() {
  panelDefs.forEach((def) =>
    applyPanelCollapsed(def.key, Boolean(collapsedPanels[def.key]), false),
  );
}

function togglePanel(key) {
  const def = panelDefs.find((item) => item.key === key);
  if (!def) return;
  const isCollapsed = def.panel.classList.contains("collapsed");
  applyPanelCollapsed(key, !isCollapsed);
}

function toggleAllPanels() {
  const anyExpanded = panelDefs.some(
    (def) => !def.panel.classList.contains("collapsed"),
  );
  panelDefs.forEach((def) => applyPanelCollapsed(def.key, anyExpanded));
}

// ---------- Zen mode ----------
function setZen(active) {
  document.body.classList.toggle("zen-mode", active);
  zenToggle.textContent = active ? "Exit Zen" : "Zen";
  if (active) {
    pauseMusic();
  }
  if (codemirror) {
    if (active) codemirror.refresh();
    codemirror.focus();
    if (typewriterOn) {
      centerCursor(codemirror);
      scheduleTypewriterCenter();
    }
  }
}

function toggleZen() {
  setZen(!document.body.classList.contains("zen-mode"));
}

// ---------- Typewriter scrolling + focus dim ----------
function centerCursor(cm) {
  if (!cm || isPreview) return;
  const scroller = cm.getScrollerElement();
  const wrapper = cm.getWrapperElement();
  if (!scroller || scroller.clientHeight === 0) return;
  // The scroll element extends below the clipped wrapper by CodeMirror's
  // scrollbar-hiding margin, so center against the visible editor viewport.
  const viewportRect = wrapper.getBoundingClientRect();
  if (!viewportRect.height) return;
  const cursor = cm.getCursor();
  const caretRect = cm.cursorCoords(cursor, "window");
  const delta =
    (caretRect.top + caretRect.bottom) / 2 -
    (viewportRect.top + viewportRect.height / 2);
  if (Math.abs(delta) > 0.5) scroller.scrollTop += delta;
}

let typewriterCenterTimer = null;

function scheduleTypewriterCenter(delay = 450) {
  if (!typewriterOn || !codemirror) return;
  clearTimeout(typewriterCenterTimer);
  typewriterCenterTimer = setTimeout(() => {
    if (typewriterOn && !isPreview) centerCursor(codemirror);
  }, delay);
}

function applyTypewriterUI() {
  document.body.classList.toggle("typewriter-on", typewriterOn);
  [typewriterToggle, zenTypewriterBtn].forEach((btn) => {
    if (!btn) return;
    btn.classList.toggle("active", typewriterOn);
    btn.setAttribute("aria-pressed", String(typewriterOn));
  });
  if (codemirror) {
    codemirror.refresh();
    scheduleTypewriterCenter();
  }
}

function toggleTypewriter() {
  typewriterOn = !typewriterOn;
  try {
    localStorage.setItem("pw:typewriter", typewriterOn ? "on" : "off");
  } catch {}
  applyTypewriterUI();
  if (codemirror) {
    if (typewriterOn) {
      requestAnimationFrame(() => centerCursor(codemirror));
    }
    if (!isPreview) codemirror.focus();
  }
  showStatus(
    typewriterOn ? "Typewriter centering on" : "Typewriter centering off",
  );
}

function paragraphRanges(cm) {
  const ranges = [];
  let start = null;
  for (let i = 0; i <= cm.lineCount(); i++) {
    const blank = i === cm.lineCount() || /^\s*$/.test(cm.getLine(i));
    if (!blank && start === null) start = i;
    if (blank && start !== null) {
      if (i - 1 >= start) ranges.push({ from: start, to: i - 1 });
      start = null;
    }
  }
  return ranges;
}

function refreshFocus() {
  if (!codemirror) return;
  dimMarks.forEach((m) => m.clear());
  dimMarks = [];
  if (!focusOn) return;
  const cur = codemirror.getCursor().line;
  paragraphRanges(codemirror).forEach((r) => {
    if (cur < r.from || cur > r.to) {
      dimMarks.push(
        codemirror.markText(
          { line: r.from, ch: 0 },
          { line: r.to, ch: codemirror.getLine(r.to).length },
          { className: "focus-dim" },
        ),
      );
    }
  });
}

function applyFocusUI() {
  [focusToggle, zenFocusBtn].forEach((btn) => {
    if (!btn) return;
    btn.classList.toggle("active", focusOn);
    btn.setAttribute("aria-pressed", String(focusOn));
  });
  refreshFocus();
}

function toggleFocus() {
  focusOn = !focusOn;
  try {
    localStorage.setItem("pw:focus", focusOn ? "on" : "off");
  } catch {}
  applyFocusUI();
}

// ---------- Version history (IndexedDB) ----------
function idb() {
  return new Promise((resolve, reject) => {
    if (!window.indexedDB) return reject(new Error("IndexedDB unavailable"));
    const request = indexedDB.open("pomodorowriter", 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains("snapshots")) {
        db.createObjectStore("snapshots", {
          keyPath: "id",
          autoIncrement: true,
        });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function addSnapshot(text, words) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("snapshots", "readwrite");
    tx.objectStore("snapshots").add({ ts: Date.now(), text, words });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function listSnapshots(limit = 10) {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const request = db
      .transaction("snapshots")
      .objectStore("snapshots")
      .getAll();
    request.onsuccess = () => {
      const sorted = request.result.sort((a, b) => b.ts - a.ts);
      resolve(sorted.slice(0, limit));
    };
    request.onerror = () => reject(request.error);
  });
}

async function pruneSnapshots() {
  const db = await idb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction("snapshots", "readwrite");
    const store = tx.objectStore("snapshots");
    const request = store.getAll();
    request.onsuccess = () => {
      const sorted = request.result.sort((a, b) => b.ts - a.ts);
      sorted.slice(HISTORY_LIMIT).forEach((snap) => store.delete(snap.id));
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

let snapshotInFlight = false;

async function maybeSnapshot(force = false) {
  if (!codemirror || snapshotInFlight) return;
  const text = codemirror.getValue();
  if (!text.trim()) return;
  if (text === lastSnapshotText) return;
  const now = Date.now();
  if (!force && now - lastSnapshotTime < SNAPSHOT_INTERVAL) return;
  const words = countWords(text);
  snapshotInFlight = true;
  try {
    await addSnapshot(text, words);
    await pruneSnapshots();
    lastSnapshotText = text;
    lastSnapshotTime = now;
    if (!historyModal.hidden) renderHistoryList();
  } catch {
    // IndexedDB may be unavailable (private mode, storage disabled)
  } finally {
    snapshotInFlight = false;
  }
}

async function initHistory() {
  try {
    const latest = await listSnapshots(1);
    if (latest[0]) {
      lastSnapshotText = latest[0].text;
      lastSnapshotTime = latest[0].ts;
    }
  } catch {}
  maybeSnapshot(true);
}

async function renderHistoryList() {
  historyList.innerHTML = "";
  let snapshots = [];
  try {
    snapshots = await listSnapshots(HISTORY_LIMIT);
  } catch {
    const li = document.createElement("li");
    li.className = "history-empty";
    li.textContent = "History is unavailable in this browser.";
    historyList.appendChild(li);
    return;
  }
  if (!snapshots.length) {
    const li = document.createElement("li");
    li.className = "history-empty";
    li.textContent = "No snapshots yet. One is saved automatically on load and while you write.";
    historyList.appendChild(li);
    return;
  }
  snapshots.forEach((snap) => {
    const li = document.createElement("li");
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "history-item";
    const when = document.createElement("span");
    when.textContent = new Date(snap.ts).toLocaleString();
    const meta = document.createElement("span");
    meta.className = "history-meta";
    meta.textContent = `${snap.words} words`;
    btn.appendChild(when);
    btn.appendChild(meta);
    btn.addEventListener("click", () => restoreSnapshot(snap));
    li.appendChild(btn);
    historyList.appendChild(li);
  });
}

async function restoreSnapshot(snap) {
  const current = codemirror.getValue();
  if (current.trim() && current !== lastSnapshotText) {
    try {
      await addSnapshot(current, countWords(current));
      await pruneSnapshots();
      lastSnapshotText = current;
      lastSnapshotTime = Date.now();
    } catch {}
  }
  codemirror.setValue(snap.text);
  lastPreviewed = null;
  saveToLocalStorage();
  hasUnsavedChanges = false;
  lastSnapshotText = snap.text;
  lastSnapshotTime = Date.now();
  updateStats();
  updateAssessment();
  if (isPreview) processPreview();
  refreshFocus();
  showStatus("Restored snapshot");
  closeHistoryModal();
}

function openHistoryModal() {
  historyModal.hidden = false;
  renderHistoryList();
  historyClose.focus();
}

function closeHistoryModal() {
  historyModal.hidden = true;
  historyBtn.focus();
}

function openHelpModal() {
  helpModal.hidden = false;
  helpClose.focus();
}

function closeHelpModal() {
  helpModal.hidden = true;
  helpBtn.focus();
}

// ---------- Typewriter sound ----------
let keySoundOn = localStorage.getItem("pw:keySound") === "on";
let keySoundBuf = null;
let keySoundLoading = null;

function updateSoundUI() {
  soundToggle.textContent = keySoundOn ? "Sound On" : "Sound Off";
  soundToggle.classList.toggle("active", keySoundOn);
  soundToggle.setAttribute("aria-pressed", String(keySoundOn));
}

function loadKeySound() {
  if (keySoundBuf) return Promise.resolve(keySoundBuf);
  if (keySoundLoading) return keySoundLoading;
  keySoundLoading = (async () => {
    try {
      const ctx = getAudioContext();
      if (!ctx) return null;
      const res = await fetch("audio/typewriter-key.wav");
      if (!res.ok) return null;
      const buf = await res.arrayBuffer();
      keySoundBuf = await new Promise((resolve, reject) => {
        const maybePromise = ctx.decodeAudioData(buf, resolve, reject);
        if (maybePromise && typeof maybePromise.then === "function") {
          maybePromise.then(resolve, reject);
        }
      });
    } catch {
      keySoundBuf = null;
    }
    keySoundLoading = null;
    return keySoundBuf;
  })();
  return keySoundLoading;
}

async function playKeySound() {
  if (!keySoundOn) return;
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    const buf = await loadKeySound();
    if (!buf) return;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const gain = ctx.createGain();
    gain.gain.value = 0.75;
    src.connect(gain);
    gain.connect(ctx.destination);
    src.start();
  } catch {}
}

function toggleKeySound() {
  keySoundOn = !keySoundOn;
  try {
    localStorage.setItem("pw:keySound", keySoundOn ? "on" : "off");
  } catch {}
  updateSoundUI();
  if (keySoundOn) {
    getAudioContext();
    loadKeySound();
    playKeySound();
  }
}

function countSyllables(word) {
  word = word.toLowerCase().trim();
  if (word.length <= 2) return 1;
  word = word.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "");
  word = word.replace(/^y/, "");
  const matches = word.match(/[aeiouy]{1,2}/g) || [];
  return Math.max(1, matches.length);
}

function plainText(md) {
  return md
    .replace(/```[\s\S]*?```/g, " ") // fenced code
    .replace(/`[^`]*`/g, " ") // inline code
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1") // links/images -> their text
    .replace(/^\s{0,3}(?:[-*+]|\d+[.)])\s+/gm, " ") // list markers
    .replace(/^\s{0,3}(?:[-*_]\s*){3,}$/gm, " ") // horizontal rules
    .replace(/<[^>]+>/g, " ") // inline HTML
    .replace(/[#>*_~|]+/g, " "); // markers, table pipes
}

function countWords(md) {
  return plainText(md)
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
}

function readingEaseBand(score) {
  if (score >= 90) return "Very easy";
  if (score >= 80) return "Easy";
  if (score >= 70) return "Fairly easy";
  if (score >= 60) return "Plain English";
  if (score >= 50) return "Fairly hard";
  if (score >= 30) return "Difficult";
  return "Very difficult";
}

function gradeBand(grade) {
  if (grade <= 5) return "Primary school";
  if (grade <= 8) return "Middle school";
  if (grade <= 12) return "High school";
  if (grade <= 16) return "College";
  return "Graduate";
}

function updateAssessment() {
  const raw = codemirror ? codemirror.getValue().trim() : "";
  const text = plainText(raw).trim();
  if (!text) {
    fkGradeSpan.textContent = "—";
    readingEaseSpan.textContent = "—";
    readingEaseBandElement.textContent = "—";
    gradeBandElement.textContent = "—";
    readingEaseMeter.style.width = "0%";
    return;
  }

  const sentenceArr = text.split(/[\.\!?]+/).filter((s) => s.trim().length > 0);
  const wordsArr = text
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => /[A-Za-z]/.test(w));
  const numSentences = sentenceArr.length || 1;
  const numWords = wordsArr.length || 1;

  let totalSyllables = 0;
  wordsArr.forEach((w) => {
    const letters = w.replace(/[^A-Za-z]/g, "");
    if (letters) totalSyllables += countSyllables(letters);
  });

  const avgSentenceLength = numWords / numSentences;
  const avgSyllablesPerWord = totalSyllables / numWords;
  const ease = Math.max(
    0,
    Math.min(
      100,
      206.835 - 1.015 * avgSentenceLength - 84.6 * avgSyllablesPerWord,
    ),
  );
  const fk = Math.max(
    0,
    0.39 * avgSentenceLength + 11.8 * avgSyllablesPerWord - 15.59,
  );

  readingEaseSpan.textContent = ease.toFixed(1);
  fkGradeSpan.textContent = fk.toFixed(1);
  readingEaseBandElement.textContent = readingEaseBand(ease);
  gradeBandElement.textContent = gradeBand(fk);
  readingEaseMeter.style.width = `${ease}%`;
}

function toggleMode() {
  isPreview = !isPreview;
  hideSpellPopover();
  if (isPreview) {
    codemirror.getWrapperElement().style.display = "none";
    preview.style.display = "block";
    lastPreviewed = null;
    processPreview();
    modeToggle.textContent = "Edit";
  } else {
    preview.querySelectorAll(".copy-btn").forEach((btn) => btn.remove());
    preview.querySelectorAll(".export-btn").forEach((btn) => btn.remove());
    preview.style.display = "none";
    codemirror.getWrapperElement().style.display = "block";
    codemirror.refresh();
    modeToggle.textContent = "Preview";
    if (typewriterOn) requestAnimationFrame(() => centerCursor(codemirror));
  }
  modeToggle.classList.toggle("active", isPreview);
  modeToggle.setAttribute("aria-pressed", String(isPreview));
  updateAssessment();
  updateStats();
}

// ============================================================
//  MERMAID DIAGRAMS - rendered with Pele (pele.run) to themed SVG
// ============================================================
const PELE_FONT_FAMILY = "Roboto, Arial, Helvetica, sans-serif";
const PELE_FONT_FAMILY_MONO = "IBM Plex Mono, monospace";
const PELE_FONT_SIZE = 16;
const PELE_NODE_CORNER_RADIUS = 6;
const PELE_DIAGRAM_PADDING = 16;
const PELE_SVG_NS = "http://www.w3.org/2000/svg";
const PELE_VAR_PATTERN = /var\(\s*(--[A-Za-z0-9_-]+)\s*(?:,\s*([^()]*))?\)/g;

const PELE_THEMES = {
  light: {
    bg: "#ffffff",
    fg: "#1f1f1f",
    muted: "#6e6e6e",
    line: "#1f1f1f",
    surface: "#f3f3f3",
    surfaceAlt: "#e6e6e6",
    border: "#8a8a8a",
    accent: "#5b7bd5",
    critical: "#e45756",
    series: [
      "#4c78a8",
      "#f58518",
      "#54a24b",
      "#e45756",
      "#72b7b2",
      "#eeca3b",
      "#b279a2",
      "#9d755d",
    ],
  },
  dark: {
    bg: "#1d1e20",
    fg: "#e6e6e6",
    muted: "#a3aab8",
    line: "#c3cbd8",
    surface: "#2a2b2e",
    surfaceAlt: "#222326",
    border: "#565a63",
    accent: "#ffd700",
    critical: "#ff6b6b",
    series: [
      "#6ba3d6",
      "#f0a05a",
      "#7cc47f",
      "#f07167",
      "#6fc2bd",
      "#f2d06b",
      "#c79ac0",
      "#b99a82",
    ],
  },
};

function getPeleTheme() {
  return isDarkTheme ? PELE_THEMES.dark : PELE_THEMES.light;
}

function peleThemeVariables(theme) {
  const vars = {
    "--pele-bg": theme.bg,
    "--pele-fg": theme.fg,
    "--pele-muted": theme.muted,
    "--pele-line": theme.line,
    "--pele-surface": theme.surface,
    "--pele-surface-alt": theme.surfaceAlt,
    "--pele-border": theme.border,
    "--pele-accent": theme.accent,
    "--pele-critical": theme.critical,
    "--pele-error": theme.critical,
    "--pele-radius": `${PELE_NODE_CORNER_RADIUS}px`,
    "--pele-font": PELE_FONT_FAMILY,
    "--pele-font-mono": PELE_FONT_FAMILY_MONO,
    "--pele-fg-on-light": "#1f1f1f",
    "--pele-fg-on-dark": "#ffffff",
    "--pele-title-weight": "bold",
    "--pele-heading-weight": "bold",
    "--pele-bold-weight": "bold",
  };
  theme.series.forEach((color, index) => {
    vars[`--pele-series-${index + 1}`] = color;
  });
  return vars;
}

function peleResolveValue(value, vars) {
  let result = value;
  for (let pass = 0; pass < 12 && result.includes("var("); pass += 1) {
    const nextPass = result.replace(
      PELE_VAR_PATTERN,
      (match, name, fallback) => {
        if (Object.prototype.hasOwnProperty.call(vars, name)) {
          return vars[name];
        }
        return fallback !== undefined ? fallback.trim() : match;
      },
    );
    if (nextPass === result) break;
    result = nextPass;
  }
  return result;
}

function peleParseStyle(style) {
  const declarations = [];
  style.split(";").forEach((part) => {
    const colon = part.indexOf(":");
    if (colon === -1) return;
    const property = part.slice(0, colon).trim();
    const value = part.slice(colon + 1).trim();
    if (property && value) declarations.push([property, value]);
  });
  return declarations;
}

function peleReadViewBox(svg) {
  const viewBox = svg.getAttribute("viewBox");
  if (!viewBox) return null;
  const parts = viewBox.trim().split(/[\s,]+/).map(Number);
  if (parts.length !== 4 || parts.some((part) => !Number.isFinite(part))) {
    return null;
  }
  const [, , width, height] = parts;
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

// Turn Pele's SVG into a standalone, theme-baked document that survives
// HTML serialization and can be exported as-is.
function preparePeleSvg(svgString, theme) {
  const doc = new DOMParser().parseFromString(svgString, "image/svg+xml");
  const svg = doc.documentElement;
  if (
    !svg ||
    svg.localName !== "svg" ||
    doc.getElementsByTagName("parsererror").length
  ) {
    throw new Error("The renderer returned invalid SVG.");
  }

  const vars = peleThemeVariables(theme);

  const rootDeclarations = peleParseStyle(svg.getAttribute("style") || "");
  rootDeclarations.forEach(([property, value]) => {
    if (property.startsWith("--")) vars[property] = value;
  });
  const rootKept = [];
  rootDeclarations.forEach(([property, value]) => {
    if (!property.startsWith("--")) {
      rootKept.push(`${property}:${peleResolveValue(value, vars)}`);
    }
  });
  if (rootKept.length) {
    svg.setAttribute("style", rootKept.join(";"));
  } else {
    svg.removeAttribute("style");
  }
  svg.setAttribute("font-family", PELE_FONT_FAMILY);
  svg.setAttribute("font-size", String(PELE_FONT_SIZE));

  const elements = [svg, ...svg.querySelectorAll("*")];
  elements.forEach((element) => {
    Array.from(element.attributes).forEach((attribute) => {
      const name = attribute.name;
      if (name.startsWith("data-")) {
        element.removeAttribute(name);
      } else if (name !== "style" && attribute.value.includes("var(")) {
        element.setAttribute(
          name,
          peleResolveValue(attribute.value, vars),
        );
      }
    });

    if (element === svg) return;
    const style = element.getAttribute("style");
    if (style === null) return;

    const kept = [];
    peleParseStyle(style).forEach(([property, value]) => {
      const resolved = peleResolveValue(value, vars);
      if (property === "rx" || property === "ry") {
        const radius = Number.parseFloat(resolved);
        if (Number.isFinite(radius) && radius >= 0) {
          element.setAttribute("rx", String(radius));
          element.setAttribute("ry", String(radius));
        }
      } else {
        kept.push(`${property}:${resolved}`);
      }
    });
    if (kept.length) {
      element.setAttribute("style", kept.join(";"));
    } else {
      element.removeAttribute("style");
    }
  });

  const background = doc.createElementNS(PELE_SVG_NS, "rect");
  background.setAttribute("width", "100%");
  background.setAttribute("height", "100%");
  background.setAttribute("fill", theme.bg);
  svg.insertBefore(background, svg.firstChild);

  const viewBox = peleReadViewBox(svg);
  if (!viewBox) {
    throw new Error("The rendered diagram has no valid viewBox.");
  }
  const width = Math.max(1, Math.ceil(viewBox.width));
  const height = Math.max(1, Math.ceil(viewBox.height));
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  svg.setAttribute("preserveAspectRatio", "xMidYMid meet");

  return { svg, width, height, background: theme.bg };
}

function waitForPeleFonts() {
  if (!document.fonts || !document.fonts.load) return Promise.resolve();
  const timeout = new Promise((resolve) => setTimeout(resolve, 1200));
  const loaded = document.fonts
    .load(`${PELE_FONT_SIZE}px Roboto`)
    .then(() => document.fonts.ready)
    .catch(() => undefined);
  return Promise.race([loaded, timeout]);
}

function showPeleRenderError(wrapper, error) {
  const message = error && error.message ? error.message : String(error);
  wrapper.classList.add("mermaid-error");
  wrapper.replaceChildren();
  const box = document.createElement("pre");
  box.className = "mermaid-error-message";
  box.textContent = `Unable to render diagram:\n${message}`;
  wrapper.appendChild(box);
}

async function renderMermaidDiagrams() {
  const version = ++mermaidRenderVersion;
  const wrappers = Array.from(preview.querySelectorAll(".mermaid"));
  if (!wrappers.length) return;

  await waitForPeleFonts();
  if (version !== mermaidRenderVersion) return;

  const theme = getPeleTheme();
  wrappers.forEach((wrapper, index) => {
    if (!wrapper.isConnected) return;
    const source = wrapper.textContent.trim();
    if (!source) {
      wrapper.remove();
      return;
    }

    wrapper.classList.remove("mermaid-error");
    if (!window.pele || typeof window.pele.render !== "function") {
      showPeleRenderError(
        wrapper,
        new Error(
          "The Pele renderer failed to load. Check your connection and reload the page.",
        ),
      );
      return;
    }

    try {
      const result = window.pele.render(source, {
        responsive: false,
        autoDirection: false,
        idPrefix: `pw-diagram-${version}-${index}`,
        fontFamily: PELE_FONT_FAMILY,
        fontFamilyMono: PELE_FONT_FAMILY_MONO,
        fontSize: PELE_FONT_SIZE,
        padding: PELE_DIAGRAM_PADDING,
        config: {
          flowchart: {
            curve: "stepAfter",
          },
        },
      });
      const prepared = preparePeleSvg(result.svg, theme);
      if (version !== mermaidRenderVersion || !wrapper.isConnected) return;
      const svg = document.importNode(prepared.svg, true);
      wrapper.classList.add("mermaid-rendered");
      wrapper.dataset.diagramType = result.type || "diagram";
      wrapper.replaceChildren(svg);
    } catch (error) {
      console.error("Mermaid (Pele) render error:", error);
      showPeleRenderError(wrapper, error);
    }
  });

  if (version !== mermaidRenderVersion) return;
  attachExportButtons();
}

function processPreview() {
  if (!isPreview) return;

  const source = codemirror.getValue();
  if (source === lastPreviewed) return;
  lastPreviewed = source;

  const rawHtml = marked.parse(source);
  preview.innerHTML = window.DOMPurify
    ? DOMPurify.sanitize(rawHtml)
    : rawHtml;

  preview.querySelectorAll("pre").forEach((preBlock) => {
    if (!preBlock.querySelector(".copy-btn")) {
      const button = document.createElement("button");
      button.className = "copy-btn";
      button.innerText = "Copy";
      button.setAttribute("title", "Copy code to clipboard");
      preBlock.insertBefore(button, preBlock.firstChild);
      button.addEventListener("click", () => {
        const codeNode = preBlock.querySelector("code");
        if (!codeNode) return;
        const textToCopy = codeNode.innerText;
        navigator.clipboard.writeText(textToCopy).then(
          () => {
            button.innerText = "Copied!";
            setTimeout(() => (button.innerText = "Copy"), 1000);
          },
          () => {
            button.innerText = "Error";
            setTimeout(() => (button.innerText = "Copy"), 1000);
          },
        );
      });
    }
  });

  setTimeout(() => {
    if (
      typeof renderMathInElement !== "undefined" &&
      window.renderMathInElement
    ) {
      renderMathInElement(preview, {
        delimiters: [
          { left: "$$", right: "$$", display: true },
          { left: "$", right: "$", display: false },
          { left: "\\(", right: "\\)", display: false },
          { left: "\\[", right: "\\]", display: true },
        ],
        ignoredTags: ["script", "noscript", "style", "textarea", "pre", "code"],
        ignoredClasses: ["cm-code", "mermaid"],
        throwOnError: false,
        strict: false,
      });
    }
  }, 10);

  renderMermaidDiagrams();
}

function attachExportButtons() {
  const mermaidWrappers = preview.querySelectorAll(".mermaid");
  mermaidWrappers.forEach((wrapper, index) => {
    if (wrapper.classList.contains("mermaid-error")) return;
    if (!wrapper.querySelector("svg")) return;
    const next = wrapper.nextElementSibling;
    if (next && next.classList.contains("mermaid-export-actions")) return;

    const btnContainer = document.createElement("div");
    btnContainer.className = "mermaid-export-actions";
    btnContainer.style.textAlign = "center";
    btnContainer.style.margin = "0.5rem auto";

    const svgBtn = document.createElement("button");
    svgBtn.textContent = "Export SVG";
    svgBtn.className = "export-btn";
    svgBtn.style.cssText = baseButtonStyle();
    svgBtn.addEventListener("click", () => exportMermaidAsSVG(wrapper));

    const pngBtn = document.createElement("button");
    pngBtn.textContent = "Export PNG";
    pngBtn.className = "export-btn";
    pngBtn.style.cssText = baseButtonStyle();
    pngBtn.addEventListener("click", () => exportMermaidAsPNG(wrapper, index));

    btnContainer.appendChild(svgBtn);
    btnContainer.appendChild(pngBtn);
    wrapper.parentNode.insertBefore(btnContainer, wrapper.nextSibling);
  });
}

function baseButtonStyle() {
  return `
    display: inline-block;
    margin: 0.3rem 0.6rem;
    padding: 0.4rem 1rem;
    border: 1px solid var(--border-color);
    border-radius: 12px;
    background: transparent;
    color: var(--accent-color);
    cursor: pointer;
    font-size: 1.2rem;
  `;
}

function exportMermaidAsSVG(wrapper) {
  const svg = wrapper.querySelector("svg");
  if (!svg) {
    alert("No SVG found to export.");
    return;
  }
  const serializer = new XMLSerializer();
  const svgString = serializer.serializeToString(svg);
  const blob = new Blob([svgString], { type: "image/svg+xml" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `diagram-${Date.now()}.svg`;
  document.body.appendChild(a);
  a.click();
  setTimeout(() => {
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, 100);
}

async function exportMermaidAsPNG(wrapper, index) {
  const svg = wrapper.querySelector("svg");
  if (!svg) return alert("No SVG found to export.");

  const factor = prompt("Enter export resolution (1–6 recommended)", "3");
  const scale = Math.max(1, Math.min(6, parseInt(factor))) || 3;

  const background =
    svg.querySelector("rect")?.getAttribute("fill") || "#ffffff";
  const cloned = wrapper.cloneNode(true);
  cloned.style.margin = "0 auto";
  cloned.style.backgroundColor = background;
  document.body.appendChild(cloned);

  const canvas = await html2canvas(cloned, {
    scale: scale,
    backgroundColor: background,
    useCORS: true,
  });

  const link = document.createElement("a");
  link.download = `diagram-${index + 1}@${scale}x.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
  document.body.removeChild(cloned);
}

// ============================================================
//  SPELLCHECK – local Hunspell dictionary (Typo.js) + CodeMirror marks
// ============================================================
const SPELL_ADDED_KEY = "pw:spellAdded";
const SPELL_TOKEN_RE = /[\p{L}]+(?:['’][\p{L}]+)*/gu;

function loadSpellAddedWords() {
  try {
    const saved = JSON.parse(localStorage.getItem(SPELL_ADDED_KEY) || "[]");
    return new Set(
      Array.isArray(saved)
        ? saved.filter((word) => typeof word === "string" && word)
        : [],
    );
  } catch {
    return new Set();
  }
}

function persistSpellAddedWords() {
  try {
    localStorage.setItem(SPELL_ADDED_KEY, JSON.stringify([...spellAddedWords]));
  } catch {}
}

function normalizeSpellWord(word) {
  return String(word).replace(/[’‘]/g, "'");
}

function initializeSpellcheckEngine() {
  if (spellDictionary) return true;
  if (typeof Typo === "undefined" || !window.PW_SPELL_DATA) return false;
  try {
    spellDictionary = new Typo(
      "en_US",
      window.PW_SPELL_DATA.aff,
      window.PW_SPELL_DATA.dic,
    );
    return true;
  } catch (err) {
    console.warn("Spellcheck dictionary failed to load:", err);
    spellDictionary = null;
    return false;
  }
}

function updateSpellUI() {
  if (!spellToggle) return;
  spellToggle.textContent = spellCheckEnabled ? "Spell On" : "Spell Off";
  spellToggle.classList.toggle("active", spellCheckEnabled);
  spellToggle.setAttribute("aria-pressed", String(spellCheckEnabled));
  spellToggle.setAttribute(
    "data-tooltip",
    spellCheckEnabled ? "Spellcheck: On (Ctrl+K)" : "Spellcheck: Off (Ctrl+K)",
  );
}

function applySpellcheckAttributes() {
  if (!codemirror) return;
  const editorElement = codemirror.getInputField();
  const wrapper = codemirror.getWrapperElement();

  // CodeMirror stores the option and applies it to the editable element.
  codemirror.setOption("spellcheck", spellCheckEnabled);

  // Also cover any child contenteditable elements and textareas.
  editorElement.setAttribute("spellcheck", String(spellCheckEnabled));
  wrapper.querySelectorAll('[contenteditable="true"], textarea').forEach((el) => {
    el.setAttribute("spellcheck", String(spellCheckEnabled));
  });
  updateSpellUI();
}

function isKnownSpellWord(word) {
  const normalized = normalizeSpellWord(word);
  const lower = normalized.toLowerCase();
  if (spellIgnored.has(lower) || spellAddedWords.has(lower)) return true;
  if (!spellDictionary) return true;
  try {
    return spellDictionary.check(normalized);
  } catch {
    return true;
  }
}

// Blank out markdown/code/URL regions while preserving character positions,
// so only prose words are checked.
function getSpellcheckableLine(lineText) {
  const chars = lineText.split("");
  const blank = (start, end) => {
    for (let i = Math.max(0, start); i < Math.min(chars.length, end); i++) {
      chars[i] = " ";
    }
  };

  for (const match of lineText.matchAll(/`+[^`]*`+/g)) {
    blank(match.index, match.index + match[0].length);
  }
  for (const match of lineText.matchAll(/<[^>]+>/g)) {
    blank(match.index, match.index + match[0].length);
  }
  for (const match of lineText.matchAll(/(?:https?:\/\/|www\.)[^\s<>()]+/gi)) {
    blank(match.index, match.index + match[0].length);
  }
  for (const match of lineText.matchAll(/[\w.+-]+@[\w.-]+\.\w+/g)) {
    blank(match.index, match.index + match[0].length);
  }
  for (const match of lineText.matchAll(/&(?:[a-z]+|#\d+|#x[0-9a-f]+);/gi)) {
    blank(match.index, match.index + match[0].length);
  }
  for (const match of lineText.matchAll(/!?\[[^\]]*\]\([^)]*\)/g)) {
    const targetStart = match[0].lastIndexOf("](");
    if (targetStart !== -1) {
      blank(match.index + targetStart + 1, match.index + match[0].length);
    }
  }
  if (/^\s{0,3}\[[^\]]+\]:/.test(lineText)) {
    blank(0, lineText.length);
  }
  return chars.join("");
}

function clearSpellMarks() {
  spellMarks.forEach((mark) => {
    try {
      mark.clear();
    } catch {}
  });
  spellMarks = [];
  spellMisspelled.clear();
}

function refreshSpellcheck() {
  if (!codemirror) return;
  hideSpellPopover();
  clearSpellMarks();
  if (!spellCheckEnabled) return;
  if (!spellDictionary && !initializeSpellcheckEngine()) return;

  let fence = null;
  let inFrontMatter = false;

  for (let lineNo = 0; lineNo < codemirror.lineCount(); lineNo++) {
    const lineText = codemirror.getLine(lineNo);

    if (lineNo === 0 && /^---\s*$/.test(lineText)) {
      inFrontMatter = true;
      continue;
    }
    if (inFrontMatter) {
      if (/^(?:---|\.\.\.)\s*$/.test(lineText)) inFrontMatter = false;
      continue;
    }

    const fenceMatch = /^\s{0,3}(`{3,}|~{3,})(.*)$/.exec(lineText);
    if (fenceMatch) {
      const char = fenceMatch[1][0];
      const length = fenceMatch[1].length;
      if (!fence) {
        fence = { char, length };
        continue;
      }
      if (
        char === fence.char &&
        length >= fence.length &&
        fenceMatch[2].trim() === ""
      ) {
        fence = null;
        continue;
      }
    }
    if (fence) continue;
    if (!lineText.trim()) continue;

    const checkable = getSpellcheckableLine(lineText);
    for (const match of checkable.matchAll(SPELL_TOKEN_RE)) {
      const word = match[0];
      const start = match.index;
      const end = start + word.length;
      if (word.length < 2) continue;

      // Leave camelCase identifiers and digit/underscore/handle-like tokens alone.
      if (/[a-z][A-Z]/.test(word)) continue;
      const before = lineText[start - 1] || "";
      const after = lineText[end] || "";
      if (/[0-9_@\\/]/.test(before) || /[0-9_@\\/]/.test(after)) continue;

      if (isKnownSpellWord(word)) continue;

      const from = { line: lineNo, ch: start };
      const to = { line: lineNo, ch: end };
      const mark = codemirror.markText(from, to, {
        className: "cm-spell-error",
      });
      spellMarks.push(mark);
      spellMisspelled.set(`${lineNo}:${start}:${end}`, {
        line: lineNo,
        from: start,
        to: end,
        word,
      });
    }
  }
}

function getSpellRangeAt(lineText, ch) {
  for (const match of lineText.matchAll(SPELL_TOKEN_RE)) {
    const start = match.index;
    const end = start + match[0].length;
    if (ch >= start && ch <= end) {
      return { start, end, word: match[0] };
    }
  }
  return null;
}

function spellEditDistance(a, b) {
  const rows = a.length + 1;
  const cols = b.length + 1;
  const dist = Array.from({ length: rows }, () => new Array(cols).fill(0));
  for (let i = 0; i < rows; i++) dist[i][0] = i;
  for (let j = 0; j < cols; j++) dist[0][j] = j;
  for (let i = 1; i < rows; i++) {
    for (let j = 1; j < cols; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      dist[i][j] = Math.min(
        dist[i - 1][j] + 1,
        dist[i][j - 1] + 1,
        dist[i - 1][j - 1] + cost,
      );
      if (
        i > 1 &&
        j > 1 &&
        a[i - 1] === b[j - 2] &&
        a[i - 2] === b[j - 1]
      ) {
        dist[i][j] = Math.min(dist[i][j], dist[i - 2][j - 2] + 1);
      }
    }
  }
  return dist[a.length][b.length];
}

function spellCharFrequencyDelta(a, b) {
  const counts = new Map();
  for (const ch of a) counts.set(ch, (counts.get(ch) || 0) + 1);
  for (const ch of b) counts.set(ch, (counts.get(ch) || 0) - 1);
  let delta = 0;
  counts.forEach((value) => {
    delta += Math.abs(value);
  });
  return delta;
}

function getSpellSuggestions(word) {
  if (!spellDictionary) return [];
  const normalized = normalizeSpellWord(word);
  let raw = [];
  try {
    raw = spellDictionary.suggest(normalized, 12) || [];
  } catch {
    return [];
  }
  const isCapitalized = /^[A-Z][^A-Z]/.test(normalized);
  const isAllCaps = normalized.length > 1 && normalized === normalized.toUpperCase();
  const originalLower = normalized.toLowerCase();

  // Adjacent-letter transpositions are the most common typing slip and
  // Hunspell suggestion lists do not always surface them first.
  const transpositions = [];
  for (let i = 0; i < normalized.length - 1; i++) {
    if (normalized[i] === normalized[i + 1]) continue;
    const swapped =
      normalized.slice(0, i) +
      normalized[i + 1] +
      normalized[i] +
      normalized.slice(i + 2);
    try {
      if (spellDictionary.check(swapped)) transpositions.push(swapped);
    } catch {}
  }

  const seen = new Set([originalLower]);
  const candidates = [];
  for (const item of [...transpositions, ...raw]) {
    let suggestion = String(item || "").trim();
    if (!suggestion) continue;
    if (isAllCaps) {
      suggestion = suggestion.toUpperCase();
    } else if (isCapitalized) {
      suggestion = suggestion[0].toUpperCase() + suggestion.slice(1);
    }
    const key = suggestion.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const firstLetterPenalty =
      key[0] === originalLower[0] || isCapitalized || isAllCaps ? 0 : 8;
    const casePenalty =
      !isCapitalized && !isAllCaps && /^[A-Z]/.test(suggestion) ? 4 : 0;
    const score =
      spellEditDistance(originalLower, key) * 10 +
      firstLetterPenalty +
      casePenalty +
      spellCharFrequencyDelta(originalLower, key) * 0.5;
    candidates.push({ suggestion, score, order: candidates.length });
  }
  candidates.sort((a, b) => a.score - b.score || a.order - b.order);
  return candidates.slice(0, 6).map((item) => item.suggestion);
}

function hideSpellPopover() {
  if (!spellPopover) return;
  spellPopover.hidden = true;
  spellPopover.innerHTML = "";
  spellPopoverTarget = null;
}

function replaceMisspelledWord(suggestion) {
  const target = spellPopoverTarget;
  hideSpellPopover();
  if (!target || !codemirror) return;
  codemirror.replaceRange(
    suggestion,
    { line: target.line, ch: target.from },
    { line: target.line, ch: target.to },
    "spellcheck",
  );
  codemirror.setCursor({
    line: target.line,
    ch: target.from + suggestion.length,
  });
  codemirror.focus();
  refreshSpellcheck();
}

function ignoreSpellWord() {
  const target = spellPopoverTarget;
  if (!target) return;
  spellIgnored.add(normalizeSpellWord(target.word).toLowerCase());
  hideSpellPopover();
  refreshSpellcheck();
  if (codemirror && !isPreview) codemirror.focus();
}

function addSpellWord() {
  const target = spellPopoverTarget;
  if (!target) return;
  spellAddedWords.add(normalizeSpellWord(target.word).toLowerCase());
  persistSpellAddedWords();
  hideSpellPopover();
  refreshSpellcheck();
  if (codemirror && !isPreview) codemirror.focus();
}

function positionSpellPopover(x, y) {
  const margin = 8;
  spellPopover.style.left = "0px";
  spellPopover.style.top = "0px";
  const rect = spellPopover.getBoundingClientRect();
  const left = Math.min(
    Math.max(margin, x),
    Math.max(margin, window.innerWidth - rect.width - margin),
  );
  let top = y + 12;
  if (top + rect.height > window.innerHeight - margin) {
    top = Math.max(margin, y - rect.height - 12);
  }
  spellPopover.style.left = `${Math.round(left)}px`;
  spellPopover.style.top = `${Math.round(top)}px`;
}

function openSpellPopover(info, x, y) {
  if (!spellPopover) return;
  spellPopoverTarget = info;
  spellPopover.innerHTML = "";
  spellPopover.setAttribute(
    "aria-label",
    `Spelling suggestions for ${info.word}`,
  );

  const title = document.createElement("div");
  title.className = "spell-popover-title";
  title.textContent = `Spelling · ${info.word}`;
  spellPopover.appendChild(title);

  const suggestions = getSpellSuggestions(info.word);
  if (suggestions.length) {
    suggestions.forEach((suggestion) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "spell-suggestion";
      btn.textContent = suggestion;
      btn.addEventListener("click", () => replaceMisspelledWord(suggestion));
      spellPopover.appendChild(btn);
    });
  } else {
    const empty = document.createElement("div");
    empty.className = "spell-empty";
    empty.textContent = "No suggestions";
    spellPopover.appendChild(empty);
  }

  const separator = document.createElement("div");
  separator.className = "spell-popover-sep";
  spellPopover.appendChild(separator);

  const ignoreBtn = document.createElement("button");
  ignoreBtn.type = "button";
  ignoreBtn.className = "spell-action";
  ignoreBtn.textContent = "Ignore";
  ignoreBtn.addEventListener("click", ignoreSpellWord);
  spellPopover.appendChild(ignoreBtn);

  const addBtn = document.createElement("button");
  addBtn.type = "button";
  addBtn.className = "spell-action";
  addBtn.textContent = "Add to dictionary";
  addBtn.addEventListener("click", addSpellWord);
  spellPopover.appendChild(addBtn);

  spellPopover.hidden = false;
  positionSpellPopover(x, y);
}

function handleSpellContextMenu(e) {
  if (!spellCheckEnabled || !spellDictionary || !codemirror || e.shiftKey) {
    return;
  }
  const pos = codemirror.coordsChar(
    { left: e.clientX, top: e.clientY },
    "window",
  );
  const lineText = codemirror.getLine(pos.line);
  if (lineText == null) return;
  const range = getSpellRangeAt(lineText, pos.ch);
  if (!range) return;
  const info = spellMisspelled.get(`${pos.line}:${range.start}:${range.end}`);
  if (!info) return;
  e.preventDefault();
  openSpellPopover(info, e.clientX, e.clientY);
}

function toggleSpellcheck() {
  spellCheckEnabled = !spellCheckEnabled;
  try {
    localStorage.setItem("pw:spell", spellCheckEnabled ? "on" : "off");
  } catch {}

  hideSpellPopover();
  applySpellcheckAttributes();
  refreshSpellcheck();

  // Force the browser to re-evaluate native spelling. Preserve the wrapper's
  // current display so toggling in preview mode does not reveal the editor.
  const wrapper = codemirror.getWrapperElement();
  const prevDisplay = wrapper.style.display;
  wrapper.style.display = "none";
  void wrapper.offsetHeight;
  wrapper.style.display = prevDisplay;

  setTimeout(() => {
    if (!codemirror) return;
    codemirror.refresh();
    if (!isPreview) codemirror.focus();
  }, 10);
}
// ============================================================

function handleFileOpen(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = (evt) => {
    maybeSnapshot(true);
    codemirror.setValue(evt.target.result);
    lastPreviewed = null;
    updateStats();
    updateAssessment();
    if (isPreview) processPreview();
    saveToLocalStorage();
    hasUnsavedChanges = false;
    refreshFocus();
    showStatus("Saved locally");
  };
  reader.onerror = () => {
    alert("Failed to read the file. Please try again.");
  };
  reader.readAsText(file);
  fileInput.value = "";
}

function downloadMarkdown(filename, text) {
  const blob = new Blob([text], { type: "text/markdown;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement("a"), {
    href: url,
    download: filename,
  });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function flashSaveSuccess() {
  saveBtn.classList.add("save-success");
  setTimeout(() => saveBtn.classList.remove("save-success"), 1000);
  const container = document.querySelector(".writing-container");
  container.classList.add("glow-confirm");
  setTimeout(() => container.classList.remove("glow-confirm"), 1200);
}

async function handleSave() {
  const text = codemirror.getValue();
  saveToLocalStorage();
  clearTimeout(autoSaveTimeout);
  if (window.showSaveFilePicker) {
    try {
      const handle = await window.showSaveFilePicker({
        suggestedName: "document.md",
        types: [
          {
            description: "Markdown Files",
            accept: { "text/markdown": [".md"] },
          },
        ],
      });
      const writable = await handle.createWritable();
      await writable.write(text);
      await writable.close();
      hasUnsavedChanges = false;
      showStatus("Saved locally");
      flashSaveSuccess();
      return;
    } catch (err) {
      if (err.name === "AbortError") return;
      console.warn("File picker save failed, falling back to download:", err);
    }
  }
  downloadMarkdown("pomodorowriter-document.md", text);
  hasUnsavedChanges = false;
  showStatus("Saved locally");
  flashSaveSuccess();
}

let audioCtx = null;

function getAudioContext() {
  try {
    if (!audioCtx) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      audioCtx = new AudioCtx();
    }
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  } catch {
    return null;
  }
}

function unlockAudio() {
  getAudioContext();
}
document.addEventListener("click", unlockAudio, { once: true });
document.addEventListener("touchstart", unlockAudio, { once: true });

function fmt(s) {
  return (
    String(Math.floor(s / 60)).padStart(2, "0") +
    ":" +
    String(s % 60).padStart(2, "0")
  );
}

function chime() {
  try {
    const ctx = getAudioContext();
    if (!ctx) return;
    [660, 880].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.frequency.value = f;
      o.connect(g);
      g.connect(ctx.destination);
      const t = ctx.currentTime + i * 0.25;
      g.gain.setValueAtTime(0.001, t);
      g.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.001, t + 0.2);
      o.start(t);
      o.stop(t + 0.25);
    });
  } catch {}
}

function phaseLabel(short = false) {
  if (phase === "work") return "Focus";
  if (phase === "short") return short ? "Short" : "Short break";
  return short ? "Long" : "Long break";
}

function updateTimerButtonUI() {
  const running = isTimerRunning;
  const label = running ? "Pause timer" : "Start timer";
  toggleTimerButton.setAttribute("aria-pressed", String(running));
  toggleTimerButton.setAttribute("aria-label", label);
  toggleTimerButton.title = label;
  if (timerActionLabel) timerActionLabel.textContent = running ? "Pause" : "Start";
}

function updateTimerDisplay() {
  const m = Math.floor(remaining / 60);
  const s = remaining % 60;
  minutesElement.textContent = String(m).padStart(2, "0");
  secondsElement.textContent = String(s).padStart(2, "0");
  timerPhaseElement.textContent = phaseLabel(true);
  timerPhaseElement.title = phaseLabel(false);
  timerPhaseElement.classList.toggle("break", phase !== "work");
  if (timerSummaryElement) timerSummaryElement.textContent = fmt(remaining);
  if (focusPane) {
    focusPane.dataset.phase = phase;
    focusPane.classList.toggle("timer-running", isTimerRunning);
  }
  updateTimerButtonUI();
  document.title = isTimerRunning
    ? `${fmt(remaining)} — Pomodoro Writer`
    : "Pomodoro Writer";
}

function updatePomodoroCount() {
  pomodoroCountElement.textContent = `Pomodoros: ${pomodoroCount}`;
}

function tick() {
  if (deadline === null) return;
  remaining = Math.max(0, Math.round((deadline - Date.now()) / 1000));
  if (remaining !== lastTickRemaining) {
    lastTickRemaining = remaining;
    updateTimerDisplay();
    if (isTimerRunning) updateStats();
  }
  if (remaining === 0) completePhase();
}

function startTimer() {
  if (isTimerRunning) return;
  getAudioContext();
  if (remaining <= 0) remaining = DURATIONS[phase];
  deadline = Date.now() + remaining * 1000;
  lastTickRemaining = -1;
  clearInterval(timerInterval);
  timerInterval = setInterval(tick, 250);
  isTimerRunning = true;
  if (sessionStartTime === 0) {
    sessionStartWords = countWords(codemirror ? codemirror.getValue() : "");
    sessionStartTime = Date.now();
  }
  if (phase === "work") playMusic();
  if ("Notification" in window && Notification.permission === "default") {
    try {
      const permission = Notification.requestPermission();
      if (permission && permission.catch) permission.catch(() => {});
    } catch {}
  }
  updateTimerDisplay();
  updateStats();
}

function pauseTimer() {
  if (deadline !== null) {
    remaining = Math.max(0, Math.round((deadline - Date.now()) / 1000));
  }
  clearInterval(timerInterval);
  timerInterval = null;
  deadline = null;
  isTimerRunning = false;
  pauseMusic();
  sessionStartTime = 0;
  sessionStartWords = 0;
  updateTimerDisplay();
  updateStats();
}

function completePhase() {
  clearInterval(timerInterval);
  timerInterval = null;
  deadline = null;
  isTimerRunning = false;
  pauseMusic();
  chime();
  if ("Notification" in window && Notification.permission === "granted") {
    try {
      new Notification(
        phase === "work"
          ? "Pomodoro done — take a break"
          : "Break over — back to writing",
      );
    } catch {}
  }
  if (phase === "work") {
    pomodoroCount++;
    persistPomodoroCount();
    updatePomodoroCount();
    phase = pomodoroCount % LONG_EVERY === 0 ? "long" : "short";
  } else {
    phase = "work";
  }
  remaining = DURATIONS[phase];
  sessionStartTime = 0;
  sessionStartWords = 0;
  lastTickRemaining = -1;
  updateTimerDisplay();
  updateStats();
  showStatus(
    phase === "work" ? "Break over — back to writing" : "Pomodoro done — take a break",
  );
}

function toggleTimer() {
  if (isTimerRunning) pauseTimer();
  else startTimer();
}

function resetTimer() {
  clearInterval(timerInterval);
  timerInterval = null;
  deadline = null;
  pauseMusic();
  backgroundAudio.currentTime = 0;
  remaining = DURATIONS[phase];
  sessionStartTime = 0;
  sessionStartWords = 0;
  lastTickRemaining = -1;
  isTimerRunning = false;
  updateTimerDisplay();
  updateStats();
  updatePomodoroCount();
}

function adjustTime(deltaMinutes) {
  const next = Math.min(
    120 * 60,
    Math.max(60, remaining + deltaMinutes * 60),
  );
  if (next === remaining) return;
  remaining = next;
  if (isTimerRunning) deadline = Date.now() + remaining * 1000;
  lastTickRemaining = -1;
  updateTimerDisplay();
}

function syncMusicButton() {
  const playing = !backgroundAudio.paused;
  const label = playing
    ? "Pause background music"
    : "Play background music";
  toggleMusicButton.setAttribute("aria-pressed", String(playing));
  toggleMusicButton.setAttribute("aria-label", label);
  toggleMusicButton.title = label;
}

function playMusic() {
  if (!musicEnabled) {
    syncMusicButton();
    return;
  }
  getAudioContext();
  try {
    const playPromise = backgroundAudio.play();
    if (playPromise && typeof playPromise.then === "function") {
      playPromise
        .then(() => syncMusicButton())
        .catch(() => {
          showStatus("Background music couldn't start");
          syncMusicButton();
        });
    } else {
      syncMusicButton();
    }
  } catch (err) {
    console.warn("Audio playback failed:", err);
    syncMusicButton();
  }
}

function pauseMusic() {
  try {
    backgroundAudio.pause();
  } catch {}
  syncMusicButton();
}

function toggleMusic() {
  if (backgroundAudio.paused) {
    musicEnabled = true;
    try {
      localStorage.setItem("pw:music", "on");
    } catch {}
    playMusic();
  } else {
    musicEnabled = false;
    try {
      localStorage.setItem("pw:music", "off");
    } catch {}
    pauseMusic();
  }
  syncMusicButton();
}

function changeAudio() {
  const wasPlaying = !backgroundAudio.paused;
  pauseMusic();
  try {
    backgroundAudio.src = audioSelect.value;
    backgroundAudio.load();
    localStorage.setItem("pw:audioTrack", audioSelect.value);
  } catch (err) {
    console.warn("Failed to change audio:", err);
  }
  if (wasPlaying && musicEnabled) playMusic();
  syncMusicButton();
}

function loadTasks() {
  const saved = localStorage.getItem("tasks");
  if (!saved) return;
  try {
    tasks = JSON.parse(saved);
    renderTasks();
  } catch {
    tasks = [];
  }
}

function saveTasks() {
  localStorage.setItem("tasks", JSON.stringify(tasks));
}

function addTask(text) {
  const trimmed = text.trim();
  if (!trimmed) return;
  const newTask = { id: Date.now(), text: trimmed, completed: false };
  tasks.unshift(newTask);
  taskInput.value = "";
  saveTasks();
  renderTasks();
}

function toggleTaskCompletion(id) {
  tasks = tasks.map((t) => {
    if (t.id === id) return { ...t, completed: !t.completed };
    return t;
  });
  saveTasks();
  renderTasks();
}

function deleteTask(id) {
  tasks = tasks.filter((t) => t.id !== id);
  saveTasks();
  renderTasks();
}

function renderTasks() {
  taskList.innerHTML = "";
  tasks.forEach((task) => {
    const li = document.createElement("li");
    li.className = "task-item";
    if (task.completed) li.classList.add("completed");

    const span = document.createElement("span");
    span.textContent = task.text;
    span.style.cursor = "pointer";

    const actions = document.createElement("div");
    actions.className = "task-actions";

    const completeBtn = document.createElement("button");
    completeBtn.textContent = task.completed ? "↺" : "✓";
    completeBtn.title = task.completed ? "Mark Incomplete" : "Mark Complete";
    completeBtn.addEventListener("click", () => toggleTaskCompletion(task.id));

    const delBtn = document.createElement("button");
    delBtn.textContent = "✕";
    delBtn.title = "Delete Task";
    delBtn.addEventListener("click", () => deleteTask(task.id));

    actions.appendChild(completeBtn);
    actions.appendChild(delBtn);
    li.appendChild(span);
    li.appendChild(actions);
    taskList.appendChild(li);
  });
}

function updateStats() {
  const raw = codemirror ? codemirror.getValue() : "";
  const words = countWords(raw);
  const readMinutes = Math.ceil(words / 200);
  let line = `Words: ${words} · ~${readMinutes} min read`;
  if (isTimerRunning && sessionStartTime > 0) {
    const elapsedMin = (Date.now() - sessionStartTime) / 60000;
    if (elapsedMin > 0.05) {
      const delta = words - sessionStartWords;
      const wpm = Math.max(0, Math.round(delta / elapsedMin));
      line += ` · ${wpm} wpm`;
    }
  }
  statsDisplay.textContent = line;
}
