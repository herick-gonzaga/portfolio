/**
 * First-visit intro (src/scripts/intro.ts, timing in src/scripts/intro-state.ts, the gate in
 * src/layouts/Base.astro), in every locale. Every page here is opened with `intro: true` (a real
 * first visit); the other check files open pages with the intro marked as seen.
 *
 * - First visit at 1440px: html.intro is set before the page's own scripts run, one aria-hidden
 *   canvas covers the viewport (device pixel ratio capped at 2, at most 4,000 cells), scrolling is
 *   locked and Lenis is not created until the enter step at 2300ms.
 * - At 2000ms the grid's centre row reads HERICK GONZAGA, and the only bright pixels on the canvas
 *   are the name's, in a band at the vertical centre. At 390px the name takes two rows.
 * - The hero entrance starts at 2300ms, not earlier, and the CTA row and chip list only rise (no
 *   fade, so their text keeps its contrast); the canvas is out of the DOM by 3000ms.
 * - A key press or a click skips straight to the enter step: the page is released at once and the
 *   overlay is gone 500ms later.
 * - No intro on a reload in the same session, after a language switch, under
 *   prefers-reduced-motion, without JavaScript or on a 404 page.
 * - The canvas holds no focus: Tab during the intro moves focus to the page.
 * - Clicking the navbar's "HG" logo (1440 and 390px) reloads the page at the top without the #hash
 *   and replays the intro, which ends on the visible hero.
 */
import { sleep } from './lib/browser.mjs';

const NAME = 'HERICK GONZAGA';
const ENTER_AT = 2300;
const END_AT = 2800;

/** Samples the intro on every frame until 3.6s after navigation start (performance.now()). */
const TRACE = `(() => {
  window.__intro = { frames: [], bright: null };
  const sample = () => {
    const root = document.documentElement;
    const canvas = document.querySelector('.intro-canvas');
    const h1 = document.querySelector('#top h1');
    const t = performance.now();
    window.__intro.frames.push({
      t,
      cls: root.className,
      canvas: !!canvas,
      text: canvas ? canvas.dataset.introText : null,
      overflow: document.body ? getComputedStyle(root).overflowY : null,
      lenis: root.classList.contains('lenis'),
      h1: h1 ? Number(getComputedStyle(h1).opacity) : 0,
      chips: (() => {
        const rows = [...document.querySelectorAll('#top .hero-ctas')];
        return rows.length ? Math.min(...rows.map((el) => Number(getComputedStyle(el).opacity))) : null;
      })(),
    });
    if (canvas && t >= 2000 && !window.__intro.bright) {
      const ctx = canvas.getContext('2d');
      const { data, width, height } = ctx.getImageData(0, 0, canvas.width, canvas.height);
      let top = Infinity, bottom = -1, left = Infinity, right = -1;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          const i = (y * width + x) * 4;
          if (data[i + 3] > 200 && data[i] > 200 && data[i + 1] > 200 && data[i + 2] > 200) {
            if (y < top) top = y;
            if (y > bottom) bottom = y;
            if (x < left) left = x;
            if (x > right) right = x;
          }
        }
      }
      window.__intro.bright = { t, top, bottom, left, right, width, height, text: canvas.dataset.introText };
    }
    if (t < 3600) requestAnimationFrame(sample);
  };
  requestAnimationFrame(sample);
})();`;

async function firstVisit(browser, url, { width = 1440, height = 900, dpr = 1 } = {}) {
  const page = await browser.newPage({ width, height, intro: true });
  await page.reducedMotion(false);
  if (dpr !== 1) {
    await page.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: dpr, mobile: false });
  }
  await page.send('Page.addScriptToEvaluateOnNewDocument', { source: TRACE });
  return page;
}

