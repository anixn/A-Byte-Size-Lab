(() => {
  "use strict";

  const SVG_NS = "http://www.w3.org/2000/svg";
  const FONT_FAMILY = "Roboto, Arial, Helvetica, sans-serif";
  const FONT_FAMILY_MONO = "Roboto Mono, monospace";
  const FONT_SIZE = 16;
  const NODE_CORNER_RADIUS = 6;
  const DIAGRAM_PADDING = 16;
  const MAX_CANVAS_SIDE = 16384;
  const INDENT = "  ";
  const STORAGE_PREFIX = "mermaid-studio:v1:";
  const MIN_SPLIT = 0.2;
  const MAX_SPLIT = 0.8;

  const TEMPLATES = {
    flowchart: `flowchart TD
  A[Start] --> B{Decision}
  B -->|Yes| C[Action 1]
  B -->|No| D[Action 2]
  C --> E[End]
  D --> E`,
    sequence: `sequenceDiagram
  participant A as Client
  participant B as Server
  A->>B: Request
  B-->>A: Response`,
    class: `classDiagram
  class Animal {
    +String name
    +eat()
  }
  class Dog {
    +bark()
  }
  Animal <|-- Dog`,
    er: `erDiagram
  CUSTOMER ||--o{ ORDER : places
  ORDER ||--|{ LINE_ITEM : contains
  CUSTOMER {
    string name
    string email
  }
  ORDER {
    int id
    date created
  }`,
    state: `stateDiagram-v2
  [*] --> Idle
  Idle --> Running: start
  Running --> Paused: pause
  Paused --> Running: resume
  Running --> [*]: finish`,
    gantt: `gantt
  title Project Plan
  dateFormat YYYY-MM-DD
  section Planning
    Research :a1, 2026-01-01, 5d
    Design :a2, after a1, 4d
  section Build
    Develop :b1, after a2, 10d
    Test :b2, after b1, 5d`,
    pie: `pie title Project Time
  "Design" : 30
  "Development" : 50
  "Testing" : 20`,
    gitgraph: `gitGraph
  commit
  branch develop
  checkout develop
  commit
  checkout main
  merge develop
  commit`,
    journey: `journey
  title My working day
  section Morning
    Wake up: 3: Me
    Breakfast: 4: Me
    Commute: 2: Me
  section Work
    Code: 5: Me
    Meet: 3: Me`,
    quadrant: `quadrantChart
  title Reach and engagement
  x-axis Low Reach --> High Reach
  y-axis Low Engagement --> High Engagement
  quadrant-1 Expand
  quadrant-2 Promote
  quadrant-3 Re-evaluate
  quadrant-4 Improve
  Campaign A: [0.3, 0.6]
  Campaign B: [0.7, 0.8]
  Campaign C: [0.5, 0.4]`,
    timeline: `timeline
  title Project Milestones
  2025 : Kickoff
       : Planning
  2026 : Build
       : Launch`,
    mindmap: `mindmap
  root((Diagram Studio))
    Editor
      Templates
      Find and Replace
    Preview
      Themes
      Export
    Import
      MMD`,
    styled: `flowchart TD
  A([Start]) --> B{Decision}
  B -->|Yes| C[Action 1]
  B -->|No| D[Action 2]
  C --> E([Done])
  D --> E
  classDef start fill:#e0f2fe,stroke:#0284c7,stroke-width:2px,color:#0c4a6e
  classDef decision fill:#fef3c7,stroke:#d97706,stroke-width:2px,color:#78350f
  classDef action fill:#dcfce7,stroke:#16a34a,stroke-width:2px,color:#14532d
  classDef done fill:#ede9fe,stroke:#7c3aed,stroke-width:2px,color:#4c1d95
  class A start
  class B decision
  class C,D action
  class E done`,
    themedOcean: `flowchart LR
  A[Idea] --> B{Validate}
  B -->|Yes| C[Build]
  B -->|No| D[Revise]
  C --> E([Ship])
  D --> B
  classDef base fill:#e6f4fa,stroke:#0f7ea8,stroke-width:2px,color:#102a3a
  classDef accent fill:#0f7ea8,stroke:#0b5f7e,stroke-width:2px,color:#ffffff
  classDef good fill:#d1fae5,stroke:#059669,stroke-width:2px,color:#064e3b
  class A,B,D base
  class C accent
  class E good
  style B fill:#cfeaf7,stroke:#1c5d7a,color:#102a3a,stroke-width:2px`,
    themedSunset: `flowchart TD
  A([Start]) --> B{Ready?}
  B -->|Yes| C[Build]
  B -->|No| D[Plan]
  C --> E([Launch])
  D --> B
  classDef warm fill:#ffeadb,stroke:#e05a2b,stroke-width:2px,color:#3a1f1f
  classDef deep fill:#e05a2b,stroke:#a63a17,stroke-width:2px,color:#fffaf5
  classDef gold fill:#f7c873,stroke:#c98a1b,stroke-width:2px,color:#3a1f1f
  class A,D warm
  class B gold
  class C,E deep`,
  };

  const TEMPLATE_LABELS = {
    flowchart: "Flowchart",
    sequence: "Sequence",
    class: "Class",
    er: "ER diagram",
    state: "State",
    gantt: "Gantt",
    pie: "Pie",
    gitgraph: "Git graph",
    journey: "User journey",
    quadrant: "Quadrant",
    timeline: "Timeline",
    mindmap: "Mindmap",
    styled: "Styled flowchart",
    themedOcean: "Ocean themed",
    themedSunset: "Sunset themed",
  };

  const TEMPLATE_THEME = {
    themedOcean: "ocean",
    themedSunset: "sunset",
  };

  const COLOR_PATTERN =
    /#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{4}|[0-9a-fA-F]{3})\b|rgba?\(\s*[\d.]+\s*[, ]\s*[\d.]+\s*[, ]\s*[\d.]+(?:\s*[,/]\s*[\d.]+%?)?\s*\)|hsla?\(\s*[\d.]+\s*[, ]\s*[\d.]+%\s*[, ]\s*[\d.]+%(?:\s*[,/]\s*[\d.]+%?)?\s*\)/g;
  const ZOOM_MIN = 0.25;
  const ZOOM_MAX = 6;

  // Colour presets, applied as Pele's --pele-* CSS variables and baked into
  // the exported SVG/PNG so the files are self-contained.
  const DEFAULT_SERIES = [
    "#4c78a8",
    "#f58518",
    "#54a24b",
    "#e45756",
    "#72b7b2",
    "#eeca3b",
    "#b279a2",
    "#9d755d",
  ];

  const THEMES = {
    neutral: {
      label: "Neutral",
      bg: "#ffffff",
      fg: "#1f1f1f",
      muted: "#6e6e6e",
      line: "#1f1f1f",
      surface: "#f3f3f3",
      surfaceAlt: "#e6e6e6",
      border: "#8a8a8a",
      accent: "#5b7bd5",
      critical: "#e45756",
      series: DEFAULT_SERIES,
    },
    default: {
      label: "Default",
      bg: "#ffffff",
      fg: "#333333",
      muted: "#666666",
      line: "#333333",
      surface: "#ececff",
      surfaceAlt: "#ffffde",
      border: "#9370db",
      accent: "#7b68ee",
      critical: "#e45756",
      series: DEFAULT_SERIES,
    },
    forest: {
      label: "Forest",
      bg: "#ffffff",
      fg: "#22301f",
      muted: "#4a6b4f",
      line: "#2f6b2f",
      surface: "#cde498",
      surfaceAlt: "#e8f7d4",
      border: "#13540c",
      accent: "#2e7d32",
      critical: "#b3261e",
      series: DEFAULT_SERIES,
    },
    dark: {
      label: "Dark",
      bg: "#14171c",
      fg: "#e6e6e6",
      muted: "#a3aab8",
      line: "#c3cbd8",
      surface: "#262b36",
      surfaceAlt: "#1e222b",
      border: "#5a6578",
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
    ocean: {
      label: "Ocean",
      bg: "#ffffff",
      fg: "#102a3a",
      muted: "#4d6b7d",
      line: "#1c5d7a",
      surface: "#e6f4fa",
      surfaceAlt: "#cfeaf7",
      border: "#6fb3d2",
      accent: "#0f7ea8",
      critical: "#d64545",
      series: [
        "#0f7ea8",
        "#f58518",
        "#54a24b",
        "#e45756",
        "#72b7b2",
        "#eeca3b",
        "#b279a2",
        "#9d755d",
      ],
    },
    sunset: {
      label: "Sunset",
      bg: "#fffaf5",
      fg: "#3a1f1f",
      muted: "#7c5a52",
      line: "#8a3b2e",
      surface: "#ffeadb",
      surfaceAlt: "#ffd9c2",
      border: "#d98c6a",
      accent: "#e05a2b",
      critical: "#c62828",
      series: [
        "#e05a2b",
        "#f2a541",
        "#d9534f",
        "#8b5e3c",
        "#f7c873",
        "#b56576",
        "#6d597a",
        "#355070",
      ],
    },
    mono: {
      label: "Mono",
      bg: "#ffffff",
      fg: "#111111",
      muted: "#555555",
      line: "#111111",
      surface: "#f5f5f5",
      surfaceAlt: "#ebebeb",
      border: "#777777",
      accent: "#333333",
      critical: "#b00020",
      series: [
        "#111111",
        "#555555",
        "#888888",
        "#aaaaaa",
        "#333333",
        "#666666",
        "#999999",
        "#cccccc",
      ],
    },
    pastel: {
      label: "Pastel",
      bg: "#fffdf8",
      fg: "#3b3450",
      muted: "#6f6884",
      line: "#6a5d8c",
      surface: "#f3ecff",
      surfaceAlt: "#e8f7f4",
      border: "#b9a7e0",
      accent: "#8b6fd6",
      critical: "#d9534f",
      series: [
        "#8b6fd6",
        "#f49cbb",
        "#6ec6ca",
        "#f7c873",
        "#b8a1e3",
        "#8fd6b4",
        "#f2a6a6",
        "#9bb7e0",
      ],
    },
    midnight: {
      label: "Midnight",
      bg: "#0f172a",
      fg: "#e2e8f0",
      muted: "#94a3b8",
      line: "#cbd5e1",
      surface: "#1e293b",
      surfaceAlt: "#172033",
      border: "#475569",
      accent: "#38bdf8",
      critical: "#f87171",
      series: [
        "#38bdf8",
        "#a78bfa",
        "#34d399",
        "#fbbf24",
        "#fb7185",
        "#22d3ee",
        "#c084fc",
        "#f472b6",
      ],
    },
  };

  // localStorage can throw in private mode or when storage is disabled.
  const storage = {
    get(key) {
      try {
        return window.localStorage.getItem(STORAGE_PREFIX + key);
      } catch (error) {
        return null;
      }
    },
    set(key, value) {
      try {
        window.localStorage.setItem(STORAGE_PREFIX + key, String(value));
      } catch (error) {
        /* ignore */
      }
    },
  };

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function setButtonLabel(button, text) {
    const label = button.querySelector(".btn-label");
    if (label) label.textContent = text;
    else button.textContent = text;
  }

  const preview = document.getElementById("preview");
  const previewSection = document.querySelector(".preview-section");
  const meta = document.getElementById("diagram-meta");
  const themeMenu = document.getElementById("theme-menu");
  const themeToggle = document.getElementById("theme-toggle");
  const themeCurrentPreview = document.getElementById("theme-current-preview");
  const themeCurrentName = document.getElementById("theme-current-name");
  const templateMenu = document.getElementById("template-menu");
  const templateToggle = document.getElementById("template-toggle");
  const themeButtons = [];
  const scaleSelect = document.getElementById("res-factor-select");
  const fontSizeSelect = document.getElementById("font-size-select");
  const paddingSelect = document.getElementById("padding-select");
  const wrapBtn = document.getElementById("wrap-btn");
  const findBtn = document.getElementById("find-btn");
  const importBtn = document.getElementById("import-btn");
  const importFile = document.getElementById("import-file");
  const transparentBtn = document.getElementById("transparent-btn");
  const fitBtn = document.getElementById("fit-btn");
  const fullscreenBtn = document.getElementById("fullscreen-btn");
  const togglePreviewBtn = document.getElementById("toggle-preview-btn");
  const copyPngBtn = document.getElementById("copy-png-btn");
  const zoomLevel = document.getElementById("zoom-level");
  const resetZoomBtn = document.getElementById("reset-zoom-btn");
  const helpBtn = document.getElementById("help-btn");
  const shortcutsModal = document.getElementById("shortcuts-modal");
  const closeShortcutsBtn = document.getElementById("close-shortcuts-btn");
  const colorPopup = document.getElementById("color-popup");
  const colorPopupNative = document.getElementById("color-popup-native");
  const colorPopupText = document.getElementById("color-popup-text");
  const colorPopupPalette = document.getElementById("color-popup-palette");
  const splitter = document.getElementById("splitter");
  const workspace = document.getElementById("workspace");
  const stackedQuery = window.matchMedia("(max-width: 900px)");

  let renderVersion = 0;
  let current = null; // { svg, width, height, background, type }
  let activeTheme = storage.get("theme") || "neutral";
  if (!Object.prototype.hasOwnProperty.call(THEMES, activeTheme)) {
    activeTheme = "neutral";
  }
  let wrapEnabled = storage.get("wrap") !== "off";
  let fitEnabled = storage.get("fit") !== "off";
  let transparentEnabled = storage.get("transparent") === "on";
  let paddingValue = storage.get("padding") === "4" ? 4 : DIAGRAM_PADDING;
  let previewFullscreen = false;
  let previewCollapsed = storage.get("collapsed") === "on";
  let copyTimer = null;
  let errorLine = null;
  let openDropdownState = null;
  let zoom = 1;
  let panX = 0;
  let panY = 0;
  let panPointerId = null;
  let panStartX = 0;
  let panStartY = 0;
  let panOriginX = 0;
  let panOriginY = 0;
  let colorMarks = [];
  let colorRanges = [];
  let colorPaintFrame = null;
  let activeColorEdit = null;
  let splitWide = clamp(
    Number.parseFloat(storage.get("split")) || 0.5,
    MIN_SPLIT,
    MAX_SPLIT
  );
  // Stacked layouts give the preview a little more room by default.
  let splitStacked = clamp(
    Number.parseFloat(storage.get("splitStacked")) || 0.42,
    MIN_SPLIT,
    MAX_SPLIT
  );
  let dragPointerId = null;
  let changeTimer = null;

  // ----- Editor setup -------------------------------------------------------

  const textarea = document.getElementById("editor");
  const DEFAULT_SOURCE = textarea.value.replace(/\r\n?/g, "\n").trim();

  const editorMode =
    window.CodeMirror &&
    window.CodeMirror.modes &&
    window.CodeMirror.modes.mermaid
      ? "mermaid"
      : "text/plain";

  function insertIndent(cm) {
    if (cm.somethingSelected()) {
      cm.indentSelection("add");
      return;
    }
    const cursor = cm.getCursor();
    const before = cm.getLine(cursor.line).slice(0, cursor.ch);
    if (before.trim() === "") {
      cm.execCommand("indentMore");
    } else {
      cm.replaceSelection(
        INDENT.slice(0, cm.getOption("indentUnit") || INDENT.length),
        "end"
      );
    }
  }

  const editor = CodeMirror.fromTextArea(textarea, {
    mode: editorMode,
    lineNumbers: true,
    styleActiveLine: true,
    matchBrackets: true,
    autoCloseBrackets: true,
    theme: "default",
    indentUnit: INDENT.length,
    tabSize: INDENT.length,
    indentWithTabs: false,
    lineWrapping: wrapEnabled,
    extraKeys: {
      Tab: insertIndent,
      "Shift-Tab": function (cm) {
        cm.indentSelection("subtract");
      },
      "Ctrl-F": "findPersistent",
      "Cmd-F": "findPersistent",
      "Ctrl-H": "replace",
      "Cmd-Alt-F": "replace",
      "Ctrl-G": "findNext",
      "Shift-Ctrl-G": "findPrev",
      "Shift-Cmd-G": "findPrev",
    },
  });
  editor.setSize("100%", "100%");

  const savedSource = storage.get("source");
  if (savedSource !== null) {
    editor.setValue(savedSource);
  }

  // Inline colour previews for hex / rgb / hsl values in style blocks.
  const colorCanvas = document.createElement("canvas");
  colorCanvas.width = 1;
  colorCanvas.height = 1;
  const colorCtx = colorCanvas.getContext("2d", {
    willReadFrequently: true,
  });

  function isDarkColor(value) {
    if (!colorCtx) return false;
    try {
      colorCtx.clearRect(0, 0, 1, 1);
      colorCtx.fillStyle = "#000000";
      colorCtx.fillStyle = value;
      colorCtx.fillRect(0, 0, 1, 1);
      const data = colorCtx.getImageData(0, 0, 1, 1).data;
      return data[0] * 0.299 + data[1] * 0.587 + data[2] * 0.114 < 140;
    } catch (error) {
      return false;
    }
  }

  function paintColorPreviewNodes() {
    colorPaintFrame = null;
    const nodes = editor
      .getWrapperElement()
      .querySelectorAll(".cm-color-preview");
    nodes.forEach((node) => {
      const value = node.textContent.trim();
      if (!value || node.dataset.previewColor === value) return;
      node.dataset.previewColor = value;
      node.style.backgroundColor = value;
      node.style.color = isDarkColor(value) ? "#ffffff" : "#111111";
    });
  }

  function scheduleColorPreviewPaint() {
    if (colorPaintFrame !== null) return;
    colorPaintFrame = window.requestAnimationFrame(paintColorPreviewNodes);
  }

  function updateColorPreviews() {
    colorMarks.forEach((mark) => mark.clear());
    colorMarks = [];
    colorRanges = [];
    const lines = editor.getValue().split("\n");
    lines.forEach((line, lineIndex) => {
      COLOR_PATTERN.lastIndex = 0;
      let match = COLOR_PATTERN.exec(line);
      while (match) {
        const from = { line: lineIndex, ch: match.index };
        const to = {
          line: lineIndex,
          ch: match.index + match[0].length,
        };
        colorMarks.push(
          editor.markText(from, to, {
            className: "cm-color-preview",
            inclusive: false,
          })
        );
        colorRanges.push({
          line: lineIndex,
          from: match.index,
          to: match.index + match[0].length,
          value: match[0],
        });
        match = COLOR_PATTERN.exec(line);
      }
    });
    scheduleColorPreviewPaint();
  }

  function normalizeColor(value) {
    if (!value) return null;
    if (
      window.CSS &&
      typeof window.CSS.supports === "function" &&
      !window.CSS.supports("color", value)
    ) {
      return null;
    }
    if (!colorCtx) return null;
    try {
      colorCtx.clearRect(0, 0, 1, 1);
      colorCtx.fillStyle = "#000000";
      colorCtx.fillStyle = value;
      colorCtx.fillRect(0, 0, 1, 1);
      const data = colorCtx.getImageData(0, 0, 1, 1).data;
      const r = data[0];
      const g = data[1];
      const b = data[2];
      const hex =
        "#" +
        [r, g, b]
          .map((channel) => channel.toString(16).padStart(2, "0"))
          .join("");
      return { r, g, b, hex };
    } catch (error) {
      return null;
    }
  }

  function formatPickedColor(r, g, b) {
    const toHex = (channel) => channel.toString(16).padStart(2, "0");
    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
  }

  function findColorRangeAt(line, ch) {
    return (
      colorRanges.find(
        (range) => range.line === line && ch >= range.from && ch <= range.to
      ) || null
    );
  }

  function renderColorPalette() {
    const theme = getTheme(activeTheme);
    const sections = [
      {
        label: "Theme",
        colors: [
          theme.accent,
          theme.critical,
          theme.series[0],
          theme.series[1],
          theme.series[2],
          theme.series[3],
          theme.series[4],
          theme.series[5],
        ],
      },
      {
        label: "Colors",
        colors: [
          // Neutrals
          "#ffffff",
          "#f8fafc",
          "#e2e8f0",
          "#cbd5e1",
          "#94a3b8",
          "#64748b",
          "#334155",
          "#0f172a",
          // Reds → oranges
          "#fecaca",
          "#f87171",
          "#ef4444",
          "#dc2626",
          "#b91c1c",
          "#fb923c",
          "#f97316",
          "#f59e0b",
          // Yellows → greens → teals
          "#fde68a",
          "#facc15",
          "#a3e635",
          "#4ade80",
          "#22c55e",
          "#16a34a",
          "#2dd4bf",
          "#14b8a6",
          // Cyans → blues → indigos
          "#67e8f9",
          "#06b6d4",
          "#0ea5e9",
          "#3b82f6",
          "#2563eb",
          "#1d4ed8",
          "#6366f1",
          "#4f46e5",
          // Purples → pinks
          "#c4b5fd",
          "#a855f7",
          "#9333ea",
          "#d946ef",
          "#ec4899",
          "#f43f5e",
          "#e11d48",
          "#881337",
        ],
      },
    ];

    colorPopupPalette.replaceChildren();
    sections.forEach((section) => {
      const wrap = document.createElement("div");
      wrap.className = "color-palette-section";

      const label = document.createElement("span");
      label.className = "color-palette-label";
      label.textContent = section.label;

      const grid = document.createElement("div");
      grid.className = "color-palette-grid";

      section.colors.forEach((color) => {
        const parsed = normalizeColor(color);
        if (!parsed) return;
        const swatch = document.createElement("button");
        swatch.type = "button";
        swatch.className = "color-palette-swatch";
        swatch.dataset.color = parsed.hex;
        swatch.style.setProperty("--swatch-color", parsed.hex);
        swatch.title = parsed.hex;
        swatch.setAttribute("aria-label", `Use ${parsed.hex}`);
        swatch.addEventListener("click", () => {
          colorPopupNative.value = parsed.hex;
          updateActiveColor(parsed.r, parsed.g, parsed.b);
        });
        grid.appendChild(swatch);
      });

      wrap.append(label, grid);
      colorPopupPalette.appendChild(wrap);
    });
    updatePaletteSelection();
  }

  function updatePaletteSelection() {
    if (colorPopup.hidden) return;
    let currentHex = null;
    if (activeColorEdit) {
      const parsed = normalizeColor(activeColorEdit.value);
      currentHex = parsed ? parsed.hex.toLowerCase() : null;
    }
    colorPopupPalette
      .querySelectorAll(".color-palette-swatch")
      .forEach((swatch) => {
        swatch.classList.toggle(
          "is-current",
          currentHex !== null && swatch.dataset.color === currentHex
        );
      });
  }

  function replaceActiveColor(value) {
    if (!activeColorEdit || value === activeColorEdit.value) return;
    const lineText = editor.getLine(activeColorEdit.line);
    if (
      !lineText ||
      activeColorEdit.from > lineText.length ||
      activeColorEdit.to > lineText.length
    ) {
      return;
    }
    editor.replaceRange(
      value,
      { line: activeColorEdit.line, ch: activeColorEdit.from },
      { line: activeColorEdit.line, ch: activeColorEdit.to }
    );
    activeColorEdit.to = activeColorEdit.from + value.length;
    activeColorEdit.value = value;
    colorPopupText.value = value;
    updatePaletteSelection();
  }

  function updateActiveColor(r, g, b) {
    replaceActiveColor(formatPickedColor(r, g, b));
  }

  function openColorPopup(range, rect) {
    const parsed = normalizeColor(range.value);
    if (!parsed) return;
    closeDropdowns();
    activeColorEdit = {
      line: range.line,
      from: range.from,
      to: range.to,
      value: range.value,
    };
    colorPopupNative.value = parsed.hex;
    colorPopupText.value = parsed.hex;
    colorPopup.hidden = false;
    renderColorPalette();
    const popupRect = colorPopup.getBoundingClientRect();
    let left = rect.left;
    let top = rect.bottom + 6;
    if (left + popupRect.width > window.innerWidth - 8) {
      left = window.innerWidth - popupRect.width - 8;
    }
    if (top + popupRect.height > window.innerHeight - 8) {
      top = rect.top - popupRect.height - 6;
    }
    colorPopup.style.left = `${Math.max(8, Math.round(left))}px`;
    colorPopup.style.top = `${Math.max(8, Math.round(top))}px`;
  }

  function closeColorPopup() {
    if (colorPopup.hidden) return;
    colorPopup.hidden = true;
    activeColorEdit = null;
  }

  editor.on("changes", updateColorPreviews);
  editor.on("update", scheduleColorPreviewPaint);
  updateColorPreviews();

  editor.getWrapperElement().addEventListener("click", (event) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const colorNode = target.closest(".cm-color-preview");
    if (!colorNode) return;
    const coords = editor.coordsChar({
      left: event.clientX,
      top: event.clientY,
    });
    let range = findColorRangeAt(coords.line, coords.ch);
    if (!range) {
      const text = colorNode.textContent.trim();
      range = colorRanges.find(
        (item) => item.line === coords.line && item.value === text
      );
    }
    if (!range) return;
    event.preventDefault();
    event.stopPropagation();
    openColorPopup(range, colorNode.getBoundingClientRect());
  });

  // Restore saved scale, font size and padding choices.
  const savedScale = storage.get("scale");
  if (
    savedScale &&
    Array.prototype.some.call(
      scaleSelect.options,
      (option) => option.value === savedScale
    )
  ) {
    scaleSelect.value = savedScale;
  }
  const savedFontSize = storage.get("fontSize");
  if (
    savedFontSize &&
    Array.prototype.some.call(
      fontSizeSelect.options,
      (option) => option.value === savedFontSize
    )
  ) {
    fontSizeSelect.value = savedFontSize;
  }
  paddingSelect.value = paddingValue === 4 ? "4" : "16";

  // ----- Diagram rendering --------------------------------------------------

  function waitForFonts() {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    const timeout = new Promise((resolve) => setTimeout(resolve, 2000));
    const loaded = document.fonts
      .load(`${FONT_SIZE}px Roboto`)
      .then(() => document.fonts.ready)
      .catch(() => undefined);
    return Promise.race([loaded, timeout]);
  }

  function getTheme(name) {
    return Object.prototype.hasOwnProperty.call(THEMES, name)
      ? THEMES[name]
      : THEMES.neutral;
  }

  function themeVariables(theme) {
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
      "--pele-radius": `${NODE_CORNER_RADIUS}px`,
      "--pele-font": FONT_FAMILY,
      "--pele-font-mono": FONT_FAMILY_MONO,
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

  const VAR_PATTERN = /var\(\s*(--[A-Za-z0-9_-]+)\s*(?:,\s*([^()]*))?\)/g;

  function resolveValue(value, vars) {
    let result = value;
    for (let pass = 0; pass < 12 && result.includes("var("); pass += 1) {
      const nextPass = result.replace(
        VAR_PATTERN,
        (match, name, fallback) => {
          if (Object.prototype.hasOwnProperty.call(vars, name)) {
            return vars[name];
          }
          return fallback !== undefined ? fallback.trim() : match;
        }
      );
      if (nextPass === result) break;
      result = nextPass;
    }
    return result;
  }

  function parseStyle(style) {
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

  function readViewBox(svg) {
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

  // Turn Pele's SVG into a clean, standalone document:
  //  - bake every CSS variable (theme colours, radius, fonts) to literal values
  //  - convert `rx: var(--_r)` styles into rx/ry attributes so any SVG tool
  //    shows the rounded node corners
  //  - drop data-* bookkeeping attributes
  //  - add an explicit background rect (unless transparent) and integer size
  function prepareSvg(svgString, theme, transparent) {
    const doc = new DOMParser().parseFromString(svgString, "image/svg+xml");
    const svg = doc.documentElement;
    if (
      !svg ||
      svg.localName !== "svg" ||
      doc.getElementsByTagName("parsererror").length
    ) {
      throw new Error("The renderer returned invalid SVG.");
    }

    const vars = themeVariables(theme);

    // The root style attribute declares Pele's internal variables
    // (--_bg, --_fg, --_r, ...) and the base font/color rules.
    const rootDeclarations = parseStyle(svg.getAttribute("style") || "");
    rootDeclarations.forEach(([property, value]) => {
      if (property.startsWith("--")) vars[property] = value;
    });
    const rootKept = [];
    rootDeclarations.forEach(([property, value]) => {
      if (!property.startsWith("--")) {
        if (
          transparent &&
          (property === "background" || property === "background-color")
        ) {
          return;
        }
        rootKept.push(`${property}:${resolveValue(value, vars)}`);
      }
    });
    if (rootKept.length) {
      svg.setAttribute("style", rootKept.join(";"));
    } else {
      svg.removeAttribute("style");
    }
    svg.setAttribute("font-family", FONT_FAMILY);
    svg.setAttribute("font-size", String(FONT_SIZE));

    const elements = [svg, ...svg.querySelectorAll("*")];
    elements.forEach((element) => {
      Array.from(element.attributes).forEach((attribute) => {
        const name = attribute.name;
        if (name.startsWith("data-")) {
          element.removeAttribute(name);
        } else if (name !== "style" && attribute.value.includes("var(")) {
          element.setAttribute(name, resolveValue(attribute.value, vars));
        }
      });

      if (element === svg) return;
      const style = element.getAttribute("style");
      if (style === null) return;

      const kept = [];
      parseStyle(style).forEach(([property, value]) => {
        const resolved = resolveValue(value, vars);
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

    // White (or theme) page background so the preview and exported files match.
    // When transparent, omit the rect entirely so exports keep real alpha.
    if (!transparent) {
      const background = doc.createElementNS(SVG_NS, "rect");
      background.setAttribute("width", "100%");
      background.setAttribute("height", "100%");
      background.setAttribute("fill", theme.bg);
      svg.insertBefore(background, svg.firstChild);
    }

    const viewBox = readViewBox(svg);
    if (!viewBox) {
      throw new Error("The rendered diagram has no valid viewBox.");
    }
    const width = Math.max(1, Math.ceil(viewBox.width));
    const height = Math.max(1, Math.ceil(viewBox.height));
    svg.setAttribute("width", String(width));
    svg.setAttribute("height", String(height));
    svg.setAttribute("preserveAspectRatio", "xMidYMid meet");

    return { svg, width, height, background: transparent ? null : theme.bg };
  }

  function clearErrorLine() {
    if (errorLine === null) return;
    editor.removeLineClass(errorLine, "background", "cm-error-line");
    editor.removeLineClass(errorLine, "gutter", "cm-error-gutter");
    errorLine = null;
  }

  function detectErrorLine(error) {
    if (error && typeof error.line === "number") return error.line - 1;
    if (error && typeof error.lineNumber === "number") {
      return error.lineNumber - 1;
    }
    const message = error && error.message ? error.message : String(error);
    const match =
      message.match(/\bline\s*[:#]?\s*(\d+)/i) ||
      message.match(/\((\d+):\d+\)/) ||
      message.match(/:(\d+):\d+/);
    if (!match) return null;
    return Number.parseInt(match[1], 10) - 1;
  }

  function markErrorLine(error) {
    clearErrorLine();
    const index = detectErrorLine(error);
    if (!Number.isFinite(index) || index < 0 || index >= editor.lineCount()) {
      return;
    }
    errorLine = index;
    editor.addLineClass(index, "background", "cm-error-line");
    editor.addLineClass(index, "gutter", "cm-error-gutter");
  }

  function showRenderError(error) {
    current = null;
    meta.textContent = "render error";
    markErrorLine(error);
    const box = document.createElement("pre");
    box.className = "error";
    const message = error && error.message ? error.message : String(error);
    box.textContent = "Unable to render diagram:\n" + message;
    preview.replaceChildren(box);
  }

  function fitScale() {
    if (!current) return 1;
    const style = getComputedStyle(preview);
    const innerWidth =
      preview.clientWidth -
      (Number.parseFloat(style.paddingLeft) || 0) -
      (Number.parseFloat(style.paddingRight) || 0);
    const innerHeight =
      preview.clientHeight -
      (Number.parseFloat(style.paddingTop) || 0) -
      (Number.parseFloat(style.paddingBottom) || 0);
    if (innerWidth <= 0 || innerHeight <= 0) return 1;
    return Math.min(innerWidth / current.width, innerHeight / current.height);
  }

  function updateMeta() {
    if (!current) return;
    meta.textContent = `${current.type} · ${current.width} × ${current.height} px`;
  }

  function applyPreviewTransform() {
    const svg = preview.querySelector("svg");
    if (svg) {
      svg.style.transform = `translate(${panX}px, ${panY}px) scale(${zoom})`;
    }
    if (zoomLevel) {
      zoomLevel.textContent = `${Math.round(zoom * 100)}%`;
    }
  }

  function setZoom(value) {
    zoom = clamp(value, ZOOM_MIN, ZOOM_MAX);
    applyPreviewTransform();
  }

  function resetZoom() {
    zoom = 1;
    panX = 0;
    panY = 0;
    applyPreviewTransform();
  }

  // Preview diagram
  async function previewDiagram() {
    const version = ++renderVersion;
    const source = editor.getValue();
    const theme = getTheme(activeTheme);

    try {
      await waitForFonts();
      if (version !== renderVersion) return;

      if (!window.pele || typeof window.pele.render !== "function") {
        throw new Error(
          "The Pele renderer failed to load. Check your connection and reload the page."
        );
      }

      const result = window.pele.render(source, {
        responsive: false,
        autoDirection: false,
        idPrefix: "diagram",
        fontFamily: FONT_FAMILY,
        fontFamilyMono: FONT_FAMILY_MONO,
        fontSize: FONT_SIZE,
        padding: paddingValue,
        // Default look: rounded nodes (via --pele-radius) and stepped
        // (orthogonal) connectors. Frontmatter/directives in the diagram
        // override these defaults.
        config: {
          flowchart: {
            curve: "stepAfter",
          },
        },
      });

      const prepared = prepareSvg(result.svg, theme, transparentEnabled);
      if (version !== renderVersion) return;

      const svg = document.importNode(prepared.svg, true);
      current = {
        svg,
        width: prepared.width,
        height: prepared.height,
        background: prepared.background,
        type: result.type || "diagram",
      };
      preview.replaceChildren(svg);
      clearErrorLine();
      preview.classList.toggle("transparent", transparentEnabled);
      applyPreviewTransform();
      updateMeta();
    } catch (error) {
      if (version !== renderVersion) return;
      showRenderError(error);
    }
  }

  function runPreview() {
    if (changeTimer !== null) {
      window.clearTimeout(changeTimer);
      changeTimer = null;
    }
    storage.set("source", editor.getValue());
    previewDiagram();
  }

  function schedulePreview() {
    if (changeTimer !== null) window.clearTimeout(changeTimer);
    changeTimer = window.setTimeout(() => {
      changeTimer = null;
      storage.set("source", editor.getValue());
      previewDiagram();
    }, 250);
  }

  // ----- Line wrap toggle ---------------------------------------------------

  function setWrap(enabled, persist) {
    wrapEnabled = enabled;
    editor.setOption("lineWrapping", enabled);
    wrapBtn.setAttribute("aria-pressed", String(enabled));
    if (persist) storage.set("wrap", enabled ? "on" : "off");
    if (typeof editor.refresh === "function") editor.refresh();
  }

  // ----- Theme, transparency, font size ------------------------------------

  function setTheme(name, persist, render) {
    if (!Object.prototype.hasOwnProperty.call(THEMES, name)) {
      name = "neutral";
    }
    activeTheme = name;
    const theme = THEMES[name];
    themeButtons.forEach((button) => {
      button.setAttribute(
        "aria-selected",
        String(button.dataset.theme === name)
      );
    });
    if (themeCurrentPreview) {
      themeCurrentPreview.style.setProperty("--sw-bg", theme.bg);
      themeCurrentPreview.style.setProperty("--sw-surface", theme.surface);
      themeCurrentPreview.style.setProperty("--sw-accent", theme.accent);
      themeCurrentPreview.style.setProperty("--sw-line", theme.line);
      themeCurrentPreview.style.setProperty("--sw-border", theme.border);
    }
    if (themeCurrentName) {
      themeCurrentName.textContent = theme.label || name;
    }
    if (persist) storage.set("theme", name);
    if (render) previewDiagram();
  }

  function setTransparent(enabled, persist, render) {
    transparentEnabled = enabled;
    transparentBtn.setAttribute("aria-pressed", String(enabled));
    preview.classList.toggle("transparent", enabled);
    if (persist) storage.set("transparent", enabled ? "on" : "off");
    if (render) previewDiagram();
  }

  function setFontSize(value, persist) {
    const size = clamp(Number.parseInt(value, 10) || 13, 10, 22);
    fontSizeSelect.value = String(size);
    editor.getWrapperElement().style.fontSize = `${size}px`;
    if (persist) storage.set("fontSize", String(size));
    if (typeof editor.refresh === "function") editor.refresh();
  }

  function insertTemplate(name) {
    if (!Object.prototype.hasOwnProperty.call(TEMPLATES, name)) return;
    editor.setValue(TEMPLATES[name]);
    const lastLine = editor.lineCount() - 1;
    editor.setCursor({
      line: lastLine,
      ch: editor.getLine(lastLine).length,
    });
    const presetTheme = TEMPLATE_THEME[name];
    if (
      presetTheme &&
      Object.prototype.hasOwnProperty.call(THEMES, presetTheme)
    ) {
      setTheme(presetTheme, true, false);
    }
    runPreview();
    editor.focus();
  }

  // ----- Dropdown menus (theme + template previews) ------------------------

  function closeDropdowns() {
    if (!openDropdownState) return;
    openDropdownState.menu.hidden = true;
    openDropdownState.toggle.setAttribute("aria-expanded", "false");
    openDropdownState = null;
  }

  function openDropdown(menu, toggle) {
    closeDropdowns();
    menu.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    const rect = toggle.getBoundingClientRect();
    const menuRect = menu.getBoundingClientRect();
    const left = clamp(
      rect.left,
      4,
      Math.max(4, window.innerWidth - menuRect.width - 4)
    );
    const top = Math.min(
      rect.bottom + 4,
      Math.max(4, window.innerHeight - menuRect.height - 4)
    );
    menu.style.left = `${Math.round(left)}px`;
    menu.style.top = `${Math.round(top)}px`;
    openDropdownState = { menu, toggle };
  }

  function toggleDropdown(menu, toggle) {
    if (openDropdownState && openDropdownState.menu === menu) {
      closeDropdowns();
    } else {
      openDropdown(menu, toggle);
    }
  }

  function buildThemeMenu() {
    Object.keys(THEMES).forEach((name) => {
      const theme = THEMES[name];
      const button = document.createElement("button");
      button.type = "button";
      button.className = "theme-option";
      button.dataset.theme = name;
      button.setAttribute("role", "option");
      button.setAttribute("aria-selected", "false");
      button.title = `${theme.label} theme`;

      const preview = document.createElement("span");
      preview.className = "theme-preview";
      preview.setAttribute("aria-hidden", "true");
      preview.style.setProperty("--sw-bg", theme.bg);
      preview.style.setProperty("--sw-surface", theme.surface);
      preview.style.setProperty("--sw-accent", theme.accent);
      preview.style.setProperty("--sw-line", theme.line);
      preview.style.setProperty("--sw-border", theme.border);

      const label = document.createElement("span");
      label.className = "theme-name";
      label.textContent = theme.label || name;

      button.append(preview, label);
      button.addEventListener("click", () => {
        setTheme(name, true, true);
        closeDropdowns();
      });
      themeMenu.appendChild(button);
      themeButtons.push(button);
    });
  }

  function buildTemplateMenu() {
    Object.keys(TEMPLATES).forEach((name) => {
      const button = document.createElement("button");
      button.type = "button";
      button.className = "template-option";
      button.dataset.template = name;
      button.setAttribute("role", "option");
      button.title = `${TEMPLATE_LABELS[name] || name} template`;

      const label = document.createElement("span");
      label.className = "template-name";
      label.textContent = TEMPLATE_LABELS[name] || name;

      button.append(label);
      button.addEventListener("click", () => {
        insertTemplate(name);
        closeDropdowns();
      });
      templateMenu.appendChild(button);
    });
  }

  // ----- Preview fullscreen / collapse -------------------------------------

  function setFullscreen(enabled) {
    if (enabled && previewCollapsed) setCollapsed(false, false);
    previewFullscreen = enabled;
    previewSection.classList.toggle("is-fullscreen", enabled);
    fullscreenBtn.setAttribute("aria-pressed", String(enabled));
    setButtonLabel(fullscreenBtn, enabled ? "Exit" : "Full");
    fullscreenBtn.title = enabled ? "Exit fullscreen" : "Fullscreen preview";
    window.requestAnimationFrame(() => {
      if (typeof editor.refresh === "function") editor.refresh();
      updateMeta();
    });
  }

  function setCollapsed(enabled, persist) {
    if (enabled && previewFullscreen) setFullscreen(false);
    previewCollapsed = enabled;
    togglePreviewBtn.setAttribute("aria-pressed", String(enabled));
    togglePreviewBtn.title = enabled ? "Show preview" : "Hide preview";
    if (persist) storage.set("collapsed", enabled ? "on" : "off");
    applySplit();
  }

  // ----- Shortcuts help -----------------------------------------------------

  function openShortcuts() {
    closeDropdowns();
    shortcutsModal.hidden = false;
    closeShortcutsBtn.focus();
  }

  function closeShortcuts(restoreFocus) {
    if (shortcutsModal.hidden) return;
    shortcutsModal.hidden = true;
    if (restoreFocus) editor.focus();
  }

  function isTypingTarget(target) {
    if (!(target instanceof Element)) return false;
    if (target.isContentEditable) return true;
    const tag = target.tagName;
    if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") {
      return true;
    }
    return Boolean(target.closest(".CodeMirror"));
  }

  // ----- Fit toggle ---------------------------------------------------------

  function setFit(enabled, persist) {
    fitEnabled = enabled;
    fitBtn.setAttribute("aria-pressed", String(enabled));
    preview.classList.toggle("fit", enabled);
    if (persist) storage.set("fit", enabled ? "on" : "off");
    updateMeta();
  }

  // ----- Resizable split ----------------------------------------------------

  // The editor/preview ratio is remembered separately for side-by-side
  // (wide) and stacked (narrow) layouts.
  function getSplit() {
    return stackedQuery.matches ? splitStacked : splitWide;
  }

  function setSplit(value, persist) {
    const next = clamp(value, MIN_SPLIT, MAX_SPLIT);
    if (stackedQuery.matches) {
      splitStacked = next;
      if (persist) storage.set("splitStacked", next.toFixed(3));
    } else {
      splitWide = next;
      if (persist) storage.set("split", next.toFixed(3));
    }
    return next;
  }

  function applySplit() {
    workspace.classList.toggle("preview-collapsed", previewCollapsed);
    if (previewCollapsed) {
      workspace.style.gridTemplateColumns = "";
      workspace.style.gridTemplateRows = "";
      window.requestAnimationFrame(() => {
        if (typeof editor.refresh === "function") editor.refresh();
        updateMeta();
      });
      return;
    }
    const stacked = stackedQuery.matches;
    const ratio = getSplit();
    splitter.setAttribute("aria-orientation", stacked ? "horizontal" : "vertical");
    splitter.setAttribute("aria-valuenow", String(Math.round(ratio * 100)));
    const tracks = `minmax(0, ${ratio}fr) var(--splitter-size) minmax(0, ${1 - ratio}fr)`;
    if (stacked) {
      workspace.style.gridTemplateColumns = "";
      workspace.style.gridTemplateRows = tracks;
    } else {
      workspace.style.gridTemplateRows = "";
      workspace.style.gridTemplateColumns = tracks;
    }
    window.requestAnimationFrame(() => {
      if (typeof editor.refresh === "function") editor.refresh();
      updateMeta();
    });
  }

  function updateSplitFromPointer(event) {
    const rect = workspace.getBoundingClientRect();
    const stacked = stackedQuery.matches;
    const style = getComputedStyle(workspace);
    const gap = Number.parseFloat(
      stacked ? style.rowGap || style.gap : style.columnGap || style.gap
    ) || 0;
    const splitterSize = stacked ? splitter.offsetHeight : splitter.offsetWidth;
    if (stacked) {
      const available = rect.height - gap * 2 - splitterSize;
      if (available <= 0) return;
      const position = event.clientY - rect.top - gap - splitterSize / 2;
      setSplit(position / available, false);
    } else {
      const available = rect.width - gap * 2 - splitterSize;
      if (available <= 0) return;
      const position = event.clientX - rect.left - gap - splitterSize / 2;
      setSplit(position / available, false);
    }
    applySplit();
  }

  function endDrag(event) {
    if (dragPointerId === null) return;
    if (event && event.pointerId !== undefined && event.pointerId !== dragPointerId) {
      return;
    }
    try {
      if (splitter.hasPointerCapture(dragPointerId)) {
        splitter.releasePointerCapture(dragPointerId);
      }
    } catch (error) {
      /* ignore */
    }
    dragPointerId = null;
    document.body.classList.remove("is-resizing");
    setSplit(getSplit(), true);
    updateMeta();
  }

  splitter.addEventListener("pointerdown", (event) => {
    if (event.button !== undefined && event.button !== 0) return;
    event.preventDefault();
    dragPointerId = event.pointerId;
    try {
      splitter.setPointerCapture(event.pointerId);
    } catch (error) {
      /* ignore */
    }
    document.body.classList.add("is-resizing");
  });

  splitter.addEventListener("pointermove", (event) => {
    if (dragPointerId === null || event.pointerId !== dragPointerId) return;
    updateSplitFromPointer(event);
  });

  splitter.addEventListener("pointerup", endDrag);
  splitter.addEventListener("pointercancel", endDrag);
  splitter.addEventListener("lostpointercapture", endDrag);

  splitter.addEventListener("dblclick", () => {
    setSplit(0.5, true);
    applySplit();
  });

  splitter.addEventListener("keydown", (event) => {
    const stacked = stackedQuery.matches;
    const decreaseKey = stacked ? "ArrowUp" : "ArrowLeft";
    const increaseKey = stacked ? "ArrowDown" : "ArrowRight";
    const step = event.shiftKey ? 0.1 : 0.02;
    let next = getSplit();

    if (event.key === decreaseKey) next -= step;
    else if (event.key === increaseKey) next += step;
    else if (event.key === "Home") next = MIN_SPLIT;
    else if (event.key === "End") next = MAX_SPLIT;
    else if (event.key === "Enter" || event.key === " ") next = 0.5;
    else return;

    event.preventDefault();
    setSplit(next, true);
    applySplit();
  });

  function onBreakpointChange() {
    applySplit();
  }
  if (typeof stackedQuery.addEventListener === "function") {
    stackedQuery.addEventListener("change", onBreakpointChange);
  } else if (typeof stackedQuery.addListener === "function") {
    stackedQuery.addListener(onBreakpointChange);
  }

  // ----- Export -------------------------------------------------------------

  function serializeSvg(svg) {
    const xml = new XMLSerializer().serializeToString(svg);
    return '<?xml version="1.0" encoding="UTF-8"?>\n' + xml;
  }

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // Export SVG
  function exportSVG() {
    if (!current) return;
    const blob = new Blob([serializeSvg(current.svg)], {
      type: "image/svg+xml;charset=utf-8",
    });
    downloadBlob(blob, "diagram.svg");
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () =>
        reject(new Error("Could not rasterize the diagram for PNG export."));
      img.src = url;
    });
  }

  function canvasToBlob(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error("Could not create the PNG file."));
      }, "image/png");
    });
  }

  function getScaleFactor() {
    const factor = Number.parseInt(scaleSelect.value, 10);
    return Number.isFinite(factor) && factor >= 1 ? factor : 1;
  }

  async function createPngBlob(diagram, factor) {
    // Output size is deterministic: natural SVG size × selected scale.
    const width = diagram.width * factor;
    const height = diagram.height * factor;
    if (Math.max(width, height) > MAX_CANVAS_SIDE) {
      throw new Error(
        `PNG would be ${width}×${height}px, exceeding the browser limit of ${MAX_CANVAS_SIDE}px. Use a smaller scale.`
      );
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      throw new Error("Canvas 2D is not supported in this browser.");
    }

    const svgBlob = new Blob([serializeSvg(diagram.svg)], {
      type: "image/svg+xml;charset=utf-8",
    });
    const svgUrl = URL.createObjectURL(svgBlob);

    try {
      const img = await loadImage(svgUrl);
      if (diagram.background) {
        ctx.fillStyle = diagram.background;
        ctx.fillRect(0, 0, width, height);
      }
      ctx.drawImage(img, 0, 0, width, height);
      return await canvasToBlob(canvas);
    } finally {
      URL.revokeObjectURL(svgUrl);
    }
  }

  // Export PNG
  async function exportPNG() {
    if (!current) return;
    const diagram = current;
    const factor = getScaleFactor();
    try {
      const pngBlob = await createPngBlob(diagram, factor);
      downloadBlob(pngBlob, `diagram@${factor}x.png`);
    } catch (error) {
      showRenderError(error);
    }
  }

  async function copyPNG() {
    if (!current) return;
    const diagram = current;
    const factor = getScaleFactor();
    if (copyTimer !== null) window.clearTimeout(copyTimer);
    copyPngBtn.title = "Copy PNG to clipboard";
    setButtonLabel(copyPngBtn, "Copying…");
    try {
      const pngBlob = await createPngBlob(diagram, factor);
      if (
        !navigator.clipboard ||
        typeof navigator.clipboard.write !== "function" ||
        typeof window.ClipboardItem !== "function"
      ) {
        throw new Error(
          "Clipboard image copy is not supported in this browser."
        );
      }
      await navigator.clipboard.write([
        new window.ClipboardItem({ "image/png": pngBlob }),
      ]);
      setButtonLabel(copyPngBtn, "Copied!");
    } catch (error) {
      setButtonLabel(copyPngBtn, "Copy failed");
      copyPngBtn.title =
        error && error.message ? error.message : "Copy PNG failed";
    } finally {
      copyTimer = window.setTimeout(() => {
        copyTimer = null;
        setButtonLabel(copyPngBtn, "Copy PNG");
        copyPngBtn.title = "Copy PNG to clipboard";
      }, 1400);
    }
  }

  function readFileText(file) {
    if (typeof file.text === "function") return file.text();
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ""));
      reader.onerror = () =>
        reject(reader.error || new Error("Could not read file."));
      reader.readAsText(file);
    });
  }

  // ----- Wiring & initial state --------------------------------------------

  editor.on("change", schedulePreview);

  document.getElementById("reset-btn").addEventListener("click", () => {
    editor.setValue(DEFAULT_SOURCE);
    runPreview();
    editor.focus();
  });

  document.getElementById("export-svg-btn").addEventListener("click", exportSVG);
  document.getElementById("export-png-btn").addEventListener("click", exportPNG);
  copyPngBtn.addEventListener("click", copyPNG);

  templateToggle.addEventListener("click", () => {
    toggleDropdown(templateMenu, templateToggle);
  });

  themeToggle.addEventListener("click", () => {
    toggleDropdown(themeMenu, themeToggle);
  });

  document.addEventListener("click", (event) => {
    if (!openDropdownState) return;
    const { menu, toggle } = openDropdownState;
    if (!menu.contains(event.target) && !toggle.contains(event.target)) {
      closeDropdowns();
    }
  });

  findBtn.addEventListener("click", () => {
    editor.focus();
    editor.execCommand("replace");
  });

  fontSizeSelect.addEventListener("change", () => {
    setFontSize(fontSizeSelect.value, true);
  });

  paddingSelect.addEventListener("change", () => {
    paddingValue = paddingSelect.value === "4" ? 4 : DIAGRAM_PADDING;
    storage.set("padding", String(paddingValue));
    previewDiagram();
  });

  transparentBtn.addEventListener("click", () => {
    setTransparent(!transparentEnabled, true, true);
  });

  importBtn.addEventListener("click", () => {
    importFile.value = "";
    importFile.click();
  });

  importFile.addEventListener("change", async () => {
    const file = importFile.files && importFile.files[0];
    if (!file) return;
    try {
      const text = await readFileText(file);
      editor.setValue(text.replace(/\r\n?/g, "\n"));
      runPreview();
      editor.focus();
    } catch (error) {
      setButtonLabel(importBtn, "Failed");
      importBtn.title =
        error && error.message ? error.message : "Import failed";
      window.setTimeout(() => {
        setButtonLabel(importBtn, "Import");
        importBtn.title = "Import a .mmd or .mermaid file";
      }, 1400);
    } finally {
      importFile.value = "";
    }
  });

  fullscreenBtn.addEventListener("click", () => {
    setFullscreen(!previewFullscreen);
  });
  togglePreviewBtn.addEventListener("click", () => {
    setCollapsed(!previewCollapsed, true);
  });

  scaleSelect.addEventListener("change", () => {
    storage.set("scale", scaleSelect.value);
  });

  wrapBtn.addEventListener("click", () => {
    setWrap(!wrapEnabled, true);
  });

  fitBtn.addEventListener("click", () => {
    setFit(!fitEnabled, true);
  });

  resetZoomBtn.addEventListener("click", resetZoom);

  preview.addEventListener(
    "wheel",
    (event) => {
      if (!current) return;
      event.preventDefault();
      const delta = event.deltaY * (event.deltaMode === 1 ? 16 : 1);
      setZoom(zoom * Math.exp(-delta * 0.0012));
    },
    { passive: false }
  );

  preview.addEventListener("pointerdown", (event) => {
    if (!current) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    event.preventDefault();
    panPointerId = event.pointerId;
    panStartX = event.clientX;
    panStartY = event.clientY;
    panOriginX = panX;
    panOriginY = panY;
    preview.classList.add("is-panning");
    try {
      preview.setPointerCapture(event.pointerId);
    } catch (error) {
      /* ignore */
    }
  });

  preview.addEventListener("pointermove", (event) => {
    if (panPointerId === null || event.pointerId !== panPointerId) return;
    panX = panOriginX + (event.clientX - panStartX);
    panY = panOriginY + (event.clientY - panStartY);
    applyPreviewTransform();
  });

  function endPan(event) {
    if (panPointerId === null) return;
    if (
      event &&
      event.pointerId !== undefined &&
      event.pointerId !== panPointerId
    ) {
      return;
    }
    try {
      if (preview.hasPointerCapture(panPointerId)) {
        preview.releasePointerCapture(panPointerId);
      }
    } catch (error) {
      /* ignore */
    }
    panPointerId = null;
    preview.classList.remove("is-panning");
  }

  preview.addEventListener("pointerup", endPan);
  preview.addEventListener("pointercancel", endPan);
  preview.addEventListener("lostpointercapture", endPan);

  colorPopupNative.addEventListener("input", () => {
    const parsed = normalizeColor(colorPopupNative.value);
    if (!parsed) return;
    replaceActiveColor(parsed.hex);
  });

  colorPopupText.addEventListener("input", () => {
    const parsed = normalizeColor(colorPopupText.value.trim());
    if (!parsed) return;
    colorPopupNative.value = parsed.hex;
    replaceActiveColor(parsed.hex);
  });

  document.addEventListener("click", (event) => {
    if (colorPopup.hidden) return;
    if (!colorPopup.contains(event.target)) closeColorPopup();
  });

  helpBtn.addEventListener("click", openShortcuts);
  closeShortcutsBtn.addEventListener("click", () => closeShortcuts(true));
  shortcutsModal.addEventListener("click", (event) => {
    if (event.target === shortcutsModal) closeShortcuts(true);
  });

  // Ctrl/Cmd+Enter renders from anywhere on the page.
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      runPreview();
    } else if (event.altKey && event.key.toLowerCase() === "z") {
      event.preventDefault();
      setWrap(!wrapEnabled, true);
    } else if (
      event.key === "?" &&
      !event.ctrlKey &&
      !event.metaKey &&
      !event.altKey &&
      !isTypingTarget(event.target)
    ) {
      event.preventDefault();
      if (shortcutsModal.hidden) openShortcuts();
      else closeShortcuts(true);
    } else if (event.key === "Escape") {
      if (!colorPopup.hidden) {
        event.preventDefault();
        closeColorPopup();
        editor.focus();
      } else if (!shortcutsModal.hidden) {
        event.preventDefault();
        closeShortcuts(true);
      } else if (openDropdownState) {
        event.preventDefault();
        closeDropdowns();
      } else if (previewFullscreen) {
        event.preventDefault();
        setFullscreen(false);
      }
    }
  });

  window.addEventListener("beforeunload", () => {
    storage.set("source", editor.getValue());
  });

  window.addEventListener("resize", () => {
    closeDropdowns();
    closeColorPopup();
    if (typeof editor.refresh === "function") editor.refresh();
    updateMeta();
  });

  window.addEventListener(
    "scroll",
    (event) => {
      if (!colorPopup.hidden && !colorPopup.contains(event.target)) {
        closeColorPopup();
      }
      if (
        openDropdownState &&
        openDropdownState.menu.contains(event.target)
      ) {
        return;
      }
      closeDropdowns();
    },
    true
  );

  if (typeof ResizeObserver === "function") {
    const resizeObserver = new ResizeObserver(() => updateMeta());
    resizeObserver.observe(preview);
  }

  buildThemeMenu();
  buildTemplateMenu();
  setTheme(activeTheme, false, false);
  setWrap(wrapEnabled, false);
  setTransparent(transparentEnabled, false, false);
  setFontSize(fontSizeSelect.value, false);
  setCollapsed(previewCollapsed, false);
  setFit(fitEnabled, false);
  previewDiagram();
})();
