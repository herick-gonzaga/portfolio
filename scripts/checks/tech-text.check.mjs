/**
 * Tech text on the hero headline (src/scripts/tech-text.ts), in every locale, at 1440px.
 *
 * - After the entrance, a canvas is prepended to the H1: aria-hidden, pointer-events: none, the
 *   H1's size plus 48px of bleed on every side. The H1 gets data-tech-text="ready", its own text
 *   turns transparent and stays the locale headline (accessible name, SEO).
 * - The canvas draws every letter where the browser laid out the DOM text: ink inside each sampled
 *   letter's box, nothing in the bleed while the pointer is away.
 * - Hovering a letter focuses it (data-tech-focus), draws the selection frame and its label into
 *   the bleed above, and shows the grab cursor. Leaving clears it.
 * - Dragging a letter moves it off its place; on release it springs back and the canvas returns
 *   to its resting pixels.
 * - A touch on a letter (hybrid device) never focuses or grabs it: only the mouse drives it.
 * - Under prefers-reduced-motion: no canvas, the H1 stays plain white text.
 */
import { sleep } from './lib/browser.mjs';
import { TOKENS, normalize } from './lib/context.mjs';

const BLEED = 48;

/** Sum of alpha over the canvas, or over a rect of it (CSS px, canvas coordinates). */
const inkIn = (rect) => {
  const canvas = document.querySelector('#top h1 .tech-text-canvas');
  if (!canvas) return null;
  const ctx = canvas.getContext('2d');
  const scale = canvas.width / parseFloat(canvas.style.width);
  const [x, y, w, h] = rect ? rect.map((v) => Math.round(v * scale)) : [0, 0, canvas.width, canvas.height];
  if (w <= 0 || h <= 0) return 0;
  const data = ctx.getImageData(x, y, w, h).data;
  let sum = 0;
  for (let i = 3; i < data.length; i += 4) sum += data[i];
  return sum;
};

/** Viewport point at the centre of the n-th visible character of the H1. */
const charPoint = (n) => {
  const h1 = document.querySelector('#top h1');
  const node = [...h1.childNodes].find((c) => c.nodeType === Node.TEXT_NODE && c.textContent.trim());
  let offset = 0;
  let seen = -1;
  for (const ch of node.textContent) {
    if (ch.trim()) seen++;
    if (seen === n) break;
    offset += ch.length;
  }
  const range = document.createRange();
  range.setStart(node, offset);
  range.setEnd(node, offset + [...node.textContent.slice(offset)][0].length);
  const r = range.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2, char: range.toString() };
};

async function checkReady(t, page, at, route) {
  const ready = await page.waitFor(() => document.querySelector('#top h1')?.dataset.techText === 'ready', { timeout: 8000 });
  t.ok(ready, `${at}: the headline gets the tech-text canvas`);
  if (!ready) return false;
  const m = await page.eval(() => {
    const h1 = document.querySelector('#top h1');
    const canvas = h1.querySelector('.tech-text-canvas');
    const hr = h1.getBoundingClientRect();
    const cr = canvas.getBoundingClientRect();
    return {
      count: h1.querySelectorAll('canvas').length,
      ariaHidden: canvas.getAttribute('aria-hidden'),
      pointerEvents: getComputedStyle(canvas).pointerEvents,
      offset: [Math.round(hr.left - cr.left), Math.round(hr.top - cr.top)],
      grow: [Math.round(cr.width - hr.width), Math.round(cr.height - hr.height)],
      backing: [canvas.width, canvas.height, Math.round(cr.width * devicePixelRatio), Math.round(cr.height * devicePixelRatio)],
      color: getComputedStyle(h1).color,
      text: h1.textContent,
    };
  });
  t.eq([m.count, m.ariaHidden, m.pointerEvents], [1, 'true', 'none'], `${at}: one aria-hidden, pointer-events: none canvas`);
  t.eq(m.offset, [BLEED, BLEED], `${at}: canvas starts 48px above and left of the H1`);
  t.ok(Math.abs(m.grow[0] - BLEED * 2) <= 1 && Math.abs(m.grow[1] - BLEED * 2) <= 1, `${at}: canvas is the H1 plus 48px bleed`, JSON.stringify(m.grow));
  t.ok(Math.abs(m.backing[0] - m.backing[2]) <= 1 && Math.abs(m.backing[1] - m.backing[3]) <= 1, `${at}: backing store matches devicePixelRatio`, JSON.stringify(m.backing));
  t.eq(m.color, TOKENS.transparent, `${at}: DOM text is transparent under the canvas`);
  t.eq(normalize(m.text), normalize(route.content.profile.headline), `${at}: H1 text stays the locale headline`);
  return true;
}

