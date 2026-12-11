/**
 * First-visit intro, loaded from src/components/Hero.astro: a full-screen field of monospaced
 * letters and code symbols glitches, the centre row settles into the name, a cobalt underline draws
 * under it, then the field clears in a wave from the centre and the page underneath is revealed.
 * A vanilla canvas 2D take on the "letter glitch" background idea; no React, no copied code.
 *
 * Timeline (performance.now(), shared with hero.ts and motion.ts through src/scripts/intro-state.ts):
 *   0 to FIELD_END       glitch field: about 5% of the cells change character every frame and
 *                        flash cobalt or white; resting cells are muted at low opacity.
 *   FIELD_END to NAME_END the name's cells lock one at a time, in random order, each cycling
 *                        through three random characters first; every other cell fades to 10%
 *                        opacity and changes far less often. Below 640px the name takes two rows.
 *   NAME_END to ENTER_AT hold: one cobalt underline draws left to right under the name.
 *   ENTER_AT + ENTER_MS  enter: the field clears in a wave from the centre, the name fades and the
 *                        canvas background turns transparent (global.css, .intro-enter).
 * A click, tap, key press or scroll attempt jumps straight to the enter step (enterNow).
 *
 * The page renders normally underneath from the first frame: until this module runs, an ink
 * backdrop (html.intro::after) covers it, and nothing here waits for fonts or images. The canvas is
 * aria-hidden and holds no focusable element, so screen readers and the keyboard reach the page as
 * if there were no intro. When the enter step ends, the animation loop stops, every listener is
 * removed and the canvas leaves the DOM; html keeps .intro so the hero's CSS timing stays stable.
 *
 * Rendering: one canvas, device pixel ratio capped at 2, a fixed cell size scaled up only as far as
 * keeps the grid at MAX_CELLS or fewer. Only the cells that changed are redrawn each frame; the whole
 * field is repainted only when its fade steps to a new opacity. The grid rows that hold the name
 * are mirrored in data-intro-text on the canvas, for the UI checks.
 */
import {
  ENTER_AT,
  ENTER_MS,
  FIELD_END,
  NAME_END,
  SEEN_KEY,
  enterNow,
  introActive,
  introEnteredAt,
} from './intro-state';

const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789<>/{}();:=+*#$_';
const NAME = 'HERICK GONZAGA';
/** Below this viewport width the name is split into two centred rows. */
const NARROW_PX = 640;

const MAX_CELLS = 4000;
const CELL_W = 16;
const CELL_H = 24;
/** Glyph size as a share of the cell height. */
const FONT_SCALE = 0.62;
const FONT_FAMILY = '"JetBrains Mono Variable", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
const MAX_DPR = 2;

/** Share of the field that changes character per frame: glitch step, then while the name locks. */
const CHANGE_RATE = 0.05;
const SLOW_RATE = 0.006;
/** A changed cell shows its flash colour this long before it rests again. */
const FLASH_MS = 140;
const REST_ALPHA = 0.32;
const DIM_ALPHA = 0.1;
/** The field fades from REST_ALPHA to DIM_ALPHA over this long once the name starts locking. */
const FADE_MS = 300;
/** Fade opacity steps: the whole field is repainted once per step, not every frame. */
const FADE_STEPS = 8;

/** Each name cell shows CYCLE_STEPS random characters for CYCLE_MS each, then its letter. */
const CYCLE_STEPS = 3;
const CYCLE_MS = 50;
/** Every name cell has landed by this time, leaving NAME_END - NAME_LANDED of margin. */
const NAME_LANDED = 1850;

const UNDERLINE_PX = 2;
/** The wave reaches the corners after this share of ENTER_MS; the name fades over NAME_FADE. */
const WAVE_SHARE = 0.7;
const NAME_FADE = 0.8;

const BLANK = 255;
const NAME_PENDING = 1;
const NAME_STARTED = 2;
const enum Tone {
  Rest = 0,
  Cobalt = 1,
  White = 2,
}

const easeOut = (x: number) => 1 - (1 - x) ** 3;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const randomChar = () => Math.floor(Math.random() * CHARS.length);

