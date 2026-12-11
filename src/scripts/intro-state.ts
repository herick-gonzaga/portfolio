/**
 * Shared timing for the first-visit intro (src/scripts/intro.ts), read by the scripts that must wait
 * for it: the hero entrance (src/scripts/hero.ts) and smooth scrolling (src/scripts/motion.ts).
 *
 * The inline script in src/layouts/Base.astro adds html.intro before first paint, on the first page
 * of a browser session only (sessionStorage "intro-seen"), and never under prefers-reduced-motion,
 * after a language switch or on noindex pages (the 404s). Every time below is on the
 * performance.now() clock, so 0 is the start of navigation, the same origin as
 * document.timeline.currentTime.
 *
 * The intro "enters" (step 4: the field clears and the page is revealed) at ENTER_AT, or at once when
 * the visitor clicks, taps, presses a key or tries to scroll (enterNow). At that moment html gets
 * .intro-enter, which releases the scroll lock (global.css), and introEntered resolves, which starts
 * the hero entrance and Lenis. The timer lives here rather than in intro.ts, so the page is still
 * released on time if the canvas module never loads.
 */

/** Glitch field until FIELD_END, then the name locks until NAME_END, then the hold. */
export const FIELD_END = 1000;
export const NAME_END = 1900;
/** Step 4 starts here: the hero entrance and the scroll release start with it, never earlier. */
export const ENTER_AT = 2300;
/** Step 4 lasts this long: the overlay is gone ENTER_MS after the intro enters. */
export const ENTER_MS = 500;

/** Marks the first page of the session, set as soon as the intro starts (see intro.ts). */
export const SEEN_KEY = 'intro-seen';

const root = document.documentElement;

/** True when this page load plays the intro (html.intro was set before first paint). */
export const introActive = root.classList.contains('intro');

let enteredAt = introActive ? Number.NaN : 0;
let resolveEntered: () => void = () => {};

/** Resolves when step 4 starts: at ENTER_AT, at a skip, or at once when there is no intro. */
export const introEntered: Promise<void> = introActive
  ? new Promise((resolve) => {
      resolveEntered = resolve;
    })
  : Promise.resolve();

/** The performance.now() time step 4 started, NaN before that (0 when there is no intro). */
export const introEnteredAt = () => enteredAt;

/** Starts step 4 now (a skip), or at ENTER_AT when called by the timer. Runs once. */
export function enterNow() {
  if (!Number.isNaN(enteredAt)) return;
  const now = performance.now();
  // A timer that fires a few ms late still counts as on time; a skip is always before ENTER_AT.
  enteredAt = now >= ENTER_AT && now - ENTER_AT < 50 ? ENTER_AT : now;
  root.classList.add('intro-enter');
  resolveEntered();
}

if (introActive) {
  window.setTimeout(enterNow, Math.max(0, ENTER_AT - performance.now()));
}
