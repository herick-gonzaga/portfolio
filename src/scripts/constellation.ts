/**
 * Constellation canvases: the hero one, loaded from src/components/Hero.astro, and a small one in
 * the Contact section that closes the loop with it. Both run on the same code (create() below) and
 * only one is ever animating: starting one pauses the other.
 *
 * Hero: a 2D canvas behind the "fig. 01" system diagram: ~80 drifting particles, linked by thin
 * cobalt lines when they are close, gravitate toward the diagram's five anchors (the four discipline
 * nodes and the central hub) and flow along its spokes and rails, so the network draws the
 * diagram's shape. The nodes and the hub stay the diagram's own SVG text (localized, selectable,
 * covered by its aria-label); their opaque boxes sit above the canvas. The SVG's static edges fade
 * out while the canvas runs (see .is-constellation in SystemDiagram.astro).
 *
 * - Pointer (fine pointers only): particles within 140px of the cursor drift toward it (the pull
 *   peaks halfway out and fades to nothing at the cursor, so they gather around it instead of
 *   collapsing onto it), the links near it brighten, and the canvas parallaxes a few px against the
 *   pointer. The canvas is pointer-events: none and aria-hidden, so clicks and text selection go to
 *   the page as before.
 * - Clicking the central hub (mouse or pen) sends one pulse outward: a bright wavefront travels
 *   from the hub across the network, lighting every link as it passes, and a spark runs down each
 *   spoke to its node. The hub is not focusable and nothing is announced: it is decoration only.
 * - Retract: as the hero scrolls out (src/scripts/story.ts drives retract(), scrubbed), the four
 *   discipline nodes slide into the hub and shrink away, their particle clouds following. Fully
 *   retracted, the hero is covered and the loop pauses.
 * - Particle budget follows the canvas width: 80, 54 below 520px, 36 below 400px (phones);
 *   data-particles reports it.
 *
 * Contact: a small version (36 particles, no pointer response) in the same diagram shape, behind
 * the Contact heading. It is created the first time the section scrolls into view and assembles
 * there: the particles start scattered across the canvas and spring into the shape. Every time it
 * comes back on screen it assembles again.
 *
 * Both: rendering is devicePixelRatio-aware (capped at 2); the requestAnimationFrame loop only runs
 * while the canvas is on screen (the hero: its section) and the tab is visible, and the wrapper's
 * data-constellation attribute reports "running" or "paused". Under prefers-reduced-motion, without
 * JS or without a 2D context, nothing is created and the page renders exactly as before; switching
 * to reduced motion later tears both down.
 */

const COUNT = 80;
const COUNT_SMALL = 54;
/** Phones: the link pass is O(n²), so a phone-sized canvas gets well under half the desktop work. */
const COUNT_PHONE = 36;
const COUNT_CONTACT = 36;
/** Below these canvas widths (CSS px) the smaller particle counts are used. */
const SMALL_WIDTH = 520;
const PHONE_WIDTH = 400;
/**
 * How far the hero canvas extends past the diagram (CSS px). Sideways it is capped by the room left
 * inside the hero (minus the parallax travel), so the canvas never overflows the page.
 */
const BLEED = 56;
const LINK_DIST = 74;
/** Pointer pull: radius, strength, and how much brighter the links right under the cursor get. */
const ATTRACT_RADIUS = 140;
const ATTRACT_FORCE = 0.42;
const LINK_GLOW = 1.8;
const SPRING = 0.0022;
const DAMPING = 0.9;
const MAX_SPEED = 2.6;
const PARALLAX_PX = 7;
const MAX_DPR = 2;
/** Hub pulse: how long the wavefront takes to cross the network, and its half width (CSS px). */
const PULSE_MS = 1100;
const PULSE_BAND = 30;
/** Retracted nodes shrink to this scale. */
const RETRACT_SCALE = 0.12;

const LINE_RGB = '91, 125, 255';
const CORE_RGB = '163, 182, 255';
const HALO_RGB = '43, 91, 255';
const SPARK_RGB = '220, 228, 255';

type Kind = 'anchor' | 'edge' | 'free';

interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  kind: Kind;
  /** Anchor or edge index. */
  ref: number;
  /** Anchor cloud: orbit angle, radius factor and angular speed. Edge: position along it. */
  a: number;
  r: number;
  w: number;
  /** Phase of the per-particle wobble. */
  phase: number;
  size: number;
}

interface Anchor {
  x: number;
  y: number;
  /** Half extents of the cloud around the anchor. */
  rx: number;
  ry: number;
}

interface Edge {
  ax: number;
  ay: number;
  bx: number;
  by: number;
  len: number;
}

/** Canvas box (CSS px, relative to the wrapper) and the diagram's anchors in canvas coordinates. */
interface Layout {
  left: number;
  top: number;
  width: number;
  height: number;
  /** Four nodes (top-left, top-right, bottom-left, bottom-right), then the hub. */
  anchors: Anchor[];
}

interface Config {
  name: 'hero' | 'contact';
  /** Holds the canvas (prepended). */
  wrapper: HTMLElement;
  /** Its section: the pointer area (hero). */
  section: HTMLElement;
  /** Runs only while this element is on screen (the section by default). */
  watch?: HTMLElement;
  layout: () => Layout | null;
  budget: (width: number) => number;
  /** Pointer pull, link glow, parallax and the hub pulse (hero, fine pointers). */
  pointer: boolean;
  /** Start scattered and assemble, and again each time the section comes back on screen. */
  assemble: boolean;
  /** Where the hub is on screen, for the click pulse. */
  hubTarget?: () => SVGGraphicsElement | null;
}

export interface Constellation {
  name: Config['name'];
  /** 0 = in place, 1 = the four nodes fully inside the hub (hero only). */
  retract(progress: number): void;
  pause(): void;
  sync(): void;
  destroy(): void;
}

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const finePointer = window.matchMedia('(hover: hover) and (pointer: fine)');

/** Every live instance; only one runs at a time. */
const instances = new Set<Constellation>();
let running: Constellation | null = null;

