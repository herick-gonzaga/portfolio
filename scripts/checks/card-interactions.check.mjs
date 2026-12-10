/**
 * Card and CTA interactions (src/scripts/interactions.ts, Card.astro, global.css), in every locale.
 *
 * - Spotlight: every project card and every achievements ledger row is tagged; on a project card's
 *   hover the glow and the border light fade in, centred on the cursor (--spot-x/--spot-y), cobalt
 *   on light cards and cobalt-soft on the dark featured card, and fade out on leave. The spec hover
 *   shadow is kept. (The ledger row's own tint is covered by impact.check.mjs.)
 * - Tilt: project cards only; they lean toward the cursor (at most 3deg per axis, under a light sheen), return to
 *   `transform: none` after the cursor leaves, and never tilt on touch or under reduced motion.
 * - Count-up: the featured metrics start at 0 below the fold, count up once in the locale's number
 *   format (mono font, prefixes such as "R$" kept) and end on the exact locale text; screen readers always get the
 *   final value; values on screen at load, and every value under reduced motion, are static. With
 *   the featured deck pinned (1024px and up), each card's metrics count once that card settles, so
 *   the checks hover and read each featured card at its resting stop in the deck.
 * - Magnetic CTAs: "View projects", the navbar "Get in touch" and "Email me" drift toward a cursor
 *   within 80px (at most 8px per axis), not beyond, and spring back; never on touch or under
 *   reduced motion.
 * - Inline link underline: a 1px line that draws left-to-right on hover (no text-decoration).
 * - Switching to reduced motion mid-visit releases a pulled CTA and shows the final metric values;
 *   printing before the metrics were reached prints the final values, not 0.
 */
import { sleep } from './lib/browser.mjs';
import { TOKENS } from './lib/context.mjs';

const SPOTLIGHT = ['#projects article', '#impact [data-achievements] > li'];
const TILT = '#projects article';
const MAGNETIC = ['#top [href="#projects"]', 'header [href="#contact"]', '#contact a[href^="mailto:"]'];
/** Featured metrics in DOM order: Klick, then Meus Investimentos. */
const FEATURED = {
  en: ['R$ 500', '3', '2', '6', '4', 'R$ 0'],
  pt: ['R$ 500', '3', '2', '6', '4', 'R$ 0'],
  es: ['R$ 500', '3', '2', '6', '4', 'R$ 0'],
};
/** What each featured metric shows while it waits below the fold: 0 with its prefix and suffix. */
const FEATURED_START = ['R$ 0', '0', '0', '0', '0', 'R$ 0'];

/** Setup runs on idle after load; wait for it (and for the count-up's first observer report). */
async function ready(page) {
  await page.waitFor(() => document.documentElement.dataset.interactions === 'ready', { timeout: 3000 });
  await sleep(150);
}

const settled = (sel) => {
  const el = document.querySelector(sel);
  return el && !el.closest('.reveal-pending, .reveal-active') && getComputedStyle(el).opacity === '1';
};

/**
 * Scroll position at which featured card `n` (1 or 2) of the pinned deck rests: the first one just
 * stuck (nothing over it yet), the second one landed on top of it (src/scripts/story.ts).
 */
const deckStop = (n) => {
  const deck = document.querySelector('[data-deck]');
  const first = deck.querySelector('.deck-card');
  let top = 0;
  for (let el = deck; el; el = el.offsetParent) top += el.offsetTop;
  const pinTop = parseFloat(getComputedStyle(first).top);
  const secondAt = first.offsetHeight + (parseFloat(getComputedStyle(deck).rowGap) || 0);
  return Math.round(n === 1 ? top - pinTop : top + secondAt - pinTop + 2);
};

/** Scrolls to featured card `n`'s resting stop when the deck is pinned; false otherwise. */
async function toDeckCard(page, n) {
  if (!(await page.eval(() => document.documentElement.hasAttribute('data-deck-pinned')))) return false;
  const y = await page.eval(deckStop, n);
  await page.eval((top) => window.scrollTo({ top, behavior: 'instant' }), y);
  await sleep(350);
  return true;
}

/**
 * Scrolls `sel` to the centre (a featured card of the pinned deck: to its resting stop), waits for
 * its reveal to finish and returns its box.
 */
