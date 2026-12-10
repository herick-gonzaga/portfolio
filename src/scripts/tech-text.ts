/**
 * Tech text on the hero headline, loaded from src/components/Hero.astro.
 * Vanilla port of React Bits' <TechText /> (the site ships no React), reduced to its "letter"
 * reveal: the letter under the pointer turns into its dashed outline inside a gliding selection
 * frame with corner handles, blinking specks and a "char  w × h" label. Letters can be dragged off
 * their place and spring back on release; a click kicks the letter up and sends a ripple through
 * its neighbours. React Bits' intros, area reveal, guides and idle sweep are left out (the hero has
 * its own entrance, and nothing animates while the pointer is away).
 *
 * Unlike the original (one centred, fitted wordmark), the canvas overlays the real <h1>: every
 * glyph is drawn at the position the browser laid it out at (a Range per character), in the H1's
 * own font, so the headline keeps its responsive wrapping, and the DOM text stays in place for
 * screen readers, search engines and no-JS visitors. Once the canvas is drawn, the H1 gets
 * data-tech-text="ready" and its own text turns transparent (global.css). Glyph positions are
 * measured again whenever the H1 resizes.
 *
 * Starts after the hero entrance (SplitText is reverted by then, so the H1 is one text node again)
 * and the web fonts. Fine pointers with motion allowed only; touch devices and reduced motion keep
 * the plain headline, and on a hybrid device only the mouse drives it. The loop runs only while something moves or the pointer is on the headline.
 */
import { fontsReady } from './fonts';

const LABEL_FONT = '10px "JetBrains Mono Variable", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
/** Room around the H1 for the frame, its label and the specks, px. */
const BLEED = 48;
const SPRING = 320;
const BOUNCE = 0.4;
const KICK_DECAY = 0.62;
const SPECKS = 15;
const DASH = [4, 2];
const STROKE = 1.5;

const approach = (current: number, target: number, dt: number, seconds: number) =>
  current + (target - current) * (1 - Math.exp(-dt / seconds));

const noise = (...values: number[]) => {
  let h = 2166136261;
  for (const value of values) {
    h = Math.imul(h ^ (value | 0), 16777619);
    h ^= h >>> 13;
    h = Math.imul(h, 0x5bd1e995);
    h ^= h >>> 15;
  }
  return (h >>> 0) / 4294967296;
};

const signed = (value: number) => (value > 0 ? `+${value}` : value < 0 ? `−${-value}` : '0');

interface Box {
  x1: number;
  y1: number;
  x2: number;
  y2: number;
}

interface Sprite {
  image: HTMLCanvasElement;
  left: number;
  top: number;
}

interface Glyph {
  char: string;
  x: number;
  baseline: number;
  box: Box;
  offset: { x: number; y: number };
  velocity: { x: number; y: number };
  outline: number;
  fill: Sprite;
  dashes: Sprite;
}

