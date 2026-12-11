/**
 * Scroll story, set up by src/scripts/motion.ts once GSAP, ScrollTrigger and the fonts are ready
 * (motion allowed only; under prefers-reduced-motion this module is never loaded).
 *
 * - Section seams: where a dark section meets a light one (data-tone on every <main> section), the
 *   incoming section is a sheet with 28px rounded top corners that rises over the outgoing one,
 *   scrubbed by the scroll from the moment its top enters the viewport until it reaches the top.
 *   Meanwhile the outgoing section scales to 0.97 and dims (an overlay fading to 50%). With a wheel
 *   (Lenis running) the outgoing section also holds still under the sheet: a translateY equal to the
 *   distance scrolled, so it reads as pinned without position: fixed or a pin spacer. Touch devices
 *   keep native scrolling: no hold, only the scale and dim, and the corners are filled in the
 *   outgoing colour (nothing slides under them). Every section gets a z-index in page order so a
 *   later section always paints over an earlier one. A seam never starts before the previous one
 *   has finished (a section shorter than the viewport is first covered, then held), and a section
 *   whose seam is complete is hidden (visibility), since the next one covers it entirely.
 * - Hero retract: the hero's seam progress also retracts the constellation's four discipline nodes
 *   into the hub (src/scripts/constellation.ts), complete by 60% of the seam.
 * - Header entrances (data-enter on the Section header, see Section.astro): "lines" (the H2 rises
 *   line by line from behind a mask, SplitText, reverted afterwards), "slide" (from the left) and
 *   "fade" (slow, with a slight scale). "rise" stays with the default scroll reveal.
 * - Odometer: the kicker digits (Kicker.astro) roll one full turn and land as the header enters.
 * - About facts (data-enter="rules"): the card fades in, the row dividers draw left to right, then
 *   the labels and values appear.
 * - Skills: the stepper connector draws down with the scroll and each node lights as the line reaches
 *   it (below 1200px); on the ring the quarter arcs draw in turn and light each node (1200px up).
 * - Impact: the metrics have no fade (their counters are the entrance, src/scripts/interactions.ts);
 *   the ledger rows slide in from the left, staggered.
 * - Projects deck (DECK_QUERY: 1024px and up, fine pointer): the featured cards are sticky (CSS,
 *   Projects.astro); as the second card slides up over the first, the first scales to 0.96 and dims
 *   to 55%, scrubbed. Each card "settles" when it reaches its pinned position: the first as it
 *   sticks, the second as it lands on the first. Settling sets data-settled on the card and
 *   dispatches "deck:settle", which starts its metric count-up (src/scripts/interactions.ts).
 *   <html data-deck-pinned> tells interactions.ts the deck is running.
 * - Projects row 2 (data-enter="diagonal"): the cards enter in diagonal order, row plus column,
 *   travelling up from the lower left.
 *
 * Same progressive-enhancement rule as the scroll reveal: only elements wholly below the fold are
 * hidden (with the shared .reveal-pending class), so nothing on screen disappears and nothing stays
 * hidden without JS. Only transform and opacity animate; layout never moves. Every element this
 * module animates is returned to motion.ts so the default reveal leaves it alone.
 *
 * Switching reduced motion on mid-visit reverts all of it (gsap.matchMedia): seams, glows and
 * arcs are removed and every hidden element shows in its final state.
 */
import type { gsap as GSAP } from 'gsap';
import type { ScrollTrigger as ScrollTriggerType } from 'gsap/ScrollTrigger';
import type { SplitText as SplitTextType } from 'gsap/SplitText';
import * as constellation from './constellation';

export interface StoryContext {
  gsap: typeof GSAP;
  ScrollTrigger: typeof ScrollTriggerType;
  SplitText: typeof SplitTextType;
  /** Lenis smooths the wheel: seams may hold the outgoing section in place. */
  smooth: boolean;
  /** cubic-bezier(0.22, 1, 0.36, 1), shared with the scroll reveal. */
  ease: (t: number) => number;
}