async function bring(page, sel) {
  const card = await page.eval((s) => {
    const el = document.querySelector(s).closest('.deck-card');
    return el ? [...el.parentElement.querySelectorAll(':scope > .deck-card')].indexOf(el) + 1 : 0;
  }, sel);
  if (!card || !(await toDeckCard(page, card))) {
    await page.eval((s) => document.querySelector(s).scrollIntoView({ block: 'center' }), sel);
  }
  await page.waitFor(settled, { args: [sel], timeout: 3000 });
  await sleep(100);
  return page.eval((s) => {
    const r = document.querySelector(s).getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height };
  }, sel);
}

const readSpot = (sel) => {
  const el = document.querySelector(sel);
  const before = getComputedStyle(el, '::before');
  const after = getComputedStyle(el, '::after');
  return {
    x: parseFloat(el.style.getPropertyValue('--spot-x')),
    y: parseFloat(el.style.getPropertyValue('--spot-y')),
    glow: Number(before.opacity),
    ring: Number(after.opacity),
    ringImage: after.backgroundImage,
    shadow: getComputedStyle(el).boxShadow,
  };
};

async function checkSpotlight(t, page, at) {
  const tags = await page.eval(
    (sels, tilt) => ({
      missing: sels.filter((s) => {
        const els = [...document.querySelectorAll(s)];
        return els.length === 0 || els.some((el) => !el.hasAttribute('data-spotlight'));
      }),
      tilted: [...document.querySelectorAll('[data-tilt]')].every((el) => el.matches(tilt)),
      tiltCount: document.querySelectorAll(tilt).length === document.querySelectorAll('[data-tilt]').length,
    }),
    SPOTLIGHT,
    TILT,
  );
  t.eq(tags.missing, [], `${at}: project cards and ledger rows have the spotlight`);
  t.ok(tags.tilted && tags.tiltCount, `${at}: every project card, and only project cards, tilts`);

  const cases = [
    { sel: '#projects .grid article:not(.card-dark)', ring: TOKENS.cobalt, name: 'light project card' },
    { sel: '#projects article.card-dark', ring: TOKENS.cobaltSoft, name: 'dark featured card' },
  ];
  for (const c of cases) {
    const box = await bring(page, c.sel);
    const at1 = { x: box.left + box.width * 0.25, y: box.top + box.height * 0.3 };
    await page.moveMouse(at1.x, at1.y);
    await page.moveMouse(at1.x + 10, at1.y + 6);
    await page.waitFor(
      (sel) => {
        const el = document.querySelector(sel);
        return getComputedStyle(el, '::before').opacity === '1' && getComputedStyle(el, '::after').opacity === '1';
      },
      { args: [c.sel], timeout: 1500 },
    );
    await sleep(250);
    const s = await page.eval(readSpot, c.sel);
    t.ok(s.glow > 0.99 && s.ring > 0.99, `${at}: ${c.name}: glow and border light fade in on hover`, JSON.stringify(s));
    t.ok(
      Math.abs(s.x - (at1.x + 10 - box.left)) <= 2 && Math.abs(s.y - (at1.y + 6 - box.top)) <= 2,
      `${at}: ${c.name}: spotlight follows the cursor`,
      JSON.stringify({ spot: [s.x, s.y], cursor: [at1.x + 10 - box.left, at1.y + 6 - box.top] }),
    );
    const ringRgb = c.ring.replace('rgb(', '').replace(')', '');
    t.ok(s.ringImage.includes('radial-gradient') && s.ringImage.replace(/rgba?\(/g, '').includes(ringRgb), `${at}: ${c.name}: border light uses the accent`, s.ringImage);
    t.ok(s.shadow.includes(TOKENS.cardShadow), `${at}: ${c.name}: spec hover shadow is kept`, s.shadow);

    await page.moveMouse(5, 450);
    await sleep(400);
    const off = await page.eval(readSpot, c.sel);
    t.ok(off.glow === 0 && off.ring === 0, `${at}: ${c.name}: spotlight fades out on leave`, JSON.stringify(off));
  }
}

const readTilt = (sel) => {
  const el = document.querySelector(sel);
  return {
    tx: parseFloat(el.style.getPropertyValue('--tilt-x')),
    ty: parseFloat(el.style.getPropertyValue('--tilt-y')),
    transform: getComputedStyle(el).transform,
  };
};

async function checkTilt(t, page, at) {
  const cards = await page.eval((s) => document.querySelectorAll(s).length, TILT);
  for (let i = 1; i <= cards; i++) {
    // Cards are nested differently per row, so address them by index through a data hook.
    await page.eval((s, n) => document.querySelectorAll(s)[n - 1].setAttribute('data-check-tilt', String(n)), TILT, i);
    const hook = `[data-check-tilt="${i}"]`;
    const box = await bring(page, hook);
    // Top-right corner region: the right edge and the top edge dip away from the viewer.
    await page.moveMouse(box.left + box.width * 0.95, box.top + box.height * 0.05);
    await sleep(350);
    const near = await page.eval(readTilt, hook);
    t.ok(near.tx > 2 && near.tx <= 3 && near.ty > 2 && near.ty <= 3, `${at}: project card ${i} tilts toward the cursor, at most 3deg`, JSON.stringify(near));
    t.ok(near.transform.startsWith('matrix3d('), `${at}: project card ${i} is rotated in 3D while hovered`, near.transform);
    await page.moveMouse(box.left + box.width * 0.05, box.top + box.height * 0.95);
    await sleep(350);
    const opposite = await page.eval(readTilt, hook);
    t.ok(opposite.tx < -2 && opposite.tx >= -3 && opposite.ty < -2 && opposite.ty >= -3, `${at}: project card ${i} follows the cursor to the opposite corner`, JSON.stringify(opposite));
    await page.moveMouse(5, 450);
    const back = await page.waitFor((s) => getComputedStyle(document.querySelector(s)).transform === 'none', { args: [hook], timeout: 1500 });
    t.ok(back, `${at}: project card ${i} springs back flat on leave`);
  }
}

const readMetrics = () =>
  [...document.querySelectorAll('#projects dl dd')].map((dd) => {
    const shown = dd.querySelector('[data-countup]');
    return {
      sr: dd.querySelector('.sr-only')?.textContent.trim(),
      shown: shown?.textContent.trim(),
      hidden: shown?.getAttribute('aria-hidden'),
      font: getComputedStyle(shown).fontFamily,
    };
  });

async function checkCountUp(t, page, at, locale) {
  const expected = FEATURED[locale];
  const start = await page.eval(readMetrics);
  t.eq(start.map((m) => m.sr), expected, `${at}: screen readers get the final metric values`);
  t.ok(start.every((m) => m.hidden === 'true'), `${at}: the counting copy is aria-hidden`);
  t.eq(start.map((m) => m.shown), FEATURED_START, `${at}: metrics below the fold wait at 0 with their prefix and suffix`);
  t.ok(start.every((m) => m.font.includes('JetBrains Mono')), `${at}: metrics keep the mono font`);

  // With the deck pinned, the first card's stats start when it sticks; otherwise when in view.
  if (!(await toDeckCard(page, 1))) await page.eval(() => document.querySelector('#projects dl').scrollIntoView({ block: 'center' }));
  const frames = await page.eval(
    () =>
      new Promise((resolve) => {
        const seen = [];
        const t0 = performance.now();
        const tick = () => {
          seen.push([...document.querySelectorAll('#projects [data-countup]')].map((el) => el.textContent.trim()));
          if (performance.now() - t0 < 2400) requestAnimationFrame(tick);
          else resolve(seen);
        };
        requestAnimationFrame(tick);
      }),
  );
  // Klick's starting price, the largest featured value: counts up through many values and keeps "R$ ".
  const big = frames.map((f) => f[0]);
  const num = (s) => Number(s.replace(/\D/g, ''));
  const increasing = big.every((v, i) => i === 0 || num(v) >= num(big[i - 1]));
  const distinct = new Set(big).size;
  t.ok(increasing && distinct >= 10, `${at}: R$ 500 counts up over many frames`, `${distinct} values`);
  const between = big.filter((v) => num(v) > 0 && num(v) < 500);
  t.ok(between.length > 0 && between.every((v) => v.startsWith('R$')), `${at}: intermediate values keep the "R$" prefix`, JSON.stringify(between.slice(0, 3)));
  // The second deck card's stats start once it has landed on the first.
  if (await toDeckCard(page, 2)) await sleep(2400);
  const final = (await page.eval(readMetrics)).map((m) => m.shown);
  t.eq(final, expected, `${at}: metrics end on the exact locale values`);

  await page.eval(() => window.scrollTo(0, 0));
  await sleep(300);
  if (!(await toDeckCard(page, 1))) await page.eval(() => document.querySelector('#projects dl').scrollIntoView({ block: 'center' }));
  await sleep(300);
  await toDeckCard(page, 2);
  await sleep(300);
  t.eq((await page.eval(readMetrics)).map((m) => m.shown), expected, `${at}: count-up runs only once`);
}

const readMagnet = (sel) => {
  const el = document.querySelector(sel);
  const [x = '0px', y = '0px'] = getComputedStyle(el).translate.split(' ');
  return { x: parseFloat(x) || 0, y: parseFloat(y) || 0, tagged: el.hasAttribute('data-magnetic') };
};

async function checkMagnetic(t, page, at) {
  const others = await page.eval(() => [...document.querySelectorAll('[data-magnetic]')].length);
  t.eq(others, MAGNETIC.length, `${at}: exactly the three primary CTAs are magnetic`);
  for (const sel of MAGNETIC) {
    const box = sel.startsWith('header') ? await page.eval((s) => document.querySelector(s).getBoundingClientRect().toJSON(), sel) : await bring(page, sel);
    t.ok((await page.eval(readMagnet, sel)).tagged, `${at}: ${sel} is magnetic`);
    const cy = box.top + box.height / 2;
    // 30px below-right of the bottom-right corner: within range, outside the button.
    await page.moveMouse(box.left + box.width + 20, box.top + box.height + 20);
    await sleep(400);
    const near = await page.eval(readMagnet, sel);
    t.ok(near.x > 0.5 && near.y > 0.5 && near.x <= 8 && near.y <= 8, `${at}: ${sel} drifts toward a cursor within 80px, at most 8px`, JSON.stringify(near));
    await page.moveMouse(box.left + box.width - 2, cy);
    await sleep(400);
    const inside = await page.eval(readMagnet, sel);
    t.ok(inside.x <= 8 && inside.x >= 0, `${at}: ${sel} never moves more than 8px`, JSON.stringify(inside));
    await page.moveMouse(box.left + box.width + 120, box.top + box.height + 120);
    await sleep(800);
    const far = await page.eval(readMagnet, sel);
    t.ok(Math.abs(far.x) < 0.01 && Math.abs(far.y) < 0.01, `${at}: ${sel} springs back once the cursor is beyond 80px`, JSON.stringify(far));
  }
}

async function checkUnderline(t, page, at) {
  const sel = '#projects header + div a';
  await bring(page, sel);
  const read = (s) => {
    const a = document.querySelector(s);
    const span = a.querySelector('.link-underline');
    const cs = span && getComputedStyle(span);
    return cs && { size: cs.backgroundSize, position: cs.backgroundPosition, decoration: getComputedStyle(a).textDecorationLine };
  };
  const before = await page.eval(read, sel);
  t.eq(before, { size: '0% 1px', position: '0px 100%', decoration: 'none' }, `${at}: link underline is hidden at rest, anchored left`);
  await page.hover(sel);
  const mid = await page.waitFor((s) => {
    const w = parseFloat(getComputedStyle(document.querySelector(s).querySelector('.link-underline')).backgroundSize);
    return w > 0 && w < 100 && w;
  }, { args: [sel], timeout: 1000 });
  t.ok(mid, `${at}: link underline draws progressively (left-to-right)`, String(mid));
  await sleep(400);
  t.eq((await page.eval(read, sel)).size, '100% 1px', `${at}: link underline is fully drawn on hover`);
  const all = await page.eval(() =>
    [...document.querySelectorAll('#projects a:not([data-magnetic]), #contact [data-contact-details] a')].every((a) => a.querySelector('.link-underline')),
  );
  t.ok(all, `${at}: project and contact text links all use the animated underline`);
}

async function checkDisabled(t, browser, url, at, { reduced, touch }) {
  const page = await browser.newPage({ width: 1440, height: 900 });
  await page.reducedMotion(reduced);
  if (touch) await page.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  await page.goto(url);
  await ready(page);
  const mode = reduced ? 'reduced motion' : 'touch';

  const box = await bring(page, '#projects article.card-dark');
  await page.moveMouse(box.left + box.width * 0.95, box.top + 10);
  await sleep(400);
  const tilt = await page.eval(readTilt, '#projects article.card-dark');
  t.ok(!tilt.transform.startsWith('matrix3d'), `${at}: no tilt under ${mode}`, tilt.transform);

  const sel = MAGNETIC[0];
  await page.eval(() => window.scrollTo(0, 0));
  await sleep(200);
  const b = await page.eval((s) => document.querySelector(s).getBoundingClientRect().toJSON(), sel);
  await page.moveMouse(b.right + 20, b.bottom + 20);
  await sleep(400);
  const m = await page.eval(readMagnet, sel);
  t.ok(m.x === 0 && m.y === 0, `${at}: no magnetic pull under ${mode}`, JSON.stringify(m));

  if (reduced) {
    t.eq((await page.eval(readMetrics)).map((x) => x.shown), (await page.eval(readMetrics)).map((x) => x.sr), `${at}: metrics are static under reduced motion`);
  }
  t.eq(page.errors, [], `${at}: no page errors under ${mode}`);
  await page.close();
}

async function checkLiveChanges(t, browser, url, at) {
  const page = await browser.newPage({ width: 1440, height: 900 });
  await page.reducedMotion(false);
  await page.goto(url);
  await ready(page);
  const sel = MAGNETIC[0];
  const b = await page.eval((s) => document.querySelector(s).getBoundingClientRect().toJSON(), sel);
  await page.moveMouse(b.right + 20, b.bottom + 20);
  await sleep(400);
  const pulled = await page.eval(readMagnet, sel);
  const waiting = (await page.eval(readMetrics)).map((m) => m.shown);
  await page.reducedMotion(true);
  const released = await page.waitFor((s) => getComputedStyle(document.querySelector(s)).translate === 'none' || getComputedStyle(document.querySelector(s)).translate === '0px', {
    args: [sel],
    timeout: 1500,
  });
  t.ok(pulled.x > 0.5 && released, `${at}: turning on reduced motion releases a pulled CTA`, JSON.stringify(pulled));
  const after = await page.eval(readMetrics);
  t.ok(waiting[0] === FEATURED_START[0] && after.every((m) => m.shown === m.sr), `${at}: turning on reduced motion shows the final metric values`, JSON.stringify({ waiting, after: after.map((m) => m.shown) }));
  await page.close();

  const print = await browser.newPage({ width: 1440, height: 900 });
  await print.reducedMotion(false);
  await print.goto(url);
  await ready(print);
  const armed = (await print.eval(readMetrics)).map((m) => m.shown);
  await print.eval(() => window.dispatchEvent(new Event('beforeprint')));
  const printed = await print.eval(readMetrics);
  t.ok(armed[0] === FEATURED_START[0] && printed.every((m) => m.shown === m.sr), `${at}: printing shows the final metric values`, JSON.stringify(printed.map((m) => m.shown)));
  await print.close();
}

async function checkLoadedInView(t, browser, url, at) {
  // Metrics already on screen at load (a reload mid-page) are never reset to 0.
  const page = await browser.newPage({ width: 1440, height: 900 });
  await page.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `new MutationObserver((_, obs) => {
      const contact = document.querySelector('#contact');
      if (contact) { obs.disconnect(); document.querySelector('#projects dl').scrollIntoView({ block: 'center' }); }
    }).observe(document, { childList: true, subtree: true });`,
  });
  await page.goto(url);
  await ready(page);
  // Only metrics inside the viewport count: with the deck pinned, the second card sits below.
  const m = await page.eval(() =>
    [...document.querySelectorAll('#projects dl dd')]
      .filter((dd) => {
        const r = dd.getBoundingClientRect();
        return r.bottom > 0 && r.top < innerHeight;
      })
      .map((dd) => ({ shown: dd.querySelector('[data-countup]').textContent.trim(), sr: dd.querySelector('.sr-only')?.textContent.trim() })),
  );
  t.ok(m.length >= 3, `${at}: a featured card's metrics are on screen at load`, `${m.length} on screen`);
  t.eq(m.map((x) => x.shown), m.map((x) => x.sr), `${at}: metrics already on screen at load stay as rendered`);
  await page.close();
}

export default {
  name: 'Card spotlight, tilt, count-up, magnetic CTAs, link underline',
  async run({ browser, baseUrl, routes, t }) {
    for (const route of routes) {
      const url = baseUrl + route.path;
      const at = route.path;
      const page = await browser.newPage({ width: 1440, height: 900 });
      await page.reducedMotion(false);
      await page.goto(url);
      await ready(page);
      t.ok(await page.eval(() => matchMedia('(hover: hover) and (pointer: fine)').matches), `${at}: test browser has a fine hover pointer`);
      await checkCountUp(t, page, at, route.locale);
      await checkSpotlight(t, page, at);
      await checkTilt(t, page, at);
      await checkMagnetic(t, page, at);
      await checkUnderline(t, page, at);
      t.eq(page.errors, [], `${at}: no page errors`);
      await page.close();

      await checkDisabled(t, browser, url, at, { reduced: true, touch: false });
      await checkDisabled(t, browser, url, at, { reduced: false, touch: true });
      await checkLoadedInView(t, browser, url, at);
      await checkLiveChanges(t, browser, url, at);
    }
  },
};