export function mountTechText(title: HTMLElement, accentColor: string): () => void {
  const canvas = document.createElement('canvas');
  canvas.className = 'tech-text-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  if (!ctx) return () => {};

  let width = 1;
  let height = 1;
  let dpr = 1;
  let raf = 0;
  let last = performance.now();
  let pulse = 0;
  let visible = true;
  let glyphs: Glyph[] = [];
  let dragging = -1;
  let cursor = '';
  const kicks: { index: number; at: number; velocity: number }[] = [];
  const press = { x: 0, y: 0, time: 0, index: -1 };
  const pointer = { x: 0, y: 0, inside: false };
  const grab = { x: 0, y: 0 };
  const frame = { x1: 0, y1: 0, x2: 0, y2: 0, alpha: 0, index: -1 };
  let ink = '#ffffff';
  let fontSize = 16;

  const setFont = (target: CanvasRenderingContext2D, style: CSSStyleDeclaration) => {
    target.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    target.textAlign = 'left';
    target.textBaseline = 'alphabetic';
  };

  const sprite = (style: CSSStyleDeclaration, glyph: Omit<Glyph, 'fill' | 'dashes' | 'offset' | 'velocity' | 'outline'>, stroke: boolean): Sprite => {
    const pad = Math.ceil(STROKE * 2 + 4);
    const left = glyph.box.x1 - pad;
    const top = glyph.box.y1 - pad;
    const image = document.createElement('canvas');
    image.width = Math.max(1, Math.ceil((glyph.box.x2 - glyph.box.x1 + pad * 2) * dpr));
    image.height = Math.max(1, Math.ceil((glyph.box.y2 - glyph.box.y1 + pad * 2) * dpr));
    const c = image.getContext('2d');
    if (!c) return { image, left, top };
    c.setTransform(dpr, 0, 0, dpr, -left * dpr, -top * dpr);
    setFont(c, style);
    if (stroke) {
      c.lineJoin = 'round';
      c.lineWidth = STROKE * 2;
      c.strokeStyle = ink;
      c.setLineDash(DASH);
      c.strokeText(glyph.char, glyph.x, glyph.baseline);
      c.setLineDash([]);
      // Keep only the outer half of the stroke: the silhouette, not the inside of the letter.
      c.globalCompositeOperation = 'destination-out';
      c.fillText(glyph.char, glyph.x, glyph.baseline);
    } else {
      c.fillStyle = ink;
      c.fillText(glyph.char, glyph.x, glyph.baseline);
    }
    return { image, left, top };
  };

  /** Lays out one glyph per visible character, at the DOM's own position for it. */
  const layout = () => {
    const rect = title.getBoundingClientRect();
    width = Math.ceil(rect.width) + BLEED * 2;
    height = Math.ceil(rect.height) + BLEED * 2;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;

    const style = getComputedStyle(title);
    ink = style.getPropertyValue('--tech-text-ink').trim() || '#ffffff';
    fontSize = parseFloat(style.fontSize) || 16;
    setFont(ctx, style);
    const ascent = ctx.measureText('Hg').fontBoundingBoxAscent;

    const previous = glyphs;
    glyphs = [];
    const range = document.createRange();
    const walker = document.createTreeWalker(title, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent ?? '';
      let at = 0;
      for (const char of text) {
        const start = at;
        at += char.length;
        if (!char.trim()) continue;
        range.setStart(node, start);
        range.setEnd(node, at);
        const box = range.getClientRects()[0];
        if (!box) continue;
        const x = box.left - rect.left + BLEED;
        const baseline = box.top - rect.top + BLEED + ascent;
        setFont(ctx, style);
        const m = ctx.measureText(char);
        const base = {
          char,
          x,
          baseline,
          box: {
            x1: x - m.actualBoundingBoxLeft,
            y1: baseline - m.actualBoundingBoxAscent,
            x2: x + m.actualBoundingBoxRight,
            y2: baseline + m.actualBoundingBoxDescent,
          },
        };
        const kept = previous[glyphs.length];
        const same = kept?.char === char;
        glyphs.push({
          ...base,
          offset: same ? kept.offset : { x: 0, y: 0 },
          velocity: same ? kept.velocity : { x: 0, y: 0 },
          outline: same ? kept.outline : 0,
          fill: sprite(style, base, false),
          dashes: sprite(style, base, true),
        });
      }
    }
    if (dragging >= glyphs.length) dragging = -1;
    if (frame.index >= glyphs.length) frame.index = -1;
  };

  /** The glyph nearest the pointer on its line, within 28px, or -1. */
  const glyphAt = (x: number, y: number) => {
    let best = -1;
    let bestDistance = Infinity;
    glyphs.forEach((glyph, i) => {
      const x1 = glyph.box.x1 + glyph.offset.x;
      const x2 = glyph.box.x2 + glyph.offset.x;
      const top = glyph.baseline - fontSize * 0.8 + glyph.offset.y;
      const bottom = glyph.baseline + fontSize * 0.25 + glyph.offset.y;
      if (y < top || y > bottom) return;
      const d = x < x1 ? x1 - x : x > x2 ? x - x2 : 0;
      if (d < bestDistance) {
        bestDistance = d;
        best = i;
      }
    });
    return bestDistance < 28 ? best : -1;
  };

  const blit = (art: Sprite, dx: number, dy: number) => {
    ctx.drawImage(art.image, Math.round((art.left + dx) * dpr), Math.round((art.top + dy) * dpr));
  };

  const crisp = (value: number) => (Math.round(value * dpr) + 0.5) / dpr;

  const perimeterPoint = (distance: number, w: number, h: number): [number, number, number, number] => {
    let d = ((distance % (2 * (w + h))) + 2 * (w + h)) % (2 * (w + h));
    if (d < w) return [frame.x1 + d, frame.y1, 0, -1];
    d -= w;
    if (d < h) return [frame.x2, frame.y1 + d, 1, 0];
    d -= h;
    if (d < w) return [frame.x2 - d, frame.y2, 0, 1];
    d -= w;
    return [frame.x1, frame.y2 - d, -1, 0];
  };

  const drawSpecks = (a: number) => {
    const w = frame.x2 - frame.x1;
    const h = frame.y2 - frame.y1;
    if (w < 2 || h < 2) return;
    const perimeter = 2 * (w + h);
    const seed = frame.index + 1;
    const grid = 3;
    ctx.fillStyle = accentColor;
    ctx.strokeStyle = accentColor;

    for (let k = 0; k < SPECKS; k++) {
      const period = 0.5 + noise(seed, k, 11) * 1.2;
      const t = pulse / period + noise(seed, k, 17);
      const cycle = Math.floor(t);
      const life = t - cycle;
      if (life > 0.7) continue;
      const [px, py, nx, ny] = perimeterPoint(noise(seed, k, cycle) * perimeter, w, h);
      const pick = noise(seed, k, cycle, 2);
      const size = pick < 0.46 ? 2 : pick < 0.7 ? 3 : pick < 0.84 ? 5 : pick < 0.94 ? 8 : 11;
      const large = size >= 8;
      const out = (large ? 9 : 4) + Math.floor(noise(seed, k, cycle, 1) * 5) * grid;
      const x = frame.x1 + Math.round((px + nx * out - frame.x1) / grid) * grid;
      const y = frame.y1 + Math.round((py + ny * out - frame.y1) / grid) * grid;
      const tone = noise(seed, k, cycle, 3);
      const blink = life < 0.06 || (life > 0.32 && life < 0.36) ? 0.35 : 1;
      ctx.globalAlpha = a * (large ? 0.3 + 0.4 * tone : 0.3 + 0.6 * tone) * blink;
      const left = Math.round(x - size / 2);
      const top = Math.round(y - size / 2);
      if (tone < 0.26 || (large && tone < 0.78)) {
        ctx.strokeRect(left + 0.5, top + 0.5, size, size);
        if (large && tone > 0.5) ctx.fillRect(Math.round(x) - 1, Math.round(y) - 1, 2, 2);
      } else {
        ctx.fillRect(left, top, size, size);
      }
    }

    // Two short comets running round the frame.
    for (let j = 0; j < 2; j++) {
      const head = (pulse * 0.42 + j * 0.5) * perimeter;
      for (let i = 0; i < 4; i++) {
        const [x, y] = perimeterPoint(head - i * 6, w, h);
        const size = i === 0 ? 3 : 2;
        ctx.globalAlpha = a * [0.95, 0.55, 0.32, 0.16][i];
        ctx.fillRect(Math.round(x - size / 2), Math.round(y - size / 2), size, size);
      }
    }
    ctx.globalAlpha = 1;
  };

  const drawFrame = () => {
    const glyph = glyphs[frame.index];
    if (!glyph || frame.alpha < 0.01) return;
    const a = frame.alpha;
    const x1 = crisp(frame.x1);
    const y1 = crisp(frame.y1);
    const x2 = crisp(frame.x2);
    const y2 = crisp(frame.y2);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = accentColor;
    ctx.strokeStyle = accentColor;
    ctx.lineWidth = 1;

    const moved = Math.hypot(glyph.offset.x, glyph.offset.y);
    if (moved > 1) {
      // Dashed tether from the letter's home to where it is now.
      const hx = (glyph.box.x1 + glyph.box.x2) / 2;
      const hy = (glyph.box.y1 + glyph.box.y2) / 2;
      ctx.beginPath();
      ctx.moveTo(hx, hy);
      ctx.lineTo(hx + glyph.offset.x, hy + glyph.offset.y);
      ctx.setLineDash([3, 4]);
      ctx.globalAlpha = 0.45 * a;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.rect(Math.round(hx) - 2, Math.round(hy) - 2, 4, 4);
      ctx.globalAlpha = 0.7 * a;
      ctx.fill();
    }

    ctx.beginPath();
    ctx.rect(x1, y1, x2 - x1, y2 - y1);
    ctx.globalAlpha = 0.5 * a;
    ctx.stroke();

    ctx.beginPath();
    for (const [cx, cy] of [
      [x1, y1],
      [x2, y1],
      [x2, y2],
      [x1, y2],
    ]) {
      ctx.rect(Math.round(cx) - 2, Math.round(cy) - 2, 5, 5);
    }
    ctx.globalAlpha = 0.95 * a;
    ctx.fill();

    drawSpecks(a);

    ctx.font = LABEL_FONT;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'bottom';
    ctx.fillStyle = accentColor;
    ctx.globalAlpha = 0.62 * a;
    const label =
      moved > 1
        ? `${signed(Math.round(glyph.offset.x))}, ${signed(Math.round(-glyph.offset.y))}`
        : `${glyph.char}  ${Math.round(glyph.box.x2 - glyph.box.x1)} × ${Math.round(glyph.box.y2 - glyph.box.y1)}`;
    ctx.fillText(label, Math.round(frame.x1), Math.round(frame.y1) - 7);
    ctx.globalAlpha = 1;
  };

  const kick = (index: number) => {
    const strength = fontSize * 11;
    kicks.push({ index, at: pulse, velocity: strength });
    for (let d = 1; d < glyphs.length; d++) {
      const velocity = strength * Math.pow(KICK_DECAY, d);
      if (velocity < 30) break;
      for (const j of [index - d, index + d]) {
        if (j >= 0 && j < glyphs.length) kicks.push({ index: j, at: pulse + d * 0.055, velocity });
      }
    }
    wake();
  };

  const tick = (now: number) => {
    raf = 0;
    const dt = Math.min(0.05, Math.max(0.001, (now - last) / 1000));
    last = now;
    pulse += dt;
    const damping = 2 * Math.sqrt(SPRING) * (1 - BOUNCE * 0.96);

    for (let k = kicks.length - 1; k >= 0; k--) {
      if (kicks[k].at > pulse) continue;
      const glyph = glyphs[kicks[k].index];
      if (glyph) glyph.velocity.y -= kicks[k].velocity;
      kicks.splice(k, 1);
    }

    let moving = false;
    glyphs.forEach((glyph, i) => {
      const { offset, velocity } = glyph;
      if (i === dragging) {
        offset.x = approach(offset.x, pointer.x - grab.x, dt, 0.03);
        offset.y = approach(offset.y, pointer.y - grab.y, dt, 0.03);
        velocity.x = 0;
        velocity.y = 0;
        moving = true;
        return;
      }
      if (Math.abs(offset.x) < 0.05 && Math.abs(offset.y) < 0.05 && Math.hypot(velocity.x, velocity.y) < 0.5) {
        offset.x = 0;
        offset.y = 0;
        velocity.x = 0;
        velocity.y = 0;
        return;
      }
      velocity.x += (-SPRING * offset.x - damping * velocity.x) * dt;
      velocity.y += (-SPRING * offset.y - damping * velocity.y) * dt;
      offset.x += velocity.x * dt;
      offset.y += velocity.y * dt;
      moving = true;
    });

    const active = pointer.inside || dragging >= 0;
    const focus = dragging >= 0 ? dragging : active ? glyphAt(pointer.x, pointer.y) : -1;
    if (focus >= 0) {
      const glyph = glyphs[focus];
      const bx1 = glyph.box.x1 + glyph.offset.x - 6;
      const by1 = glyph.box.y1 + glyph.offset.y - 6;
      const bx2 = glyph.box.x2 + glyph.offset.x + 6;
      const by2 = glyph.box.y2 + glyph.offset.y + 6;
      if (frame.index < 0 || frame.alpha < 0.02) {
        frame.x1 = bx1;
        frame.y1 = by1;
        frame.x2 = bx2;
        frame.y2 = by2;
      }
      const glide = focus === dragging ? 0.02 : 0.08;
      frame.x1 = approach(frame.x1, bx1, dt, glide);
      frame.y1 = approach(frame.y1, by1, dt, glide);
      frame.x2 = approach(frame.x2, bx2, dt, glide);
      frame.y2 = approach(frame.y2, by2, dt, glide);
      frame.index = focus;
    }
    frame.alpha = approach(frame.alpha, focus >= 0 ? 1 : 0, dt, 0.1);
    title.dataset.techFocus = focus >= 0 ? glyphs[focus].char : '';

    glyphs.forEach((glyph, i) => {
      const target = i === focus && i !== dragging ? 1 : 0;
      glyph.outline = approach(glyph.outline, target, dt, 0.09);
      if (Math.abs(glyph.outline - target) > 0.002) moving = true;
      else glyph.outline = target;
    });

    const nextCursor = dragging >= 0 ? 'grabbing' : focus >= 0 && pointer.inside ? 'grab' : '';
    if (nextCursor !== cursor) {
      cursor = nextCursor;
      title.style.cursor = nextCursor;
    }

    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    // A displaced letter leaves its outline at home.
    for (const glyph of glyphs) {
      const moved = Math.hypot(glyph.offset.x, glyph.offset.y);
      if (moved > 1) {
        ctx.globalAlpha = Math.min(1, moved / 24) * 0.55;
        blit(glyph.dashes, 0, 0);
      }
    }
    for (const glyph of glyphs) {
      if (glyph.outline < 0.999) {
        ctx.globalAlpha = 1 - glyph.outline;
        blit(glyph.fill, glyph.offset.x, glyph.offset.y);
      }
      if (glyph.outline > 0.001) {
        ctx.globalAlpha = glyph.outline;
        blit(glyph.dashes, glyph.offset.x, glyph.offset.y);
      }
    }
    ctx.globalAlpha = 1;
    drawFrame();

    const settling = moving || kicks.length > 0 || (frame.alpha > 0.01 && frame.alpha < 0.99);
    if ((active || settling) && visible) raf = requestAnimationFrame(tick);
  };

  function wake() {
    if (raf || !visible) return;
    last = performance.now();
    raf = requestAnimationFrame(tick);
  }

  const locate = (e: PointerEvent) => {
    const rect = title.getBoundingClientRect();
    pointer.x = e.clientX - rect.left + BLEED;
    pointer.y = e.clientY - rect.top + BLEED;
  };
  // Mouse only: on a hybrid device a touch on the headline scrolls the page and never grabs a letter.
  const onMove = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    locate(e);
    pointer.inside = true;
    wake();
  };
  const onLeave = () => {
    if (dragging >= 0) return;
    pointer.inside = false;
    wake();
  };
  const onDown = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    locate(e);
    pointer.inside = true;
    const index = e.button === 0 ? glyphAt(pointer.x, pointer.y) : -1;
    press.x = pointer.x;
    press.y = pointer.y;
    press.time = performance.now();
    press.index = index;
    if (index >= 0) {
      dragging = index;
      grab.x = pointer.x - glyphs[index].offset.x;
      grab.y = pointer.y - glyphs[index].offset.y;
      title.setPointerCapture(e.pointerId);
    }
    wake();
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerType !== 'mouse') return;
    if (dragging >= 0) {
      dragging = -1;
      if (title.hasPointerCapture(e.pointerId)) title.releasePointerCapture(e.pointerId);
      const rect = title.getBoundingClientRect();
      pointer.inside =
        e.clientX >= rect.left && e.clientX <= rect.right && e.clientY >= rect.top && e.clientY <= rect.bottom;
    }
    if (e.type === 'pointerup' && press.index >= 0 && performance.now() - press.time < 450) {
      locate(e);
      if (Math.hypot(pointer.x - press.x, pointer.y - press.y) < 6) kick(press.index);
    }
    press.index = -1;
    wake();
  };

  const relayout = () => {
    layout();
    // Draw once even with the pointer away, so the canvas always matches the hidden DOM text.
    if (!raf) tick(performance.now());
  };

  title.prepend(canvas);
  layout();
  tick(performance.now());
  title.dataset.techText = 'ready';

  title.addEventListener('pointermove', onMove, { passive: true });
  title.addEventListener('pointerenter', onMove, { passive: true });
  title.addEventListener('pointerdown', onDown, { passive: true });
  title.addEventListener('pointerup', onUp, { passive: true });
  title.addEventListener('pointercancel', onUp, { passive: true });
  title.addEventListener('pointerleave', onLeave, { passive: true });
  const resizeObserver = new ResizeObserver(relayout);
  resizeObserver.observe(title);
  const intersectionObserver = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    wake();
  });
  intersectionObserver.observe(title);

  return () => {
    cancelAnimationFrame(raf);
    resizeObserver.disconnect();
    intersectionObserver.disconnect();
    title.removeEventListener('pointermove', onMove);
    title.removeEventListener('pointerenter', onMove);
    title.removeEventListener('pointerdown', onDown);
    title.removeEventListener('pointerup', onUp);
    title.removeEventListener('pointercancel', onUp);
    title.removeEventListener('pointerleave', onLeave);
    title.style.cursor = '';
    delete title.dataset.techText;
    delete title.dataset.techFocus;
    canvas.remove();
  };
}