async function checkFirstVisit(t, browser, url, route) {
  const at = `${route.path} intro`;
  const page = await firstVisit(browser, url, { dpr: 3 });
  await page.goto(url);
  const setup = await page.eval(() => {
    const canvas = document.querySelector('.intro-canvas');
    return canvas && {
      count: document.querySelectorAll('canvas.intro-canvas').length,
      ariaHidden: canvas.getAttribute('aria-hidden'),
      styleAttr: canvas.hasAttribute('style'),
      focusable: canvas.tabIndex >= 0 || canvas.querySelector('*') !== null,
      cells: Number(canvas.dataset.cells),
      backing: [canvas.width, canvas.height],
      viewport: [innerWidth, innerHeight],
      box: (({ top, left, width, height }) => ({ top, left, width, height }))(canvas.getBoundingClientRect()),
      zIndex: getComputedStyle(canvas).zIndex,
      seen: sessionStorage.getItem('intro-seen'),
    };
  });
  t.ok(setup, `${at}: a first visit shows the intro canvas`);
  if (setup) {
    t.eq([setup.count, setup.ariaHidden, setup.styleAttr, setup.focusable], [1, 'true', false, false], `${at}: one aria-hidden canvas, no inline style, nothing focusable`);
    t.ok(setup.cells > 0 && setup.cells <= 4000, `${at}: the grid has at most 4,000 cells`, `${setup.cells} cells`);
    t.eq(setup.backing, setup.viewport.map((v) => v * 2), `${at}: device pixel ratio 3 is capped at 2`);
    t.eq([setup.box.top, setup.box.left, setup.box.width, setup.box.height], [0, 0, ...setup.viewport], `${at}: the canvas covers the viewport`);
    t.eq(setup.seen, '1', `${at}: the session is marked as seen`);
  }
  await page.waitFor(() => performance.now() > 3600, { timeout: 6000 });
  await sleep(100);
  const { frames, bright } = await page.eval(() => window.__intro);
  const first = frames[0];
  t.ok(first && first.cls.includes('intro'), `${at}: html.intro is set from the first frame`, first?.cls);

  const at2000 = frames.find((f) => f.t >= 2000);
  t.eq(at2000?.text, NAME, `${at}: the centre row reads ${NAME} at 2000ms`);
  if (bright) {
    const rowBand = (bright.bottom - bright.top) / bright.height;
    const middle = (bright.top + bright.bottom) / 2 / bright.height;
    const centre = (bright.left + bright.right) / 2 / bright.width;
    t.ok(
      bright.bottom > 0 && rowBand < 0.06 && Math.abs(middle - 0.5) < 0.04 && Math.abs(centre - 0.5) < 0.04,
      `${at}: at 2000ms the only bright pixels are the name, centred`,
      JSON.stringify(bright),
    );
  } else t.ok(false, `${at}: canvas pixels read at 2000ms`);

  const before = frames.filter((f) => f.t < ENTER_AT - 20);
  t.ok(before.length > 0 && before.every((f) => f.overflow === 'hidden'), `${at}: scrolling is locked until 2300ms`, JSON.stringify(before.map((f) => f.overflow).filter((o) => o !== 'hidden').slice(0, 3)));
  t.ok(before.every((f) => !f.lenis), `${at}: Lenis is not created before 2300ms`);
  const lenisAt = frames.find((f) => f.lenis)?.t;
  t.ok(lenisAt === undefined || lenisAt >= ENTER_AT, `${at}: Lenis starts with the release`, `${Math.round(lenisAt)}ms`);
  const released = frames.find((f) => f.t >= ENTER_AT + 50);
  t.eq(released?.overflow, 'visible', `${at}: scrolling is released at 2300ms`);

  const heroAt = frames.find((f) => f.h1 > 0)?.t;
  t.ok(heroAt >= ENTER_AT && heroAt < ENTER_AT + 250, `${at}: the hero entrance starts at 2300ms, not earlier`, `${Math.round(heroAt)}ms`);

  const faded = frames.filter((f) => f.chips !== null && f.chips < 1);
  t.eq(faded.length, 0, `${at}: the hero CTAs and chips never fade (full contrast through the entrance)`);

  const goneAt = frames.find((f) => f.t >= END_AT && !f.canvas)?.t;
  t.ok(goneAt !== undefined && goneAt < 3000, `${at}: the overlay is gone by 3000ms`, `${Math.round(goneAt)}ms`);
  const end = await page.eval(() => ({
    canvas: document.querySelectorAll('canvas.intro-canvas').length,
    cls: document.documentElement.className,
    after: getComputedStyle(document.documentElement, '::after').content,
  }));
  t.ok(end.canvas === 0 && end.cls.includes('intro-done') && end.after === 'none', `${at}: the canvas is removed and the backdrop is off`, JSON.stringify(end));

  // A reload in the same session: no intro.
  await page.reload();
  const again = await page.eval(() => ({ intro: document.documentElement.classList.contains('intro'), canvas: !!document.querySelector('.intro-canvas') }));
  t.eq(again, { intro: false, canvas: false }, `${at}: no intro on a second visit in the same session`);
  t.eq(page.errors, [], `${at}: no page errors`);
  await page.close();
}

