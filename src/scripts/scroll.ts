/**
 * Programmatic scrolling to a page section, shared by the scripts that move the page (the
 * terminal's section commands, src/scripts/terminal.ts).
 *
 * With Lenis running (src/scripts/motion.ts registers it) the scroll goes through Lenis, so it
 * eases like the wheel does; otherwise, and while Lenis is stopped (a modal dialog locks the page),
 * it is a native smooth scroll. Under prefers-reduced-motion it jumps. The target is the section's
 * layout position (transform-free, so a section held by a seam still lands right) minus the navbar
 * height, the same offset as the anchor links' scroll-padding-top.
 */
import type Lenis from 'lenis';

let lenis: Lenis | null = null;

export function setLenis(instance: Lenis) {
  lenis = instance;
}

const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');

function docTop(el: HTMLElement) {
  let top = 0;
  for (let node: HTMLElement | null = el; node; node = node.offsetParent as HTMLElement | null) top += node.offsetTop;
  return top;
}

/** Scrolls the page so section `id` sits under the navbar. Returns false if there is no such section. */
export function scrollToSection(id: string) {
  const section = document.getElementById(id);
  if (!section) return false;
  const nav = document.querySelector<HTMLElement>('[data-navbar]')?.offsetHeight ?? 0;
  const top = Math.max(0, docTop(section) - nav);
  if (reducedMotion.matches) window.scrollTo({ top, behavior: 'instant' });
  else if (lenis && !lenis.isStopped) lenis.scrollTo(top, { duration: 1.1 });
  else window.scrollTo({ top, behavior: 'smooth' });
  return true;
}
