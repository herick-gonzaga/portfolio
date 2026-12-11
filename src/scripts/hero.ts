/**
 * Hero entrance and status-line typewriter, loaded from src/components/Hero.astro.
 *
 * Entrance (once per load, after the fonts are ready so the H1 splits on its final line breaks):
 * the H1 lines rise into view one after another from behind a clipping mask, then the status line
 * fades up, then the CTAs and chips. SplitText is reverted at the end, so the H1 is plain text
 * again (accessible name, selection and resize all behave as before). The intro paragraph (the
 * page's LCP text) is not part of it: it fades up on CSS alone (Hero.astro, .hero-intro), so it
 * never waits for JS. Below 600px the whole entrance is CSS and this script only types.
 *
 * First visit: the entrance waits for the intro (src/scripts/intro.ts) and starts with its enter
 * step, at 2300ms or when the visitor skips it, never earlier. See holdForIntro for the CSS side.
 *
 * Hiding before first paint: the inline script in Hero.astro adds body.hero-ready, and the hero
 * CSS keeps the animated blocks hidden behind a failsafe rise that starts at 1.6s. This script
 * adds .hero-js, which cancels the failsafe and holds the blocks for GSAP. When the script arrives
 * after the failsafe has already revealed them, the entrance is skipped, so nothing ever
 * disappears once shown. Without JS, under prefers-reduced-motion, or after a language switch
 * (Base.astro skips body.hero-ready), everything is static.
 *
 * Role scramble: once the headline has finished its entrance (GSAP on wider screens, CSS on phones),
 * the first role on the status line resolves out of a monospaced character scramble, settling left to
 * right into its own text within SCRAMBLE_MS. It runs once, after the headline and before the
 * typewriter's first hold, so the three never overlap. The sizers reserve the line's width, so the
 * scramble never reflows it. Skipped after a language switch and under reduced motion.
 *
 * Typewriter: after the entrance it deletes the first role (rendered statically by the server)
 * and types the next one, cycling through content.profile.roles. Screen readers get the full list
 * from a static sr-only span; the animated text is aria-hidden.
 */
import type { gsap as GSAP } from 'gsap';
import type { SplitText as SplitTextType } from 'gsap/SplitText';
import { fontsReady } from './fonts';
import { ENTER_AT, introActive, introEntered, introEnteredAt } from './intro-state';

/*
 * GSAP + SplitText are imported only when the entrance actually plays (motion allowed, copy still
 * hidden), and in parallel with the font wait, so reduced-motion visitors never download them and
 * the only motion code on the hero's path is GSAP core + SplitText (no ScrollTrigger, no Lenis).
 */
let gsap: typeof GSAP;
let SplitText: typeof SplitTextType;

const TYPE_MS = 65;
const DELETE_MS = 32;
const HOLD_MS = 1900;
const GAP_MS = 350;

/** The first role settles into its final text within this many ms. */
const SCRAMBLE_MS = 700;
/** Each character keeps flickering for this share of SCRAMBLE_MS before it settles, left to right. */
const SCRAMBLE_HOLD = 0.35;
const GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789#%&*+=<>/';

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
/** Phones run the entrance on CSS alone (Hero.astro); GSAP takes over from 600px up. */
const phone = window.matchMedia('(max-width: 599.98px)');
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Resolves once the tab is visible (immediately if it already is). */
const whenVisible = () =>
  document.hidden
    ? new Promise<void>((resolve) => {
        const onChange = () => {
          if (document.hidden) return;
          document.removeEventListener('visibilitychange', onChange);
          resolve();
        };
        document.addEventListener('visibilitychange', onChange);
      })
    : Promise.resolve();

/** Resolves when every CSS or GSAP animation on `elements` (the headline's entrance) has finished. */
const animationsDone = (elements: Element[]) =>
  Promise.all(
    elements
      .flatMap((el) => el.getAnimations({ subtree: true }))
      .filter((a) => a.effect?.getTiming().iterations !== Infinity)
      .map((a) => a.finished.catch(() => undefined)),
  );

/**
 * Scrambles the role in `output` into its own text: per frame, the settled prefix plus a random
 * glyph for every unsettled character (spaces stay spaces). Under reduced motion it stops on the
 * final text at once. Resolves with the final text shown.
 */
function scrambleRole(output: HTMLElement): Promise<void> {
  const chars = [...(output.textContent ?? '')];
  const settleAt = chars.map((_, i) => SCRAMBLE_HOLD + (1 - SCRAMBLE_HOLD) * (i / Math.max(1, chars.length - 1)));
  return new Promise((resolve) => {
    const start = performance.now();
    const frame = (now: number) => {
      const t = reducedMotion.matches ? 1 : Math.min(1, (now - start) / SCRAMBLE_MS);
      output.textContent = chars
        .map((ch, i) => (settleAt[i] <= t || !ch.trim() ? ch : GLYPHS[Math.floor(Math.random() * GLYPHS.length)]))
        .join('');
      if (t < 1) requestAnimationFrame(frame);
      else resolve();
    };
    requestAnimationFrame(frame);
  });
}

