/* ============================================================
   Chromatica Pro — color tools, image extraction, academic palettes
   No external JS dependencies.
   ============================================================ */
(function () {
  'use strict';

  // ---------- DOM helpers ----------
  const $ = (id) => document.getElementById(id);
  const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

  // ---------- Color conversion helpers ----------
  function rgbToHex(r, g, b) {
    return '#' + [r, g, b]
      .map((x) => clamp(Math.round(x), 0, 255).toString(16).padStart(2, '0'))
      .join('');
  }

  function parseHex(input) {
    if (typeof input !== 'string') return null;
    let hex = input.trim().replace(/^#/, '');
    if (/^[0-9a-fA-F]{3}$/.test(hex)) {
      hex = hex.split('').map((ch) => ch + ch).join('');
    }
    if (!/^[0-9a-fA-F]{6}$/.test(hex)) return null;
    return {
      r: parseInt(hex.slice(0, 2), 16),
      g: parseInt(hex.slice(2, 4), 16),
      b: parseInt(hex.slice(4, 6), 16)
    };
  }

  function rgbToHsl(r, g, b) {
    r /= 255;
    g /= 255;
    b /= 255;
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      switch (max) {
        case r: h = (g - b) / d + (g < b ? 6 : 0); break;
        case g: h = (b - r) / d + 2; break;
        default: h = (r - g) / d + 4; break;
      }
      h /= 6;
    }
    return { h: ((h * 360) % 360 + 360) % 360, s: s * 100, l: l * 100 };
  }

  function hslToRgb(h, s, l) {
    h = ((h % 360) + 360) % 360;
    s = clamp(s, 0, 100) / 100;
    l = clamp(l, 0, 100) / 100;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    return {
      r: Math.round((r + m) * 255),
      g: Math.round((g + m) * 255),
      b: Math.round((b + m) * 255)
    };
  }

  function relativeLuminance(r, g, b) {
    const lin = (v) => {
      v /= 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    };
    return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
  }

  // Pick dark or white text, whichever has more contrast against the swatch.
  function readableTextColor(hex) {
    const rgb = parseHex(hex);
    if (!rgb) return '#ffffff';
    const lum = relativeLuminance(rgb.r, rgb.g, rgb.b);
    const contrastDark = (lum + 0.05) / 0.05;
    const contrastLight = 1.05 / (lum + 0.05);
    return contrastDark > contrastLight ? '#121214' : '#ffffff';
  }

  function trimNumber(value, digits) {
    return Number(value.toFixed(digits)).toString();
  }

  // ---------- Toast ----------
  const toastEl = $('toast');
  const toastMessageEl = $('toastMessage');
  let toastTimer = null;

  function showToast(message, isError) {
    if (!toastEl || !toastMessageEl) return;
    toastMessageEl.textContent = message;
    toastEl.classList.toggle('error', Boolean(isError));
    toastEl.classList.add('visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('visible'), 2400);
  }

  // ---------- Clipboard (with fallback for non-secure contexts) ----------
  function legacyCopy(text) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.cssText = 'position:fixed;top:0;left:0;opacity:0;pointer-events:none;';
    document.body.appendChild(area);
    area.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
    area.remove();
    return ok;
  }

  async function copyText(text, successMessage) {
    let copied = false;
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        copied = true;
      }
    } catch (err) {
      copied = false;
    }
    if (!copied) copied = legacyCopy(text);
    if (copied) {
      showToast(successMessage || 'Copied');
    } else {
      showToast('Copy failed — your browser blocked clipboard access', true);
    }
    return copied;
  }

  // ---------- Shared swatch builder ----------
  function createSwatch(hex) {
    const upper = hex.toUpperCase();
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'swatch';
    btn.style.backgroundColor = upper;
    btn.dataset.hex = upper;
    btn.title = `Copy ${upper}`;
    btn.setAttribute('aria-label', `Copy ${upper}`);

    const label = document.createElement('span');
    label.className = 'swatch-hex';
    label.textContent = upper;
    label.style.color = readableTextColor(upper);
    btn.appendChild(label);

    btn.addEventListener('click', () => copyText(upper, `Copied ${upper}`));
    return btn;
  }

  // ============================================================
  // TABS
  // ============================================================
  function initTabs() {
    const buttons = Array.from(document.querySelectorAll('.tab-btn'));
    const panels = Array.from(document.querySelectorAll('.tab-panel'));

    function activate(button, focus) {
      const targetId = button.dataset.tab;
      buttons.forEach((btn) => {
        const active = btn === button;
        btn.classList.toggle('active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
        btn.tabIndex = active ? 0 : -1;
      });
      panels.forEach((panel) => {
        const active = panel.id === targetId;
        panel.classList.toggle('active', active);
        panel.hidden = !active;
      });
      if (focus) button.focus();
    }

    buttons.forEach((btn, index) => {
      btn.tabIndex = btn.classList.contains('active') ? 0 : -1;
      btn.addEventListener('click', () => activate(btn));
      btn.addEventListener('keydown', (event) => {
        let next = null;
        if (event.key === 'ArrowRight') next = buttons[(index + 1) % buttons.length];
        else if (event.key === 'ArrowLeft') next = buttons[(index - 1 + buttons.length) % buttons.length];
        else if (event.key === 'Home') next = buttons[0];
        else if (event.key === 'End') next = buttons[buttons.length - 1];
        if (next) {
          event.preventDefault();
          activate(next, true);
        }
      });
    });
  }

  // ============================================================
  // COLOR STATE + MIXER
  // ============================================================
  const STORAGE_KEY = 'chromatica:color';
  const colorState = { r: 61, g: 107, b: 142, a: 100 }; // #3D6B8E — academic steel blue

  let mixer = null;
  let scheme = null;

  function loadSavedColor() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const saved = JSON.parse(raw);
      if (!saved || typeof saved !== 'object') return null;
      const values = [saved.r, saved.g, saved.b, saved.a === undefined ? 100 : saved.a];
      if (values.some((v) => typeof v !== 'number' || !Number.isFinite(v))) return null;
      return {
        r: clamp(Math.round(saved.r), 0, 255),
        g: clamp(Math.round(saved.g), 0, 255),
        b: clamp(Math.round(saved.b), 0, 255),
        a: clamp(Math.round(saved.a === undefined ? 100 : saved.a), 0, 100)
      };
    } catch (err) {
      return null;
    }
  }

  function saveColor() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(colorState)); } catch (err) { /* storage unavailable */ }
  }

  function currentHex() {
    return rgbToHex(colorState.r, colorState.g, colorState.b).toUpperCase();
  }

  function currentRgbString() {
    const { r, g, b, a } = colorState;
    if (a < 100) return `rgba(${r}, ${g}, ${b}, ${trimNumber(a / 100, 2)})`;
    return `rgb(${r}, ${g}, ${b})`;
  }

  function currentHslString() {
    const { r, g, b, a } = colorState;
    const hsl = rgbToHsl(r, g, b);
    const base = `${Math.round(hsl.h)}, ${Math.round(hsl.s)}%, ${Math.round(hsl.l)}%`;
    return a < 100 ? `hsla(${base}, ${trimNumber(a / 100, 2)})` : `hsl(${base})`;
  }

  function setTrack(slider, fromColor, toColor) {
    // Set only the image so the CSS background-repeat/background-size rules survive.
    slider.style.backgroundImage = `linear-gradient(90deg, ${fromColor}, ${toColor})`;
  }

  function updateMixerUI(source) {
    if (!mixer) return;
    const { r, g, b, a } = colorState;
    const alpha = a / 100;
    const hex = currentHex();

    mixer.red.value = r;
    mixer.green.value = g;
    mixer.blue.value = b;
    mixer.alpha.value = a;

    // Leave the focused number field alone so typing is never interrupted.
    if (document.activeElement !== mixer.redOut) mixer.redOut.value = r;
    if (document.activeElement !== mixer.greenOut) mixer.greenOut.value = g;
    if (document.activeElement !== mixer.blueOut) mixer.blueOut.value = b;
    if (document.activeElement !== mixer.alphaOut) mixer.alphaOut.value = a;

    setTrack(mixer.red, `rgb(0, ${g}, ${b})`, `rgb(255, ${g}, ${b})`);
    setTrack(mixer.green, `rgb(${r}, 0, ${b})`, `rgb(${r}, 255, ${b})`);
    setTrack(mixer.blue, `rgb(${r}, ${g}, 0)`, `rgb(${r}, ${g}, 255)`);
    setTrack(mixer.alpha, `rgba(${r}, ${g}, ${b}, 0)`, `rgb(${r}, ${g}, ${b})`);

    mixer.previewFill.style.backgroundColor = `rgba(${r}, ${g}, ${b}, ${alpha})`;
    mixer.previewHex.textContent = hex;
    mixer.native.value = hex.toLowerCase();
    mixer.meta.textContent = currentRgbString();

    if (source !== 'hex') {
      mixer.hexInput.value = hex;
      mixer.hexInput.classList.remove('invalid');
    }
  }

  function setColor(r, g, b, a, options) {
    const opts = options || {};
    colorState.r = clamp(Math.round(r), 0, 255);
    colorState.g = clamp(Math.round(g), 0, 255);
    colorState.b = clamp(Math.round(b), 0, 255);
    const nextAlpha = a === undefined || a === null || a === '' ? colorState.a : Number(a);
    colorState.a = clamp(Math.round(Number.isFinite(nextAlpha) ? nextAlpha : colorState.a), 0, 100);
    updateMixerUI(opts.source);
    renderScheme();
    saveColor();
  }

  // Decorative 4x4 pixel mosaics at the head of each channel (fixed, hand-tuned "random" patterns).
  const CHANNEL_PIXELS = {
    r: [0.95, 0.3, 0.65, 1, 0.4, 0.85, 0.25, 0.6, 0.7, 1, 0.45, 0.8, 0.25, 0.55, 0.9, 0.35],
    g: [0.35, 0.9, 0.5, 0.25, 0.8, 0.45, 1, 0.6, 0.25, 0.7, 0.95, 0.4, 0.85, 0.3, 0.6, 0.9],
    b: [0.7, 0.4, 1, 0.55, 0.25, 0.8, 0.45, 0.9, 0.65, 0.3, 0.85, 0.5, 0.95, 0.6, 0.2, 0.75],
    a: [0.95, 0.25, 0.95, 0.25, 0.25, 0.95, 0.25, 0.95, 0.95, 0.25, 0.95, 0.25, 0.25, 0.95, 0.25, 0.95]
  };

  function hydrateChannelPixels() {
    document.querySelectorAll('.channel-pixel').forEach((tile) => {
      const pattern = CHANNEL_PIXELS[tile.dataset.channel] || CHANNEL_PIXELS.r;
      const frag = document.createDocumentFragment();
      pattern.forEach((opacity) => {
        const pixel = document.createElement('span');
        pixel.style.opacity = String(opacity);
        frag.appendChild(pixel);
      });
      tile.appendChild(frag);
    });
  }

  function setupMixer() {
    hydrateChannelPixels();
    mixer = {
      preview: $('colorPreview'),
      previewFill: $('previewFill'),
      previewHex: $('previewHex'),
      meta: $('mixerMeta'),
      native: $('nativePicker'),
      hexInput: $('hexInput'),
      eyedropper: $('eyedropperBtn'),
      random: $('randomColorBtn'),
      red: $('redSlider'),
      green: $('greenSlider'),
      blue: $('blueSlider'),
      alpha: $('alphaSlider'),
      redOut: $('redValue'),
      greenOut: $('greenValue'),
      blueOut: $('blueValue'),
      alphaOut: $('alphaValue'),
      copyHex: $('copyHexBtn'),
      copyRgb: $('copyRgbBtn'),
      copyHsl: $('copyHslBtn')
    };

    const channels = [
      { slider: mixer.red, num: mixer.redOut, key: 'r', max: 255 },
      { slider: mixer.green, num: mixer.greenOut, key: 'g', max: 255 },
      { slider: mixer.blue, num: mixer.blueOut, key: 'b', max: 255 },
      { slider: mixer.alpha, num: mixer.alphaOut, key: 'a', max: 100 }
    ];

    channels.forEach(({ slider, num, key, max }) => {
      const commit = (value, source) => {
        const rounded = clamp(Math.round(value), 0, max);
        const next = { r: colorState.r, g: colorState.g, b: colorState.b, a: colorState.a };
        next[key] = rounded;
        setColor(next.r, next.g, next.b, next.a, { source: source });
      };

      slider.addEventListener('input', () => {
        commit(Number(slider.value), 'slider');
      });

      // Mouse wheel nudges the slider by 1 (hold Shift for 10) without scrolling the page.
      slider.addEventListener('wheel', (event) => {
        event.preventDefault();
        const step = event.shiftKey ? 10 : 1;
        const direction = event.deltaY < 0 ? 1 : -1;
        const current = Number(slider.value);
        const nextValue = clamp(current + direction * step, Number(slider.min), Number(slider.max));
        if (nextValue === current) return;
        slider.value = String(nextValue);
        commit(nextValue, 'slider');
      }, { passive: false });

      // Typing an exact number updates the color live; invalid or empty input is ignored.
      num.addEventListener('input', () => {
        if (num.value === '') return;
        const value = Number(num.value);
        if (!Number.isFinite(value)) return;
        commit(value, 'number');
      });

      // On blur, snap the field to a valid, clamped value.
      num.addEventListener('blur', () => {
        const value = Number(num.value);
        const finalValue = num.value === '' || !Number.isFinite(value)
          ? colorState[key]
          : clamp(Math.round(value), 0, max);
        num.value = String(finalValue);
        commit(finalValue, 'number');
      });
    });

    mixer.native.addEventListener('input', () => {
      const rgb = parseHex(mixer.native.value);
      if (rgb) setColor(rgb.r, rgb.g, rgb.b, colorState.a, { source: 'native' });
    });

    mixer.hexInput.addEventListener('input', () => {
      const rgb = parseHex(mixer.hexInput.value);
      mixer.hexInput.classList.remove('invalid');
      if (rgb) setColor(rgb.r, rgb.g, rgb.b, colorState.a, { source: 'hex' });
    });

    mixer.hexInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        mixer.hexInput.blur();
      }
    });

    mixer.hexInput.addEventListener('blur', () => {
      const rgb = parseHex(mixer.hexInput.value);
      if (rgb) {
        setColor(rgb.r, rgb.g, rgb.b, colorState.a, { source: 'blur' });
      } else {
        mixer.hexInput.value = currentHex();
      }
      mixer.hexInput.classList.remove('invalid');
    });

    const copyHex = () => copyText(currentHex(), `Copied ${currentHex()}`);
    mixer.copyHex.addEventListener('click', copyHex);
    mixer.copyRgb.addEventListener('click', () => copyText(currentRgbString(), `Copied ${currentRgbString()}`));
    mixer.copyHsl.addEventListener('click', () => copyText(currentHslString(), `Copied ${currentHslString()}`));

    mixer.preview.addEventListener('click', copyHex);
    mixer.preview.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        copyHex();
      }
    });

    mixer.random.addEventListener('click', () => {
      const r = Math.floor(Math.random() * 256);
      const g = Math.floor(Math.random() * 256);
      const b = Math.floor(Math.random() * 256);
      setColor(r, g, b, 100, { source: 'random' });
      showToast(`Random color ${currentHex()}`);
    });

    if ('EyeDropper' in window) {
      mixer.eyedropper.addEventListener('click', async () => {
        try {
          const result = await new window.EyeDropper().open();
          const rgb = parseHex(result.sRGBHex);
          if (rgb) {
            setColor(rgb.r, rgb.g, rgb.b, colorState.a, { source: 'eyedropper' });
            showToast(`Picked ${result.sRGBHex.toUpperCase()}`);
          }
        } catch (err) {
          if (!err || err.name !== 'AbortError') showToast('Eyedropper is unavailable', true);
        }
      });
    } else {
      mixer.eyedropper.hidden = true;
    }
  }

  // ============================================================
  // COLOR SCHEMES
  // ============================================================
  let currentScheme = [];

  function generateSchemeColors(baseHex, count, type) {
    const base = rgbToHsl(parseHex(baseHex).r, parseHex(baseHex).g, parseHex(baseHex).b);
    const { h, s, l } = base;
    const specs = [];

    if (type === 'monochromatic') {
      const start = clamp(l + 26, 20, 95);
      const end = clamp(l - 26, 5, 80);
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0 : i / (count - 1);
        const lig = start + (end - start) * t;
        const sat = clamp(s * (1 - 0.3 * Math.abs(lig - l) / 100), 0, 100);
        specs.push([h, sat, lig]);
      }
    } else if (type === 'shades') {
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0.5 : i / (count - 1);
        const lig = 92 + (14 - 92) * t;
        const sat = clamp(s * (1 - 0.35 * t), 0, 100);
        specs.push([h, sat, lig]);
      }
    } else if (type === 'pastel') {
      // Soft, light tints only: high lightness, moderate saturation, evenly spaced hues.
      const lightness = [85, 88, 82, 86, 84, 89, 83, 87];
      const saturation = [68, 62, 72, 64, 70, 60, 66, 74];
      for (let i = 0; i < count; i++) {
        const hue = h + (360 / count) * i;
        specs.push([hue, saturation[i % saturation.length], lightness[i % lightness.length]]);
      }
    } else if (type === 'analogous') {
      const spread = count <= 5 ? 60 : 80;
      for (let i = 0; i < count; i++) {
        const t = count === 1 ? 0.5 : i / (count - 1);
        const hue = h - spread / 2 + spread * t;
        const lig = clamp(l + (i % 2 === 0 ? 3 : -3), 10, 94);
        specs.push([hue, s, lig]);
      }
    } else {
      const hueSets = {
        complementary: [h, h + 180],
        split: [h, h + 150, h + 210],
        triadic: [h, h + 120, h + 240],
        tetradic: [h, h + 90, h + 180, h + 270]
      };
      const hues = hueSets[type] || hueSets.complementary;
      let round = 0;
      while (specs.length < count && round < 24) {
        for (let i = 0; i < hues.length && specs.length < count; i++) {
          let lig = l;
          let sat = s;
          if (round > 0) {
            const dir = round % 2 === 1 ? 1 : -1;
            const dist = Math.ceil(round / 2) * 11;
            lig = clamp(l + dir * dist, 10, 94);
            sat = clamp(s - dir * 6 * Math.ceil(round / 2), 0, 100);
          }
          specs.push([hues[i], sat, lig]);
        }
        round++;
      }
    }

    const seen = new Set();
    const out = [];
    for (let i = 0; i < specs.length && out.length < count; i++) {
      const [hue, sat, lig] = specs[i];
      for (let attempt = 0; attempt < 14; attempt++) {
        const delta = attempt === 0 ? 0 : (attempt % 2 === 1 ? 1 : -1) * Math.ceil(attempt / 2) * 3;
        const rgb = hslToRgb(hue, clamp(sat, 0, 100), clamp(lig + delta, 3, 97));
        const hex = rgbToHex(rgb.r, rgb.g, rgb.b);
        if (!seen.has(hex)) {
          seen.add(hex);
          out.push({ hex, rgb });
          break;
        }
      }
    }
    return out;
  }

  // ---------- Scheme guide (SVG wheel + live preview swatches) ----------
  const SCHEME_GUIDE = [
    { type: 'complementary', name: 'Complementary', desc: 'Opposite on the colour wheel', hues: (h) => [h, h + 180] },
    { type: 'split', name: 'Split Complementary', desc: 'Two neighbours of the complement', hues: (h) => [h, h + 150, h + 210] },
    { type: 'analogous', name: 'Analogous', desc: 'Adjacent hues on the wheel', hues: (h) => [h - 30, h, h + 30] },
    { type: 'triadic', name: 'Triadic', desc: 'Three evenly spaced hues', hues: (h) => [h, h + 120, h + 240] },
    { type: 'tetradic', name: 'Tetradic', desc: 'Two complementary pairs', hues: (h) => [h, h + 90, h + 180, h + 270] },
    { type: 'monochromatic', name: 'Monochromatic', desc: 'Tints and shades of one hue', hues: (h) => [h] },
    { type: 'shades', name: 'Tints & Shades', desc: 'Lighter and darker variants', hues: (h) => [h] },
    { type: 'pastel', name: 'Pastel', desc: 'Soft, light tints of evenly spaced hues', hues: (h) => [h, h + 90, h + 180, h + 270] }
  ];

  let hueRingMarkup = '';

  // Annular sector path used to draw the hue wheel.
  function donutSegmentPath(cx, cy, inner, outer, startDeg, endDeg) {
    const rad = (deg) => ((deg - 90) * Math.PI) / 180;
    const point = (radius, deg) => [cx + radius * Math.cos(rad(deg)), cy + radius * Math.sin(rad(deg))];
    const [x0i, y0i] = point(inner, startDeg);
    const [x0o, y0o] = point(outer, startDeg);
    const [x1o, y1o] = point(outer, endDeg);
    const [x1i, y1i] = point(inner, endDeg);
    const f = (n) => n.toFixed(2);
    return `M${f(x0i)} ${f(y0i)}L${f(x0o)} ${f(y0o)}A${outer} ${outer} 0 0 1 ${f(x1o)} ${f(y1o)}L${f(x1i)} ${f(y1i)}A${inner} ${inner} 0 0 0 ${f(x0i)} ${f(y0i)}Z`;
  }

  function getHueRingMarkup() {
    if (hueRingMarkup) return hueRingMarkup;
    const segments = 24;
    const step = 360 / segments;
    let paths = '';
    for (let i = 0; i < segments; i++) {
      const rgb = hslToRgb(i * step + step / 2, 74, 54);
      const fill = rgbToHex(rgb.r, rgb.g, rgb.b);
      paths += `<path d="${donutSegmentPath(32, 32, 19, 28, i * step - 0.5, (i + 1) * step + 0.5)}" fill="${fill}"/>`;
    }
    hueRingMarkup = paths;
    return paths;
  }

  function schemeWheelSvg(hues) {
    const radius = 23.5;
    const points = hues.map((hue, index) => {
      const normalized = ((hue % 360) + 360) % 360;
      const rad = ((normalized - 90) * Math.PI) / 180;
      return {
        x: 32 + radius * Math.cos(rad),
        y: 32 + radius * Math.sin(rad),
        hue: normalized,
        index: index
      };
    });

    let links = '';
    if (points.length === 2) {
      links = `<line x1="${points[0].x.toFixed(1)}" y1="${points[0].y.toFixed(1)}" x2="${points[1].x.toFixed(1)}" y2="${points[1].y.toFixed(1)}" stroke="#ffffff" stroke-opacity="0.5" stroke-width="1.3"/>`;
    } else if (points.length > 2) {
      const coords = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');
      links = `<polygon points="${coords}" fill="none" stroke="#ffffff" stroke-opacity="0.5" stroke-width="1.3" stroke-linejoin="round"/>`;
    }

    let dots = '';
    points.forEach((p) => {
      const rgb = hslToRgb(p.hue, 77, 56);
      const fill = rgbToHex(rgb.r, rgb.g, rgb.b);
      const isBase = p.index === 0;
      dots += `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${isBase ? 4.7 : 3.7}" fill="${fill}" stroke="${isBase ? '#ffffff' : '#111214'}" stroke-width="1.5"/>`;
    });

    return `<svg viewBox="0 0 64 64" width="46" height="46" aria-hidden="true" focusable="false">${getHueRingMarkup()}${links}${dots}</svg>`;
  }

  function renderSchemeGuide(baseHex, activeType) {
    if (!scheme || !scheme.guide) return;
    const baseRgb = parseHex(baseHex);
    const baseHsl = rgbToHsl(baseRgb.r, baseRgb.g, baseRgb.b);
    scheme.guide.innerHTML = '';

    SCHEME_GUIDE.forEach((item) => {
      const colors = generateSchemeColors(baseHex, 4, item.type);
      const tile = document.createElement('button');
      tile.type = 'button';
      tile.className = 'scheme-tile' + (item.type === activeType ? ' active' : '');
      tile.dataset.scheme = item.type;
      tile.setAttribute('aria-pressed', item.type === activeType ? 'true' : 'false');
      tile.title = item.desc;
      tile.setAttribute('aria-label', `${item.name}: ${item.desc}`);
      const safeName = item.name.replace(/&/g, '&amp;');
      tile.innerHTML =
        `<span class="scheme-tile-wheel">${schemeWheelSvg(item.hues(baseHsl.h))}</span>` +
        `<span class="scheme-tile-body">` +
          `<span class="scheme-tile-name">${safeName}</span>` +
          `<span class="scheme-tile-strip">${colors.map((c) => `<span style="background:${c.hex}"></span>`).join('')}</span>` +
        `</span>`;

      tile.addEventListener('click', () => {
        if (scheme.type === item.type) return;
        scheme.type = item.type;
        renderScheme();
      });
      scheme.guide.appendChild(tile);
    });
  }

  function renderScheme() {
    if (!scheme) return;
    const types = {
      complementary: 'Complementary',
      split: 'Split Complementary',
      analogous: 'Analogous',
      triadic: 'Triadic',
      tetradic: 'Tetradic',
      monochromatic: 'Monochromatic',
      shades: 'Tints & Shades',
      pastel: 'Pastel'
    };
    const type = scheme.type;
    const count = parseInt(scheme.countSelect.value, 10);
    currentScheme = generateSchemeColors(currentHex(), count, type);
    scheme.container.innerHTML = '';
    currentScheme.forEach((entry) => scheme.container.appendChild(createSwatch(entry.hex)));
    scheme.meta.textContent = `${currentScheme.length} ${currentScheme.length === 1 ? 'color' : 'colors'} · ${types[type] || ''}`;
    renderSchemeGuide(currentHex(), type);
  }

  function setupScheme() {
    scheme = {
      type: 'complementary',
      countSelect: $('schemeCount'),
      copyAll: $('copySchemeBtn'),
      container: $('generatedScheme'),
      meta: $('schemeMeta'),
      guide: $('schemeGuide')
    };
    scheme.countSelect.addEventListener('change', renderScheme);
    scheme.copyAll.addEventListener('click', () => {
      if (!currentScheme.length) return;
      copyText(currentScheme.map((entry) => entry.hex.toUpperCase()).join('\n'), `Copied ${currentScheme.length} scheme colors`);
    });
  }

  // ============================================================
  // IMAGE COLOR EXTRACTION (median cut, no dependencies)
  // ============================================================
  const imageState = { hasImage: false, colors: [], fileName: '' };
  let img = null;

  function extractPaletteFromCanvas(canvas, count) {
    const maxDim = 160;
    const scale = Math.min(1, maxDim / Math.max(canvas.width, canvas.height));
    const w = Math.max(1, Math.round(canvas.width * scale));
    const h = Math.max(1, Math.round(canvas.height * scale));
    const sample = document.createElement('canvas');
    sample.width = w;
    sample.height = h;
    const sctx = sample.getContext('2d', { willReadFrequently: true });
    // Nearest-neighbour sampling avoids inventing blended colors along edges.
    sctx.imageSmoothingEnabled = false;
    sctx.drawImage(canvas, 0, 0, w, h);
    const data = sctx.getImageData(0, 0, w, h).data;

    const bins = new Map();
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 128) continue;
      const key = ((data[i] >> 3) << 10) | ((data[i + 1] >> 3) << 5) | (data[i + 2] >> 3);
      let bin = bins.get(key);
      if (!bin) {
        bin = { r: 0, g: 0, b: 0, n: 0 };
        bins.set(key, bin);
      }
      bin.r += data[i];
      bin.g += data[i + 1];
      bin.b += data[i + 2];
      bin.n++;
    }
    if (!bins.size) return [];

    const entries = [];
    bins.forEach((bin) => {
      entries.push({ r: bin.r / bin.n, g: bin.g / bin.n, b: bin.b / bin.n, n: bin.n });
    });

    function makeBox(list) {
      let rMin = 255, rMax = 0, gMin = 255, gMax = 0, bMin = 255, bMax = 0, total = 0;
      for (let i = 0; i < list.length; i++) {
        const e = list[i];
        if (e.r < rMin) rMin = e.r;
        if (e.r > rMax) rMax = e.r;
        if (e.g < gMin) gMin = e.g;
        if (e.g > gMax) gMax = e.g;
        if (e.b < bMin) bMin = e.b;
        if (e.b > bMax) bMax = e.b;
        total += e.n;
      }
      const ranges = [rMax - rMin, gMax - gMin, bMax - bMin];
      return { colors: list, total: total, ranges: ranges, maxRange: Math.max(ranges[0], ranges[1], ranges[2]) };
    }

    let boxes = [makeBox(entries)];
    while (boxes.length < count) {
      let bestIndex = -1;
      let bestScore = 0;
      for (let i = 0; i < boxes.length; i++) {
        const box = boxes[i];
        if (box.colors.length < 2 || box.maxRange < 1) continue;
        // Weight by population and range² so wide, dense boxes split first.
        const score = box.total * box.maxRange * box.maxRange;
        if (score > bestScore) {
          bestScore = score;
          bestIndex = i;
        }
      }
      if (bestIndex === -1) break;

      const box = boxes[bestIndex];
      let channel = 'r';
      if (box.ranges[1] >= box.ranges[0] && box.ranges[1] >= box.ranges[2]) channel = 'g';
      else if (box.ranges[2] >= box.ranges[0] && box.ranges[2] >= box.ranges[1]) channel = 'b';

      const sorted = box.colors.slice().sort((a, b) => a[channel] - b[channel]);
      const half = box.total / 2;
      let acc = 0;
      let split = 1;
      for (let i = 0; i < sorted.length - 1; i++) {
        acc += sorted[i].n;
        split = i + 1;
        if (acc >= half) break;
      }
      const left = sorted.slice(0, split);
      const right = sorted.slice(split);
      if (!left.length || !right.length) break;
      boxes.splice(bestIndex, 1, makeBox(left), makeBox(right));
    }

    return boxes
      .map((box) => {
        let r = 0, g = 0, b = 0;
        for (let i = 0; i < box.colors.length; i++) {
          const e = box.colors[i];
          r += e.r * e.n;
          g += e.g * e.n;
          b += e.b * e.n;
        }
        const rgb = {
          r: Math.round(r / box.total),
          g: Math.round(g / box.total),
          b: Math.round(b / box.total)
        };
        return { hex: rgbToHex(rgb.r, rgb.g, rgb.b), rgb: rgb, weight: box.total };
      })
      .sort((a, b) => b.weight - a.weight);
  }

  function setupImage() {
    const dropZone = $('dropZone');
    const fileInput = $('imageUpload');
    const dropEmpty = $('dropEmpty');
    const canvas = $('imageCanvas');
    const countSelect = $('colorCount');
    const analyzeBtn = $('analyzeBtn');
    const copyAllBtn = $('copyAllImageBtn');
    const clearBtn = $('clearImageBtn');
    const colorsEl = $('imageColors');
    const hintEl = $('imageHint');
    const defaultHint = hintEl.textContent;

    function extractImageColors() {
      if (!imageState.hasImage) return;
      const count = parseInt(countSelect.value, 10) || 5;
      let palette;
      try {
        palette = extractPaletteFromCanvas(canvas, count);
      } catch (err) {
        console.error(err);
        showToast('Could not read colors from this image', true);
        return;
      }
      imageState.colors = palette;
      colorsEl.innerHTML = '';
      if (!palette.length) {
        const empty = document.createElement('p');
        empty.className = 'swatch-empty';
        empty.textContent = 'No opaque pixels found';
        colorsEl.appendChild(empty);
        hintEl.textContent = 'This image appears to be fully transparent.';
        return;
      }
      palette.forEach((entry) => colorsEl.appendChild(createSwatch(entry.hex)));
      hintEl.textContent = `${palette.length} dominant ${palette.length === 1 ? 'color' : 'colors'} · click the image or a swatch to copy HEX.`;
      showToast(`Extracted ${palette.length} ${palette.length === 1 ? 'color' : 'colors'} from image`);
    }

    function clearImage() {
      imageState.hasImage = false;
      imageState.colors = [];
      imageState.fileName = '';
      fileInput.value = '';
      canvas.hidden = true;
      canvas.width = 1;
      canvas.height = 1;
      dropEmpty.hidden = false;
      dropZone.classList.remove('has-image', 'dragover');
      analyzeBtn.disabled = true;
      clearBtn.hidden = true;
      colorsEl.innerHTML = '';
      hintEl.textContent = defaultHint;
    }

    function drawImage(source) {
      const maxSide = 1400;
      const nw = source.naturalWidth || source.width;
      const nh = source.naturalHeight || source.height;
      if (!nw || !nh) {
        showToast('Could not read this image', true);
        return;
      }
      const scale = Math.min(1, maxSide / Math.max(nw, nh));
      const width = Math.max(1, Math.round(nw * scale));
      const height = Math.max(1, Math.round(nh * scale));
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.clearRect(0, 0, width, height);
      ctx.drawImage(source, 0, 0, width, height);

      imageState.hasImage = true;
      canvas.hidden = false;
      dropEmpty.hidden = true;
      dropZone.classList.add('has-image');
      analyzeBtn.disabled = false;
      clearBtn.hidden = false;
      extractImageColors();
    }

    function loadImageFile(file) {
      if (!file) return;
      if (!file.type || !file.type.startsWith('image/')) {
        showToast('Please choose an image file', true);
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const image = new Image();
        image.onload = () => {
          imageState.fileName = file.name || '';
          drawImage(image);
        };
        image.onerror = () => showToast('Could not load this image', true);
        image.src = reader.result;
      };
      reader.onerror = () => showToast('Could not read this file', true);
      reader.readAsDataURL(file);
    }

    // Browse
    dropZone.addEventListener('click', (event) => {
      if (imageState.hasImage) return;
      if (event.target === fileInput) return;
      fileInput.click();
    });
    dropZone.addEventListener('keydown', (event) => {
      if (imageState.hasImage) return;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        fileInput.click();
      }
    });
    fileInput.addEventListener('change', () => {
      const file = fileInput.files && fileInput.files[0];
      fileInput.value = '';
      loadImageFile(file);
    });

    // Drag & drop
    dropZone.addEventListener('dragover', (event) => {
      event.preventDefault();
      dropZone.classList.add('dragover');
    });
    dropZone.addEventListener('dragleave', (event) => {
      if (!dropZone.contains(event.relatedTarget)) dropZone.classList.remove('dragover');
    });
    dropZone.addEventListener('drop', (event) => {
      event.preventDefault();
      dropZone.classList.remove('dragover');
      const files = event.dataTransfer && event.dataTransfer.files;
      if (files && files.length) loadImageFile(files[0]);
    });
    // Prevent the browser from navigating away when a file is dropped outside the zone.
    ['dragover', 'drop'].forEach((type) => {
      document.addEventListener(type, (event) => {
        if (event.dataTransfer && Array.from(event.dataTransfer.types || []).includes('Files')) {
          event.preventDefault();
        }
      });
    });

    // Paste an image from the clipboard
    document.addEventListener('paste', (event) => {
      const items = event.clipboardData && event.clipboardData.items;
      if (!items) return;
      for (let i = 0; i < items.length; i++) {
        if (items[i].type && items[i].type.startsWith('image/')) {
          const file = items[i].getAsFile();
          if (file) {
            loadImageFile(file);
            showToast('Image pasted from clipboard');
          }
          break;
        }
      }
    });

    // Pick a color straight from the image
    canvas.addEventListener('click', (event) => {
      if (!imageState.hasImage || !canvas.width || !canvas.height) return;
      const rect = canvas.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const x = clamp(Math.floor(((event.clientX - rect.left) / rect.width) * canvas.width), 0, canvas.width - 1);
      const y = clamp(Math.floor(((event.clientY - rect.top) / rect.height) * canvas.height), 0, canvas.height - 1);
      let pixel;
      try {
        pixel = canvas.getContext('2d').getImageData(x, y, 1, 1).data;
      } catch (err) {
        showToast('Could not sample this pixel', true);
        return;
      }
      if (pixel[3] === 0) {
        showToast('That pixel is transparent', true);
        return;
      }
      const hex = rgbToHex(pixel[0], pixel[1], pixel[2]).toUpperCase();
      copyText(hex, `Picked ${hex} from image`);
    });

    analyzeBtn.addEventListener('click', extractImageColors);
    countSelect.addEventListener('change', () => {
      if (imageState.hasImage) extractImageColors();
    });
    clearBtn.addEventListener('click', clearImage);
    copyAllBtn.addEventListener('click', () => {
      if (!imageState.colors.length) {
        showToast('No colors to copy yet', true);
        return;
      }
      copyText(imageState.colors.map((entry) => entry.hex.toUpperCase()).join('\n'), `Copied ${imageState.colors.length} image colors`);
    });
  }

  // ============================================================
  // ACADEMIC PALETTES
  // ============================================================
  const PALETTES = [
    {
      name: 'Okabe-Ito',
      badge: 'Colorblind-safe',
      description: 'Eight hues distinguishable under all common forms of color vision deficiency.',
      colors: ['#E69F00', '#56B4E9', '#009E73', '#F0E442', '#0072B2', '#D55E00', '#CC79A7', '#000000'],
      citation: 'Okabe & Ito (2008)'
    },
    {
      name: 'Paul Tol Bright',
      badge: 'Colorblind-safe',
      description: 'Bright qualitative scheme tuned for contrast and CVD readability.',
      colors: ['#4477AA', '#EE6677', '#228833', '#CCBB44', '#66CCEE', '#AA3377', '#BBBBBB'],
      citation: 'Paul Tol (2021)'
    },
    {
      name: 'Paul Tol Vibrant',
      badge: 'Colorblind-safe',
      description: 'Lively seven-color scheme that stays distinct in print and on screen.',
      colors: ['#0077BB', '#33BBEE', '#009988', '#EE7733', '#CC3311', '#EE3377', '#BBBBBB'],
      citation: 'Paul Tol (2021)'
    },
    {
      name: 'Paul Tol Muted',
      badge: 'Publication',
      description: 'Balanced, low-glare qualitative palette for multi-series figures.',
      colors: ['#CC6677', '#332288', '#DDCC77', '#117733', '#88CCEE', '#882255', '#44AA99', '#999933', '#AA4499', '#DDDDDD'],
      citation: 'Paul Tol (2021)'
    },
    {
      name: 'Paul Tol Light',
      badge: 'Pastel',
      description: 'Light scheme designed for larger filled areas and backgrounds.',
      colors: ['#77AADD', '#EE8866', '#EEDD88', '#FFAABB', '#99DDFF', '#44BB99', '#BBCC33', '#AAAA00', '#DDDDDD'],
      citation: 'Paul Tol (2021)'
    },
    {
      name: 'Tol High Contrast',
      badge: 'Colorblind-safe',
      description: 'Three strongly separated hues for maximum legibility.',
      colors: ['#004488', '#DDAA33', '#BB5566'],
      citation: 'Paul Tol (2021)'
    },
    {
      name: 'IBM Color Blind Safe',
      badge: 'Colorblind-safe',
      description: 'Five high-contrast hues from the IBM Design colour library, safe for common color vision deficiencies.',
      colors: ['#648FFF', '#785EF0', '#DC267F', '#FE6100', '#FFB000'],
      citation: 'IBM Design'
    },
    {
      name: 'Nature (NPG)',
      badge: 'Journal',
      description: 'Nature Publishing Group house palette for publication figures.',
      colors: ['#E64B35', '#4DBBD5', '#00A087', '#3C5488', '#F39B7F', '#8491B4', '#91D1C2', '#DC0000', '#7E6148', '#B09C85'],
      citation: 'ggsci · Nature Publishing Group'
    },
    {
      name: 'Science (AAAS)',
      badge: 'Journal',
      description: 'AAAS Science magazine palette for clear journal graphics.',
      colors: ['#3B4992', '#EE0000', '#008B45', '#631879', '#008280', '#BB0021', '#5F559B', '#A20056', '#808180', '#1B1919'],
      citation: 'ggsci · AAAS Science'
    },
    {
      name: 'NEJM',
      badge: 'Journal',
      description: 'New England Journal of Medicine inspired clinical palette.',
      colors: ['#BC3C29', '#0072B5', '#E18727', '#20854E', '#7876B1', '#6F99AD', '#FFDC91', '#EE4C97'],
      citation: 'ggsci · NEJM'
    },
    {
      name: 'JAMA',
      badge: 'Journal',
      description: 'JAMA palette with warm and cool pairs for clinical charts.',
      colors: ['#374E55', '#DF8F44', '#00A1D5', '#B24745', '#79AF97', '#6A6599', '#80796B'],
      citation: 'ggsci · JAMA'
    },
    {
      name: 'Lancet Oncology',
      badge: 'Journal',
      description: 'The Lancet Oncology palette for clinical and survival plots.',
      colors: ['#00468B', '#ED0000', '#42B540', '#0099B4', '#925E9F', '#FDAF91', '#AD002A', '#ADB6B6', '#1B1919'],
      citation: 'ggsci · Lancet Oncology'
    },
    {
      name: 'BMJ',
      badge: 'Journal',
      description: 'BMJ living style guide palette for medical journals and reports.',
      colors: ['#2A6EBB', '#F0AB00', '#C50084', '#7D5CC6', '#E37222', '#69BE28', '#00B2A9', '#CD202C', '#747678'],
      citation: 'ggsci · BMJ'
    },
    {
      name: 'JCO',
      badge: 'Journal',
      description: 'Journal of Clinical Oncology palette for oncology figures.',
      colors: ['#0073C2', '#EFC000', '#868686', '#CD534C', '#7AA6DC', '#003C67', '#8F7700', '#3B3B3B', '#A73030', '#4A6990'],
      citation: 'ggsci · JCO'
    },
    {
      name: 'Tableau 10',
      badge: 'Categorical',
      description: 'Widely used categorical palette for dashboards and bar charts.',
      colors: ['#4E79A7', '#F28E2B', '#E15759', '#76B7B2', '#59A14F', '#EDC948', '#B07AA1', '#FF9DA7', '#9C755F', '#BAB0AC'],
      citation: 'Tableau'
    },
    {
      name: 'ColorBrewer Set1',
      badge: 'Categorical',
      description: 'Classic nine-color qualitative set with strong hue separation.',
      colors: ['#E41A1C', '#377EB8', '#4DAF4A', '#984EA3', '#FF7F00', '#FFFF33', '#A65628', '#F781BF', '#999999'],
      citation: 'ColorBrewer 2.0'
    },
    {
      name: 'ColorBrewer Set2',
      badge: 'Categorical',
      description: 'Soft, balanced qualitative palette for up to eight categories.',
      colors: ['#66C2A5', '#FC8D62', '#8DA0CB', '#E78AC3', '#A6D854', '#FFD92F', '#E5C494', '#B3B3B3'],
      citation: 'ColorBrewer 2.0'
    },
    {
      name: 'ColorBrewer Set3',
      badge: 'Categorical',
      description: 'Twelve pastel hues for many-category charts.',
      colors: ['#8DD3C7', '#FFFFB3', '#BEBADA', '#FB8072', '#80B1D3', '#FDB462', '#B3DE69', '#FCCDE5', '#D9D9D9', '#BC80BD', '#CCEBC5', '#FFED6F'],
      citation: 'ColorBrewer 2.0'
    },
    {
      name: 'ColorBrewer Dark2',
      badge: 'Categorical',
      description: 'Dark, print-friendly palette for up to eight categories.',
      colors: ['#1B9E77', '#D95F02', '#7570B3', '#E7298A', '#66A61E', '#E6AB02', '#A6761D', '#666666'],
      citation: 'ColorBrewer 2.0'
    },
    {
      name: 'ColorBrewer Paired',
      badge: 'Categorical',
      description: 'Twelve colors arranged as light–dark pairs.',
      colors: ['#A6CEE3', '#1F78B4', '#B2DF8A', '#33A02C', '#FB9A99', '#E31A1C', '#FDBF6F', '#FF7F00', '#CAB2D6', '#6A3D9A', '#FFFF99', '#B15928'],
      citation: 'ColorBrewer 2.0'
    },
    {
      name: 'ColorBrewer Accent',
      badge: 'Categorical',
      description: 'High-contrast accents with a neutral grey for emphasis.',
      colors: ['#7FC97F', '#BEAED4', '#FDC086', '#FFFF99', '#386CB0', '#F0027F', '#BF5B17', '#666666'],
      citation: 'ColorBrewer 2.0'
    },
    {
      name: 'ColorBrewer Pastel1',
      badge: 'Pastel',
      description: 'Nine gentle pastel fills for shaded regions.',
      colors: ['#FBB4AE', '#B3CDE3', '#CCEBC5', '#DECBE4', '#FED9A6', '#FFFFCC', '#E5D8BD', '#FDDAEC', '#F2F2F2'],
      citation: 'ColorBrewer 2.0'
    },
    {
      name: 'Viridis',
      badge: 'Sequential',
      description: 'Perceptually uniform and colorblind-friendly, dark to bright.',
      colors: ['#440154', '#482878', '#3E4989', '#31688E', '#26828E', '#1F9E89', '#35B779', '#6ECE58', '#B5DE2B', '#FDE725'],
      citation: 'Matplotlib · viridis'
    },
    {
      name: 'Cividis',
      badge: 'Sequential',
      description: 'Perceptually uniform palette optimized for color vision deficiency.',
      colors: ['#00204D', '#123570', '#354F7E', '#4B6A8A', '#628394', '#7B9D8E', '#98B584', '#BACE78', '#DBE36C', '#FDFFA4'],
      citation: 'Nuñez, Anderton & Renslow (2018)'
    },
    {
      name: 'Magma',
      badge: 'Sequential',
      description: 'Perceptually uniform dark-to-light ramp with purple and warm tones.',
      colors: ['#000004', '#180F3D', '#440F76', '#721F81', '#9E2F7F', '#CD4071', '#F1605D', '#FD9668', '#FECA8D', '#FCFDBF'],
      citation: 'Matplotlib · magma'
    },
    {
      name: 'Inferno',
      badge: 'Sequential',
      description: 'Perceptually uniform black–purple–orange–yellow heatmap ramp.',
      colors: ['#000004', '#1B0C41', '#4A0C6B', '#781C6D', '#A52C60', '#CF4446', '#ED6925', '#FB9B06', '#F7D13D', '#FCFFA4'],
      citation: 'Matplotlib · inferno'
    },
    {
      name: 'Plasma',
      badge: 'Sequential',
      description: 'Perceptually uniform blue-to-yellow ramp with strong contrast.',
      colors: ['#0D0887', '#46039F', '#7201A8', '#9C179E', '#BD3786', '#D8576B', '#ED7953', '#FB9F3A', '#FDCA26', '#F0F921'],
      citation: 'Matplotlib · plasma'
    },
    {
      name: 'ColorBrewer YlOrRd',
      badge: 'Sequential',
      description: 'Yellow–orange–red sequential ramp for intensity and density heatmaps.',
      colors: ['#FFFFCC', '#FFEDA0', '#FED976', '#FEB24C', '#FD8D3C', '#FC4E2A', '#E31A1C', '#BD0026', '#800026'],
      citation: 'ColorBrewer 2.0'
    },
    {
      name: 'Batlow',
      badge: 'Sequential',
      description: 'Colorblind-friendly scientific colour map by Fabio Crameri.',
      colors: ['#001959', '#0D3A69', '#3A5270', '#6A6F78', '#9B8B7D', '#CBAA7F', '#FBCB7B', '#F7934A', '#E95D22', '#A90000'],
      citation: 'Crameri (2020)'
    },
    {
      name: 'RdBu',
      badge: 'Diverging',
      description: 'Blue–white–red diverging scheme for signed data and heatmaps.',
      colors: ['#67001F', '#B2182B', '#D6604D', '#F4A582', '#FDDBC7', '#F7F7F7', '#D1E5F0', '#92C5DE', '#4393C3', '#2166AC', '#053061'],
      citation: 'ColorBrewer 2.0'
    },
    {
      name: 'ColorBrewer BrBG',
      badge: 'Diverging',
      description: 'Brown–blue-green diverging scheme for paired and signed data.',
      colors: ['#543005', '#8C510A', '#BF812D', '#DFC27D', '#F6E8C3', '#F5F5F5', '#C7EAE5', '#80CDC1', '#35978F', '#01665E', '#003C30'],
      citation: 'ColorBrewer 2.0'
    },
    {
      name: 'ColorBrewer PiYG',
      badge: 'Diverging',
      description: 'Pink–yellow-green diverging scheme, strong for showing enrichment.',
      colors: ['#8E0152', '#C51B7D', '#DE77AE', '#F1B6DA', '#FDE0EF', '#F7F7F7', '#E6F5D0', '#B8E186', '#7FBC41', '#4D9221', '#276419'],
      citation: 'ColorBrewer 2.0'
    },
    {
      name: 'ColorBrewer Spectral',
      badge: 'Diverging',
      description: 'Rainbow diverging scheme for multi-class and signed heatmaps.',
      colors: ['#9E0142', '#D53E4F', '#F46D43', '#FDAE61', '#FEE08B', '#FFFFBF', '#E6F598', '#ABDDA4', '#66C2A5', '#3288BD', '#5E4FA2'],
      citation: 'ColorBrewer 2.0'
    }
  ];

  let currentPalettes = [];

  function filterPalettes(query) {
    const term = query.trim().toLowerCase();
    if (!term) return PALETTES.slice();
    return PALETTES.filter((p) => {
      const haystack = [p.name, p.description, p.badge, p.citation].join(' ').toLowerCase();
      return haystack.includes(term) || p.colors.some((c) => c.toLowerCase().includes(term));
    });
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function truncateText(ctx, text, maxWidth) {
    if (ctx.measureText(text).width <= maxWidth) return text;
    let out = text;
    while (out.length > 1 && ctx.measureText(out + '…').width > maxWidth) out = out.slice(0, -1);
    return out.replace(/\s+$/, '') + '…';
  }

  async function exportPalettesPng() {
    if (!currentPalettes.length) {
      showToast('No palettes to export', true);
      return;
    }
    try {
      try {
        if (document.fonts && document.fonts.ready) await document.fonts.ready;
      } catch (err) { /* fonts are optional for export */ }

      const list = currentPalettes;
      const cols = list.length === 1 ? 1 : 2;
      const W = 1200;
      const PAD = 48;
      const GAP = 20;
      const CARD_H = 172;
      const HEADER_H = 74;
      const rows = Math.ceil(list.length / cols);
      const cardW = (W - PAD * 2 - GAP * (cols - 1)) / cols;
      const H = PAD * 2 + HEADER_H + rows * CARD_H + (rows - 1) * GAP;

      const cv = document.createElement('canvas');
      const dpr = 2;
      cv.width = W * dpr;
      cv.height = H * dpr;
      const ctx = cv.getContext('2d');
      ctx.scale(dpr, dpr);
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';

      ctx.fillStyle = '#111214';
      ctx.fillRect(0, 0, W, H);

      // Header
      ctx.fillStyle = '#f4f1ea';
      ctx.font = '700 28px Roboto, Arial, sans-serif';
      ctx.fillText('Chromatica Pro · Academic Color Palettes', PAD, PAD);
      ctx.fillStyle = '#9b978e';
      ctx.font = '400 13px Roboto, Arial, sans-serif';
      ctx.fillText('ankitdeshmukh.com/projects/colorpicker', PAD, PAD + 38);
      ctx.fillStyle = '#c9ad7a';
      ctx.fillRect(PAD, PAD + HEADER_H - 20, 48, 3);

      list.forEach((p, index) => {
        const x = PAD + (index % cols) * (cardW + GAP);
        const y = PAD + HEADER_H + Math.floor(index / cols) * (CARD_H + GAP);

        roundRectPath(ctx, x, y, cardW, CARD_H, 10);
        ctx.fillStyle = '#1c1e22';
        ctx.fill();
        ctx.strokeStyle = '#2e3036';
        ctx.lineWidth = 1;
        ctx.stroke();

        // Name
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#f4f1ea';
        ctx.font = '700 17px Roboto, Arial, sans-serif';
        ctx.fillText(truncateText(ctx, p.name, cardW - 190), x + 16, y + 14);

        // Badge
        ctx.font = '500 11px Roboto, Arial, sans-serif';
        const badgeW = ctx.measureText(p.badge).width + 18;
        const bx = x + cardW - 16 - badgeW;
        roundRectPath(ctx, bx, y + 14, badgeW, 20, 10);
        ctx.fillStyle = 'rgba(201, 173, 122, 0.12)';
        ctx.fill();
        ctx.strokeStyle = 'rgba(201, 173, 122, 0.38)';
        ctx.stroke();
        ctx.fillStyle = '#e0c998';
        ctx.fillText(p.badge, bx + 9, y + 19);

        // Description
        ctx.fillStyle = '#9b978e';
        ctx.font = '400 12px Roboto, Arial, sans-serif';
        ctx.fillText(truncateText(ctx, p.description, cardW - 32), x + 16, y + 42);

        // Swatches
        const sx = x + 16;
        const sy = y + 68;
        const sw = cardW - 32;
        const sh = 44;
        ctx.save();
        roundRectPath(ctx, sx, sy, sw, sh, 6);
        ctx.clip();
        const seg = sw / p.colors.length;
        p.colors.forEach((color, i) => {
          ctx.fillStyle = color;
          ctx.fillRect(sx + i * seg, sy, seg + 0.5, sh);
        });
        ctx.restore();

        // Meta row
        ctx.fillStyle = '#9b978e';
        ctx.font = '400 11px Roboto, Arial, sans-serif';
        ctx.fillText(`${p.colors.length} colors`, x + 16, y + 123);
        ctx.textAlign = 'right';
        ctx.fillText(truncateText(ctx, p.citation, cardW - 140), x + cardW - 16, y + 123);
        ctx.textAlign = 'left';

        // Hex list
        ctx.fillStyle = '#7d7a73';
        ctx.font = '400 10px "Roboto Mono", Consolas, monospace';
        const hexLine = p.colors.slice(0, 7).join('  ') + (p.colors.length > 7 ? '  …' : '');
        ctx.fillText(truncateText(ctx, hexLine, cardW - 32), x + 16, y + 144);
      });

      const blob = await new Promise((resolve) => cv.toBlob(resolve, 'image/png'));
      if (!blob) throw new Error('Canvas export failed');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'chromatica-palettes.png';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      showToast(`Exported ${list.length} ${list.length === 1 ? 'palette' : 'palettes'} as PNG`);
    } catch (err) {
      console.error('Palette export failed:', err);
      showToast('Export failed', true);
    }
  }

  function setupPalettes() {
    const container = $('paletteContainer');
    const searchInput = $('paletteSearch');
    const randomBtn = $('randomPaletteBtn');
    const exportBtn = $('exportImageBtn');
    const metaEl = $('paletteMeta');

    function renderPalettes(list) {
      currentPalettes = list;
      container.innerHTML = '';
      if (!list.length) {
        const empty = document.createElement('div');
        empty.className = 'empty-state';
        empty.textContent = 'No palettes match your search.';
        container.appendChild(empty);
        metaEl.textContent = `0 of ${PALETTES.length} palettes`;
        return;
      }
      metaEl.textContent = `${list.length} ${list.length === 1 ? 'palette' : 'palettes'}`;

      list.forEach((palette) => {
        const card = document.createElement('article');
        card.className = 'palette-card';
        card.tabIndex = 0;
        card.setAttribute('role', 'button');
        card.setAttribute('aria-label', `Copy all ${palette.colors.length} colors from ${palette.name}`);
        card.title = 'Click to copy all colors';

        const copyAll = () => copyText(palette.colors.join('\n'), `Copied all ${palette.colors.length} colors from ${palette.name}`);
        card.addEventListener('click', (event) => {
          if (event.target.closest('.palette-color')) return;
          copyAll();
        });
        card.addEventListener('keydown', (event) => {
          if (event.target !== card) return;
          if (event.key === 'Enter' || event.key === ' ') {
            event.preventDefault();
            copyAll();
          }
        });

        const head = document.createElement('div');
        head.className = 'palette-head';
        const title = document.createElement('h3');
        title.textContent = palette.name;
        const badge = document.createElement('span');
        badge.className = 'palette-badge';
        badge.textContent = palette.badge;
        head.append(title, badge);

        const desc = document.createElement('p');
        desc.className = 'palette-desc';
        desc.textContent = palette.description;

        const swatches = document.createElement('div');
        swatches.className = 'palette-swatches';
        palette.colors.forEach((color) => {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'palette-color';
          btn.style.backgroundColor = color;
          btn.title = `Copy ${color}`;
          btn.setAttribute('aria-label', `Copy ${color}`);
          btn.addEventListener('click', (event) => {
            event.stopPropagation();
            copyText(color, `Copied ${color}`);
          });
          swatches.appendChild(btn);
        });

        const meta = document.createElement('div');
        meta.className = 'palette-meta';
        const count = document.createElement('span');
        count.textContent = `${palette.colors.length} colors`;
        const citation = document.createElement('span');
        citation.textContent = palette.citation;
        citation.title = palette.citation;
        meta.append(count, citation);

        card.append(head, desc, swatches, meta);
        container.appendChild(card);
      });
    }

    searchInput.addEventListener('input', () => {
      renderPalettes(filterPalettes(searchInput.value));
    });

    randomBtn.addEventListener('click', () => {
      if (!PALETTES.length) return;
      const pick = PALETTES[Math.floor(Math.random() * PALETTES.length)];
      searchInput.value = pick.name;
      renderPalettes([pick]);
      showToast(`Loaded ${pick.name}`);
    });

    exportBtn.addEventListener('click', exportPalettesPng);

    renderPalettes(PALETTES);
  }

  // ============================================================
  // INIT
  // ============================================================
  function init() {
    const yearEl = $('current-year');
    if (yearEl) yearEl.textContent = new Date().getFullYear();

    initTabs();
    setupMixer();
    setupScheme();
    setupImage();
    setupPalettes();

    const saved = loadSavedColor();
    if (saved) {
      colorState.r = saved.r;
      colorState.g = saved.g;
      colorState.b = saved.b;
      colorState.a = saved.a;
    }
    updateMixerUI('init');
    renderScheme();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
