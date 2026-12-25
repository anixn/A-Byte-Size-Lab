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

  // Colour presets, applied as Pele's --pele-* CSS variables and baked into
  // the exported SVG/PNG so the files are self-contained.
  const THEMES = {
    neutral: {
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
    default: {
      bg: "#ffffff",
      fg: "#333333",
      muted: "#666666",
      line: "#333333",
      surface: "#ececff",
      surfaceAlt: "#ffffde",
      border: "#9370db",
      accent: "#7b68ee",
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
    forest: {
      bg: "#ffffff",
      fg: "#22301f",
      muted: "#4a6b4f",
      line: "#2f6b2f",
      surface: "#cde498",
      surfaceAlt: "#e8f7d4",
      border: "#13540c",
      accent: "#2e7d32",
      critical: "#b3261e",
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

  const preview = document.getElementById("preview");
  const meta = document.getElementById("diagram-meta");
  const themeSelect = document.getElementById("theme-select");
  const scaleSelect = document.getElementById("res-factor-select");
  const fitBtn = document.getElementById("fit-btn");
  const splitter = document.getElementById("splitter");
  const workspace = document.getElementById("workspace");
  const stackedQuery = window.matchMedia("(max-width: 900px)");

  let renderVersion = 0;
  let current = null; // { svg, width, height, background, type }
  let fitEnabled = storage.get("fit") !== "off";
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
    lineWrapping: false,
    extraKeys: {
      Tab: insertIndent,
      "Shift-Tab": function (cm) {
        cm.indentSelection("subtract");
      },
    },
  });
  editor.setSize("100%", "100%");

  const savedSource = storage.get("source");
  if (savedSource !== null) {
    editor.setValue(savedSource);
  }

  // Restore saved theme and PNG scale choices.
  const savedTheme = storage.get("theme");
  if (savedTheme && Object.prototype.hasOwnProperty.call(THEMES, savedTheme)) {
    themeSelect.value = savedTheme;
  }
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
  //  - add an explicit background rect and integer width/height
  function prepareSvg(svgString, theme) {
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
    const background = doc.createElementNS(SVG_NS, "rect");
    background.setAttribute("width", "100%");
    background.setAttribute("height", "100%");
    background.setAttribute("fill", theme.bg);
    svg.insertBefore(background, svg.firstChild);

    const viewBox = readViewBox(svg);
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

  function showRenderError(error) {
    current = null;
    meta.textContent = "render error";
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
    const percent = fitEnabled
      ? Math.max(1, Math.round(fitScale() * 100))
      : 100;
    meta.textContent = `${current.type} · ${current.width} × ${current.height} px · ${percent}%`;
  }

  // Preview diagram
  async function previewDiagram() {
    const version = ++renderVersion;
    const source = editor.getValue();
    const theme = getTheme(themeSelect.value);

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
        padding: DIAGRAM_PADDING,
        // Default look: rounded nodes (via --pele-radius) and stepped
        // (orthogonal) connectors. Frontmatter/directives in the diagram
        // override these defaults.
        config: {
          flowchart: {
            curve: "stepAfter",
          },
        },
      });

      const prepared = prepareSvg(result.svg, theme);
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

  // Export PNG
  async function exportPNG() {
    if (!current) return;
    const diagram = current;

    const factor = Number.parseInt(scaleSelect.value, 10);
    if (!Number.isFinite(factor) || factor < 1) return;

    // Output size is deterministic: natural SVG size × selected scale.
    const width = diagram.width * factor;
    const height = diagram.height * factor;
    if (Math.max(width, height) > MAX_CANVAS_SIDE) {
      showRenderError(
        new Error(
          `PNG would be ${width}×${height}px, exceeding the browser limit of ${MAX_CANVAS_SIDE}px. Use a smaller scale.`
        )
      );
      return;
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      showRenderError(new Error("Canvas 2D is not supported in this browser."));
      return;
    }

    const svgBlob = new Blob([serializeSvg(diagram.svg)], {
      type: "image/svg+xml;charset=utf-8",
    });
    const svgUrl = URL.createObjectURL(svgBlob);

    try {
      const img = await loadImage(svgUrl);
      ctx.fillStyle = diagram.background;
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      const pngBlob = await canvasToBlob(canvas);
      downloadBlob(pngBlob, `diagram@${factor}x.png`);
    } catch (error) {
      showRenderError(error);
    } finally {
      URL.revokeObjectURL(svgUrl);
    }
  }

  // ----- Wiring & initial state --------------------------------------------

  editor.on("change", schedulePreview);

  document
    .getElementById("preview-btn")
    .addEventListener("click", runPreview);

  document.getElementById("reset-btn").addEventListener("click", () => {
    editor.setValue(DEFAULT_SOURCE);
    runPreview();
    editor.focus();
  });

  document.getElementById("export-svg-btn").addEventListener("click", exportSVG);
  document.getElementById("export-png-btn").addEventListener("click", exportPNG);

  themeSelect.addEventListener("change", () => {
    storage.set("theme", themeSelect.value);
    previewDiagram();
  });

  scaleSelect.addEventListener("change", () => {
    storage.set("scale", scaleSelect.value);
  });

  fitBtn.addEventListener("click", () => {
    setFit(!fitEnabled, true);
  });

  // Ctrl/Cmd+Enter renders from anywhere on the page.
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === "Enter") {
      event.preventDefault();
      runPreview();
    }
  });

  window.addEventListener("beforeunload", () => {
    storage.set("source", editor.getValue());
  });

  window.addEventListener("resize", () => {
    if (typeof editor.refresh === "function") editor.refresh();
    updateMeta();
  });

  if (typeof ResizeObserver === "function") {
    const resizeObserver = new ResizeObserver(() => updateMeta());
    resizeObserver.observe(preview);
  }

  setFit(fitEnabled, false);
  applySplit();
  previewDiagram();
})();