/** Scale and dim reached by the outgoing section when the incoming one covers the viewport. */
export const SEAM_SCALE = 0.97;
export const SEAM_DIM = 0.5;
/** An element enters once 15% of it is above the bottom of the viewport (as the scroll reveal). */
const ENTER = '15% bottom';
/** Where the pinned deck runs; must match the media query in Projects.astro. */
export const DECK_QUERY = '(min-width: 1024px) and (hover: hover) and (pointer: fine)';
export const DECK_SCALE = 0.96;
export const DECK_DIM = 0.55;
/** The hero's nodes are fully retracted at this share of its seam. */
const RETRACT_BY = 0.6;
/** Skills stepper and Journey-style tip: the line draws to this point of the viewport. */
const DRAW_TIP = 70;
/** Space (px) kept between a focused element and the section sheet rising over it. */
/** Distance (px) above its pin line at which the first deck card counts as settled. */
const DECK_SETTLE_SLACK = 8;
const FOCUS_CLEARANCE = 24;
/** How long (ms) a smooth scroll into view may take before the focus check stops waiting for it. */
const FOCUS_SETTLE_MS = 1500;

const PENDING = 'reveal-pending';
const ACTIVE = 'reveal-active';

type Cleanup = () => void;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
/** Layout top in document px (offsetTop chain: transforms, such as a held section's, never count). */
const docTop = (el: HTMLElement) => {
  let top = 0;
  for (let node: HTMLElement | null = el; node; node = node.offsetParent as HTMLElement | null) top += node.offsetTop;
  return top;
};
const below = (el: Element) => el.getBoundingClientRect().top > window.innerHeight;

export function initStory(ctx: StoryContext): Set<Element> {
  const claimed = new Set<Element>();
  const { gsap } = ctx;
  const mm = gsap.matchMedia();
  mm.add('(prefers-reduced-motion: no-preference)', () => {
    const cleanups: Cleanup[] = [
      initSeams(ctx),
      ...initHeaders(ctx, claimed),
      initFacts(ctx, claimed),
      initImpact(ctx, claimed),
      initDiagonal(ctx, claimed),
    ];
    const sub = gsap.matchMedia();
    sub.add('(max-width: 1199.98px)', () => initStepper(ctx, claimed));
    sub.add('(min-width: 1200px)', () => initRing(ctx));
    sub.add(DECK_QUERY, () => initDeck(ctx, claimed));
    return () => {
      sub.revert();
      cleanups.forEach((fn) => fn());
      // Anything still waiting for its entrance shows in its final state.
      document.querySelectorAll(`.${PENDING}, .${ACTIVE}`).forEach((el) => el.classList.remove(PENDING, ACTIVE));
    };
  });
  return claimed;
}

/* ---------- Helpers ---------- */

/** Hides `els` until their entrance (only call for elements wholly below the fold). */
function hold(els: Element[]) {
  els.forEach((el) => el.classList.add(PENDING));
}

/** Marks `els` as animating: visible, transitions off (so CSS never smooths GSAP's transforms). */
function start(els: Element[]) {
  els.forEach((el) => {
    el.classList.add(ACTIVE);
    el.classList.remove(PENDING);
  });
}

function finish(gsap: typeof GSAP, els: Element[]) {
  gsap.set(els, { clearProps: 'opacity,transform,visibility' });
  els.forEach((el) => el.classList.remove(ACTIVE));
}

/**
 * Keeps keyboard focus visible where one layer slides over another (a seam's incoming section, the
 * deck's second card). The browser sees a covered element as in view, so it does not scroll; two
 * frames after focus, and again where its own smooth scroll into view ends, the page scrolls
 * back until the element clears the covering layer. While the covered layer is held in place,
 * scrolling back only moves the covering one down, so the element is uncovered where it is.
 * `coverOf` names the layer that may cover a focused element, or null.
 */
