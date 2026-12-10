/**
 * Target cursor, loaded once from src/layouts/Base.astro (styles in global.css, .target-cursor*).
 * Vanilla port of React Bits' <TargetCursor /> (the site ships no React).
 *
 * Four corner brackets spin slowly around the pointer, with a dot on it. Over an interactive
 * element (links, buttons, form fields, cards: TARGETS) the brackets stop spinning and snap around
 * the element, leaning slightly toward the pointer; while the mouse is pressed they squeeze in.
 * An element with data-cursor-label shows that text above the brackets while locked.
 * White with mix-blend-mode: difference, so it reads on the mist sections and the ink ones.
 * The native cursor is hidden while the custom one is shown (html.cursor-visible, global.css).
 *
 * Every motion is a damped spring integrated per frame. The loop runs only while something moves,
 * spins or is locked on, so a cursor resting off the page costs nothing.
 *
 * State classes on <html>: cursor-visible (pointer on the page), cursor-hover (locked on a target),
 * cursor-down (mouse pressed). Fine pointers with motion allowed only. Touch devices never create
 * the elements, and turning on reduced motion mid-visit removes them. aria-hidden, pointer-events: none.
 *
 * The project cards carry data-cursor-label (the localized "View project"); they are spotlight
 * targets, so the label shows while the brackets are locked on a card and not over the links and
 * buttons inside it, which are targets of their own.
 */
export {};

const TARGETS =
  'a[href], button, [role="button"], input, textarea, select, summary, label[for], [data-spotlight], [data-cursor="hover"]';

const SPIN_DURATION = 2; // seconds per turn while roaming
const HOVER_DURATION = 0.2; // seconds to snap onto a target
const PARALLAX = 0.08; // how far locked brackets lean toward the pointer
const SIZE = 36; // reticle size while roaming, px
const CORNER_SIZE = 12; // bracket arm length, px
const THICKNESS = 3; // bracket stroke, px
const PADDING = 6; // gap between a target and the brackets, px
const DOT_SIZE = 4; // px

const CORNER_ANGLES = [0, 90, 180, 270];
const QUARTER = Math.PI / 2;

interface Spring {
  x: number;
  v: number;
}

const spring = (state: Spring, goal: number, stiffness: number, damping: number, dt: number) => {
  const h = dt / 2;
  for (let i = 0; i < 2; i++) {
    state.v += (stiffness * (goal - state.x) - damping * state.v) * h;
    state.x += state.v * h;
  }
};

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