const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');
const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

/** Resolves once every finite animation on `el` (the hero entrance) has finished. */
const settled = (el: Element) =>
  Promise.all(
    el
      .getAnimations({ subtree: true })
      .filter((a) => a.effect?.getTiming().iterations !== Infinity)
      .map((a) => a.finished.catch(() => undefined)),
  );

async function init() {
  const title = document.querySelector<HTMLElement>('h1[data-tech-text]');
  if (!title || !finePointer.matches || reducedMotion.matches) return;
  await fontsReady();
  const hero = title.closest('.hero');
  // The GSAP entrance splits the H1 into masked lines; wait until it is plain text again.
  if (hero?.classList.contains('hero-js')) {
    await new Promise<void>((resolve) => {
      if (hero.classList.contains('hero-entered')) return resolve();
      const observer = new MutationObserver(() => {
        if (!hero.classList.contains('hero-entered')) return;
        observer.disconnect();
        resolve();
      });
      observer.observe(hero, { attributes: true, attributeFilter: ['class'] });
    });
  }
  await settled(title);
  const accent = getComputedStyle(title).getPropertyValue('--tech-text-accent').trim() || '#ffffff';
  let unmount = mountTechText(title, accent);
  reducedMotion.addEventListener('change', () => {
    if (!reducedMotion.matches) return;
    unmount();
    unmount = () => {};
  });
}

void init();