function uncoverOnFocus(coverOf: (el: Element) => HTMLElement | null): Cleanup {
  const onFocusIn = (event: FocusEvent) => {
    const el = event.target as Element | null;
    const cover = el instanceof Element ? coverOf(el) : null;
    if (!el || !cover) return;
    const uncover = () => {
      if (document.activeElement !== el) return;
      const overlap = el.getBoundingClientRect().bottom - cover.getBoundingClientRect().top + FOCUS_CLEARANCE;
      if (overlap > 0) window.scrollTo({ top: Math.max(0, window.scrollY - overlap), behavior: 'instant' });
    };
    requestAnimationFrame(() => requestAnimationFrame(uncover));
    // A smooth scroll into view (scroll-behavior: smooth) lands later: check again where it ends.
    window.addEventListener('scrollend', uncover, { once: true });
    window.setTimeout(() => window.removeEventListener('scrollend', uncover), FOCUS_SETTLE_MS);
  };
  document.addEventListener('focusin', onFocusIn);
  return () => document.removeEventListener('focusin', onFocusIn);
}

/* ---------- Section seams ---------- */

function initSeams({ ScrollTrigger, smooth }: StoryContext): Cleanup {
  const sections = [...document.querySelectorAll<HTMLElement>('main > section[data-tone]')];
  const triggers: ScrollTriggerType[] = [];
  const added: HTMLElement[] = [];
  /** Each outgoing section and the section that rises over it. */
  const covers = new Map<HTMLElement, HTMLElement>();
  sections.forEach((section, i) => {
    section.classList.add('seam-layer');
    section.style.zIndex = String(i + 1);
  });
  document.documentElement.toggleAttribute('data-seams', true);

  /** The previous seam, when its incoming section is this seam's outgoing one. */
  let previous: { incoming: HTMLElement; trigger: ScrollTriggerType } | null = null;
  for (let i = 1; i < sections.length; i++) {
    const out = sections[i - 1];
    const incoming = sections[i];
    if (out.dataset.tone === incoming.dataset.tone) continue;
    const chained = previous?.incoming === out ? previous.trigger : null;
    incoming.classList.add('seam-in');
    out.classList.add('seam-out');
    if (!smooth && out.dataset.tone === 'dark') {
      const corners = document.createElement('div');
      corners.className = 'seam-corners';
      corners.setAttribute('aria-hidden', 'true');
      incoming.prepend(corners);
      added.push(corners);
    }
    const shade = document.createElement('div');
    shade.className = 'seam-shade';
    shade.setAttribute('aria-hidden', 'true');
    out.append(shade);
    added.push(shade);

    let distance = 0;
    const isHero = out.id === 'top';
    const apply = (p: number) => {
      if (isHero) constellation.hero?.retract(p / RETRACT_BY);
      out.dataset.seam = p.toFixed(3);
      out.style.visibility = p >= 1 ? 'hidden' : '';
      if (p <= 0) {
        out.style.transform = '';
        shade.style.opacity = '0';
        return;
      }
      const y = smooth ? p * distance : 0;
      out.style.transform = `translate3d(0, ${y.toFixed(2)}px, 0) scale(${(1 - (1 - SEAM_SCALE) * p).toFixed(4)})`;
      shade.style.opacity = (SEAM_DIM * p).toFixed(3);
    };
    const trigger = ScrollTrigger.create({
      trigger: incoming,
      // From the incoming top entering the viewport (never before the page top, never before the
      // previous seam has finished) to the incoming top reaching the top of the viewport.
      start: () => Math.max(0, docTop(incoming) - window.innerHeight, chained ? chained.end : 0),
      end: () => docTop(incoming),
      onUpdate: (self) => apply(self.progress),
      onRefresh: (self) => {
        distance = self.end - self.start;
        // Scale around the middle of what is on screen while it is held: the bottom viewport-height.
        const visible = Math.min(out.offsetHeight, window.innerHeight);
        out.style.transformOrigin = smooth ? `50% ${out.offsetHeight - visible / 2}px` : '50% 100%';
        apply(self.progress);
      },
    });
    triggers.push(trigger);
    previous = { incoming, trigger };
    covers.set(out, incoming);
  }

  // An in-page link (#top, the navbar) whose target sits in a held section: the browser would aim
  // at the transformed box and land short. The transform is lifted while the click's default action
  // computes the scroll target, and put back before the next paint; focus and the URL hash stay
  // native.
  const onAnchorClick = (event: MouseEvent) => {
    const link = (event.target as Element | null)?.closest?.('a[href^="#"]');
    const id = link?.getAttribute('href')?.slice(1);
    const held = id ? document.getElementById(decodeURIComponent(id))?.closest<HTMLElement>('.seam-out') : null;
    if (!held?.style.transform) return;
    const transform = held.style.transform;
    held.style.transform = '';
    requestAnimationFrame(() => {
      if (!held.style.transform) held.style.transform = transform;
    });
  };
  document.addEventListener('click', onAnchorClick, true);

  // Keyboard focus on something the next section has risen over stays visible.
  const stopUncover = uncoverOnFocus((el) => {
    const held = el.closest<HTMLElement>('.seam-out');
    return held ? (covers.get(held) ?? null) : null;
  });

  return () => {
    document.removeEventListener('click', onAnchorClick, true);
    stopUncover();
    triggers.forEach((st) => st.kill());
    constellation.hero?.retract(0);
    added.forEach((el) => el.remove());
    sections.forEach((section) => {
      section.classList.remove('seam-layer', 'seam-in', 'seam-out');
      section.style.zIndex = '';
      section.style.transform = '';
      section.style.transformOrigin = '';
      section.style.visibility = '';
      delete section.dataset.seam;
    });
    document.documentElement.removeAttribute('data-seams');
  };
}

