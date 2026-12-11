/**
 * Scroll-driven story (src/scripts/story.ts, src/scripts/constellation.ts, the terminal overlay in
 * src/components/Terminal.astro), on /, /pt/ and /es/.
 *
 * - Seams: every dark/light boundary is a seam. The incoming section rises over the outgoing one
 *   as a rounded-top sheet while the outgoing section scales towards 0.97 and dims; once covered,
 *   the outgoing section is hidden. Only transform and opacity move.
 * - Pinned deck (1024px and up, fine pointer): the two featured cards stick; the second slides
 *   over the first, which scales towards 0.96 and dims. Each card settles once (data-settled) and
 *   its stats count up from then. Below 1024px the cards stay in normal flow.
 * - Constellation: clicking the hub sends one pulse along every link (data-pulses); the
 *   discipline nodes retract into the hub as the hero scrolls out; a second instance assembles
 *   behind the Contact heading and only one instance runs at a time.
 * - Terminal shortcut: the backtick opens the terminal in a modal dialog with the prompt focused,
 *   Escape puts it back; typing a backtick in a field never opens it; a section command run from
 *   the overlay closes it and scrolls the page to that section; the navbar shows a localized,
 *   aria-hidden hint from 1200px.
 * - Reduced motion: no seams, no pinning, no armed odometer, every section at rest.
 */
import { sleep } from './lib/browser.mjs';
import { normalize } from './lib/context.mjs';

const NAV = 72;

/** Layout top of an element (transform-free). */
const docTop = (sel) => {
  let top = 0;
  for (let el = document.querySelector(sel); el; el = el.offsetParent) top += el.offsetTop;
  return top;
};