function createCursor() {
  const html = document.documentElement;
  const root = document.createElement('div');
  root.className = 'target-cursor';
  root.setAttribute('aria-hidden', 'true');
  const corners = CORNER_ANGLES.map(() => {
    const corner = document.createElement('span');
    corner.className = 'target-cursor__corner';
    corner.style.width = `${CORNER_SIZE}px`;
    corner.style.height = `${CORNER_SIZE}px`;
    corner.style.borderWidth = `${THICKNESS}px 0 0 ${THICKNESS}px`;
    root.append(corner);
    return corner;
  });
  const dot = document.createElement('span');
  dot.className = 'target-cursor__dot';
  dot.style.width = `${DOT_SIZE}px`;
  dot.style.height = `${DOT_SIZE}px`;
  const label = document.createElement('span');
  label.className = 'target-cursor__label';
  root.append(dot, label);
  document.body.append(root);

  const pointer = { x: 0, y: 0, inside: false, seen: false, pressed: false };
  const centerX: Spring = { x: 0, v: 0 };
  const centerY: Spring = { x: 0, v: 0 };
  const halfW: Spring = { x: 0, v: 0 };
  const halfH: Spring = { x: 0, v: 0 };
  const radius: Spring = { x: 0, v: 0 };
  const turn: Spring = { x: 0, v: 0 };
  const lock: Spring = { x: 0, v: 0 };
  const press: Spring = { x: 0, v: 0 };
  const presence: Spring = { x: 0, v: 0 };
  let target: Element | null = null;
  let targetRadius = 0;
  let quarter = 0;
  let spinSpeed = 0;
  let raf = 0;
  let last = 0;
  let lastLabel = '';

  const setClasses = () => {
    html.classList.toggle('cursor-visible', pointer.inside);
    html.classList.toggle('cursor-hover', pointer.inside && target !== null);
    html.classList.toggle('cursor-down', pointer.inside && pointer.pressed);
  };

  const findTarget = (x: number, y: number, element?: EventTarget | null) => {
    const node = element instanceof Element ? element : document.elementFromPoint(x, y);
    return node?.closest(TARGETS) ?? null;
  };

  const lockOn = (next: Element | null) => {
    if (next === target) return;
    target = next;
    if (target) {
      // Snap to the nearest quarter turn, so the brackets settle without spinning back.
      quarter = Math.round(turn.x / QUARTER);
      targetRadius = parseFloat(getComputedStyle(target).borderTopLeftRadius) || 0;
      spinSpeed = 0;
    }
    setClasses();
  };

  const frame = (now: number) => {
    raf = 0;
    // Frame-rate independent, capped so a background tab does not explode the springs.
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60;
    last = now;

    if (target && !target.isConnected) lockOn(null);
    const rect = target ? target.getBoundingClientRect() : null;
    const locked = rect !== null && pointer.inside;
    const snapW = 4.6 / HOVER_DURATION;
    const snapK = snapW * snapW;
    const snapC = 2 * 0.62 * snapW;

    spring(presence, pointer.inside ? 1 : 0, 260, 32, dt);
    spring(lock, locked ? 1 : 0, snapK, 2 * snapW, dt);
    spring(press, pointer.pressed ? 1 : 0, 900, 40, dt);

    let goalX = pointer.x;
    let goalY = pointer.y;
    let goalW = SIZE / 2;
    let goalH = SIZE / 2;
    let goalR = Math.min(2, CORNER_SIZE / 4);
    if (locked && rect) {
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      goalX = cx + (pointer.x - cx) * PARALLAX;
      goalY = cy + (pointer.y - cy) * PARALLAX;
      // On an odd quarter turn the local axes are swapped.
      const odd = Math.abs(quarter) % 2 === 1;
      const w = rect.width / 2 + PADDING;
      const h = rect.height / 2 + PADDING;
      goalW = odd ? h : w;
      goalH = odd ? w : h;
      goalR = Math.min(targetRadius + PADDING, CORNER_SIZE);
    }

    if (!pointer.inside && presence.x < 0.01) pointer.seen = false;
    if (!pointer.seen) {
      // First frame on the page: start on the pointer instead of flying in from the corner.
      centerX.x = goalX;
      centerY.x = goalY;
      halfW.x = goalW;
      halfH.x = goalH;
      pointer.seen = pointer.inside;
    }

    const follow = locked ? snapK : 2200;
    const followC = locked ? snapC : 2 * Math.sqrt(2200);
    spring(centerX, goalX, follow, followC, dt);
    spring(centerY, goalY, follow, followC, dt);
    spring(halfW, goalW, snapK, snapC, dt);
    spring(halfH, goalH, snapK, snapC, dt);
    spring(radius, goalR, snapK, 2 * snapW, dt);

    if (locked) {
      spring(turn, quarter * QUARTER, snapK, snapC, dt);
    } else {
      const speed = (Math.PI * 2) / SPIN_DURATION;
      spinSpeed += (speed - spinSpeed) * (1 - Math.exp(-dt * 3));
      turn.v = spinSpeed;
      turn.x += spinSpeed * dt;
    }

    const squeeze = 1 - press.x * 0.14;
    const cos = Math.cos(turn.x);
    const sin = Math.sin(turn.x);
    const w = Math.max(0, halfW.x) * squeeze;
    const h = Math.max(0, halfH.x) * squeeze;
    const local = [
      [-w, -h],
      [w, -h],
      [w, h],
      [-w, h],
    ];
    const r = Math.max(0, Math.min(radius.x, CORNER_SIZE));
    const degrees = (turn.x * 180) / Math.PI;
    let left = Infinity;
    let top = Infinity;
    corners.forEach((corner, i) => {
      const [lx, ly] = local[i];
      const x = centerX.x + lx * cos - ly * sin;
      const y = centerY.x + lx * sin + ly * cos;
      left = Math.min(left, x);
      top = Math.min(top, y);
      corner.style.transform = `translate3d(${x.toFixed(2)}px, ${y.toFixed(2)}px, 0) rotate(${(CORNER_ANGLES[i] + degrees).toFixed(2)}deg)`;
      corner.style.borderTopLeftRadius = `${r.toFixed(2)}px`;
    });

    const dotScale = 1 - press.x * 0.35;
    dot.style.transform = `translate3d(${pointer.x}px, ${pointer.y}px, 0) translate(-50%, -50%) scale(${dotScale.toFixed(3)})`;

    const text = target?.getAttribute('data-cursor-label') || '';
    if (text && text !== lastLabel) label.textContent = text;
    if (text) lastLabel = text;
    const shown = text ? Math.max(0, Math.min(1, lock.x)) : 0;
    label.style.transform = `translate3d(${left.toFixed(2)}px, ${(top - 8).toFixed(2)}px, 0) translateY(-100%) translateY(${((1 - shown) * 4).toFixed(2)}px)`;
    label.style.opacity = shown.toFixed(3);

    root.style.opacity = Math.max(0, Math.min(1, presence.x)).toFixed(3);

    const resting =
      !pointer.inside &&
      presence.x < 0.002 &&
      Math.abs(presence.v) < 0.002 &&
      Math.abs(lock.x) < 0.002 &&
      Math.abs(press.x) < 0.002;
    const spinning = pointer.inside && !locked && spinSpeed > 0.0001;
    const moving =
      Math.abs(centerX.v) + Math.abs(centerY.v) + Math.abs(halfW.v) + Math.abs(halfH.v) + Math.abs(turn.v) > 0.01 ||
      Math.abs(goalX - centerX.x) + Math.abs(goalY - centerY.x) > 0.05 ||
      Math.abs(lock.v) + Math.abs(press.v) + Math.abs(presence.v) > 0.001;
    if (!resting && (spinning || moving || locked)) raf = requestAnimationFrame(frame);
    else last = 0;
  };

  const wake = () => {
    if (!raf) raf = requestAnimationFrame(frame);
  };

  const onLeave = () => {
    pointer.inside = false;
    pointer.pressed = false;
    lockOn(null);
    setClasses();
    wake();
  };

  const onMove = (event: PointerEvent) => {
    // Hybrid devices: a finger on the screen hides the cursor (it reappears on the next mouse move).
    if (event.pointerType === 'touch') return onLeave();
    if (event.pointerType && event.pointerType !== 'mouse') return;
    pointer.x = event.clientX;
    pointer.y = event.clientY;
    pointer.inside = true;
    lockOn(findTarget(pointer.x, pointer.y, event.target));
    setClasses();
    wake();
  };

  const onDown = (event: PointerEvent) => {
    if (event.pointerType === 'touch') return onLeave();
    if (event.pointerType && event.pointerType !== 'mouse') return;
    pointer.pressed = true;
    setClasses();
    wake();
  };

  const onUp = () => {
    pointer.pressed = false;
    setClasses();
    wake();
  };

  // Scrolling moves content under a still pointer: re-pick the target.
  const onScroll = () => {
    if (!pointer.inside) return;
    lockOn(findTarget(pointer.x, pointer.y));
    wake();
  };

  window.addEventListener('pointermove', onMove, { passive: true });
  window.addEventListener('pointerdown', onDown, { passive: true });
  window.addEventListener('pointerup', onUp, { passive: true });
  window.addEventListener('pointercancel', onUp, { passive: true });
  window.addEventListener('scroll', onScroll, { passive: true, capture: true });
  html.addEventListener('pointerleave', onLeave);
  window.addEventListener('blur', onLeave);

  return () => {
    cancelAnimationFrame(raf);
    window.removeEventListener('pointermove', onMove);
    window.removeEventListener('pointerdown', onDown);
    window.removeEventListener('pointerup', onUp);
    window.removeEventListener('pointercancel', onUp);
    window.removeEventListener('scroll', onScroll, { capture: true });
    html.removeEventListener('pointerleave', onLeave);
    window.removeEventListener('blur', onLeave);
    html.classList.remove('cursor-visible', 'cursor-hover', 'cursor-down');
    root.remove();
  };
}

let destroy: (() => void) | undefined;

const sync = () => {
  const enabled = finePointer.matches && !reducedMotion.matches;
  if (enabled && !destroy) destroy = createCursor();
  else if (!enabled && destroy) {
    destroy();
    destroy = undefined;
  }
};

sync();
reducedMotion.addEventListener('change', sync);
finePointer.addEventListener('change', sync);