/* ---------- Header entrances and odometer ---------- */

/** Arms the kicker's odometer (shows its column); the returned function rolls it once. */
function armOdometer(kicker: HTMLElement | null) {
  if (!kicker || !kicker.hasAttribute('data-odometer')) return () => {};
  kicker.classList.add('odo-armed');
  return () => {
    kicker.classList.add('odo-run');
    // The last digit turns longest (1250ms, Kicker.astro); then the plain text takes over.
    window.setTimeout(() => kicker.classList.remove('odo-armed', 'odo-run'), 1300);
  };
}

function initHeaders({ gsap, ScrollTrigger, SplitText, ease }: StoryContext, claimed: Set<Element>): Cleanup[] {
  const cleanups: Cleanup[] = [];
  const headers = [...document.querySelectorAll<HTMLElement>('main header[data-enter]')];
  // The Contact heading block is not a Section header but rolls its kicker the same way.
  const contactKicker = document.querySelector<HTMLElement>('#contact [data-odometer]');

  for (const header of headers) {
    const kind = header.dataset.enter ?? 'rise';
    const kicker = header.querySelector<HTMLElement>('[data-odometer]');
    if (kind !== 'rise') claimed.add(header);
    if (!below(header)) continue;
    const roll = armOdometer(kicker);
    const children = [...header.children];
    const h2 = header.querySelector('h2');

    if (kind === 'rise') {
      // The default reveal moves the header; the odometer rolls as it enters.
      const st = ScrollTrigger.create({ trigger: header, start: ENTER, once: true, onEnter: roll });
      cleanups.push(() => st.kill());
      continue;
    }

    const targets = kind === 'fade' ? [header] : children;
    hold(targets);
    const st = ScrollTrigger.create({
      trigger: header,
      start: ENTER,
      once: true,
      onEnter: () => {
        roll();
        if (kind === 'lines' && h2) {
          const split = SplitText.create(h2, { type: 'lines', mask: 'lines', aria: 'auto' });
          gsap.set(split.masks, { paddingBottom: '0.12em', marginBottom: '-0.12em' });
          gsap.set(split.lines, { yPercent: 115 });
          start(children);
          const rest = children.filter((el) => el !== h2);
          gsap
            .timeline({
              onComplete: () => {
                split.revert();
                finish(gsap, children);
              },
            })
            .fromTo(rest, { opacity: 0 }, { opacity: 1, duration: 0.5, ease: 'power1.out' }, 0)
            .to(split.lines, { yPercent: 0, duration: 0.95, ease: 'power4.out', stagger: 0.12 }, 0.05);
        } else if (kind === 'slide') {
          start(children);
          gsap.fromTo(
            children,
            { opacity: 0, x: -32 },
            { opacity: 1, x: 0, duration: 0.75, ease, stagger: 0.09, onComplete: () => finish(gsap, children) },
          );
        } else {
          start([header]);
          gsap.fromTo(
            header,
            { opacity: 0, scale: 0.985, transformOrigin: '0% 50%' },
            { opacity: 1, scale: 1, duration: 1.1, ease: 'power2.out', onComplete: () => finish(gsap, [header]) },
          );
        }
      },
    });
    cleanups.push(() => st.kill());
  }

  if (contactKicker && below(contactKicker)) {
    const roll = armOdometer(contactKicker);
    const st = ScrollTrigger.create({ trigger: contactKicker, start: ENTER, once: true, onEnter: roll });
    cleanups.push(() => st.kill());
  }

  cleanups.push(() => document.querySelectorAll('.odo-armed').forEach((el) => el.classList.remove('odo-armed', 'odo-run')));
  return cleanups;
}

