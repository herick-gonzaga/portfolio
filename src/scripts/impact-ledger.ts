/**
 * Achievements "exhibit ledger" (src/components/Achievements.astro).
 *
 * - Disclosure: each row head is a <button> that gets aria-expanded/aria-controls here; one row is
 *   open at a time (activating the open row closes it). The collapsed state itself is CSS, keyed on
 *   the row's [data-open] and on body.hero-ready (set by an inline script before first paint), so
 *   rows 2-4 are already collapsed in the first frame and nothing shifts when this script runs.
 *   Without JS every description stays visible. The height animation is CSS (grid-template-rows).
 * - Fail-safes (every description stays reachable): the disclosure is wired, and [data-ledger-ready]
 *   set, only when the rows were actually collapsed (body.hero-ready) and before FAILSAFE_MS. If
 *   this script never runs, a CSS animation in Achievements.astro reveals every description at
 *   FAILSAFE_MS; if it runs later than that, or without hero-ready, the ledger stays static with
 *   every description open and no toggle ([data-ledger-static]), so nothing collapses after the
 *   reader has seen it. GSAP is loaded lazily, so a failed GSAP chunk only loses the rail.
 * - Index scramble: hovering a row (mouse/pen) scrambles its mono "EXH-0N" code, settling left to
 *   right. The code is aria-hidden, so assistive tech never hears the glyphs.
 * - Rail: a cobalt line on the ledger's left draws down as the page scrolls, scrubbed by
 *   ScrollTrigger like the Journey timeline. Armed only with motion allowed; otherwise (and without
 *   JS, in print, or after switching reduced motion on) the line is fully drawn.
 *
 * Under prefers-reduced-motion: no scramble, no rail scrub, and toggles are instant (global CSS).
 */
import type { ScrollTrigger as ScrollTriggerType } from 'gsap/ScrollTrigger';

/** Set once the rail is armed; GSAP is imported only then (motion allowed). */
let ScrollTrigger: typeof ScrollTriggerType | undefined;
import { fontsReady } from './fonts';

/** Keep in sync with the impact-ledger-failsafe animation delay in Achievements.astro. */
const FAILSAFE_MS = 4000;
const SCRAMBLE_MS = 420;
const SCRAMBLE_GLYPHS = 'ABCDEFGHJKLMNPQRSTUVWXYZ0123456789#/';
/** The rail's tip, as % of the viewport height from the top. */
const TIP = 72;

const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');

function scramble(el: HTMLElement) {
  if (el.dataset.scrambling !== undefined) return;
  const final = el.textContent ?? '';
  const chars = [...final];
  const last = Math.max(1, chars.length - 1);
  const start = performance.now();
  el.dataset.scrambling = '';
  const step = (now: number) => {
    const t = (now - start) / SCRAMBLE_MS;
    if (t >= 1 || reduced.matches) {
      el.textContent = final;
      delete el.dataset.scrambling;
      return;
    }
    el.textContent = chars
      .map((ch, i) =>
        ch === '-' || t >= 0.25 + 0.75 * (i / last) ? ch : SCRAMBLE_GLYPHS[Math.floor(Math.random() * SCRAMBLE_GLYPHS.length)],
      )
      .join('');
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

function init(root: HTMLElement) {
  if (!document.body.classList.contains('hero-ready') || performance.now() >= FAILSAFE_MS) {
    root.dataset.ledgerStatic = '';
    return;
  }
  root.dataset.ledgerReady = '';
  const rows = [...root.querySelectorAll<HTMLElement>('[data-ledger-row]')];
  const triggers = rows.map((row) => row.querySelector<HTMLButtonElement>('[data-ledger-trigger]')!);
  const bodies = rows.map((row) => row.querySelector<HTMLElement>('[data-ledger-body]')!);

  const setOpen = (index: number) => {
    rows.forEach((row, i) => {
      row.toggleAttribute('data-open', i === index);
      triggers[i].setAttribute('aria-expanded', String(i === index));
    });
  };

  triggers.forEach((trigger, i) => {
    trigger.setAttribute('aria-controls', bodies[i].id);
    trigger.setAttribute('aria-expanded', String(rows[i].hasAttribute('data-open')));
    trigger.addEventListener('click', () => setOpen(rows[i].hasAttribute('data-open') ? -1 : i));
  });

  // Rows below (and their ScrollTriggers) move when a row opens or closes: re-measure once settled.
  let refresh = 0;
  root.addEventListener('transitionend', (event) => {
    if (event.propertyName !== 'grid-template-rows' || !ScrollTrigger || ScrollTrigger.getAll().length === 0) return;
    cancelAnimationFrame(refresh);
    refresh = requestAnimationFrame(() => ScrollTrigger?.refresh());
  });

  rows.forEach((row) => {
    const index = row.querySelector<HTMLElement>('[data-ledger-index]');
    if (!index) return;
    row.addEventListener('pointerenter', (event) => {
      if (event.pointerType !== 'touch' && !reduced.matches) scramble(index);
    });
  });

  if (!reduced.matches) {
    // The rail's span depends on the final text layout: arm once the web fonts are in. GSAP is
    // downloaded only with motion allowed, in parallel with the font wait, and lazily, so the
    // disclosure above never depends on the GSAP chunks loading.
    void Promise.all([import('gsap'), import('gsap/ScrollTrigger'), fontsReady()]).then(
      ([{ gsap }, st]) => {
        ScrollTrigger = st.ScrollTrigger;
        gsap.registerPlugin(ScrollTrigger);
        root.dataset.ledgerArmed = '';
        gsap.fromTo(
          root,
          { '--ledger-progress': 0 },
          {
            '--ledger-progress': 1,
            ease: 'none',
            scrollTrigger: { trigger: root, start: `top ${TIP}%`, end: `bottom ${TIP}%`, scrub: true },
          },
        );
      },
      // The rail is decorative: without the GSAP chunks it simply stays fully drawn.
      () => {},
    );
  }
}

document.querySelectorAll<HTMLElement>('[data-ledger]').forEach(init);