const scrollAndWait = async (page, y) => {
  await page.eval((top) => window.scrollTo({ top, behavior: 'instant' }), y);
  await sleep(450);
  await page.eval(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
};

async function checkSeams(t, browser, url, route) {
  const at = `${route.path} seams`;
  const page = await browser.newPage({ width: 1440, height: 900 });
  await page.reducedMotion(false);
  await page.goto(url);

  const setup = await page.eval(() => {
    const sections = [...document.querySelectorAll('main > section[data-tone]')];
    const boundaries = sections.slice(1).filter((s, i) => s.dataset.tone !== sections[i].dataset.tone);
    return {
      on: document.documentElement.hasAttribute('data-seams'),
      boundaries: boundaries.map((s) => s.id),
      incoming: [...document.querySelectorAll('.seam-in')].map((s) => s.id),
      radius: boundaries.map((s) => getComputedStyle(s).borderTopLeftRadius),
    };
  });
  t.ok(setup.on, `${at}: seams are set up`);
  t.ok(setup.boundaries.length >= 4, `${at}: the page has dark/light boundaries`, setup.boundaries.join(', '));
  t.eq(setup.incoming, setup.boundaries, `${at}: every dark/light boundary is a seam`);
  t.ok(setup.radius.every((r) => parseFloat(r) >= 20), `${at}: incoming sections have a rounded top`, setup.radius.join(', '));

  // Hero → About, halfway through: the hero is partly scaled and dimmed, About rides over it.
  const aboutTop = await page.eval(docTop, '#about');
  await scrollAndWait(page, Math.max(0, aboutTop - 450));
  const mid = await page.eval(() => {
    const hero = document.getElementById('top');
    const m = new DOMMatrix(getComputedStyle(hero).transform);
    return {
      p: Number(hero.dataset.seam),
      scale: Math.hypot(m.a, m.b),
      shade: Number(getComputedStyle(hero.querySelector('.seam-shade')).opacity),
      above: Number(getComputedStyle(document.getElementById('about')).zIndex) > Number(getComputedStyle(hero).zIndex),
      filter: getComputedStyle(hero).filter,
    };
  });
  t.ok(mid.p > 0.2 && mid.p < 0.8, `${at}: hero → about seam is scrubbed with scroll`, mid.p);
  t.ok(mid.scale < 1 && mid.scale > 0.97, `${at}: the outgoing hero scales down`, mid.scale);
  t.ok(mid.shade > 0 && mid.shade < 0.5, `${at}: the outgoing hero dims`, mid.shade);
  t.ok(mid.above, `${at}: About paints above the hero`);
  t.eq(mid.filter, 'none', `${at}: no animated filter`);

  // About at the top: the hero is fully covered, at its final scale and hidden.
  await scrollAndWait(page, aboutTop);
  const end = await page.eval(() => {
    const hero = document.getElementById('top');
    const m = new DOMMatrix(getComputedStyle(hero).transform);
    return { p: Number(hero.dataset.seam), scale: Math.hypot(m.a, m.b), visibility: getComputedStyle(hero).visibility };
  });
  t.eq(end.p, 1, `${at}: seam completes when About reaches the top`);
  t.near(end.scale, 0.97, 0.002, `${at}: covered hero rests at scale 0.97`);
  t.eq(end.visibility, 'hidden', `${at}: covered hero is hidden`);

  // Back to the top: everything is undone.
  await scrollAndWait(page, 0);
  const back = await page.eval(() => {
    const hero = document.getElementById('top');
    return { p: Number(hero.dataset.seam), transform: hero.style.transform, visibility: getComputedStyle(hero).visibility };
  });
  t.eq(back, { p: 0, transform: '', visibility: 'visible' }, `${at}: back at the top the hero is at rest`);

  // The hero → about seam retracts the discipline nodes into the hub.
  await scrollAndWait(page, Math.max(0, aboutTop - 600));
  const retract = await page.eval(() => {
    const wrapper = document.querySelector('[data-hero-diagram]');
    return {
      retract: Number(wrapper.dataset.retract ?? 0),
      moved: [...wrapper.querySelectorAll('.sd-node')].every((n) => n.style.transform !== ''),
    };
  });
  t.ok(retract.retract > 0, `${at}: discipline nodes retract as the hero scrolls out`, retract.retract);
  t.ok(retract.moved, `${at}: every discipline node moves towards the hub`);
  await page.close();
}

async function checkDeck(t, browser, url, route) {
  const at = `${route.path} deck`;
  const page = await browser.newPage({ width: 1440, height: 900 });
  await page.reducedMotion(false);
  await page.goto(url);

  const setup = await page.eval(() => {
    const cards = [...document.querySelectorAll('[data-deck] > .deck-card')];
    return {
      pinned: document.documentElement.hasAttribute('data-deck-pinned'),
      count: cards.length,
      position: cards.map((c) => getComputedStyle(c).position),
      top: cards.map((c) => getComputedStyle(c).top),
    };
  });
  t.ok(setup.pinned, `${at}: the featured deck is pinned at 1440px`);
  t.eq(setup.count, 2, `${at}: two featured cards in the deck`);
  t.eq(setup.position, ['sticky', 'sticky'], `${at}: both cards stick`);
  t.eq(setup.top, [`${NAV + 24}px`, `${NAV + 24}px`], `${at}: cards stick under the navbar`);

  const geo = await page.eval(() => {
    let top = 0;
    const deck = document.querySelector('[data-deck]');
    for (let el = deck; el; el = el.offsetParent) top += el.offsetTop;
    const first = deck.querySelector('.deck-card');
    return { top, first: first.offsetHeight, gap: parseFloat(getComputedStyle(deck).rowGap) || 0 };
  });
  const pinTop = NAV + 24;
  const secondAt = geo.top + geo.first + geo.gap;
  // First card stuck, second card halfway over it.
  await scrollAndWait(page, Math.round(secondAt - pinTop - geo.first / 2));
  const mid = await page.eval(() => {
    const deck = document.querySelector('[data-deck]');
    const [a, b] = deck.querySelectorAll('.deck-card');
    const m = new DOMMatrix(getComputedStyle(a).transform);
    return {
      p: Number(deck.dataset.deckProgress),
      scale: Math.hypot(m.a, m.b),
      shade: Number(getComputedStyle(a.querySelector('.deck-shade')).opacity),
      firstTop: Math.round(a.getBoundingClientRect().top),
      overlap: b.getBoundingClientRect().top < a.getBoundingClientRect().bottom,
      bAbove: a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING,
      firstSettled: a.hasAttribute('data-settled'),
    };
  });
  t.ok(mid.p > 0.2 && mid.p < 0.8, `${at}: second card's slide is scrubbed with scroll`, mid.p);
  t.ok(mid.scale < 1 && mid.scale > 0.96, `${at}: first card scales down under it`, mid.scale);
  t.ok(mid.shade > 0 && mid.shade < 0.55, `${at}: first card dims under it`, mid.shade);
  t.eq(mid.firstTop, pinTop, `${at}: first card holds at its pinned top`);
  t.ok(mid.overlap && mid.bAbove, `${at}: second card slides over the first`);
  t.ok(mid.firstSettled, `${at}: first card settled when it stuck`);

  // Landed: full progress, both settled, the second card's stats counted to their final values.
  await scrollAndWait(page, Math.round(secondAt - pinTop + 40));
  await sleep(1800);
  const end = await page.eval(() => {
    const deck = document.querySelector('[data-deck]');
    const [a, b] = deck.querySelectorAll('.deck-card');
    const m = new DOMMatrix(getComputedStyle(a).transform);
    const counts = [...b.querySelectorAll('dd')].map((dd) => [dd.querySelector('[data-countup]').textContent.trim(), dd.querySelector('.sr-only')?.textContent.trim()]);
    return { p: Number(deck.dataset.deckProgress), scale: Math.hypot(m.a, m.b), settled: [a, b].map((c) => c.hasAttribute('data-settled')), counts };
  });
  t.eq(end.p, 1, `${at}: deck progress completes`);
  t.near(end.scale, 0.96, 0.002, `${at}: covered card rests at scale 0.96`);
  t.eq(end.settled, [true, true], `${at}: both cards settled`);
  t.ok(end.counts.length > 0 && end.counts.every(([shown, sr]) => shown === sr), `${at}: second card's stats counted to their values once it settled`, JSON.stringify(end.counts));

  // Below 1024px: normal flow, nothing pinned.
  await page.viewport(1000, 900);
  await page.reload();
  const narrow = await page.eval(() => ({
    pinned: document.documentElement.hasAttribute('data-deck-pinned'),
    position: [...document.querySelectorAll('[data-deck] > .deck-card')].map((c) => getComputedStyle(c).position),
  }));
  t.ok(!narrow.pinned && narrow.position.every((p) => p !== 'sticky'), `${at}: no pinning below 1024px`, narrow.position.join(', '));
  await page.close();
}

/** Pixels brighter than half alpha within `r` px of a viewport point, summed over `samples` frames. */
const litAround = (x, y, r, samples) =>
  new Promise((resolve) => {
    const canvas = document.querySelector('[data-hero-diagram] canvas');
    const ctx = canvas.getContext('2d');
    let lit = 0;
    let left = samples;
    const read = () => {
      const box = canvas.getBoundingClientRect();
      const dpr = canvas.width / box.width;
      const rr = r * dpr;
      const side = Math.round(rr * 2);
      const data = ctx.getImageData(Math.round((x - box.left) * dpr - rr), Math.round((y - box.top) * dpr - rr), side, side).data;
      for (let i = 0; i < data.length; i += 4) {
        const px = (i / 4) % side;
        const py = Math.floor(i / 4 / side);
        if ((px - rr) ** 2 + (py - rr) ** 2 <= rr * rr && data[i + 3] > 128) lit++;
      }
      if (--left) setTimeout(read, 150);
      else resolve(lit);
    };
    read();
  });

async function checkConstellation(t, browser, url, route) {
  const at = `${route.path} constellation`;
  const page = await browser.newPage({ width: 1440, height: 900 });
  await page.reducedMotion(false);
  await page.goto(url);
  await page.moveMouse(5, 895);
  await sleep(1400);

  // Pointer pull: particles gather around a cursor resting beside the diagram.
  const point = await page.eval(() => {
    const svg = document.querySelector('#top svg.system-diagram').getBoundingClientRect();
    return { x: Math.round(svg.left + svg.width * 0.5), y: Math.round(svg.top + svg.height * 0.82) };
  });
  const free = await page.eval(litAround, point.x, point.y, 40, 10);
  await page.moveMouse(point.x, point.y);
  await sleep(1500);
  const pulled = await page.eval(litAround, point.x, point.y, 40, 10);
  t.ok(pulled > free, `${at}: particles drift towards the pointer`, `lit px ${free} → ${pulled}`);

  // Hub click: one pulse per click.
  const before = await page.eval(() => Number(document.querySelector('[data-hero-diagram]').dataset.pulses ?? 0));
  await page.click('#top .sd-hub');
  await sleep(100);
  const after = await page.eval(() => Number(document.querySelector('[data-hero-diagram]').dataset.pulses ?? 0));
  t.eq(after, before + 1, `${at}: clicking the hub sends one pulse`);

  // Contact: a second instance assembles; the hero pauses meanwhile.
  await page.eval(() => document.getElementById('contact').scrollIntoView({ block: 'start', behavior: 'instant' }));
  const contact = await page.waitFor(
    () => {
      const el = document.querySelector('[data-contact-constellation]');
      return el?.querySelector('canvas') && el.dataset.constellation === 'running' ? el.dataset.constellation : null;
    },
    { timeout: 3000 },
  );
  t.eq(contact, 'running', `${at}: a constellation assembles behind the Contact heading`);
  const states = await page.eval(() => ({
    hero: document.querySelector('[data-hero-diagram]').dataset.constellation,
    contactHidden: document.querySelector('[data-contact-constellation]').getAttribute('aria-hidden'),
    overflow: document.documentElement.scrollWidth - document.documentElement.clientWidth,
  }));
  t.eq(states.hero, 'paused', `${at}: only one instance runs at a time`);
  t.eq(states.contactHidden, 'true', `${at}: Contact constellation is hidden from assistive tech`);
  t.eq(states.overflow, 0, `${at}: no horizontal overflow from the Contact canvas`);
  await page.close();
}

const pressBacktick = (page) =>
  Promise.all(
    ['keyDown', 'keyUp'].map((type) =>
      page.send('Input.dispatchKeyEvent', {
        type,
        key: '`',
        code: 'Backquote',
        text: type === 'keyDown' ? '`' : undefined,
        windowsVirtualKeyCode: 192,
        nativeVirtualKeyCode: 192,
      }),
    ),
  );

const overlayState = () => {
  const dialog = document.querySelector('dialog[data-terminal-overlay]');
  const input = document.querySelector('[data-terminal-input]');
  return {
    open: dialog.open,
    // The prompt's window, not its placeholder (which copies the window's classes).
    inDialog: dialog.contains(document.querySelector('[data-terminal-input]')),
    focused: document.activeElement === input,
    placeholder: document.querySelectorAll('.terminal-placeholder').length,
    locked: document.documentElement.style.overflow === 'hidden',
  };
};

async function checkTerminalShortcut(t, browser, url, route) {
  const at = `${route.path} terminal shortcut`;
  const page = await browser.newPage({ width: 1440, height: 900 });
  await page.reducedMotion(false);
  await page.goto(url);

  const hint = await page.eval(() => {
    const el = document.querySelector('[data-terminal-hint]');
    return { display: getComputedStyle(el).display, text: el.textContent, hidden: el.getAttribute('aria-hidden') };
  });
  t.ok(hint.display !== 'none', `${at}: navbar shows the hint at 1440px`);
  t.eq(normalize(hint.text), normalize(`\`${route.content.ui.terminalHint}`), `${at}: hint text is localized`);
  t.eq(hint.hidden, 'true', `${at}: hint is hidden from assistive tech`);

  const overlaySheets = () => [...document.querySelectorAll('link[rel="stylesheet"]')].filter((l) => /terminal-overlay/.test(l.href)).length;
  // The overlay's styles stay out of the render-blocking CSS until it first opens.
  t.eq(await page.eval(overlaySheets), 0, `${at}: the overlay stylesheet is not loaded with the page`);

  await page.eval(() => window.scrollTo({ top: 1200, behavior: 'instant' }));
  await sleep(300);
  await pressBacktick(page);
  await page.waitFor(() => document.querySelector('dialog[data-terminal-overlay]').open, { timeout: 3000 });
  await sleep(100);
  const open = await page.eval(overlayState);
  t.eq(open, { open: true, inDialog: true, focused: true, placeholder: 1, locked: true }, `${at}: backtick opens the terminal as a focused overlay`);
  t.eq(await page.eval(() => document.querySelector('[data-terminal-input]').value), '', `${at}: the opening backtick is not typed into the prompt`);
  const styled = await page.eval(() => {
    const dialog = document.querySelector('dialog[data-terminal-overlay]');
    // Layout box, not the client rect: the dialog rises in with a slight scale.
    return {
      width: dialog.offsetWidth,
      centred: Math.abs(dialog.offsetLeft + dialog.offsetWidth / 2 - document.documentElement.clientWidth / 2) <= 1,
      border: getComputedStyle(dialog).borderTopWidth,
      backdrop: getComputedStyle(dialog, '::backdrop').backgroundColor,
    };
  });
  t.eq(await page.eval(overlaySheets), 1, `${at}: the overlay stylesheet loads on first open`);
  t.eq(styled, { width: 880, centred: true, border: '0px', backdrop: 'rgba(5, 7, 13, 0.72)' }, `${at}: the overlay is styled when it shows (880px, centred, dimmed backdrop)`);

  // A backtick typed into the prompt stays text.
  await pressBacktick(page);
  await sleep(100);
  t.eq(await page.eval(() => document.querySelector('[data-terminal-input]').value), '`', `${at}: backtick in the prompt is typed, not a shortcut`);

  await page.press('Escape');
  await sleep(200);
  const closed = await page.eval(overlayState);
  t.eq(
    { open: closed.open, inDialog: closed.inDialog, placeholder: closed.placeholder, locked: closed.locked },
    { open: false, inDialog: false, placeholder: 0, locked: false },
    `${at}: Escape closes it and puts the window back`,
  );

  // Focus in a field: the key is text, the overlay stays closed.
  await page.eval(() => {
    const input = document.querySelector('[data-terminal-input]');
    input.value = '';
    input.focus({ preventScroll: true });
  });
  await pressBacktick(page);
  await sleep(200);
  t.eq(await page.eval(() => document.querySelector('dialog[data-terminal-overlay]').open), false, `${at}: no shortcut while focus is in a field`);

  // A section command from the overlay closes it and scrolls to the section.
  await page.eval(() => {
    document.querySelector('[data-terminal-input]').value = '';
    document.activeElement.blur();
    window.scrollTo({ top: 0, behavior: 'instant' });
  });
  await sleep(300);
  await pressBacktick(page);
  await page.waitFor(() => document.querySelector('dialog[data-terminal-overlay]').open, { timeout: 3000 });
  await page.send('Input.insertText', { text: 'journey' });
  await page.press('Enter');
  const landed = await page.waitFor(
    () => {
      const top = document.getElementById('journey').getBoundingClientRect().top;
      return !document.querySelector('dialog[data-terminal-overlay]').open && Math.abs(top - 72) <= 3 ? top : null;
    },
    { timeout: 6000 },
  );
  t.near(landed ?? 0, NAV, 3, `${at}: \`journey\` from the overlay closes it and scrolls Journey under the navbar`);

  // Narrow viewports: no hint.
  await page.viewport(1100, 900);
  t.eq(await page.eval(() => getComputedStyle(document.querySelector('[data-terminal-hint]')).display), 'none', `${at}: no hint below 1200px`);
  await page.close();
}

async function checkReducedMotion(t, browser, url, route) {
  const at = `${route.path} reduced motion`;
  const page = await browser.newPage({ width: 1440, height: 900 });
  await page.reducedMotion(true);
  await page.goto(url);
  await sleep(300);
  const state = await page.eval(() => ({
    seams: document.documentElement.hasAttribute('data-seams'),
    seamIn: document.querySelectorAll('.seam-in').length,
    deck: document.documentElement.hasAttribute('data-deck-pinned'),
    deckPosition: [...document.querySelectorAll('[data-deck] > .deck-card')].map((c) => getComputedStyle(c).position),
    armed: document.querySelectorAll('.odo-armed, .facts-armed, .reveal-pending').length,
    digits: [...document.querySelectorAll('.odo-digit .odo-face')].every((f) => getComputedStyle(f).opacity === '1'),
    overlay: !!document.querySelector('dialog[data-terminal-overlay]'),
  }));
  t.eq(
    { seams: state.seams, seamIn: state.seamIn, deck: state.deck, armed: state.armed },
    { seams: false, seamIn: 0, deck: false, armed: 0 },
    `${at}: no seams, no pinning, nothing armed`,
  );
  t.ok(state.deckPosition.every((p) => p !== 'sticky'), `${at}: deck cards stay in normal flow`, state.deckPosition.join(', '));
  t.ok(state.digits, `${at}: kicker digits render at rest`);

  // Scrolling through moves nothing: no section carries a transform at any point.
  const height = await page.eval(() => document.documentElement.scrollHeight);
  const moved = [];
  for (let y = 0; y < height; y += 700) {
    await page.eval((top) => window.scrollTo({ top, behavior: 'instant' }), y);
    await sleep(120);
    moved.push(
      ...(await page.eval(() =>
        [...document.querySelectorAll('main > section')]
          .filter((s) => getComputedStyle(s).transform !== 'none' || getComputedStyle(s).visibility === 'hidden')
          .map((s) => s.id),
      )),
    );
  }
  t.eq([...new Set(moved)], [], `${at}: sections never move or hide while scrolling`);
  await page.close();
}

export default {
  name: 'Scroll story: seams, pinned deck, constellation, terminal shortcut, reduced motion',
  async run({ browser, baseUrl, routes, t }) {
    for (const route of routes) {
      const url = `${baseUrl}${route.path}`;
      await checkSeams(t, browser, url, route);
      await checkDeck(t, browser, url, route);
      await checkConstellation(t, browser, url, route);
      await checkTerminalShortcut(t, browser, url, route);
      await checkReducedMotion(t, browser, url, route);
    }
  },
};