/* ---------- About: fact rules ---------- */

function initFacts({ gsap, ScrollTrigger, ease }: StoryContext, claimed: Set<Element>): Cleanup {
  const card = document.querySelector<HTMLElement>('#about [data-enter="rules"]');
  if (!card) return () => {};
  claimed.add(card);
  if (!below(card)) return () => {};
  const rows = [...card.querySelectorAll<HTMLElement>('.fact-row')];
  const rules = rows.slice(0, -1).map((row) => row.querySelector<HTMLElement>('.fact-rule')!);
  const cells = rows.flatMap((row) => [...row.querySelectorAll<HTMLElement>('dt, dd')]);
  hold([card, ...cells]);

  const st = ScrollTrigger.create({
    trigger: card,
    start: ENTER,
    once: true,
    onEnter: () => {
      card.classList.add('facts-armed');
      gsap.set(rules, { scaleX: 0 });
      start([card]);
      gsap
        .timeline({
          onComplete: () => {
            card.classList.remove('facts-armed');
            gsap.set(rules, { clearProps: 'transform' });
            finish(gsap, [card, ...cells]);
          },
        })
        .fromTo(card, { opacity: 0 }, { opacity: 1, duration: 0.4, ease: 'power1.out' }, 0)
        .to(rules, { scaleX: 1, duration: 0.6, ease, stagger: 0.1 }, 0.15)
        .add(() => start(cells), 0.45)
        .fromTo(cells, { opacity: 0, x: 10 }, { opacity: 1, x: 0, duration: 0.5, ease, stagger: 0.05 }, 0.45);
    },
  });
  return () => {
    st.kill();
    card.classList.remove('facts-armed');
  };
}

/* ---------- Skills: stepper connector and ring arcs ---------- */

function initStepper({ gsap, ScrollTrigger }: StoryContext, claimed: Set<Element>): Cleanup {
  const loop = document.querySelector<HTMLElement>('[data-loop]');
  const steps = loop ? [...loop.querySelectorAll<HTMLElement>('[data-loop-step]')] : [];
  if (!loop || steps.length < 2) return () => {};
  const stepper = loop.querySelector('[data-loop-steps]');
  if (stepper) claimed.add(stepper);
  loop.toggleAttribute('data-story-drawn', true);
  const nodes = steps.map((step) => step.querySelector<HTMLElement>('.loop-step-node')!);
  const triggers: ScrollTriggerType[] = [];

  // Each node lights once the line's tip (DRAW_TIP% down the viewport) reaches its centre.
  for (const node of nodes) {
    triggers.push(
      ScrollTrigger.create({
        trigger: node,
        start: `center ${DRAW_TIP}%`,
        end: 'max',
        toggleClass: { targets: node, className: 'is-lit' },
      }),
    );
  }
  // Each connector runs from its node's centre to the next one's; it fills as the tip crosses it.
  for (const step of steps.slice(0, -1)) {
    const line = step.querySelector<HTMLElement>('.loop-step-line')!;
    const fill = line.querySelector<HTMLElement>('[data-loop-fill]')!;
    const tween = gsap.fromTo(
      fill,
      { scaleY: 0 },
      { scaleY: 1, ease: 'none', scrollTrigger: { trigger: line, start: `top ${DRAW_TIP}%`, end: `bottom ${DRAW_TIP}%`, scrub: true } },
    );
    triggers.push(tween.scrollTrigger!);
  }

  return () => {
    triggers.forEach((st) => st.kill());
    loop.removeAttribute('data-story-drawn');
    nodes.forEach((node) => node.classList.remove('is-lit'));
    gsap.set(loop.querySelectorAll('[data-loop-fill]'), { clearProps: 'transform' });
  };
}