async function checkPhone(t, browser, url, route) {
  const at = `${route.path} @390 intro`;
  const page = await firstVisit(browser, url, { width: 390, height: 844 });
  await page.goto(url);
  await page.waitFor(() => performance.now() > 3600, { timeout: 6000 });
  const { frames, bright } = await page.eval(() => window.__intro);
  t.eq(frames.find((f) => f.t >= 2000)?.text, NAME, `${at}: the name has locked at 2000ms`);
  t.ok(bright && bright.bottom > 0, `${at}: canvas pixels read at 2000ms`);
  if (bright) {
    // Two rows: the bright band is about two cells tall and narrower than the one-row name would be.
    const band = (bright.bottom - bright.top) / bright.height;
    const middle = (bright.top + bright.bottom) / 2 / bright.height;
    t.ok(band > 0.035 && band < 0.1 && Math.abs(middle - 0.5) < 0.05, `${at}: HERICK above GONZAGA, two centred rows`, JSON.stringify(bright));
  }
  t.ok(frames.every((f) => f.chips === null || f.chips === 1), `${at}: the hero CTAs and chips never fade`);
  const cells = await page.eval(() => document.documentElement.className);
  t.ok(cells.includes('intro-done'), `${at}: the intro ends`, cells);
  await page.close();
}

async function checkSkip(t, browser, url, route, how) {
  const at = `${route.path} intro skip (${how})`;
  const page = await firstVisit(browser, url);
  await page.goto(url);
  const pressedAt = await page.eval(() => performance.now());
  if (how === 'key') await page.press('Escape');
  else await page.click({ x: 720, y: 450 });
  const entered = await page.waitFor(() => document.documentElement.classList.contains('intro-enter') && performance.now(), { timeout: 1000 });
  t.ok(entered && entered < ENTER_AT && entered - pressedAt < 150, `${at}: jumps straight to the enter step`, JSON.stringify({ pressedAt, entered }));
  const gone = await page.waitFor(() => !document.querySelector('.intro-canvas') && performance.now(), { timeout: 2000 });
  t.ok(gone && gone - pressedAt < 500 + 150, `${at}: the overlay is gone 500ms later`, JSON.stringify({ pressedAt, gone }));
  const heroAt = await page.waitFor(() => Number(getComputedStyle(document.querySelector('#top h1')).opacity) > 0 && performance.now(), { timeout: 3000 });
  t.ok(heroAt && heroAt < ENTER_AT, `${at}: the hero entrance starts with the skip`, `${Math.round(heroAt)}ms`);
  const overflow = await page.eval(() => getComputedStyle(document.documentElement).overflowY);
  t.eq(overflow, 'visible', `${at}: scrolling is released`);
  t.eq(page.errors, [], `${at}: no page errors`);
  await page.close();
}

async function checkFocus(t, browser, url) {
  const at = `${url} intro focus`;
  const page = await firstVisit(browser, url);
  await page.goto(url);
  await page.press('Tab');
  const focus = await page.eval(() => ({
    tag: document.activeElement?.tagName,
    inPage: !!document.activeElement?.closest('body > *:not(.intro-canvas)'),
  }));
  t.ok(focus.inPage && focus.tag !== 'CANVAS', `${at}: Tab moves focus to the page, not into the intro`, JSON.stringify(focus));
  await page.close();
}

async function checkLanguageSwitch(t, browser, baseUrl) {
  const at = '/ → /pt/ intro';
  const page = await browser.newPage({ width: 1440, height: 900, intro: true });
  await page.reducedMotion(false);
  await page.goto(baseUrl + '/');
  await page.waitFor(() => document.documentElement.classList.contains('intro-done'), { timeout: 4000 });
  await page.click(await page.center('[data-lang-switcher]:has(#lang-desktop-menu) [data-lang-trigger]', { scroll: false }));
  await sleep(300);
  const before = page.loads;
  await page.click(await page.center('#lang-desktop-menu [data-lang-option="pt"]', { scroll: false }));
  const start = Date.now();
  while (page.loads <= before && Date.now() - start < 15000) await sleep(20);
  await page.waitFor(() => document.readyState === 'complete');
  const after = await page.eval(() => ({ path: location.pathname, intro: document.documentElement.classList.contains('intro'), canvas: !!document.querySelector('.intro-canvas') }));
  t.eq(after, { path: '/pt/', intro: false, canvas: false }, `${at}: no intro after a language switch`);
  await page.close();

  // A switch is gated on its own too, even in a session that never saw the intro.
  const fresh = await browser.newPage({ width: 1440, height: 900, intro: true });
  await fresh.reducedMotion(false);
  await fresh.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `try { if (location.pathname === '/es/' && !sessionStorage.getItem('done')) { sessionStorage.setItem('done', '1'); sessionStorage.setItem('lang-scroll', JSON.stringify({ path: '/es/', id: 'top', progress: 0 })); } } catch (e) {}`,
  });
  await fresh.goto(baseUrl + '/es/');
  const gated = await fresh.eval(() => ({ intro: document.documentElement.classList.contains('intro'), canvas: !!document.querySelector('.intro-canvas') }));
  t.eq(gated, { intro: false, canvas: false }, `/es/ intro: no intro on a language-switch landing`);
  await fresh.close();
}

