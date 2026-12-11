/**
 * Site-wide motion, loaded once from src/layouts/Base.astro:
 *
 * - Lenis smooth scrolling (wheel only; touch stays native), driven by GSAP's ticker and feeding
 *   ScrollTrigger on every scroll. Not loaded at all on touch-only devices.
 * - Scroll reveal: every [data-reveal] element fades in and rises 16px over 500ms
 *   (cubic-bezier(0.22, 1, 0.36, 1)) the first time 15% of it is in the viewport. `data-reveal-delay="120"` adds a delay in ms. [data-reveal] elements inside a
 *   [data-reveal-group] container that enter together are staggered.
 * - A 2px cobalt scroll-progress bar fixed at the top of the page.
 * - The scroll story (src/scripts/story.ts): seams between dark and light sections, varied section
 *   entrances, the kicker odometers. It runs before the reveal is set up and claims the elements it
 *   animates itself, so the default fade and rise skips them.
 *
 * Progressive enhancement: the markup is always in its final state. Only this script hides an
 * element (the .reveal-pending class), and only one that is still below the fold, so nothing
 * already on screen disappears and nothing stays hidden without JS. Opacity and transform never
 * move layout, so there is no layout shift.
 *
 * Reveals are set up only once the web fonts are in (src/scripts/fonts.ts, capped at 1s): which
 * elements sit below the fold, and where their triggers fall, depend on the final text layout.
 * Smooth scrolling starts right away. <html data-motion="ready"> marks the end of setup.
 *
 * On a first visit Lenis is created only when the intro releases the page (src/scripts/intro-state.ts).
 *
 * Under prefers-reduced-motion none of this runs, and GSAP and Lenis are never downloaded: native
 * scrolling, every element static, no bar. With motion allowed they are dynamic imports (code-split
 * chunks shared with the other motion scripts), so they never sit in the page's initial module
 * graph or hold back first paint and the hero.
 */
import type Lenis from 'lenis';
import type { gsap as GSAP } from 'gsap';
import type { ScrollTrigger as ScrollTriggerType } from 'gsap/ScrollTrigger';
import { fontsReady } from './fonts';
import { introEntered } from './intro-state';
import { setLenis } from './scroll';
import type { initStory as InitStory } from './story';

let gsap: typeof GSAP;
let ScrollTrigger: typeof ScrollTriggerType;

const REVEAL_OFFSET_Y = 16;
const REVEAL_DURATION = 0.5;
const REVEAL_STAGGER = 0.08;
/** An element reveals once 15% of its height is above the bottom of the viewport. */
const REVEAL_START = '15% bottom';

/**
 * cubic-bezier(0.22, 1, 0.36, 1) as a GSAP ease (GSAP core has no cubic-bezier parser): solve the
 * curve's x(s) = t for s with Newton's method, then return y(s).
 */
function cubicBezier(x1: number, y1: number, x2: number, y2: number) {
  const coord = (s: number, a: number, b: number) => 3 * a * s * (1 - s) ** 2 + 3 * b * s * s * (1 - s) + s ** 3;
  const slope = (s: number, a: number, b: number) => 3 * a * (1 - s) ** 2 + 6 * (b - a) * s * (1 - s) + 3 * (1 - b) * s * s;
  return (t: number) => {
    if (t <= 0 || t >= 1) return t;
    let s = t;
    for (let i = 0; i < 8; i++) {
      const d = slope(s, x1, x2);
      if (Math.abs(d) < 1e-6) break;
      s -= (coord(s, x1, x2) - t) / d;
    }
    return coord(Math.min(1, Math.max(0, s)), y1, y2);
  };
}
const REVEAL_EASE = cubicBezier(0.22, 1, 0.36, 1);

const PENDING = 'reveal-pending';
const ACTIVE = 'reveal-active';

function initSmoothScroll(LenisClass: typeof Lenis) {
  const lenis = new LenisClass({ autoRaf: false });
  setLenis(lenis);
  lenis.on('scroll', ScrollTrigger.update);
  gsap.ticker.add((time) => lenis.raf(time * 1000));
  gsap.ticker.lagSmoothing(0);

  // The personal panel and the mobile menu lock the page with html { overflow: hidden }; pause
  // Lenis meanwhile so the wheel never scrolls the page behind them.
  const root = document.documentElement;
  const sync = () => (root.style.overflow === 'hidden' ? lenis.stop() : lenis.start());
  new MutationObserver(sync).observe(root, { attributes: true, attributeFilter: ['style'] });
}