function initRing({ ScrollTrigger }: StoryContext): Cleanup {
  const ring = document.querySelector<HTMLElement>('[data-loop-ring]');
  const quarters = ring ? [...ring.querySelectorAll<SVGPathElement>('[data-loop-quarter]')] : [];
  const tabs = ring ? [...ring.querySelectorAll<HTMLElement>('[data-loop-tab]')] : [];
  if (!ring || quarters.length !== 4 || tabs.length !== 4) return () => {};

  const apply = (p: number) => {
    const turns = p * 4;
    quarters.forEach((q, i) => (q.style.opacity = clamp01(turns - i).toFixed(3)));
    // The first node lights as the drawing starts; every other one as its arc arrives.
    tabs.forEach((tab, i) => tab.classList.toggle('is-lit', i === 0 ? p > 0 : turns >= i));
    ring.dataset.ringDrawn = p.toFixed(3);
  };
  const st = ScrollTrigger.create({
    trigger: ring,
    start: 'top 80%',
    end: 'bottom 55%',
    onUpdate: (self) => apply(self.progress),
    onRefresh: (self) => apply(self.progress),
  });
  return () => {
    st.kill();
    quarters.forEach((q) => (q.style.opacity = ''));
    tabs.forEach((tab) => tab.classList.remove('is-lit'));
    delete ring.dataset.ringDrawn;
  };
}

/* ---------- Impact: metrics and ledger rows ---------- */

function initImpact({ gsap, ScrollTrigger, ease }: StoryContext, claimed: Set<Element>): Cleanup {
  // The counters are the metrics' entrance (interactions.ts starts each at 70% of the viewport).
  document.querySelectorAll('#impact .metric').forEach((el) => claimed.add(el));
  const rows = [...document.querySelectorAll<HTMLElement>('#impact [data-ledger-row]')];
  rows.forEach((row) => claimed.add(row));
  const pending = rows.filter(below);
  if (pending.length === 0) return () => {};
  hold(pending);
  const triggers = ScrollTrigger.batch(pending, {
    start: ENTER,
    once: true,
    onEnter: (batch) => {
      start(batch);
      gsap.fromTo(
        batch,
        { opacity: 0, x: -28 },
        { opacity: 1, x: 0, duration: 0.7, ease, stagger: 0.08, onComplete: () => finish(gsap, batch) },
      );
    },
  });
  return () => triggers.forEach((st) => st.kill());
}

/* ---------- Projects: pinned deck ---------- */

function settle(card: HTMLElement) {
  if (card.hasAttribute('data-settled')) return;
  card.setAttribute('data-settled', '');
  card.dispatchEvent(new CustomEvent('deck:settle'));
}

