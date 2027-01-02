/* ==========================================================================
   Hemingway-style insights for Pomodoro Writer
   --------------------------------------------------------------------------
   Adds, without touching script.js:
     • Sentence highlighting — "hard" (yellow) / "very hard" (red) sentences,
       graded per sentence with the Flesch–Kincaid formula. Thresholds follow
       the selected target readability level (Accessible / Default / Technical).
     • Weakeners (blue) — adverbs ending in -ly, passive voice, and qualifiers.
     • Complex words & phrases (purple) — words with simpler alternatives.
     • An "Editor insights" panel: grade + verdict, document stats, issue cards
       with per-category eye toggles, weakeners breakdown, and Edit/Write mode.
     • Click a highlighted issue to see details; complex words can be replaced
       with their simpler alternative and qualifiers can be removed.
     • Click a card to jump to the first offending spot.

   All state persists in localStorage under "pw:hemingway".
   Exposes a small debug/testing API on window.Hemingway.
   ========================================================================== */
(function () {
  "use strict";

  // ------------------------------ Tunables ------------------------------
  const REFRESH_MS = 300; // debounce for re-analysis while typing
  const MIN_WORDS_FOR_HARD = 5; // don't flag ultra-short "sentences"
  const TARGET_WPM = 200; // reading-time estimate
  const MAX_MARK_WORDS = 15000; // above this, show insights but skip in-editor marks
  const STORE_KEY = "pw:hemingway";

  // Target readability levels. A sentence is highlighted yellow when it is
  // above the target grade, and red when it is far above it (default target
  // grade 9 → yellow at grade 10+, red at grade 15+).
  const TARGETS = {
    accessible: { label: "Accessible", grade: 6 },
    default: { label: "Default", grade: 9 },
    technical: { label: "Technical", grade: 13 },
    academic: { label: "Academic", grade: 16 },
  };
  const DEFAULT_TARGET = "default";
  const HARD_OFFSET = 1; // target 9 → yellow at 10
  const VERY_HARD_OFFSET = 6; // target 9 → red at 15

  function verdictFor(grade, targetGrade) {
    if (grade <= targetGrade - 4) return "Best";
    if (grade <= targetGrade) return "Good";
    if (grade <= targetGrade + 5) return "So-so";
    return "Poor";
  }

  // ------------------------------ State ------------------------------
  const DEFAULT_STATE = {
    enabled: true, // false = "Write" mode (all highlights & stats hidden)
    target: DEFAULT_TARGET,
    veryHard: true,
    hard: true,
    weakeners: true,
    complex: true,
    weakenersExpanded: false,
  };

  function loadState() {
    try {
      const saved = JSON.parse(localStorage.getItem(STORE_KEY) || "{}") || {};
      const merged = Object.assign({}, DEFAULT_STATE, saved);
      if (!TARGETS[merged.target]) merged.target = DEFAULT_TARGET;
      return merged;
    } catch {
      return Object.assign({}, DEFAULT_STATE);
    }
  }
  let state = loadState();

  function saveState() {
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify(state));
    } catch {}
  }

  // --------------------------- Text utilities ---------------------------
  function localSyllables(word) {
    word = String(word).toLowerCase().trim();
    if (word.length <= 2) return 1;
    word = word.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, "");
    word = word.replace(/^y/, "");
    const matches = word.match(/[aeiouy]{1,2}/g) || [];
    return Math.max(1, matches.length);
  }
  const countSyl =
    typeof countSyllables === "function" ? countSyllables : localSyllables;

  function fleschKincaid(words, syllables, sentences) {
    if (!words || !sentences) return 0;
    return Math.max(
      0,
      0.39 * (words / sentences) + 11.8 * (syllables / words) - 15.59,
    );
  }

  function escapeRe(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  }

  // ----------------------- Markdown line classification -----------------------
  // kinds: blank, fence, front, heading, list, quote, table, html, hr, para
  function classifyLines(lines) {
    const kinds = new Array(lines.length);
    let fence = null;
    let inFront = false;

    // Only treat a leading "---" as YAML front matter when a closing fence
    // exists and the block actually looks like "key: value" metadata.
    let frontEnd = -1;
    if (lines.length && /^---\s*$/.test(lines[0])) {
      for (let j = 1; j < lines.length; j++) {
        if (/^(?:---|\.\.\.)\s*$/.test(lines[j])) {
          let looksLikeMeta = false;
          for (let k = 1; k < j; k++) {
            if (/^\s*[\w-]+\s*:/.test(lines[k])) {
              looksLikeMeta = true;
              break;
            }
          }
          if (looksLikeMeta) frontEnd = j;
          break;
        }
      }
    }
    if (frontEnd > 0) inFront = true;

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (inFront) {
        kinds[i] = "front";
        if (i === frontEnd) inFront = false;
        continue;
      }
      const fm = /^\s{0,3}(`{3,}|~{3,})/.exec(line);
      if (fm) {
        const ch = fm[1][0];
        if (!fence) {
          fence = ch;
          kinds[i] = "fence";
          continue;
        }
        const t = line.trim();
        if (t[0] === ch && t.length >= 3 && t.split(ch).every((x) => x === "")) {
          fence = null;
        }
        kinds[i] = "fence";
        continue;
      }
      if (fence) {
        kinds[i] = "fence";
        continue;
      }
      if (!line.trim()) {
        kinds[i] = "blank";
        continue;
      }
      if (/^\s{0,3}#{1,6}(\s|$)/.test(line)) {
        kinds[i] = "heading";
        continue;
      }
      if (
        /^\s{0,3}(?:(?:-\s*){3,}|(?:\*\s*){3,}|(?:_\s*){3,})$/.test(line)
      ) {
        kinds[i] = "hr";
        continue;
      }
      if (/^\s{0,3}>/.test(line)) {
        kinds[i] = "quote";
        continue;
      }
      if (/^\s*(?:[-*+]|\d+[.)])\s+/.test(line)) {
        kinds[i] = "list";
        continue;
      }
      if (/^\s{0,3}\|/.test(line)) {
        kinds[i] = "table";
        continue;
      }
      if (
        /^\s*<[/a-zA-Z!]/.test(line) &&
        !/^\s*<(?:strong|em|b|i|u|s|sub|sup|mark|span|a|br|kbd|code)\b/i.test(line)
      ) {
        kinds[i] = "html";
        continue;
      }
      kinds[i] = "para";
    }
    return kinds;
  }

  // Group lines into prose blocks. Consecutive paragraph lines merge into one
  // block (a wrapped sentence can span them); headings & list items are their
  // own blocks; quoted runs merge.
  function buildBlocks(kinds) {
    const blocks = [];
    let cur = null;
    for (let i = 0; i < kinds.length; i++) {
      const k = kinds[i];
      if (
        k === "blank" ||
        k === "fence" ||
        k === "front" ||
        k === "table" ||
        k === "html" ||
        k === "hr"
      ) {
        cur = null;
        continue;
      }
      const startNew = !cur || cur.type !== k || k === "heading" || k === "list";
      if (startNew) {
        cur = { type: k, lines: [] };
        blocks.push(cur);
      }
      cur.lines.push(i);
    }
    return blocks;
  }

  // --------------------- Inline markdown cleaning ---------------------
  // Strategy: keep character offsets stable. Removed characters become spaces
  // in the cleaned copy of the line, so every cleaned char index equals the
  // raw index in that line. Link text and emphasis content survive.
  const RE_INLINE_CODE = /`+[^`]*`+/g;
  const RE_IMAGE = /!\[[^\]\n]*\]\([^)\n]*\)|!\[[^\]\n]*\]\[[^\]\n]*\]/g;
  const RE_LINK = /\[([^\]\n]*)\]\([^)\n]*\)/g;
  const RE_REF_LINK = /\[([^\]\n]*)\]\[[^\]\n]*\]/g;
  const RE_FOOTNOTE = /\[\^[^\]\n]*\]/g;
  const RE_URL = /\b(?:https?|ftp):\/\/[^\s)\]<>"]+|\bwww\.[^\s)\]<>"]+/g;
  const RE_HTML_TAG = /<\/?[a-zA-Z][^>\n]*>/g;
  const RE_MATH = /\$\$[^$]*\$\$|\$[^$\n]+?\$/g;
  const RE_EMPHASIS = /\*\*\*|\*\*|\*|~~|(?<![\w\\])_{1,3}|(?<=\S)_{1,3}(?!\w)/g;
  const RE_HIGHLIGHT = /==/g;
  const RE_SETEXT = /^\s*(?:={2,}|-{2,})\s*$/;

  function cleanLine(line, kind) {
    const chars = line.split("");
    const blank = (a, b) => {
      for (let i = Math.max(0, a); i < b && i < chars.length; i++) chars[i] = " ";
    };
    const blankRe = (re, keepGroup) => {
      re.lastIndex = 0;
      let m;
      while ((m = re.exec(line))) {
        if (!m[0]) {
          re.lastIndex++;
          continue;
        }
        if (keepGroup && m[1]) {
          const gStart = m.index + m[0].indexOf(m[1]);
          blank(m.index, gStart);
          blank(gStart + m[1].length, m.index + m[0].length);
        } else {
          blank(m.index, m.index + m[0].length);
        }
      }
    };

    // Structural prefixes
    if (kind === "heading") {
      const m = /^\s{0,3}#{1,6}(\s+|$)/.exec(line);
      if (m) blank(0, m[0].length);
    } else if (kind === "list") {
      const m = /^(\s*)(?:[-*+]|\d+[.)])(\s+)/.exec(line);
      if (m) blank(0, m[0].length);
    } else if (kind === "quote") {
      const m = /^\s*>+\s?/.exec(line);
      if (m) blank(0, m[0].length);
    } else if (kind === "para" && RE_SETEXT.test(line)) {
      blank(0, line.length);
    }

    blankRe(RE_INLINE_CODE); // first, so code is never analyzed
    blankRe(RE_IMAGE);
    blankRe(RE_LINK, true); // keep [text](…)'s text
    blankRe(RE_REF_LINK, true);
    blankRe(RE_FOOTNOTE);
    blankRe(RE_URL);
    blankRe(RE_MATH);
    blankRe(RE_HTML_TAG);
    blankRe(RE_EMPHASIS);
    blankRe(RE_HIGHLIGHT);
    return chars.join("");
  }

  // ------------------------ Sentence splitting ------------------------
  const ABBREV = new Set([
    "mr", "mrs", "ms", "dr", "prof", "sr", "jr", "st", "vs", "etc", "eg", "ie",
    "fig", "approx", "dept", "est", "vol", "cf", "inc", "ltd", "corp", "ave",
    "blvd", "jan", "feb", "mar", "apr", "jun", "jul", "aug", "sep", "sept",
    "oct", "nov", "dec", "phd", "md", "ba", "ma", "mba", "no", "nos", "al",
  ]);

  function isBoundary(text, ts, te) {
    const raw = text.slice(ts, te);
    const term = raw.replace(/["'”’)\]]+$/, "");
    if (!term) return true;
    if (/[!?…]/.test(term)) return true;

    let nextIdx = te;
    while (nextIdx < text.length && /\s/.test(text[nextIdx])) nextIdx++;
    if (nextIdx >= text.length) return true;

    const prev = ts > 0 ? text[ts - 1] : "";
    const directNext = text[te] || "";
    const next = text[nextIdx];

    // decimals & dotted tokens without a space: 3.14, example.com, i.e.
    if (/\d/.test(prev) && /\d/.test(directNext) && nextIdx === te) {
      return false;
    }
    if (/[A-Za-z]/.test(prev) && /[A-Za-z]/.test(directNext)) {
      return false;
    }

    // abbreviations and initials: "Dr. Smith", "J. K. Rowling", "No. 5"
    if (term.endsWith(".")) {
      const w = /([A-Za-z][A-Za-z.]*)$/.exec(text.slice(0, ts));
      if (w) {
        const rawWord = w[1];
        const stripped = rawWord.replace(/\./g, "");
        const key = stripped.toLowerCase();
        if (ABBREV.has(key)) return false;
        if (stripped.length === 1) return false;
        if (key === "no" && /\d/.test(next)) return false;
      }
    }
    return true;
  }

  function splitSentences(text) {
    const out = [];
    const termRe = /[.!?…]+(?:["'”’)\]]+)?/g;
    let start = 0;
    let m;
    while ((m = termRe.exec(text))) {
      const ts = m.index;
      const te = m.index + m[0].length;
      if (!isBoundary(text, ts, te)) continue;
      const piece = text.slice(start, te);
      if (piece.trim()) out.push([start, te]);
      let ns = te;
      while (ns < text.length && /\s/.test(text[ns])) ns++;
      start = ns;
      termRe.lastIndex = start;
    }
    if (start < text.length && text.slice(start).trim()) {
      out.push([start, text.length]);
    }
    return out;
  }

  // --------------------------- Weakener rules ---------------------------
  const BE = [
    "is being", "are being", "was being", "were being", "has been",
    "have been", "had been", "will be", "would be", "can be", "could be",
    "should be", "must be", "may be", "might be", "shall be",
    "am", "is", "are", "was", "were", "be", "been", "being",
    "get", "gets", "got",
  ].join("|");

  const PASSIVE_ADV =
    "(?:(?:[a-z]+ly|not|very|really|quite|rather|just|still|already|always|never|often|" +
    "usually|sometimes|now|then|again|also|only|simply|merely|actually|" +
    "currently|finally|originally|previously|recently|eventually|" +
    "automatically|regularly|properly|badly|poorly|fully|partially|" +
    "completely|totally|largely|briefly|certainly|definitely|apparently|" +
    "seemingly|newly|reportedly|allegedly|repeatedly|commonly|widely|" +
    "highly|soon|perhaps|probably|possibly|generally|almost|nearly|" +
    "hardly|barely|easily|quickly|slowly|suddenly|carefully|clearly)\\s+)?";

  const PARTICIPLE_IRREGULAR = [
    "done", "made", "given", "taken", "seen", "known", "written", "shown",
    "held", "kept", "told", "sent", "built", "brought", "bought", "thought",
    "found", "left", "felt", "said", "paid", "met", "put", "cut", "hit",
    "lost", "drawn", "driven", "eaten", "forgotten", "hidden", "broken",
    "spoken", "chosen", "beaten", "frozen", "stolen", "thrown", "grown",
    "blown", "born", "worn", "torn", "taught", "caught", "sought", "sold",
    "understood", "begun", "run", "become", "come", "gone", "sung", "drunk",
    "swum", "ridden", "risen", "fallen", "shaken", "mistaken", "arisen",
    "struck", "woven", "bound", "dug", "hung", "led", "read", "spread",
    "heard", "hurt", "let", "set", "shut", "split", "quit", "cost", "dealt",
    "meant", "fed", "bred", "flown", "withdrawn", "sworn", "proven", "sewn",
    "sown", "mown", "hewn", "sawn", "strewn", "forgiven", "forsaken",
    "withheld", "withstood", "undergone", "outdone", "overcome", "redone",
    "rebuilt", "repaid", "retold", "resold", "rewritten", "redrawn",
  ].join("|");

  // words ending in -ed that are adjectives/nouns, never passive participles
  const NOT_PARTICIPLE = new Set([
    "indeed", "naked", "wicked", "sacred", "rugged", "ragged", "jagged",
    "beloved", "crooked", "aged", "blessed", "learned", "hundred", "kindred",
    "red", "bed", "wed", "shed", "bled", "fled",
  ]);

  const RE_PASSIVE = new RegExp(
    "\\b(?:" + BE + ")\\s+" + PASSIVE_ADV +
    "([a-z]{2,}ed|(?:" + PARTICIPLE_IRREGULAR + "))\\b",
    "gi",
  );

  // state keys (camelCase) → CSS classes and card categories (lowercase)
  const CSS_CLASS = {
    veryHard: "cm-hw-veryhard",
    hard: "cm-hw-hard",
    weakeners: "cm-hw-weakeners",
    complex: "cm-hw-complex",
  };

  const RE_LY_ADVERB = /\b[a-z][a-z'’-]{2,}ly\b/gi;

  const LY_EXCEPTIONS = new Set([
    "only", "family", "likely", "unlikely", "lonely", "early", "reply",
    "supply", "apply", "multiply", "imply", "comply", "rely", "rally", "ally",
    "belly", "jelly", "holly", "silly", "bully", "july", "holy", "ugly",
    "idly", "oily", "friendly", "lovely", "costly", "homely", "sickly",
    "weekly", "monthly", "yearly", "daily", "nightly", "hourly",
    "quarterly", "fortnightly", "biweekly", "twinkly", "anomaly", "assembly",
    "melancholy", "butterfly", "gallery", "tally", "volley", "curly", "surly",
    "goodly", "worldly", "timely", "orderly", "elderly", "deadly", "kindly",
    "manly", "scholarly", "chilly", "italy", "sicily", "monopoly", "panoply",
  ]);

  const HEDGE_PHRASES = [
    "it is important to note that", "it should be noted that",
    "as a matter of fact", "needless to say", "for all intents and purposes",
    "at the end of the day", "when it comes to", "in terms of",
    "in my opinion", "in my view", "most of the time", "more or less",
    "pretty much", "a little bit", "i think", "i believe", "i feel",
    "i guess", "i suppose", "it seems", "it appears", "sort of", "kind of",
    "a bit", "a little", "maybe", "perhaps", "possibly", "probably",
    "apparently", "seemingly", "somewhat", "fairly", "arguably",
    "generally", "usually", "just", "quite", "rather", "very", "really",
  ];

  const HEDGE_REGEXES = HEDGE_PHRASES.slice()
    .sort((a, b) => b.length - a.length)
    .map((h) => {
      const pattern = h
        .trim()
        .split(/\s+/)
        .map(escapeRe)
        .join("\\s+");
      return new RegExp("\\b" + pattern + "\\b", "gi");
    });

  // ------------------------ Complex-word dictionary ------------------------
  // [regex-source, simpler alternative]
  const COMPLEX_ENTRIES = [
    ["in order to", "to"],
    ["prior to", "before"],
    ["subsequent to", "after"],
    ["due to the fact that", "because"],
    ["for the reason that", "because"],
    ["in the event that", "if"],
    ["at this point in time|at the present time", "now"],
    ["in spite of the fact that|despite the fact that", "although"],
    ["with regard to|with reference to|in relation to|in regard to", "about"],
    ["in the vicinity of|in close proximity to", "near"],
    ["a large proportion of|a significant proportion of", "many"],
    ["the majority of", "most"],
    ["a number of", "several"],
    ["give consideration to", "consider"],
    ["take into consideration|take into account", "consider"],
    ["make a decision|come to a decision", "decide"],
    ["(?:is|are|was|were) indicative of", "shows"],
    ["in conjunction with", "with"],
    ["in the absence of", "without"],
    ["it is often the case that", "often"],
    ["has the ability to|have the ability to", "can"],
    ["(?:is|are|was|were) able to", "can"],
    ["it is necessary to|it is necessary that", "must"],
    ["per annum", "a year"],
    ["per diem", "a day"],
    ["utili[sz](?:e|es|ed|ing|ation|ations|ational)", "use"],
    ["facilitat(?:e|es|ed|ing|ion|ions|or)", "help"],
    ["endeavou?r(?:s|ed|ing)?", "try"],
    ["commenc(?:e|es|ed|ing|ement)", "begin"],
    ["terminat(?:e|es|ed|ing|ion|ions)", "end"],
    ["ascertain(?:s|ed|ing|ment)?", "find out"],
    ["subsequent(?:ly)?", "later"],
    ["aforementioned|aforesaid", "previous"],
    ["notwithstanding", "despite"],
    ["consequently", "so"],
    ["approximately", "about"],
    ["numerous", "many"],
    ["myriad", "many"],
    ["plethora(?:s)?", "many"],
    ["sufficient(?:ly)?", "enough"],
    ["assist(?:s|ed|ing|ance|ant|ants)?", "help"],
    ["obtain(?:s|ed|ing)?", "get"],
    ["purchas(?:e|es|ed|ing)", "buy"],
    ["demonstrat(?:e|es|ed|ing|ion|ions)", "show"],
    ["indicat(?:e|es|ed|ing|ion|ions)|indicative", "show"],
    ["initiat(?:e|es|ed|ing|ion|ions)", "start"],
    ["finali[sz](?:e|es|ed|ing)", "finish"],
    ["personnel", "people"],
    ["individuals", "people"],
    ["regarding|concerning", "about"],
    ["moreover|additionally|furthermore", "also"],
    ["nevertheless|nonetheless", "but"],
    ["optimum|optimal", "best"],
    ["methodolog(?:y|ies)", "method"],
    ["necessitat(?:e|es|ed|ing)", "need"],
    ["ameliorat(?:e|es|ed|ing)", "improve"],
    ["exacerbat(?:e|es|ed|ing)", "worsen"],
    ["mitigat(?:e|es|ed|ing)", "reduce"],
    ["leverag(?:e|es|ed|ing)", "use"],
    ["transpir(?:e|es|ed|ing)", "happen"],
    ["heretofore", "until now"],
    ["henceforth|hereafter", "from now on"],
    ["whilst", "while"],
    ["amongst", "among"],
    ["remuneration(?:s)?", "payment"],
    ["memorandum(?:s)?|communiqu(?:e|és)", "memo"],
    ["cognizant", "aware"],
    ["conversant", "familiar"],
    ["expedit(?:e|es|ed|ing)", "speed up"],
  ];
  const RE_COMPLEX = COMPLEX_ENTRIES.map(([src, simple]) => ({
    re: new RegExp("\\b(?:" + src.replace(/ /g, "\\s+") + ")\\b", "gi"),
    simple,
  }));

  // ------------------------------ Analyzer ------------------------------
  const WORD_RE = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;

  function offsetToPos(lineStarts, baseLine, offset) {
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid;
      else hi = mid - 1;
    }
    return { line: baseLine + lo, ch: offset - lineStarts[lo] };
  }

  function collectMatches(re, text) {
    const out = [];
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text))) {
      if (!m[0]) {
        re.lastIndex++;
        continue;
      }
      out.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
    }
    return out;
  }

  function collectPassive(text) {
    const out = [];
    RE_PASSIVE.lastIndex = 0;
    let m;
    while ((m = RE_PASSIVE.exec(text))) {
      if (!m[0]) {
        RE_PASSIVE.lastIndex++;
        continue;
      }
      const participle = (m[1] || "").toLowerCase();
      if (NOT_PARTICIPLE.has(participle)) continue;
      out.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
    }
    return out;
  }

  function analyze(markdown, options) {
    let targetKey = DEFAULT_TARGET;
    if (options && typeof options.target === "string" && TARGETS[options.target]) {
      targetKey = options.target;
    }
    let targetGrade = TARGETS[targetKey].grade;
    if (options && typeof options.targetGrade === "number") {
      targetGrade = options.targetGrade;
    }
    const hardThreshold = targetGrade + HARD_OFFSET;
    const veryHardThreshold = targetGrade + VERY_HARD_OFFSET;

    const lines = markdown.split("\n");
    const kinds = classifyLines(lines);
    const blocks = buildBlocks(kinds);

    let totalWords = 0;
    let totalSyllables = 0;
    let totalChars = 0;
    let totalLetters = 0;
    let sentenceCount = 0;
    const weakeners = { passive: [], adverb: [], hedge: [] };
    const complex = [];
    const hard = [];
    const veryHard = [];

    for (const block of blocks) {
      // Build the cleaned block text with stable offsets.
      const parts = [];
      const lineStarts = [];
      let off = 0;
      for (const ln of block.lines) {
        lineStarts.push(off);
        parts.push(cleanLine(lines[ln], block.type));
        off += lines[ln].length + 1; // +1 for the joined "\n"
      }
      const text = parts.join("\n");
      const baseLine = block.lines[0];

      for (const [sStart, sEnd] of splitSentences(text)) {
        const sentText = text.slice(sStart, sEnd);
        const words = sentText.match(WORD_RE) || [];
        if (!words.length) continue;

        let syl = 0;
        for (const w of words) {
          const lettersOnly = w.replace(/[^\p{L}]/gu, "");
          if (lettersOnly) {
            syl += countSyl(lettersOnly) || 1;
            totalLetters += lettersOnly.length;
          } else {
            syl += 1;
          }
        }
        const normalized = sentText.replace(/\s+/g, " ").trim();
        totalChars += normalized.length;
        totalWords += words.length;
        totalSyllables += syl;
        sentenceCount++;

        const grade = fleschKincaid(words.length, syl, 1);
        const from = offsetToPos(lineStarts, baseLine, sStart);
        const to = offsetToPos(lineStarts, baseLine, sEnd);

        if (words.length >= MIN_WORDS_FOR_HARD) {
          if (grade >= veryHardThreshold) {
            veryHard.push({ from, to, grade, words: words.length });
          } else if (grade >= hardThreshold) {
            hard.push({ from, to, grade, words: words.length });
          }
        }

        // --- weakeners & complex words (with overlap claiming) ---
        const claimed = [];
        const claim = (a, b) => {
          for (const c of claimed) {
            if (a < c.end && b > c.start) return false;
          }
          claimed.push({ start: a, end: b });
          return true;
        };
        const pos = (a, b) => ({
          from: offsetToPos(lineStarts, baseLine, sStart + a),
          to: offsetToPos(lineStarts, baseLine, sStart + b),
        });

        // 1) passive voice (longest spans, highest priority)
        collectPassive(sentText).forEach(({ start, end }) => {
          if (!claim(start, end)) return;
          weakeners.passive.push(
            Object.assign(pos(start, end), { type: "passive", label: "Passive voice" }),
          );
        });

        // 2) -ly adverbs
        collectMatches(RE_LY_ADVERB, sentText).forEach(({ start, end, text: word }) => {
          const w = word.toLowerCase().replace(/[^a-z]/g, "");
          if (LY_EXCEPTIONS.has(w)) return;
          if (!claim(start, end)) return;
          weakeners.adverb.push(
            Object.assign(pos(start, end), { type: "adverb", label: "Adverb" }),
          );
        });

        // 3) qualifiers / intensifiers (phrases longest-first)
        for (const re of HEDGE_REGEXES) {
          collectMatches(re, sentText).forEach(({ start, end }) => {
            if (!claim(start, end)) return;
            weakeners.hedge.push(
              Object.assign(pos(start, end), {
                type: "hedge",
                label: "Qualifier",
                canRemove: true,
              }),
            );
          });
        }

        // 4) complex words & phrases
        for (const { re, simple } of RE_COMPLEX) {
          collectMatches(re, sentText).forEach(({ start, end }) => {
            if (!claim(start, end)) return;
            complex.push(Object.assign(pos(start, end), { simple }));
          });
        }
      }
    }

    const grade = totalWords
      ? fleschKincaid(totalWords, totalSyllables, sentenceCount || 1)
      : 0;
    const passiveCount = weakeners.passive.length;
    const adverbCount = weakeners.adverb.length;
    const hedgeCount = weakeners.hedge.length;

    return {
      target: targetKey,
      targetGrade,
      hardThreshold,
      veryHardThreshold,
      grade,
      verdict: verdictFor(grade, targetGrade),
      words: totalWords,
      letters: totalLetters,
      chars: totalChars,
      sentences: sentenceCount,
      paragraphs: blocks.length,
      readingMinutes: totalWords / TARGET_WPM,
      counts: {
        veryHard: veryHard.length,
        hard: hard.length,
        passive: passiveCount,
        adverb: adverbCount,
        hedge: hedgeCount,
        complex: complex.length,
      },
      marks: {
        veryHard,
        hard,
        weakeners: [].concat(
          weakeners.passive,
          weakeners.adverb,
          weakeners.hedge,
        ),
        complex,
      },
    };
  }

  // ------------------------------ UI wiring ------------------------------
  let cm = null;
  let marks = [];
  let lastResult = null;
  let ui = null;
  let activePopoverJob = null;

  const el = (id) => document.getElementById(id);

  function getCm() {
    const wrapper = document.querySelector(".CodeMirror");
    return wrapper && wrapper.CodeMirror ? wrapper.CodeMirror : null;
  }

  function clearMarks() {
    for (const m of marks) {
      try {
        m.clear();
      } catch {}
    }
    marks = [];
  }

  function markTitle(job) {
    const item = job.item;
    if (job.cat === "veryHard") {
      return "Very hard to read (grade " + Math.round(item.grade) + "). Click for tips.";
    }
    if (job.cat === "hard") {
      return "Hard to read (grade " + Math.round(item.grade) + "). Click for tips.";
    }
    if (job.cat === "weakeners") {
      return item.label + ". Click for details.";
    }
    if (job.cat === "complex") {
      return "Simpler alternative: " + item.simple + ". Click to replace.";
    }
    return "";
  }

  function applyMarks(result) {
    clearMarks();
    if (!cm || !result || !result.words) return;
    const order = { veryHard: 0, hard: 1, weakeners: 2, complex: 3 };
    const jobs = [];
    for (const cat of ["veryHard", "hard", "weakeners", "complex"]) {
      if (!state[cat]) continue;
      for (const item of result.marks[cat] || []) {
        const job = {
          cat,
          item,
          from: item.from,
          to: item.to,
          title: markTitle({ cat, item }),
        };
        jobs.push(job);
      }
    }
    jobs.sort(
      (a, b) =>
        cmpPos(a.from, b.from) ||
        cmpPos(a.to, b.to) ||
        order[a.cat] - order[b.cat],
    );
    for (const job of jobs) {
      const opts = {
        className: CSS_CLASS[job.cat],
        attributes: { title: job.title },
      };
      try {
        const marker = cm.markText(job.from, job.to, opts);
        marker.__hw = job;
        marks.push(marker);
      } catch {}
    }
  }

  function cmpPos(a, b) {
    if (a.line !== b.line) return a.line - b.line;
    return a.ch - b.ch;
  }

  function rangeLength(job) {
    if (job.from.line === job.to.line) return job.to.ch - job.from.ch;
    return (job.to.line - job.from.line) * 100000 + (job.to.ch - job.from.ch);
  }

  function formatReading(minutes) {
    if (!(minutes > 0)) return "<1 min";
    if (minutes < 1) return "<1 min";
    return "~" + Math.ceil(minutes) + " min";
  }

  function renderPanel(result) {
    if (!ui) return;
    const hasText = !!result.words;
    ui.grade.textContent = hasText
      ? String(Math.max(1, Math.round(result.grade)))
      : "—";
    ui.grade.title = hasText
      ? "Flesch–Kincaid grade " + result.grade.toFixed(1)
      : "";
    ui.verdict.textContent = hasText
      ? result.verdict + "."
      : "Start writing to see insights.";
    ui.verdict.className =
      "hw-verdict " +
      (hasText
        ? "hw-verdict-" + result.verdict.toLowerCase().replace(/\s+/g, "-")
        : "");

    ui.stats.words.textContent = hasText ? result.words.toLocaleString() : "—";
    ui.stats.letters.textContent = hasText
      ? result.letters.toLocaleString()
      : "—";
    ui.stats.chars.textContent = hasText ? result.chars.toLocaleString() : "—";
    ui.stats.sentences.textContent = hasText
      ? result.sentences.toLocaleString()
      : "—";
    ui.stats.paragraphs.textContent = hasText
      ? result.paragraphs.toLocaleString()
      : "—";
    ui.stats.reading.textContent = hasText
      ? formatReading(result.readingMinutes)
      : "—";

    const w = result.counts;
    const totalWeakeners = w.passive + w.adverb + w.hedge;
    ui.counts.veryHard.textContent = w.veryHard;
    ui.counts.hard.textContent = w.hard;
    ui.counts.weakeners.textContent = totalWeakeners;
    ui.counts.complex.textContent = w.complex;

    ui.sub.weakeners.textContent =
      totalWeakeners === 0
        ? "No adverbs, passive voice or qualifiers."
        : w.adverb +
          " adverb" + (w.adverb === 1 ? "" : "s") +
          " · " +
          w.passive +
          " passive" +
          " · " +
          w.hedge +
          " qualifier" + (w.hedge === 1 ? "" : "s");
    ui.detailsToggle.textContent = state.weakenersExpanded
      ? "Hide details"
      : "View details";
    ui.detailsToggle.setAttribute(
      "aria-expanded",
      String(!!state.weakenersExpanded),
    );
    ui.sub.weakeners.hidden = !state.weakenersExpanded;

    ui.cards.veryHard.classList.toggle("hw-zero", !w.veryHard);
    ui.cards.hard.classList.toggle("hw-zero", !w.hard);
    ui.cards.weakeners.classList.toggle("hw-zero", totalWeakeners === 0);
    ui.cards.complex.classList.toggle("hw-zero", !w.complex);

    for (const [cat, n] of [
      ["veryHard", w.veryHard],
      ["hard", w.hard],
      ["complex", w.complex],
    ]) {
      const p = ui.cards[cat].querySelector(".hw-plural");
      if (p) p.hidden = n === 1;
    }

    for (const cat of ["veryHard", "hard", "weakeners", "complex"]) {
      ui.cards[cat].classList.toggle("hw-off", !state[cat]);
      ui.eyes[cat].setAttribute("aria-pressed", String(!!state[cat]));
    }

    ui.target.value = state.target;
    ui.section.classList.toggle("hw-write", !state.enabled);
    ui.writeNote.hidden = !!state.enabled;
    ui.modeBtn.setAttribute("aria-pressed", String(!!state.enabled));
    ui.modeBtn.textContent = state.enabled ? "Edit" : "Write";

    ui.statsToggle.setAttribute(
      "aria-expanded",
      String(!ui.statsGrid.hidden),
    );
    ui.statsToggle.textContent = ui.statsGrid.hidden
      ? "Show more stats"
      : "Hide extra stats";
  }

  function refresh() {
    if (!cm || !ui) return;
    hidePopover();
    const editorHidden = cm.getWrapperElement().style.display === "none";
    const result = analyze(cm.getValue(), { target: state.target });
    lastResult = result;
    renderPanel(result);
    // Highlights remain visible in Zen mode (only the side panels are hidden).
    if (!state.enabled || editorHidden || result.words > MAX_MARK_WORDS) {
      clearMarks();
    } else {
      applyMarks(result);
    }
  }

  function debounce(fn, ms) {
    let t;
    return (...args) => {
      clearTimeout(t);
      t = setTimeout(() => fn(...args), ms);
    };
  }
  const debouncedRefresh = debounce(refresh, REFRESH_MS);

  function jumpTo(cat) {
    if (!cm || !lastResult) return;
    const list = lastResult.marks[cat] || [];
    if (!list.length) return;
    const target = list[0];
    cm.setCursor(target.from);
    try {
      cm.scrollIntoView({ from: target.from, to: target.to }, 120);
    } catch {}
    cm.focus();
  }

  // ------------------------------ Popover ------------------------------
  function ensurePopover() {
    let pop = el("hwPopover");
    if (!pop) {
      pop = document.createElement("div");
      pop.id = "hwPopover";
      pop.className = "hw-popover";
      pop.setAttribute("role", "dialog");
      pop.setAttribute("aria-label", "Editor insight");
      pop.hidden = true;
      document.body.appendChild(pop);
    }
    return pop;
  }

  function hidePopover() {
    const pop = el("hwPopover");
    if (!pop) return;
    pop.hidden = true;
    pop.innerHTML = "";
    activePopoverJob = null;
  }

  function positionPopover(x, y) {
    const pop = el("hwPopover");
    if (!pop) return;
    const margin = 8;
    pop.style.left = "0px";
    pop.style.top = "0px";
    const rect = pop.getBoundingClientRect();
    const left = Math.min(
      Math.max(margin, x),
      Math.max(margin, window.innerWidth - rect.width - margin),
    );
    let top = y + 12;
    if (top + rect.height > window.innerHeight - margin) {
      top = Math.max(margin, y - rect.height - 12);
    }
    pop.style.left = Math.round(left) + "px";
    pop.style.top = Math.round(top) + "px";
  }

  function matchCase(original, replacement) {
    if (!replacement) return replacement;
    const letters = original.replace(/[^\p{L}]/gu, "");
    if (
      letters.length > 1 &&
      letters === letters.toUpperCase() &&
      letters !== letters.toLowerCase()
    ) {
      return replacement.toUpperCase();
    }
    if (/^\p{Lu}/u.test(letters)) {
      return replacement.charAt(0).toUpperCase() + replacement.slice(1);
    }
    return replacement;
  }

  function replaceIssue(job, replacement) {
    if (!cm) return;
    hidePopover();
    const text = matchCase(
      cm.getRange(job.item.from, job.item.to),
      replacement,
    );
    cm.replaceRange(text, job.item.from, job.item.to, "+hw");
    cm.focus();
  }

  function removeIssue(job) {
    if (!cm) return;
    hidePopover();
    const from = job.item.from;
    const to = job.item.to;
    if (from.line === to.line) {
      const lineText = cm.getLine(from.line) || "";
      let start = from.ch;
      let end = to.ch;
      // Remove a trailing comma + space, or a single trailing space.
      if (lineText[end] === ",") {
        end++;
        if (lineText[end] === " ") end++;
      } else if (lineText[end] === " ") {
        end++;
      }
      // If the phrase was at the end (or before final punctuation), drop the
      // leading space (and a preceding comma) so no stray punctuation remains.
      const atEnd =
        end >= lineText.length ||
        /^[.!?…]+["'”’)\]]*$/.test(lineText.slice(end).trim());
      if (atEnd && start > 0 && lineText[start - 1] === " ") {
        start--;
        if (start > 0 && lineText[start - 1] === ",") start--;
      }
      cm.replaceRange(
        "",
        { line: from.line, ch: start },
        { line: from.line, ch: end },
        "+hw",
      );
      // If a qualifier was removed at the start of a sentence, capitalize the
      // word that now begins it ("In my opinion, the…" → "The…").
      const before = lineText.slice(0, start);
      const atSentenceStart =
        start === 0 || /[.!?…]["'”’)\]]*\s*$/.test(before);
      if (atSentenceStart) {
        const next = cm.getRange(
          { line: from.line, ch: start },
          { line: from.line, ch: start + 1 },
        );
        if (/\p{Ll}/u.test(next)) {
          cm.replaceRange(
            next.toUpperCase(),
            { line: from.line, ch: start },
            { line: from.line, ch: start + 1 },
            "+hw",
          );
        }
      }
    } else {
      cm.replaceRange("", from, to, "+hw");
    }
    cm.focus();
  }

  function showPopover(job, x, y) {
    const pop = ensurePopover();
    hidePopover();
    activePopoverJob = job;
    pop.innerHTML = "";

    const title = document.createElement("div");
    title.className = "hw-popover-title";
    pop.appendChild(title);

    const example = document.createElement("div");
    example.className = "hw-pop-example";
    pop.appendChild(example);

    const desc = document.createElement("div");
    desc.className = "hw-pop-desc";
    pop.appendChild(desc);

    if (job.cat === "complex") {
      const original = cm.getRange(job.item.from, job.item.to);
      title.textContent = "Simpler alternative";
      example.textContent = original + " → " + job.item.simple;
      desc.textContent = "Use a simpler word with the same meaning.";
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "hw-pop-action";
      btn.textContent = "Replace with “" + job.item.simple + "”";
      btn.addEventListener("click", () => replaceIssue(job, job.item.simple));
      pop.appendChild(btn);
    } else if (job.cat === "weakeners") {
      const item = job.item;
      title.textContent = item.label;
      example.textContent = cm.getRange(item.from, item.to);
      if (item.type === "passive") {
        desc.textContent =
          "Passive voice hides who is doing the action. Rewrite it in active voice.";
      } else if (item.type === "adverb") {
        desc.textContent =
          "Adverbs like this often weaken a verb. Try a stronger verb or rephrase.";
      } else {
        desc.textContent =
          "Qualifiers make your writing sound less confident. Remove it if you can.";
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "hw-pop-action";
        btn.textContent = "Remove qualifier";
        btn.addEventListener("click", () => removeIssue(job));
        pop.appendChild(btn);
      }
    } else {
      const hard = job.cat === "veryHard";
      title.textContent = hard ? "Very hard to read" : "Hard to read";
      example.textContent = cm.getRange(job.item.from, job.item.to);
      desc.textContent =
        "Grade level " +
        Math.round(job.item.grade) +
        " (target " +
        (lastResult ? lastResult.targetGrade : 9) +
        "). Try shorter sentences or simpler words.";
    }

    pop.hidden = false;
    positionPopover(x, y);
  }

  function handleEditorClick(e) {
    if (!cm || !state.enabled) return;
    if (e.button !== 0) return;
    if (cm.somethingSelected()) return;
    let pos;
    try {
      pos = cm.coordsChar({ left: e.clientX, top: e.clientY }, "window");
    } catch {
      return;
    }
    let found = [];
    try {
      found = cm.findMarksAt(pos).filter((m) => m.__hw);
    } catch {
      return;
    }
    if (!found.length) {
      hidePopover();
      return;
    }
    const priority = { complex: 3, weakeners: 2, veryHard: 1, hard: 1 };
    found.sort(
      (a, b) =>
        priority[b.__hw.cat] - priority[a.__hw.cat] ||
        rangeLength(a.__hw) - rangeLength(b.__hw),
    );
    showPopover(found[0].__hw, e.clientX, e.clientY);
  }

  // ------------------------------ Init ------------------------------
  function buildUi() {
    const section = el("hwSection");
    if (!section) return null;
    const grade = el("hwGrade");
    const verdict = el("hwVerdict");
    const stats = {
      words: el("hwWords"),
      letters: el("hwLetters"),
      chars: el("hwChars"),
      sentences: el("hwSentences"),
      paragraphs: el("hwParagraphs"),
      reading: el("hwReading"),
    };
    const cards = {
      veryHard: section.querySelector('.hw-card[data-cat="veryHard"]'),
      hard: section.querySelector('.hw-card[data-cat="hard"]'),
      weakeners: section.querySelector('.hw-card[data-cat="weakeners"]'),
      complex: section.querySelector('.hw-card[data-cat="complex"]'),
    };
    const eyes = {};
    const counts = {};
    for (const cat of Object.keys(cards)) {
      if (!cards[cat]) continue;
      eyes[cat] = cards[cat].querySelector(".hw-eye");
      counts[cat] = cards[cat].querySelector(".hw-count");
    }
    if (
      !grade ||
      !verdict ||
      !cards.veryHard ||
      !cards.hard ||
      !cards.weakeners ||
      !cards.complex
    ) {
      return null;
    }
    return {
      section,
      grade,
      verdict,
      stats,
      cards,
      eyes,
      counts,
      sub: { weakeners: el("hwWeakenersSub") },
      detailsToggle: el("hwWeakenersDetails"),
      target: el("hwTarget"),
      writeNote: el("hwWriteNote"),
      modeBtn: el("hwModeToggle"),
      statsToggle: el("hwStatsToggle"),
      statsGrid: el("hwStatsGrid"),
      popover: ensurePopover(),
    };
  }

  function wireEvents() {
    ui.modeBtn.addEventListener("click", () => {
      state.enabled = !state.enabled;
      saveState();
      refresh();
    });

    if (ui.target) {
      ui.target.addEventListener("change", () => {
        const next = ui.target.value;
        state.target = TARGETS[next] ? next : DEFAULT_TARGET;
        saveState();
        refresh();
      });
    }

    ui.statsToggle.addEventListener("click", () => {
      const open = ui.statsGrid.hidden;
      ui.statsGrid.hidden = !open;
      ui.statsToggle.setAttribute("aria-expanded", String(open));
      ui.statsToggle.textContent = open ? "Hide extra stats" : "Show more stats";
      try {
        localStorage.setItem("pw:hemingwayStats", open ? "open" : "closed");
      } catch {}
    });

    if (ui.detailsToggle) {
      ui.detailsToggle.addEventListener("click", (e) => {
        e.stopPropagation();
        state.weakenersExpanded = !state.weakenersExpanded;
        saveState();
        if (lastResult) renderPanel(lastResult);
      });
    }

    for (const cat of Object.keys(ui.cards)) {
      const card = ui.cards[cat];
      card.addEventListener("click", (e) => {
        if (e.target.closest(".hw-eye")) return;
        if (e.target.closest(".hw-details-toggle")) return;
        jumpTo(cat);
      });
      ui.eyes[cat].addEventListener("click", (e) => {
        e.stopPropagation();
        state[cat] = !state[cat];
        saveState();
        refresh();
      });
    }

    cm.getWrapperElement().addEventListener("mouseup", handleEditorClick);
    cm.on("scroll", hidePopover);
    document.addEventListener("mousedown", (e) => {
      const pop = el("hwPopover");
      if (pop && !pop.hidden && !pop.contains(e.target)) hidePopover();
    });
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape") hidePopover();
    });
    window.addEventListener("resize", hidePopover);
  }

  function init() {
    cm = getCm();
    if (!cm) return false;
    ui = buildUi();
    if (ui) {
      wireEvents();
      // Restore "extra stats" visibility preference
      const open = localStorage.getItem("pw:hemingwayStats") === "open";
      if (open) {
        ui.statsGrid.hidden = false;
        ui.statsToggle.setAttribute("aria-expanded", "true");
        ui.statsToggle.textContent = "Hide extra stats";
      }
      cm.on("change", debouncedRefresh);
    }
    // Re-evaluate highlights whenever the editor is shown/hidden (e.g. the
    // app's Preview toggle), and re-apply marks on return to the editor.
    if (window.MutationObserver) {
      new MutationObserver(() => debouncedRefresh()).observe(
        cm.getWrapperElement(),
        { attributes: true, attributeFilter: ["style"] },
      );
    }
    // Zen mode & theme switches re-evaluate highlight visibility (highlights
    // stay on in Zen mode — only the side panels are hidden).
    if (window.MutationObserver) {
      new MutationObserver(() => debouncedRefresh()).observe(document.body, {
        attributes: true,
        attributeFilter: ["class"],
      });
    }
    refresh();
    return true;
  }

  function boot(tries) {
    if (tries > 300) return; // give up after ~30s
    if (getCm() && el("hwSection")) {
      // give the host app one frame to finish restoring saved content
      setTimeout(() => {
        if (!init()) boot(tries + 1);
      }, 50);
      return;
    }
    setTimeout(() => boot(tries + 1), 100);
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", () => boot(0));
  } else {
    boot(0);
  }

  // Debug / integration API
  window.Hemingway = {
    analyze,
    refresh,
    targets: TARGETS,
    jumpTo,
    get state() {
      return state;
    },
    get last() {
      return lastResult;
    },
  };
})();