const delayOf = (el: Element) => {
  const ms = Number.parseFloat((el as HTMLElement).dataset.revealDelay ?? '');
  return Number.isFinite(ms) ? ms / 1000 : 0;
};

function reveal(batch: Element[]) {
  batch.forEach((el) => el.classList.add(ACTIVE));
  gsap.fromTo(
    batch,
    { opacity: 0, y: REVEAL_OFFSET_Y },
    {
      opacity: 1,
      y: 0,
      duration: REVEAL_DURATION,
      ease: REVEAL_EASE,
      stagger: (index, target) => index * REVEAL_STAGGER + delayOf(target),
      onStart: () => batch.forEach((el) => el.classList.remove(PENDING)),
      onComplete: () => {
        gsap.set(batch, { clearProps: 'opacity,transform' });
        batch.forEach((el) => el.classList.remove(ACTIVE));
      },
    },
  );
}

function initReveal(claimed: Set<Element>) {
  const elements = gsap.utils.toArray<HTMLElement>('[data-reveal]').filter((el) => !claimed.has(el));
  // Anything with any part on screen (or scrolled past after a reload, a #hash link or a
  // language switch) stays as rendered; only elements wholly below the fold wait.
  const line = window.innerHeight;
  const pending = elements.filter((el) => el.getBoundingClientRect().top > line);
  pending.forEach((el) => el.classList.add(PENDING));

  // One batch per group (elements entering together are staggered); lone elements get their own.
  const groups = new Map<Element, HTMLElement[]>();
  for (const el of pending) {
    const key = el.closest('[data-reveal-group]') ?? el;
    groups.set(key, [...(groups.get(key) ?? []), el]);
  }
  for (const members of groups.values()) {
    ScrollTrigger.batch(members, { start: REVEAL_START, once: true, onEnter: reveal });
  }
}

function initProgressBar() {
  const bar = document.createElement('div');
  bar.className = 'scroll-progress';
  bar.setAttribute('aria-hidden', 'true');
  document.body.append(bar);
  const setScale = gsap.quickSetter(bar, 'scaleX');
  ScrollTrigger.create({
    start: 0,
    end: 'max',
    onUpdate: (self) => setScale(self.progress),
    onRefresh: (self) => setScale(self.progress),
  });
}

/**
 * ScrollTrigger measures trigger positions once (and on resize). Sections that change the page
 * height later (a skills-loop accordion step or a ledger row opening, a late font swap) would leave every trigger below them, and the progress bar's end, stale: re-measure
 * whenever the document height settles on a new value.
 */
function refreshOnHeightChange() {
  let height = document.documentElement.scrollHeight;
  let timer = 0;
  new ResizeObserver(() => {
    const next = document.documentElement.scrollHeight;
    if (next === height) return;
    height = next;
    clearTimeout(timer);
    timer = window.setTimeout(() => ScrollTrigger.refresh(), 120);
  }).observe(document.body);
}

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
/**
 * Lenis only smooths the wheel (touch scrolling stays native), so touch-only devices skip it: no
 * download, and no GSAP ticker running every frame for nothing.
 */
const wheel = window.matchMedia('(any-hover: hover) and (any-pointer: fine)').matches;

if (!reducedMotion) {
  // The chunks download in parallel with the font wait (capped at 1s from page start). Smooth
  // scrolling starts as soon as they arrive; reveals wait for the fonts as well.
  const fonts = fontsReady();
  void Promise.all([
    wheel ? import('lenis') : null,
    import('gsap'),
    import('gsap/ScrollTrigger'),
    import('gsap/SplitText'),
    import('./story'),
  ]).then(
    ([lenisModule, gsapModule, scrollTriggerModule, splitTextModule, storyModule]) => {
      gsap = gsapModule.gsap;
      ScrollTrigger = scrollTriggerModule.ScrollTrigger;
      const SplitText = splitTextModule.SplitText;
      const initStory: typeof InitStory = storyModule.initStory;
      gsap.registerPlugin(ScrollTrigger, SplitText);
      // Smooth scrolling never starts during the first-visit intro: only once it releases the page.
      if (lenisModule) void introEntered.then(() => initSmoothScroll(lenisModule.default));
      return fonts.then(() => {
        const claimed = initStory({ gsap, ScrollTrigger, SplitText, smooth: wheel, ease: REVEAL_EASE });
        initReveal(claimed);
        initProgressBar();
        refreshOnHeightChange();
        document.documentElement.dataset.motion = 'ready';
      });
    },
    // Motion is progressive: without the chunks every [data-reveal] element stays in its final state.
    () => {},
  );
}