function initDeck({ gsap, ScrollTrigger }: StoryContext, claimed: Set<Element>): Cleanup {
  const deck = document.querySelector<HTMLElement>('[data-deck]');
  const cards = deck ? [...deck.querySelectorAll<HTMLElement>(':scope > .deck-card')] : [];
  if (!deck || cards.length < 2) return () => {};
  const [first, second] = cards;
  // The deck owns its cards' transform, so their entrance is a fade (the generic reveal would
  // clear the deck's scale when it finishes).
  cards.forEach((card) => claimed.add(card));
  const pending = cards.filter(below);
  hold(pending);
  const entrances = pending.map((card) =>
    ScrollTrigger.create({
      trigger: card,
      start: ENTER,
      once: true,
      onEnter: () => {
        card.classList.add(ACTIVE);
        card.classList.remove(PENDING);
        gsap.fromTo(card, { opacity: 0 }, {
          opacity: 1,
          duration: 0.6,
          ease: 'power1.out',
          onComplete: () => {
            gsap.set(card, { clearProps: 'opacity' });
            card.classList.remove(ACTIVE);
          },
        });
      },
    }),
  );
  document.documentElement.toggleAttribute('data-deck-pinned', true);
  const shade = document.createElement('div');
  shade.className = 'deck-shade';
  shade.setAttribute('aria-hidden', 'true');
  first.append(shade);

  /** The cards' pinned top, in viewport px (the CSS sticky top). */
  const pinTop = () => Number.parseFloat(getComputedStyle(first).top) || 0;
  const apply = (p: number) => {
    deck.dataset.deckProgress = p.toFixed(3);
    first.classList.toggle('deck-scrubbed', p > 0);
    // At rest the card keeps no inline transform, so its hover tilt (CSS) still works.
    first.style.transform = p > 0 ? `scale(${(1 - (1 - DECK_SCALE) * p).toFixed(4)})` : '';
    shade.style.opacity = (DECK_DIM * p).toFixed(3);
  };
  first.style.transformOrigin = '50% 0%';

  // Positions are measured on the deck itself: a stuck card reports where it is stuck, not where it
  // sits in the flow. The first card starts at the deck's top, the second one row (+ gap) below.
  const secondAt = () => first.offsetHeight + (Number.parseFloat(getComputedStyle(deck).rowGap) || 0);
  const triggers = [
    // The first card settles as it sticks (within DECK_SETTLE_SLACK, so a scroll that stops on the
    // pin line, give or take subpixel rounding, still settles it).
    ScrollTrigger.create({ trigger: deck, start: () => `top ${pinTop() + DECK_SETTLE_SLACK}px`, onEnter: () => settle(first) }),
    // The second card covers it: from touching its bottom edge to landing on its pinned top.
    ScrollTrigger.create({
      trigger: deck,
      start: () => `top+=${secondAt()} ${pinTop() + first.offsetHeight}px`,
      end: () => `top+=${secondAt()} ${pinTop() + 1}px`,
      onUpdate: (self) => apply(self.progress),
      onRefresh: (self) => apply(self.progress),
      onLeave: () => settle(second),
    }),
  ];

  // Focus on the first card's links while the second covers them stays visible.
  const stopUncover = uncoverOnFocus((el) => (first.contains(el) ? second : null));

  return () => {
    stopUncover();
    triggers.forEach((st) => st.kill());
    entrances.forEach((st) => st.kill());
    gsap.set(cards, { clearProps: 'opacity' });
    cards.forEach((card) => card.classList.remove(PENDING, ACTIVE));
    shade.remove();
    first.classList.remove('deck-scrubbed');
    first.style.transform = '';
    first.style.transformOrigin = '';
    delete deck.dataset.deckProgress;
    document.documentElement.removeAttribute('data-deck-pinned');
    // Counters still waiting for a settle start now.
    cards.forEach(settle);
  };
}

/* ---------- Projects: row 2 in diagonal order ---------- */

function initDiagonal({ gsap, ScrollTrigger }: StoryContext, claimed: Set<Element>): Cleanup {
  const grid = document.querySelector<HTMLElement>('#projects [data-enter="diagonal"]');
  const cards = grid ? [...grid.querySelectorAll<HTMLElement>(':scope > [data-reveal]')] : [];
  cards.forEach((card) => claimed.add(card));
  const pending = cards.filter(below);
  if (pending.length === 0) return () => {};
  hold(pending);

  /** Row and column of each card in the current grid, from its layout position. */
  const cell = (card: HTMLElement) => {
    const tops = [...new Set(cards.map((c) => c.offsetTop))].sort((a, b) => a - b);
    const lefts = [...new Set(cards.map((c) => c.offsetLeft))].sort((a, b) => a - b);
    return { row: tops.indexOf(card.offsetTop), col: lefts.indexOf(card.offsetLeft) };
  };
  const triggers = ScrollTrigger.batch(pending, {
    start: ENTER,
    once: true,
    onEnter: (batch) => {
      const cells = (batch as HTMLElement[]).map(cell);
      const firstRow = Math.min(...cells.map((c) => c.row));
      start(batch);
      gsap.fromTo(
        batch,
        { opacity: 0, x: -24, y: 32 },
        {
          opacity: 1,
          x: 0,
          y: 0,
          duration: 0.7,
          ease: 'power3.out',
          // Diagonal order: a card waits for every card up and to its left.
          stagger: (i) => (cells[i].row - firstRow + cells[i].col) * 0.12,
          onComplete: () => finish(gsap, batch),
        },
      );
    },
  });
  return () => triggers.forEach((st) => st.kill());
}