const ease = (t: number) => (t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

function edgesOf(anchors: Anchor[]): Edge[] {
  const edge = (a: Anchor, b: Anchor): Edge => ({ ax: a.x, ay: a.y, bx: b.x, by: b.y, len: Math.max(1, Math.hypot(b.x - a.x, b.y - a.y)) });
  const [tl, tr, bl, br, hub] = anchors;
  // Spokes hub → each node, then the top and bottom rails.
  return [edge(hub, tl), edge(hub, tr), edge(hub, bl), edge(hub, br), edge(tl, tr), edge(bl, br)];
}

function create(config: Config): Constellation | null {
  const { wrapper, section } = config;
  const canvas = document.createElement('canvas');
  canvas.className = 'constellation';
  canvas.setAttribute('aria-hidden', 'true');
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  wrapper.prepend(canvas);

  let width = 0;
  let height = 0;
  let dpr = 1;
  /** The diagram's anchors as laid out, and as currently drawn (retracted toward the hub). */
  let base: Anchor[] = [];
  let anchors: Anchor[] = [];
  let edges: Edge[] = [];
  let particles: Particle[] = [];
  let pointer: { x: number; y: number } | null = null;
  let client: { x: number; y: number } | null = null;
  const parallax = { x: 0, y: 0 };
  let onScreen = false;
  let retracted = 0;
  let frame = 0;
  let last = 0;
  let time = 0;
  /** Start of the current hub pulse (in `time`), or null. */
  let pulseAt: number | null = null;
  /** Distance from the hub to the farthest corner: the pulse's full travel. */
  let reach = 0;

  function spawn(kind: Kind, ref: number): Particle {
    return {
      x: Math.random() * width,
      y: Math.random() * height,
      vx: 0,
      vy: 0,
      kind,
      ref,
      a: kind === 'edge' ? Math.random() : Math.random() * Math.PI * 2,
      r: 0.35 + Math.random() * 0.75,
      w: (Math.random() < 0.5 ? -1 : 1) * (0.0012 + Math.random() * 0.0028),
      phase: Math.random() * Math.PI * 2,
      size: 0.9 + Math.random() * 1.1,
    };
  }

  /** ~40% orbit the five anchors, ~45% flow along the edges (weighted by length), the rest roam. */
  function populate() {
    const count = config.budget(width);
    const nAnchor = Math.round(count * 0.4);
    const nEdge = Math.round(count * 0.45);
    const list: Particle[] = [];
    for (let i = 0; i < nAnchor; i++) list.push(spawn('anchor', i % anchors.length));
    const total = edges.reduce((sum, e) => sum + e.len, 0);
    for (let i = 0; i < nEdge; i++) {
      let pick = ((i + 0.5) / nEdge) * total;
      let ref = 0;
      while (ref < edges.length - 1 && pick > edges[ref].len) pick -= edges[ref++].len;
      list.push(spawn('edge', ref));
    }
    while (list.length < count) list.push(spawn('free', 0));
    particles = list;
    wrapper.dataset.particles = String(list.length);
  }

  /** Scatters every particle across the canvas, at rest, so the network assembles from there. */
  function scatter() {
    for (const p of particles) {
      p.x = Math.random() * width;
      p.y = Math.random() * height;
      p.vx = 0;
      p.vy = 0;
    }
  }

  /** Moves the four node anchors toward the hub by the eased retract progress. */
  function placeAnchors() {
    const e = ease(retracted);
    const hub = base[4];
    anchors = base.map((an, i) =>
      i === 4
        ? an
        : { x: lerp(an.x, hub.x, e), y: lerp(an.y, hub.y, e), rx: an.rx * (1 - 0.7 * e), ry: an.ry * (1 - 0.7 * e) },
    );
    edges = edgesOf(anchors);
    const far = base.slice(0, 4).map((an) => Math.hypot(an.x - hub.x, an.y - hub.y) + Math.max(an.rx, an.ry));
    reach = Math.max(...far, 1);
  }

  function resize() {
    const layout = config.layout();
    if (!layout || layout.width < 1 || layout.height < 1) return;
    const nextDpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    const scaleX = width ? layout.width / width : 1;
    const scaleY = height ? layout.height / height : 1;
    width = layout.width;
    height = layout.height;
    dpr = nextDpr;
    canvas.style.left = `${layout.left}px`;
    canvas.style.top = `${layout.top}px`;
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx!.setTransform(dpr, 0, 0, dpr, 0, 0);
    base = layout.anchors;
    placeAnchors();
    if (particles.length !== config.budget(width)) {
      populate();
      if (config.assemble) scatter();
    } else
      for (const p of particles) {
        p.x *= scaleX;
        p.y *= scaleY;
      }
    if (!frame) draw();
  }

  function target(p: Particle) {
    const wobble = Math.sin(time * 0.0009 + p.phase);
    if (p.kind === 'anchor') {
      const an = anchors[p.ref];
      p.a += p.w;
      return { x: an.x + Math.cos(p.a) * an.rx * p.r, y: an.y + Math.sin(p.a) * an.ry * p.r };
    }
    if (p.kind === 'edge') {
      const e = edges[p.ref];
      // Data flows outward along each edge and wraps around.
      p.a = (p.a + 0.0009 + Math.abs(p.w) * 0.12) % 1;
      const nx = -(e.by - e.ay) / e.len;
      const ny = (e.bx - e.ax) / e.len;
      const off = wobble * 7 * p.r * (1 - retracted);
      return { x: e.ax + (e.bx - e.ax) * p.a + nx * off, y: e.ay + (e.by - e.ay) * p.a + ny * off };
    }
    // Free particles roam slow Lissajous paths across the whole canvas.
    return {
      x: width * (0.5 + 0.48 * Math.sin(time * 0.00011 * (1 + p.r) + p.phase)),
      y: height * (0.5 + 0.48 * Math.cos(time * 0.00009 * (1 + p.r) + p.phase * 1.7)),
    };
  }

  function step(dt: number) {
    const k = SPRING * dt;
    for (const p of particles) {
      const t = target(p);
      let ax = (t.x - p.x) * k;
      let ay = (t.y - p.y) * k;
      if (pointer) {
        const dx = pointer.x - p.x;
        const dy = pointer.y - p.y;
        const d = Math.hypot(dx, dy);
        if (d < ATTRACT_RADIUS && d > 0.01) {
          // Strongest halfway out, nothing at the cursor itself: particles gather around it.
          const u = d / ATTRACT_RADIUS;
          const f = 4 * u * (1 - u) * ATTRACT_FORCE * dt;
          ax += (dx / d) * f;
          ay += (dy / d) * f;
        }
      }
      p.vx = (p.vx + ax) * DAMPING ** dt;
      p.vy = (p.vy + ay) * DAMPING ** dt;
      const speed = Math.hypot(p.vx, p.vy);
      if (speed > MAX_SPEED) {
        p.vx *= MAX_SPEED / speed;
        p.vy *= MAX_SPEED / speed;
      }
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
  }

  function draw() {
    const c = ctx!;
    c.clearRect(0, 0, width, height);
    const hub = anchors[4];

    // Soft glow behind the hub.
    if (hub) {
      const glow = c.createRadialGradient(hub.x, hub.y, 0, hub.x, hub.y, hub.rx * 2.6);
      glow.addColorStop(0, `rgba(${HALO_RGB}, 0.16)`);
      glow.addColorStop(1, `rgba(${HALO_RGB}, 0)`);
      c.fillStyle = glow;
      c.fillRect(0, 0, width, height);
    }

    // The hub pulse's wavefront radius, while one is travelling.
    const wave = pulseAt === null ? -1 : ((time - pulseAt) / PULSE_MS) * (reach + PULSE_BAND);
    if (wave > reach + PULSE_BAND) pulseAt = null;

    for (let i = 0; i < particles.length; i++) {
      const a = particles[i];
      for (let j = i + 1; j < particles.length; j++) {
        const b = particles[j];
        const dx = a.x - b.x;
        if (dx > LINK_DIST || dx < -LINK_DIST) continue;
        const dy = a.y - b.y;
        if (dy > LINK_DIST || dy < -LINK_DIST) continue;
        const d = Math.hypot(dx, dy);
        if (d >= LINK_DIST) continue;
        let alpha = (1 - d / LINK_DIST) * 0.55;
        let boost = 0;
        if (pointer) {
          const near = Math.hypot((a.x + b.x) / 2 - pointer.x, (a.y + b.y) / 2 - pointer.y);
          if (near < ATTRACT_RADIUS) boost += LINK_GLOW * (1 - near / ATTRACT_RADIUS);
        }
        if (wave >= 0 && hub) {
          const off = Math.abs(Math.hypot((a.x + b.x) / 2 - hub.x, (a.y + b.y) / 2 - hub.y) - wave);
          if (off < PULSE_BAND) boost += 2.4 * (1 - off / PULSE_BAND);
        }
        alpha = Math.min(1, alpha * (1 + boost));
        c.lineWidth = boost > 0.6 ? 1.2 : 0.8;
        c.strokeStyle = `rgba(${LINE_RGB}, ${alpha.toFixed(3)})`;
        c.beginPath();
        c.moveTo(a.x, a.y);
        c.lineTo(b.x, b.y);
        c.stroke();
      }
    }

    c.globalCompositeOperation = 'lighter';
    for (const p of particles) {
      c.fillStyle = `rgba(${HALO_RGB}, 0.22)`;
      c.beginPath();
      c.arc(p.x, p.y, p.size * 3.2, 0, Math.PI * 2);
      c.fill();
      c.fillStyle = `rgba(${CORE_RGB}, 0.9)`;
      c.beginPath();
      c.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      c.fill();
    }

    // The pulse's sparks, one down each spoke from the hub to its node.
    if (wave >= 0 && hub) {
      for (const e of edges.slice(0, 4)) {
        const t = Math.min(1, wave / e.len);
        if (t >= 1) continue;
        const x = e.ax + (e.bx - e.ax) * t;
        const y = e.ay + (e.by - e.ay) * t;
        const spark = c.createRadialGradient(x, y, 0, x, y, 14);
        spark.addColorStop(0, `rgba(${SPARK_RGB}, 0.95)`);
        spark.addColorStop(1, `rgba(${HALO_RGB}, 0)`);
        c.fillStyle = spark;
        c.beginPath();
        c.arc(x, y, 14, 0, Math.PI * 2);
        c.fill();
      }
    }
    c.globalCompositeOperation = 'source-over';
  }

  function updateParallax(goal: { x: number; y: number }) {
    parallax.x += (goal.x - parallax.x) * 0.08;
    parallax.y += (goal.y - parallax.y) * 0.08;
    canvas.style.transform = `translate3d(${parallax.x.toFixed(2)}px, ${parallax.y.toFixed(2)}px, 0)`;
  }

  function tick(now: number) {
    frame = requestAnimationFrame(tick);
    // dt in 60fps frames, clamped so a long gap (tab switch, jank) never makes particles jump.
    const dt = last ? Math.min((now - last) / 16.667, 3) : 1;
    last = now;
    time += dt * 16.667;

    if (config.pointer) {
      const box = section.getBoundingClientRect();
      const goal = client
        ? {
            x: -((client.x - box.left) / box.width - 0.5) * 2 * PARALLAX_PX,
            y: -((client.y - box.top) / box.height - 0.5) * 2 * PARALLAX_PX,
          }
        : { x: 0, y: 0 };
      updateParallax(goal);
      if (client) {
        // Canvas coordinates; the section may be scaled by its seam (src/scripts/story.ts).
        const r = canvas.getBoundingClientRect();
        pointer = { x: ((client.x - r.left) * width) / r.width, y: ((client.y - r.top) * height) / r.height };
      } else pointer = null;
    }

    step(dt);
    draw();
  }

  function setRunning(run: boolean) {
    if (run && !frame) {
      // One canvas at a time: starting this one pauses the other.
      if (running && running !== api) running.pause();
      running = api;
      last = 0;
      frame = requestAnimationFrame(tick);
    } else if (!run && frame) {
      cancelAnimationFrame(frame);
      frame = 0;
      if (running === api) running = null;
    }
    wrapper.dataset.constellation = frame ? 'running' : 'paused';
  }

  const sync = () => setRunning(onScreen && !document.hidden && retracted < 1);

  const onPointerMove = (e: PointerEvent) => {
    if (e.pointerType === 'touch') return;
    client = { x: e.clientX, y: e.clientY };
  };
  const onPointerLeave = () => {
    client = null;
  };
  /** Mouse or pen click on the hub's disc sends the pulse. */
  const onClick = (e: MouseEvent) => {
    const hubEl = config.hubTarget?.();
    if (!hubEl || !frame || (e as PointerEvent).pointerType === 'touch') return;
    const r = hubEl.getBoundingClientRect();
    if (Math.hypot(e.clientX - (r.left + r.width / 2), e.clientY - (r.top + r.height / 2)) > r.width / 2) return;
    pulseAt = time;
    wrapper.dataset.pulses = String(Number(wrapper.dataset.pulses ?? 0) + 1);
  };

  const io = new IntersectionObserver(([entry]) => {
    const was = onScreen;
    onScreen = entry.isIntersecting;
    // Back on screen: assemble again from scattered.
    if (config.assemble && onScreen && !was) scatter();
    sync();
  });
  const ro = new ResizeObserver(() => resize());
  let dprQuery: MediaQueryList | null = null;
  const onDprChange = () => {
    resize();
    watchDpr();
  };
  function watchDpr() {
    dprQuery?.removeEventListener('change', onDprChange);
    dprQuery = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    dprQuery.addEventListener('change', onDprChange, { once: true });
  }

  const pointerOn = config.pointer && finePointer.matches;

  const api: Constellation = {
    name: config.name,
    retract(progress) {
      const next = Math.min(1, Math.max(0, progress));
      if (next === retracted) return;
      retracted = next;
      if (base.length) placeAnchors();
      wrapper.dataset.retract = retracted.toFixed(3);
      sync();
      if (!frame) draw();
    },
    pause() {
      if (!frame) return;
      cancelAnimationFrame(frame);
      frame = 0;
      if (running === api) running = null;
      wrapper.dataset.constellation = 'paused';
    },
    sync,
    destroy() {
      api.pause();
      instances.delete(api);
      io.disconnect();
      ro.disconnect();
      window.removeEventListener('resize', resize);
      dprQuery?.removeEventListener('change', onDprChange);
      if (pointerOn) {
        section.removeEventListener('pointermove', onPointerMove);
        section.removeEventListener('pointerleave', onPointerLeave);
        section.removeEventListener('click', onClick);
      }
      document.removeEventListener('visibilitychange', sync);
      canvas.remove();
      wrapper.classList.remove('is-constellation');
      delete wrapper.dataset.constellation;
      delete wrapper.dataset.particles;
      delete wrapper.dataset.retract;
      delete wrapper.dataset.pulses;
    },
  };
  instances.add(api);

  wrapper.classList.add('is-constellation');
  wrapper.dataset.constellation = 'paused';
  resize();
  ro.observe(wrapper);
  window.addEventListener('resize', resize, { passive: true });
  io.observe(config.watch ?? section);
  watchDpr();
  if (pointerOn) {
    section.addEventListener('pointermove', onPointerMove, { passive: true });
    section.addEventListener('pointerleave', onPointerLeave, { passive: true });
    section.addEventListener('click', onClick);
  }
  document.addEventListener('visibilitychange', sync);
  // Fade the canvas in on the next frame so the CSS transition runs.
  requestAnimationFrame(() => canvas.classList.add('is-visible'));
  return api;
}

/* ---------- Hero ---------- */

/** Layout offset of `el` inside `ancestor` (offsetLeft/Top chain: transforms never count). */
function offsetWithin(el: HTMLElement, ancestor: HTMLElement) {
  let x = 0;
  let y = 0;
  for (let node: HTMLElement | null = el; node && node !== ancestor; node = node.offsetParent as HTMLElement | null) {
    x += node.offsetLeft;
    y += node.offsetTop;
  }
  return { x, y };
}

function heroLayout(wrapper: HTMLElement, svg: SVGSVGElement, hero: HTMLElement): Layout | null {
  // Untransformed geometry only (getBBox, client and offset sizes), so the seam's scale and the
  // nodes' own retract transforms never distort it.
  const view = svg.viewBox.baseVal;
  const scale = svg.clientWidth / (view?.width || 460);
  const rects = [...svg.querySelectorAll<SVGRectElement>('.sd-node rect')].map((r) => r.getBBox());
  const hub = svg.querySelector<SVGCircleElement>('.sd-hub circle:nth-of-type(2)')?.getBBox();
  if (rects.length < 4 || !hub || !scale) return null;

  const at = offsetWithin(wrapper, hero);
  const room = Math.min(at.x, hero.clientWidth - (at.x + wrapper.clientWidth)) - PARALLAX_PX - 1;
  const bleedX = Math.max(0, Math.min(BLEED, Math.floor(room)));
  const nodes = rects.map((b) => ({
    x: (b.x + b.width / 2) * scale + bleedX,
    y: (b.y + b.height / 2) * scale + BLEED,
    rx: (b.width * scale) / 2 + 14,
    ry: (b.height * scale) / 2 + 14,
  }));
  const center = {
    x: (hub.x + hub.width / 2) * scale + bleedX,
    y: (hub.y + hub.height / 2) * scale + BLEED,
    rx: hub.width * scale * 0.75,
    ry: hub.height * scale * 0.75,
  };
  return {
    left: -bleedX,
    top: -BLEED,
    width: svg.clientWidth + bleedX * 2,
    height: svg.clientHeight + BLEED * 2,
    anchors: [...nodes, center],
  };
}

/** Slides the SVG nodes into the hub and shrinks them away (0 = in place, 1 = gone). */
function retractNodes(svg: SVGSVGElement, progress: number) {
  const hub = svg.querySelector<SVGCircleElement>('.sd-hub circle:nth-of-type(2)')?.getBBox();
  if (!hub) return;
  const e = ease(progress);
  const hx = hub.x + hub.width / 2;
  const hy = hub.y + hub.height / 2;
  for (const node of svg.querySelectorAll<SVGGElement>('.sd-node')) {
    const parts = [...node.children] as SVGElement[];
    if (e <= 0) {
      node.style.transform = '';
      parts.forEach((part) => (part.style.opacity = ''));
      continue;
    }
    const b = node.querySelector('rect')!.getBBox();
    const dx = (hx - (b.x + b.width / 2)) * e;
    const dy = (hy - (b.y + b.height / 2)) * e;
    node.style.transform = `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px) scale(${(1 - (1 - RETRACT_SCALE) * e).toFixed(4)})`;
    parts.forEach((part) => (part.style.opacity = (1 - e).toFixed(3)));
  }
}

/** The hero instance, for src/scripts/story.ts (null under reduced motion or without a canvas). */
export let hero: Constellation | null = null;

function initHero() {
  const section = document.getElementById('top');
  const wrapper = section?.querySelector<HTMLElement>('[data-hero-diagram]');
  const svg = wrapper?.querySelector<SVGSVGElement>('svg.system-diagram');
  if (!section || !wrapper || !svg) return;

  const make = () => {
    const instance = create({
      name: 'hero',
      wrapper,
      section,
      layout: () => heroLayout(wrapper, svg, section),
      budget: (width) => (width < PHONE_WIDTH ? COUNT_PHONE : width < SMALL_WIDTH ? COUNT_SMALL : COUNT),
      pointer: true,
      assemble: false,
      hubTarget: () => svg.querySelector<SVGCircleElement>('.sd-hub circle:nth-of-type(2)'),
    });
    if (!instance) return null;
    // The SVG nodes retract with the particle clouds.
    const retract = instance.retract;
    instance.retract = (progress) => {
      const clamped = Math.min(1, Math.max(0, progress));
      retractNodes(svg, clamped);
      retract(clamped);
    };
    const destroy = instance.destroy;
    instance.destroy = () => {
      retractNodes(svg, 0);
      destroy();
    };
    return instance;
  };

  const apply = () => {
    if (reducedMotion.matches) {
      hero?.destroy();
      hero = null;
    } else if (!hero) hero = make();
  };
  apply();
  reducedMotion.addEventListener('change', apply);
}

/* ---------- Contact ---------- */

/** The heading area's canvas: the wrapper's box, with the diagram's shape spread across it. */
function contactLayout(wrapper: HTMLElement): Layout | null {
  const width = wrapper.clientWidth;
  const height = wrapper.clientHeight;
  if (width < 1 || height < 1) return null;
  const rx = Math.min(34, width * 0.07);
  const ry = Math.min(20, height * 0.08);
  const node = (fx: number, fy: number): Anchor => ({ x: width * fx, y: height * fy, rx, ry });
  return {
    left: 0,
    top: 0,
    width,
    height,
    anchors: [node(0.14, 0.22), node(0.86, 0.22), node(0.14, 0.8), node(0.86, 0.8), { x: width * 0.5, y: height * 0.51, rx: rx * 0.9, ry: rx * 0.9 }],
  };
}

function initContact() {
  const section = document.getElementById('contact');
  const wrapper = section?.querySelector<HTMLElement>('[data-contact-constellation]');
  if (!section || !wrapper) return;
  let instance: Constellation | null = null;
  let seen = false;

  // Created the first time the section scrolls into view, so it assembles in front of the visitor.
  const io = new IntersectionObserver(
    ([entry]) => {
      if (!entry.isIntersecting) return;
      seen = true;
      io.disconnect();
      apply();
    },
    { threshold: 0.15 },
  );
  const apply = () => {
    if (reducedMotion.matches) {
      instance?.destroy();
      instance = null;
    } else if (!instance && seen) {
      instance = create({
        name: 'contact',
        wrapper,
        section,
        // Its own box, not the section: the terminal further down keeps the section on screen.
        watch: wrapper,
        layout: () => contactLayout(wrapper),
        budget: () => COUNT_CONTACT,
        pointer: false,
        assemble: true,
      });
    }
  };
  io.observe(section);
  reducedMotion.addEventListener('change', apply);
}

initHero();
initContact();
