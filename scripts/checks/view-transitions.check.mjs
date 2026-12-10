/**
 * Cross-document view transitions and the language switch (src/styles/global.css, Base.astro,
 * LanguageSwitcher.astro), in every direction between /, /pt/ and /es/.
 *
 * - Names: the navbar, the logo and the desktop language switcher (persistent chrome), the hero
 *   H1 (page title), each featured project card (project-<slug>) and each section header carry
 *   their view-transition-name, and every name on the page is unique.
 * - The @view-transition rule sits inside a prefers-reduced-motion: no-preference block.
 * - Switching language (EN to PT, PT to ES, ES to EN) from mid-page runs a view transition, lands
 *   in the same section at the same relative position, already there on the new page's first
 *   frame (no flash of the top of the page), keeps a #hash, and skips the hero entrance. Opening
 *   the language menu never scrolls the page.
 * - Under reduced motion the switch runs no view transition and still keeps the position.
 */
import { sleep } from './lib/browser.mjs';

const SECTIONS = ['about', 'skills', 'projects', 'journey', 'impact'];
const SWITCHES = [
  { from: '/', to: 'pt', section: 'projects', at: 0.5 },
  { from: '/pt/', to: 'es', section: 'skills', at: 0.3, hash: '#skills' },
  { from: '/es/', to: 'en', section: 'impact', at: 0.7 },
];

/** Runs on every new document: what the first frames and pagereveal saw. */
const PROBE = `(() => {
  window.__vt = { frames: [], reveal: null };
  addEventListener('pagereveal', (e) => { window.__vt.reveal = { transition: Boolean(e.viewTransition) }; });
  const tick = () => {
    window.__vt.frames.push(scrollY);
    if (window.__vt.frames.length < 4) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})();`;

/**
 * Boxes of the persistent chrome. The navbar and the logo are identical on every locale, so their
 * morph has nothing to move. The language switcher sits after the nav links, whose labels differ in
 * width by language, so it lands a few px left or right: the morph glides it there.
 */
const readChrome = () =>
  ['[data-navbar]', '[data-brand-top]', '[data-lang-switcher]:has(#lang-desktop-menu) [data-lang-trigger]'].map((sel) => {
    const r = document.querySelector(sel).getBoundingClientRect();
    return [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)];
  });

/** The section under the navbar's bottom edge and how far into it that edge sits. */
const readPosition = () => {
  const navBottom = document.querySelector('[data-navbar]').getBoundingClientRect().bottom;
  const section = [...document.querySelectorAll('#main > section[id]')].filter((s) => s.getBoundingClientRect().top <= navBottom).at(-1);
  const box = section.getBoundingClientRect();
  return { path: location.pathname, hash: location.hash, id: section.id, progress: (navBottom - box.top) / box.height, y: scrollY };
};

const readNames = (sections) => {
  const name = (el) => (el ? getComputedStyle(el).viewTransitionName : null);
  const all = [...document.querySelectorAll('*')].map((el) => getComputedStyle(el).viewTransitionName).filter((n) => n && n !== 'none');
  let ruleInGuard = false;
  for (const sheet of document.styleSheets) {
    for (const rule of sheet.cssRules) {
      if (rule instanceof CSSMediaRule && rule.conditionText.includes('prefers-reduced-motion: no-preference')) {
        ruleInGuard ||= [...rule.cssRules].some((r) => r.cssText.startsWith('@view-transition'));
      }
    }
  }
  return {
    nav: name(document.querySelector('[data-navbar]')),
    logo: name(document.querySelector('[data-brand-top]')),
    lang: name(document.querySelector('[data-lang-switcher]:has(#lang-desktop-menu)')),
    mobileLang: name(document.querySelector('[data-lang-switcher]:has(#lang-mobile-menu)')),
    title: name(document.querySelector('#top h1')),
    cards: [...document.querySelectorAll('#projects [data-project]')].filter((c) => c.matches('.card-dark')).map((c) => [c.dataset.project, name(c)]),
    sections: sections.map((id) => name(document.querySelector(`#${id} header`))),
    duplicates: all.filter((n, i) => all.indexOf(n) !== i),
    ruleInGuard,
  };
};

async function switchLanguage(page, to) {
  const before = page.loads;
  await page.click(await page.center(`#lang-desktop-menu [data-lang-option="${to}"]`, { scroll: false }));
  const start = Date.now();
  while (page.loads <= before) {
    if (Date.now() - start > 15000) throw new Error(`Timed out switching to ${to}`);
    await sleep(20);
  }
  await page.waitFor(() => document.readyState === 'complete');
  await sleep(600);
}