async function checkNoIntro(t, browser, baseUrl) {
  const read = (page) => page.eval(() => ({ intro: document.documentElement.classList.contains('intro'), canvas: !!document.querySelector('.intro-canvas') }));

  const reduced = await browser.newPage({ width: 1440, height: 900, intro: true });
  await reduced.reducedMotion(true);
  await reduced.goto(baseUrl + '/');
  t.eq(await read(reduced), { intro: false, canvas: false }, '/ intro: none under prefers-reduced-motion');
  t.eq(await reduced.eval(() => sessionStorage.getItem('intro-seen')), null, '/ intro: reduced motion does not use up the first visit');
  await reduced.close();

  const noJs = await browser.newPage({ width: 1440, height: 900, intro: true });
  await noJs.reducedMotion(false);
  await noJs.send('Emulation.setScriptExecutionDisabled', { value: true });
  await noJs.send('Page.navigate', { url: baseUrl + '/' });
  const start = Date.now();
  while (noJs.loads < 1 && Date.now() - start < 15000) await sleep(20);
  await noJs.send('Emulation.setScriptExecutionDisabled', { value: false });
  const html = await noJs.send('Runtime.evaluate', {
    expression: `JSON.stringify({ cls: document.documentElement.className, after: getComputedStyle(document.documentElement, '::after').content, canvas: !!document.querySelector('.intro-canvas') })`,
    returnByValue: true,
  });
  const noJsState = JSON.parse(html.result.value);
  t.ok(!noJsState.cls.includes('intro') && noJsState.after === 'none' && !noJsState.canvas, '/ intro: never appears without JavaScript', JSON.stringify(noJsState));
  await noJs.close();

  const notFound = await browser.newPage({ width: 1440, height: 900, intro: true });
  await notFound.reducedMotion(false);
  await notFound.goto(baseUrl + '/no-such-page/');
  t.eq(await read(notFound), { intro: false, canvas: false }, '/no-such-page/ intro: none on a 404 page');
  await notFound.close();
}

async function checkBrandReload(t, browser, url, route, width) {
  const at = `${route.path} @${width} brand`;
  const page = await browser.newPage({ width, height: width < 900 ? 844 : 900, intro: true });
  await page.reducedMotion(false);
  await page.goto(url + '#projects');
  await page.waitFor(() => document.documentElement.classList.contains('intro-done'), { timeout: 4000 });
  await page.eval(() => window.scrollTo(0, 2000));
  await sleep(300);
  t.eq(await page.eval(() => sessionStorage.getItem('intro-seen')), '1', `${at}: the intro is marked as seen before the click`);
  const before = page.loads;
  await page.click(await page.center('[data-navbar] [data-brand-top]', { scroll: false }));
  const start = Date.now();
  while (page.loads <= before && Date.now() - start < 15000) await sleep(20);
  await page.waitFor(() => document.readyState === 'complete');
  const after = await page.eval(() => ({
    path: location.pathname,
    hash: location.hash,
    y: Math.round(window.scrollY),
    intro: document.documentElement.classList.contains('intro'),
  }));
  t.ok(page.loads > before, `${at}: clicking the "HG" logo reloads the page`);
  t.eq(after, { path: route.path, hash: '', y: 0, intro: true }, `${at}: the reload lands at the top, drops the #hash and replays the intro`);
  const done = await page.waitFor(() => document.documentElement.classList.contains('intro-done'), { timeout: 4000 });
  await page.settle();
  const settled = await page.eval(() => ({
    y: Math.round(window.scrollY),
    heroTop: Math.round(document.getElementById('top').getBoundingClientRect().top),
    h1: Number(getComputedStyle(document.querySelector('#top h1')).opacity),
  }));
  t.ok(done && settled.y === 0 && settled.heroTop <= 0 && settled.h1 === 1, `${at}: the intro ends on the visible hero, not a blank page`, JSON.stringify(settled));
  t.eq(page.errors, [], `${at}: no page errors`);
  await page.close();
}

export default {
  name: 'First-visit intro',
  async run({ browser, baseUrl, routes, t }) {
    for (const route of routes) {
      const url = baseUrl + route.path;
      await checkFirstVisit(t, browser, url, route);
      await checkPhone(t, browser, url, route);
      await checkBrandReload(t, browser, url, route, 1440);
      await checkBrandReload(t, browser, url, route, 390);
    }
    const home = routes[0];
    await checkSkip(t, browser, baseUrl + home.path, home, 'key');
    await checkSkip(t, browser, baseUrl + home.path, home, 'click');
    await checkFocus(t, browser, baseUrl + '/');
    await checkLanguageSwitch(t, browser, baseUrl);
    await checkNoIntro(t, browser, baseUrl);
  },
};
