import { useEffect, type RefObject } from 'react';

/** Panels are bottom sheets at this width (see the Phones block in styles.css). */
const PHONE = '(max-width: 720px)';
/** Controls that, while held, make the sheet see-through so the painting shows. */
const PEEK = 'input[type="range"], .dial, .picker .sv, .picker .huetrack';
/** Interactive things inside the grab zone keep their own behaviour. */
const INTERACTIVE = 'button, input, a, textarea, select, [role="slider"]';
const HANDLE_ZONE = 28;
const DISMISS_MS = 220;

interface Drag {
  sheet: HTMLElement;
  id: number;
  y0: number;
  dy: number;
  active: boolean;
  recent: { t: number; y: number }[];
}

/**
 * Bottom-sheet gestures for every panel under `root`:
 *  - drag the handle or header down to dismiss (a fast flick is enough);
 *  - hold a slider, the lamp or a colour pad and the sheet turns see-through,
 *    so the change is judged on the painting, not behind a panel.
 * Panels are dismissed by pressing their own Close button, so each keeps its
 * state handling.
 */
export function useSheetGestures(root: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const host = root.current;
    if (!host) return;
    const mq = matchMedia(PHONE);
    let drag: Drag | null = null;
    let peek: { sheet: HTMLElement; target: Element } | null = null;

    const endPeek = () => {
      if (!peek) return;
      delete peek.sheet.dataset.peek;
      peek.target.removeAttribute('data-peek-target');
      peek = null;
    };

    const onDown = (e: PointerEvent) => {
      if (!mq.matches || drag) return;
      const t = e.target;
      if (!(t instanceof Element)) return;
      const sheet = t.closest<HTMLElement>('.sheet, .side-panel');
      if (!sheet) return;
      const control = t.closest(PEEK);
      if (control) {
        endPeek();
        const target = control.closest('.row') ?? control;
        sheet.dataset.peek = '';
        target.setAttribute('data-peek-target', '');
        peek = { sheet, target };
        return;
      }
      if (t.closest(INTERACTIVE) || !sheet.matches('.sheet')) return;
      const inHeader = t.closest('header') !== null;
      if (!inHeader && e.clientY - sheet.getBoundingClientRect().top > HANDLE_ZONE) return;
      drag = { sheet, id: e.pointerId, y0: e.clientY, dy: 0, active: false, recent: [] };
    };

    const onMove = (e: PointerEvent) => {
      const d = drag;
      if (!d || e.pointerId !== d.id) return;
      d.dy = e.clientY - d.y0;
      if (!d.active) {
        if (Math.abs(d.dy) < 6) return;
        d.active = true;
        d.sheet.style.transition = 'none';
        try {
          d.sheet.setPointerCapture(d.id);
        } catch {
          /* synthetic pointers cannot be captured */
        }
      }
      d.recent.push({ t: e.timeStamp, y: e.clientY });
      while (d.recent.length > 2 && e.timeStamp - d.recent[0]!.t > 100) d.recent.shift();
      // Follow the finger down; resist going up.
      const y = d.dy > 0 ? d.dy : d.dy * 0.12;
      d.sheet.style.transform = `translateY(${y}px)`;
    };

    const onUp = (e: PointerEvent) => {
      endPeek();
      const d = drag;
      if (!d || e.pointerId !== d.id) return;
      drag = null;
      if (!d.active) return;
      const { sheet } = d;
      const first = d.recent[0];
      const last = d.recent[d.recent.length - 1];
      const v = first && last && last.t > first.t ? (last.y - first.y) / (last.t - first.t) : 0;
      const h = sheet.getBoundingClientRect().height;
      const dismiss = e.type !== 'pointercancel' && (v > 0.5 || (d.dy > 0 && d.dy > h * 0.3));
      if (dismiss) {
        sheet.style.transition = `transform ${DISMISS_MS}ms cubic-bezier(0.22, 1, 0.36, 1)`;
        sheet.style.transform = `translateY(${h}px)`;
        window.setTimeout(() => {
          const close = sheet.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
          if (close) close.click();
          else window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        }, DISMISS_MS - 40);
      } else {
        sheet.style.transition = 'transform 0.34s cubic-bezier(0.24, 1.34, 0.38, 1)';
        sheet.style.transform = '';
        window.setTimeout(() => (sheet.style.transition = ''), 360);
      }
    };

    host.addEventListener('pointerdown', onDown);
    host.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    return () => {
      host.removeEventListener('pointerdown', onDown);
      host.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
      endPeek();
    };
  }, [root]);
}