async function checkSwitch(t, browser, baseUrl, s, reduced) {
  const at = `${s.from} → ${s.to}${reduced ? ' (reduced motion)' : ''}`;
  const page = await browser.newPage({ width: 1440, height: 900 });
  await page.reducedMotion(reduced);
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: PROBE });
  await page.goto(baseUrl + s.from + (s.hash ?? ''));
  await page.eval((id, at) => {
    const el = document.getElementById(id);
    window.scrollTo({ top: el.offsetTop + el.offsetHeight * at, behavior: 'instant' });
  }, s.section, s.at);
  await sleep(700);
  const scrolled = await page.eval(() => scrollY);
  // Click where the controls are, without the harness's scrollIntoView: on the sticky navbar that
  // would scroll the page toward the bar's in-flow position.
  await page.click(await page.center('[data-lang-switcher]:has(#lang-desktop-menu) [data-lang-trigger]', { scroll: false }));
  await sleep(300);
  const before = await page.eval(readPosition);
  const chromeBefore = await page.eval(readChrome);
  await page.eval(() => document.activeElement?.blur());
  await switchLanguage(page, s.to);
  const chromeAfter = await page.eval(readChrome);
  t.eq(chromeAfter.slice(0, 2), chromeBefore.slice(0, 2), `${at}: navbar and logo keep their exact boxes`);
  t.ok(
    chromeAfter[2][1] === chromeBefore[2][1] && chromeAfter[2][2] === chromeBefore[2][2] && Math.abs(chromeAfter[2][0] - chromeBefore[2][0]) <= 4,
    `${at}: the language switcher keeps its size and row, within 4px horizontally`,
    JSON.stringify({ before: chromeBefore[2], after: chromeAfter[2] }),
  );
  const after = await page.eval(readPosition);
  const probe = await page.eval(() => ({ ...window.__vt, heroReady: document.body.classList.contains('hero-ready'), flag: document.documentElement.hasAttribute('data-lang-switch') }));

  const target = s.to === 'en' ? '/' : `/${s.to}/`;
  t.eq(after.path, target, `${at}: lands on ${target}`);
  t.eq(after.id, before.id, `${at}: stays in the same section`, JSON.stringify({ before, after }));
  t.near(after.progress, before.progress, 0.01, `${at}: keeps the relative position in the section`);
  t.note(`${at}: ${before.id} ${(before.progress * 100).toFixed(1)}% → ${after.id} ${(after.progress * 100).toFixed(1)}%`);
  // The first frame may still use fallback fonts (the final position is set again once they load),
  // but it is already at the kept place: never the top of the page, within a third of a viewport.
  t.ok(
    probe.frames.length > 0 && probe.frames.every((y) => y > 0 && Math.abs(y - after.y) <= 300),
    `${at}: the first frames already show the kept position (no flash of the top)`,
    JSON.stringify({ frames: probe.frames, y: after.y }),
  );
  t.eq(before.y, scrolled, `${at}: opening the language menu does not scroll the page`);
  t.eq(after.hash, s.hash ?? '', `${at}: keeps the #hash`);
  t.ok(probe.flag && !probe.heroReady, `${at}: the hero entrance is skipped`, JSON.stringify(probe));
  t.eq(probe.reveal?.transition ?? false, !reduced, `${at}: ${reduced ? 'no view transition' : 'runs a view transition'}`);
  t.eq(await page.eval(() => sessionStorage.getItem('lang-scroll')), null, `${at}: the saved position is consumed`);
  t.eq(page.errors, [], `${at}: no page errors`);
  await page.close();
}

export default {
  name: 'View transitions and language switch',
  async run({ browser, baseUrl, routes, t }) {
    const page = await browser.newPage({ width: 1440, height: 900 });
    for (const route of routes) {
      const at = route.path;
      await page.goto(baseUrl + route.path);
      const n = await page.eval(readNames, SECTIONS);
      t.eq([n.nav, n.logo, n.lang], ['site-nav', 'site-logo', 'site-lang'], `${at}: navbar, logo and language switcher persist`);
      t.eq(n.mobileLang, 'none', `${at}: the mobile sheet's switcher is not named`);
      t.eq(n.title, 'page-title', `${at}: the hero H1 is the page title`);
      const featured = route.content.projects.filter((p) => p.tier === 'featured').map((p) => p.slug);
      t.eq(n.cards, featured.map((slug) => [slug, `project-${slug}`]), `${at}: every featured card is named after its slug`);
      t.eq(n.sections, SECTIONS.map((id) => `section-${id}`), `${at}: section headers are named`);
      t.eq(n.duplicates, [], `${at}: view-transition names are unique`);
      t.ok(n.ruleInGuard, `${at}: @view-transition only applies without reduced motion`);
    }
    await page.close();

    for (const s of SWITCHES) await checkSwitch(t, browser, baseUrl, s, false);
    await checkSwitch(t, browser, baseUrl, SWITCHES[0], true);
  },
};