async function checkDrawing(t, page, at) {
  const m = await page.eval(
    (bleed, charPointSrc, inkInSrc) => {
      const charPoint = eval(charPointSrc);
      const inkIn = eval(inkInSrc);
      const h1 = document.querySelector('#top h1');
      const hr = h1.getBoundingClientRect();
      const count = [...h1.textContent].filter((c) => c.trim()).length;
      const samples = [0, Math.floor(count / 3), Math.floor((2 * count) / 3), count - 2].map((n) => {
        const p = charPoint(n);
        // A 10px square at the letter's centre, plus its width: letters like "o" are hollow, so take the row.
        const x = p.x - hr.left + bleed;
        const y = p.y - hr.top + bleed;
        return { char: p.char, ink: inkIn([x - 12, y - 6, 24, 12]) };
      });
      const canvas = h1.querySelector('.tech-text-canvas');
      const w = parseFloat(canvas.style.width);
      return { samples, top: inkIn([0, 0, w, bleed - 4]), left: inkIn([0, 0, bleed - 4, parseFloat(canvas.style.height)]) };
    },
    BLEED,
    charPoint.toString(),
    inkIn.toString(),
  );
  t.ok(m.samples.every((s) => s.ink > 0), `${at}: letters are drawn where the DOM lays them out`, JSON.stringify(m.samples));
  t.eq([m.top, m.left], [0, 0], `${at}: nothing in the bleed while the pointer is away`);
}

async function checkHoverAndDrag(t, page, at) {
  const resting = await page.eval(inkIn);
  const target = await page.eval((src) => eval(src)(2), charPoint.toString());
  await page.moveMouse(target.x, target.y);
  const focus = await page.waitFor(() => document.querySelector('#top h1').dataset.techFocus || '', { timeout: 2000 });
  t.eq(focus, target.char, `${at}: hovering a letter focuses it`);
  await sleep(400);
  const hover = await page.eval((bleed) => {
    const h1 = document.querySelector('#top h1');
    const canvas = h1.querySelector('.tech-text-canvas');
    const ctx = canvas.getContext('2d');
    const data = ctx.getImageData(0, 0, canvas.width, Math.round(bleed * (canvas.width / parseFloat(canvas.style.width)))).data;
    let sum = 0;
    for (let i = 3; i < data.length; i += 4) sum += data[i];
    return { bleed: sum, cursor: h1.style.cursor };
  }, BLEED);
  t.ok(hover.bleed > 0, `${at}: the frame's label is drawn above the line`, JSON.stringify(hover));
  t.eq(hover.cursor, 'grab', `${at}: grab cursor over a letter`);

  // Drag the letter 60px up, then release.
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: target.x, y: target.y, button: 'left', clickCount: 1 });
  for (let i = 1; i <= 6; i++) {
    await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: target.x, y: target.y - i * 10, button: 'left', buttons: 1 });
    await sleep(30);
  }
  await sleep(200);
  const dragged = await page.eval(() => document.querySelector('#top h1').style.cursor);
  t.eq(dragged, 'grabbing', `${at}: grabbing cursor while dragging`);
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: target.x, y: target.y - 60, button: 'left', clickCount: 1 });

  // Leave the headline and let the letter spring home.
  await page.moveMouse(5, 5);
  const cleared = await page.waitFor(() => document.querySelector('#top h1').dataset.techFocus === '', { timeout: 2000 });
  t.ok(cleared, `${at}: leaving the headline clears the focus`);
  await sleep(1500);
  t.eq(await page.eval(inkIn), resting, `${at}: the dragged letter springs back to its resting pixels`);

  await page.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: target.x, y: target.y }] });
  await sleep(150);
  const touched = await page.eval(() => document.querySelector('#top h1').dataset.techFocus);
  await page.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  t.eq(touched, '', `${at}: a touch on a letter does not focus it`);
}

async function checkReducedMotion(t, browser, url, at) {
  const page = await browser.newPage({ width: 1440 });
  await page.reducedMotion(true);
  await page.goto(url);
  await sleep(1500);
  const m = await page.eval(() => {
    const h1 = document.querySelector('#top h1');
    return { canvas: h1.querySelectorAll('canvas').length, ready: h1.dataset.techText ?? '', color: getComputedStyle(h1).color };
  });
  t.eq([m.canvas, m.ready, m.color], [0, '', TOKENS.white], `${at} reduced motion: plain white headline, no canvas`);
  t.eq(page.errors, [], `${at} reduced motion: no page errors`);
  await page.close();
}

export default {
  name: 'Hero tech text',
  async run({ browser, baseUrl, routes, t }) {
    for (const route of routes) {
      const url = baseUrl + route.path;
      const at = `${route.path} @1440`;
      const page = await browser.newPage({ width: 1440 });
      await page.reducedMotion(false);
      await page.goto(url);
      if (await checkReady(t, page, at, route)) {
        await checkDrawing(t, page, at);
        await checkHoverAndDrag(t, page, at);
      }
      t.eq(page.errors, [], `${at}: no page errors`);
      await page.close();
      await checkReducedMotion(t, browser, url, route.path);
    }
  },
};