interface NameCell {
  /** Grid index of the cell. */
  index: number;
  /** Code of the final letter in CHARS, or BLANK for the space between the words. */
  letter: number;
  /** When it starts cycling (performance.now() time). */
  start: number;
  /** Last cycle step drawn, -1 before it starts. */
  step: number;
}

function run() {
  const root = document.documentElement;
  const startedAt = performance.now();
  try {
    sessionStorage.setItem(SEEN_KEY, '1');
  } catch {
    // Storage unavailable: the intro may show again on the next page of this session.
  }

  const canvas = document.createElement('canvas');
  canvas.className = 'intro-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d', { alpha: true });
  if (!ctx || startedAt >= ENTER_AT + ENTER_MS) {
    root.classList.add('intro-done');
    enterNow();
    return;
  }

  const style = getComputedStyle(root);
  const color = (name: string, fallback: string) => style.getPropertyValue(name).trim() || fallback;
  const MUTED = color('--color-muted-dark', '#a6afbf');
  const COBALT = color('--color-cobalt', '#2b5bff');
  const WHITE = '#ffffff';

  // Name rows, chosen once from the width at start; the order the letters lock in is random but
  // fixed for the whole intro, so a resize keeps the progress.
  const rows = window.innerWidth < NARROW_PX ? NAME.split(' ') : [NAME];
  const letters = [...NAME].map((_, i) => i);
  for (let i = letters.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [letters[i], letters[j]] = [letters[j], letters[i]];
  }
  const rank = new Map(letters.map((letter, order) => [letter, order]));
  const span = NAME_LANDED - CYCLE_STEPS * CYCLE_MS - FIELD_END;
  const startOf = (i: number) => FIELD_END + (span * (rank.get(i) ?? 0)) / (NAME.length - 1);

  let cols = 0;
  let gridRows = 0;
  let cellW = CELL_W;
  let cellH = CELL_H;
  let dpr = 1;
  let chars = new Uint8Array(0);
  let tones = new Uint8Array(0);
  let flashUntil = new Float64Array(0);
  /** NAME_PENDING for a name cell that has not started cycling, NAME_STARTED once it has. */
  let isName = new Uint8Array(0);
  let cleared = new Uint8Array(0);
  /** Distance of each cell from the centre, 0 to 1. */
  let distance = new Float32Array(0);
  let nameCells: NameCell[] = [];
  /** Underline in CSS px: left, right, top. */
  let line = { left: 0, right: 0, top: 0 };
  let flashing: number[] = [];
  let dirty = new Set<number>();
  let fadeStep = -1;
  let fieldFont = '';
  let nameFont = '';

  /** The field in the mono at weight 500, the name in bold. */
  const setFonts = () => {
    const size = Math.round(cellH * FONT_SCALE);
    fieldFont = `500 ${size}px ${FONT_FAMILY}`;
    nameFont = `700 ${size}px ${FONT_FAMILY}`;
    ctx.font = fieldFont;
  };

  function layout() {
    const width = window.innerWidth;
    const height = window.innerHeight;
    dpr = Math.min(MAX_DPR, window.devicePixelRatio || 1);
    const scale = Math.max(1, Math.sqrt((Math.ceil(width / CELL_W) * Math.ceil(height / CELL_H)) / MAX_CELLS));
    cellW = CELL_W * scale;
    cellH = CELL_H * scale;
    cols = Math.ceil(width / cellW);
    gridRows = Math.ceil(height / cellH);
    // Ceil can overshoot by one row or column: grow the cell in small steps until the grid fits the cap.
    while (cols * gridRows > MAX_CELLS) {
      cellW *= 1.02;
      cellH *= 1.02;
      cols = Math.ceil(width / cellW);
      gridRows = Math.ceil(height / cellH);
    }
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.dataset.cells = String(cols * gridRows);

    const count = cols * gridRows;
    const previous = chars;
    chars = new Uint8Array(count);
    for (let i = 0; i < count; i++) chars[i] = previous.length ? previous[i % previous.length] : randomChar();
    tones = new Uint8Array(count);
    flashUntil = new Float64Array(count);
    isName = new Uint8Array(count);
    cleared = new Uint8Array(count);
    distance = new Float32Array(count);
    flashing = [];

    const cx = width / 2;
    const cy = height / 2;
    const far = Math.hypot(cx, cy);
    for (let r = 0; r < gridRows; r++) {
      for (let c = 0; c < cols; c++) {
        distance[r * cols + c] = Math.hypot((c + 0.5) * cellW - cx, (r + 0.5) * cellH - cy) / far;
      }
    }

    // Name rows, centred on the grid's middle row(s).
    const top = Math.floor((gridRows - rows.length) / 2);
    const wide = Math.max(...rows.map((row) => row.length));
    nameCells = [];
    let offset = 0;
    rows.forEach((row, r) => {
      const left = Math.floor((cols - row.length) / 2);
      [...row].forEach((ch, c) => {
        const index = (top + r) * cols + left + c;
        const letter = CHARS.indexOf(ch);
        nameCells.push({ index, letter: letter < 0 ? BLANK : letter, start: startOf(offset + c), step: -1 });
        isName[index] = NAME_PENDING;
      });
      offset += row.length + 1; // the space between the words in NAME
    });
    const left = Math.floor((cols - wide) / 2);
    line = {
      left: left * cellW,
      right: (left + wide) * cellW,
      top: (top + rows.length) * cellH - UNDERLINE_PX - Math.round(cellH * 0.08),
    };

    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx!.textAlign = 'center';
    ctx!.textBaseline = 'middle';
    setFonts();
    fadeStep = -1;
    dirty = new Set();
    for (let i = 0; i < count; i++) dirty.add(i);
    for (const cell of nameCells) cell.step = -1;
  }

  const mirror = () => {
    const text = nameCells.map((cell) => (chars[cell.index] === BLANK ? ' ' : CHARS[chars[cell.index]]));
    // Two rows read as "HERICK GONZAGA" too: the rows are joined by one space.
    let out = '';
    let cursor = 0;
    rows.forEach((row, r) => {
      out += (r ? ' ' : '') + text.slice(cursor, cursor + row.length).join('');
      cursor += row.length;
    });
    canvas.dataset.introText = out;
  };

  function drawCell(i: number, fieldAlpha: number, flashAlpha: number, nameAlpha: number) {
    // Only the cells' own rectangles are cleared, so a redraw never touches its neighbours.
    const c = i % cols;
    const r = (i - c) / cols;
    const x = c * cellW;
    const y = r * cellH;
    ctx!.clearRect(x, y, cellW, cellH);
    const code = chars[i];
    if (code === BLANK || cleared[i]) return;
    if (isName[i] === NAME_STARTED) {
      ctx!.globalAlpha = nameAlpha;
      ctx!.fillStyle = WHITE;
      ctx!.font = nameFont;
      ctx!.fillText(CHARS[code], x + cellW / 2, y + cellH / 2);
      ctx!.font = fieldFont;
      return;
    } else if (tones[i] !== Tone.Rest) {
      ctx!.globalAlpha = flashAlpha;
      ctx!.fillStyle = tones[i] === Tone.Cobalt ? COBALT : WHITE;
    } else {
      ctx!.globalAlpha = fieldAlpha;
      ctx!.fillStyle = MUTED;
    }
    ctx!.fillText(CHARS[code], x + cellW / 2, y + cellH / 2);
  }

  let raf = 0;
  let done = false;

  function frame(now: number) {
    const entered = introEnteredAt();
    const entering = !Number.isNaN(entered);
    const u = entering ? clamp01((now - entered) / ENTER_MS) : 0;
    const count = cols * gridRows;

    // Field opacity: full until the name starts locking, then down to DIM_ALPHA in FADE_STEPS steps.
    const fade = clamp01((now - FIELD_END) / FADE_MS);
    const step = entering ? FADE_STEPS : Math.round(fade * FADE_STEPS);
    const k = step / FADE_STEPS;
    const fieldAlpha = REST_ALPHA + (DIM_ALPHA - REST_ALPHA) * k;
    const flashAlpha = 1 + (DIM_ALPHA - 1) * k;
    if (step !== fadeStep) {
      fadeStep = step;
      for (let i = 0; i < count; i++) dirty.add(i);
    }

    if (!entering) {
      // Flashes that have run their course rest again.
      flashing = flashing.filter((i) => {
        if (flashUntil[i] > now) return true;
        tones[i] = Tone.Rest;
        dirty.add(i);
        return false;
      });
      // New changes: a random sample of the field (name cells once they have started are left out).
      const changes = Math.round(count * (now < FIELD_END ? CHANGE_RATE : SLOW_RATE));
      for (let n = 0; n < changes; n++) {
        const i = Math.floor(Math.random() * count);
        if (isName[i] && now >= FIELD_END) continue;
        chars[i] = randomChar();
        if (tones[i] === Tone.Rest) flashing.push(i);
        tones[i] = Math.random() < 0.5 ? Tone.Cobalt : Tone.White;
        flashUntil[i] = now + FLASH_MS;
        dirty.add(i);
      }
    }

    // Name cells: three random characters, then the letter. Once entering, they only fade.
    let nameChanged = false;
    if (!entering) {
      for (const cell of nameCells) {
        if (now < cell.start) continue;
        const stepNow = Math.min(CYCLE_STEPS, Math.floor((now - cell.start) / CYCLE_MS));
        if (stepNow === cell.step) continue;
        cell.step = stepNow;
        isName[cell.index] = NAME_STARTED;
        chars[cell.index] = stepNow < CYCLE_STEPS ? randomChar() : cell.letter;
        tones[cell.index] = Tone.Rest;
        nameChanged = true;
      }
      if (nameChanged) mirror();
    }
    const nameAlpha = entering ? 1 - clamp01(u / NAME_FADE) : 1;

    // Underline: draws left to right through the hold (only under a complete name), fades with it.
    const complete = nameCells.every((cell) => cell.step === CYCLE_STEPS);
    const underline = !complete ? 0 : entering ? 1 : easeOut(clamp01((now - NAME_END) / (ENTER_AT - NAME_END)));
    if (nameChanged || entering || (underline > 0 && underline < 1)) {
      for (const cell of nameCells) if (cell.step >= 0) dirty.add(cell.index);
    }

    // Enter: the wave clears the field from the centre outward; the started name cells fade instead.
    if (entering) {
      const reach = easeOut(clamp01(u / WAVE_SHARE));
      for (let i = 0; i < count; i++) {
        if (cleared[i] || isName[i] === NAME_STARTED || distance[i] > reach) continue;
        cleared[i] = 1;
        dirty.add(i);
      }
    }

    for (const i of dirty) drawCell(i, fieldAlpha, flashAlpha, nameAlpha);
    dirty.clear();

    if (underline > 0 && nameAlpha > 0) {
      ctx!.globalAlpha = nameAlpha;
      ctx!.fillStyle = COBALT;
      ctx!.fillRect(line.left, line.top, (line.right - line.left) * underline, UNDERLINE_PX);
    }
    ctx!.globalAlpha = 1;

    if (entering && u >= 1) {
      finish();
      return;
    }
    raf = requestAnimationFrame(frame);
  }

  const skip = () => enterNow();
  const onResize = () => layout();
  const onHide = () => {
    // Leaving mid-intro (back-forward cache included): a restored page must show no intro.
    enterNow();
    finish();
  };
  const listen = { capture: true, passive: true } as const;
  const inputs = ['pointerdown', 'keydown', 'wheel', 'touchmove'] as const;

  function finish() {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    inputs.forEach((type) => window.removeEventListener(type, skip, listen));
    window.removeEventListener('resize', onResize);
    window.removeEventListener('pagehide', onHide);
    canvas.remove();
    root.classList.add('intro-done');
  }

  inputs.forEach((type) => window.addEventListener(type, skip, listen));
  window.addEventListener('resize', onResize);
  window.addEventListener('pagehide', onHide);

  document.body.append(canvas);
  layout();
  root.classList.add('intro-live');
  canvas.dataset.introText = '';
  // Redraw everything once the mono web font is in (it may still be loading on the first frames).
  if ('fonts' in document) {
    void document.fonts.load(`500 16px ${FONT_FAMILY}`).then(() => {
      if (done) return;
      setFonts();
      for (let i = 0; i < cols * gridRows; i++) dirty.add(i);
    });
  }
  raf = requestAnimationFrame(frame);
}

if (introActive) run();