async function typewriter(root: HTMLElement) {
  const output = root.querySelector<HTMLElement>('[data-typewriter-text]');
  const roles = (root.dataset.roles ?? '').split('|').filter(Boolean);
  if (!output || roles.length < 2) return;

  if (!document.documentElement.hasAttribute('data-lang-switch')) {
    // After the headline: wait for its entrance (and the status line's) to finish, then scramble once.
    const hero = root.closest('.hero');
    await animationsDone(hero ? [...hero.querySelectorAll('.hero-title:not(.hero-intro), .hero-status')] : []);
    await whenVisible();
    root.dataset.scramble = 'running';
    await scrambleRole(output);
    root.dataset.scramble = 'done';
  }

  root.classList.add('is-typing');
  let index = 0;
  for (;;) {
    await wait(HOLD_MS);
    if (reducedMotion.matches) return;
    await whenVisible();
    const current = roles[index];
    for (let n = current.length; n >= 0; n--) {
      output.textContent = current.slice(0, n);
      await wait(DELETE_MS);
    }
    await wait(GAP_MS);
    index = (index + 1) % roles.length;
    const next = roles[index];
    for (let n = 1; n <= next.length; n++) {
      output.textContent = next.slice(0, n);
      await wait(TYPE_MS);
    }
  }
}

function entrance(hero: HTMLElement): Promise<void> {
  const title = hero.querySelector<HTMLElement>('h1.hero-title');
  const status = hero.querySelector<HTMLElement>('.hero-status');
  const ctas = hero.querySelectorAll<HTMLElement>('.hero-ctas');
  if (!title || !status) return Promise.resolve();

  const split = SplitText.create(title, { type: 'lines', mask: 'lines', aria: 'auto' });
  // Line height is tight (1.02): give each mask room below for descenders, without moving layout.
  gsap.set(split.masks, { paddingBottom: '0.14em', marginBottom: '-0.14em' });

  const animated = [title, status, ...ctas];
  return new Promise((resolve) => {
    gsap
      .timeline({
        defaults: { ease: 'power3.out' },
        onComplete: () => {
          split.revert();
          gsap.set(animated, { clearProps: 'opacity,transform' });
          // Keep .hero-js (re-adding the failsafe animation would replay it); just release the hold.
          hero.classList.add('hero-entered');
          resolve();
        },
      })
      .set(title, { opacity: 1 })
      .from(split.lines, { yPercent: 115, duration: 0.95, ease: 'power4.out', stagger: 0.11 })
      .fromTo(status, { opacity: 0, y: 12 }, { opacity: 1, y: 0, duration: 0.55 }, 0.5)
      // On a first visit the CTAs and chips only rise (Hero.astro, hero-rise-solid): their text keeps
      // full contrast through the entrance.
      .fromTo(
        ctas,
        { opacity: introActive ? 1 : 0, y: 16 },
        { opacity: 1, y: 0, duration: 0.6, stagger: 0.09 },
        0.65,
      );
  });
}

/**
 * First visit: the CSS entrance (phones) and the CSS failsafe wait for the intro, their delays in
 * Hero.astro shifted by ENTER_AT. A CSS delay counts from when the style first applied, a little after
 * navigation start, so pin each animation's start to the intro's clock (startTime 0 is navigation
 * start, like performance.now()), then move it earlier if the visitor skips the intro.
 */
function holdForIntro(hero: HTMLElement) {
  const pin = (startTime: number) =>
    hero
      .querySelectorAll('.hero-status, .hero-title:not(.hero-intro), .hero-ctas')
      .forEach((el) => el.getAnimations().forEach((a) => a instanceof CSSAnimation && (a.startTime = startTime)));
  pin(0);
  void introEntered.then(() => pin(introEnteredAt() - ENTER_AT));
}

async function init() {
  const hero = document.getElementById('top');
  if (!hero || reducedMotion.matches) return;
  const typing = hero.querySelector<HTMLElement>('[data-typewriter]');
  if (introActive) holdForIntro(hero);

  // Take over only while the CSS failsafe still hides the hero copy.
  const status = hero.querySelector<HTMLElement>('.hero-status');
  const hidden =
    !phone.matches && document.body.classList.contains('hero-ready') && status && getComputedStyle(status).opacity === '0';
  if (hidden) {
    hero.classList.add('hero-js');
    try {
      // On a first visit the entrance starts with the intro's enter step (2300ms, or a skip).
      const [gsapModule, splitModule] = await Promise.all([
        import('gsap'),
        import('gsap/SplitText'),
        fontsReady(),
        introEntered,
      ]);
      gsap = gsapModule.gsap;
      SplitText = splitModule.SplitText;
      gsap.registerPlugin(SplitText);
      await entrance(hero);
    } catch {
      // The chunk failed to load: release the hold so the copy is never left hidden.
      hero.classList.add('hero-entered');
    }
  }
  if (typing) void typewriter(typing);
}

void init();
