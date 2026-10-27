import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ViewTransform } from '@linseed/engine';
import { INTENT_MS, PointerCapture } from '../../packages/app/src/input/PointerCapture';

/** A canvas stand-in: PointerCapture only listens for events and measures it. */
class FakeCanvas extends EventTarget {
  getBoundingClientRect() {
    return { left: 0, top: 0, width: 400, height: 800 };
  }
  setPointerCapture() {}
}

let t = 0;
function ptr(
  el: EventTarget,
  type: 'pointerdown' | 'pointermove' | 'pointerup' | 'pointercancel',
  id: number,
  x: number,
  y: number,
  extra: Record<string, unknown> = {},
) {
  const ev = new Event(type, { cancelable: true, bubbles: true });
  const props = {
    pointerId: id,
    pointerType: 'touch',
    clientX: x,
    clientY: y,
    width: 1,
    height: 1,
    pressure: 0.5,
    tiltX: 0,
    tiltY: 0,
    button: 0,
    buttons: type === 'pointerup' ? 0 : 1,
    timeStamp: t,
    ...extra,
  };
  for (const [k, v] of Object.entries(props)) Object.defineProperty(ev, k, { value: v });
  el.dispatchEvent(ev);
}

function setup(opts: { overlay?: boolean } = {}) {
  const el = new FakeCanvas();
  let view: ViewTransform = { scale: 1, rotation: 0, tx: 0, ty: 0 };
  const log = {
    begin: 0,
    extend: 0,
    end: 0,
    taps: 0,
    undo: 0,
    redo: 0,
    views: [] as ViewTransform[],
  };
  const cap = new PointerCapture(el as unknown as HTMLCanvasElement, {
    getView: () => view,
    setView: (v) => {
      view = v;
      log.views.push(v);
    },
    onStrokeBegin: () => log.begin++,
    onStrokeExtend: (s) => (log.extend += s.length),
    onStrokeEnd: () => log.end++,
    onTap: () => log.taps++,
    onTwoFingerTap: () => log.undo++,
    onThreeFingerTap: () => log.redo++,
    isOverlayOpen: () => opts.overlay ?? false,
    getBounds: () => ({ cw: 1000, ch: 1000, sw: 400, sh: 800 }),
  });
  return { el, cap, log, view: () => view };
}

beforeEach(() => {
  const win = Object.assign(new EventTarget(), {
    setTimeout: (...a: Parameters<typeof setTimeout>) => setTimeout(...a),
    clearTimeout: (id: number) => clearTimeout(id),
  });
  vi.stubGlobal('window', win);
  vi.stubGlobal(
    'document',
    Object.assign(new EventTarget(), { visibilityState: 'visible', hasFocus: () => true }),
  );
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) =>
    setTimeout(() => cb(performance.now()), 16),
  );
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'performance'],
  });
  t = 0;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const advance = (ms: number) => {
  t += ms;
  vi.advanceTimersByTime(ms);
};

describe('finger strokes', () => {
  it('a tap leaves a dab', () => {
    const { el, log } = setup();
    ptr(el, 'pointerdown', 1, 100, 100);
    advance(40);
    ptr(el, 'pointerup', 1, 100, 100);
    expect(log.begin).toBe(1);
    expect(log.end).toBe(1);
  });

  it('a stationary finger starts painting once the intent window has passed', () => {
    const { el, log } = setup();
    ptr(el, 'pointerdown', 1, 100, 100);
    advance(INTENT_MS + 5);
    expect(log.begin).toBe(1);
    ptr(el, 'pointerup', 1, 100, 100);
    expect(log.end).toBe(1);
  });

  it('a finger that moves starts at once and keeps the samples it buffered', () => {
    const { el, log } = setup();
    ptr(el, 'pointerdown', 1, 100, 100);
    advance(8);
    ptr(el, 'pointermove', 1, 103, 100);
    expect(log.begin).toBe(0);
    advance(8);
    ptr(el, 'pointermove', 1, 112, 100);
    expect(log.begin).toBe(1);
    expect(log.extend).toBe(2);
  });

  it('a second finger landing in the window makes a gesture, not a dab', () => {
    const { el, log } = setup();
    ptr(el, 'pointerdown', 1, 100, 300);
    advance(30);
    ptr(el, 'pointerdown', 2, 200, 300);
    advance(60);
    ptr(el, 'pointerup', 1, 100, 300);
    ptr(el, 'pointerup', 2, 200, 300);
    expect(log.begin).toBe(0);
    expect(log.end).toBe(0);
    expect(log.undo).toBe(1);
  });

  it('a second finger after the stroke began ends it and starts a gesture', () => {
    const { el, log } = setup();
    ptr(el, 'pointerdown', 1, 100, 300);
    advance(INTENT_MS + 10);
    ptr(el, 'pointerdown', 2, 200, 300);
    expect(log.begin).toBe(1);
    expect(log.end).toBe(1);
  });

  it('a cancelled touch leaves nothing behind', () => {
    const { el, log } = setup();
    ptr(el, 'pointerdown', 1, 100, 100);
    advance(20);
    ptr(el, 'pointercancel', 1, 100, 100);
    advance(200);
    expect(log.begin).toBe(0);
  });

  it('with a panel open a still tap only dismisses it', () => {
    const { el, log } = setup({ overlay: true });
    ptr(el, 'pointerdown', 1, 100, 100);
    advance(150);
    ptr(el, 'pointerup', 1, 100, 100);
    expect(log.begin).toBe(0);
    expect(log.taps).toBe(1);
  });

  it('with a panel open a drag still paints', () => {
    const { el, log } = setup({ overlay: true });
    ptr(el, 'pointerdown', 1, 100, 100);
    advance(10);
    ptr(el, 'pointermove', 1, 130, 100);
    expect(log.begin).toBe(1);
  });
});

describe('two-finger gestures', () => {
  it('pinch zooms about the fingers with no jump when it engages', () => {
    const { el, view, log } = setup();
    ptr(el, 'pointerdown', 1, 150, 400);
    ptr(el, 'pointerdown', 2, 250, 400);
    advance(16);
    // Just past the dead zone: the view catches up rather than jumping.
    ptr(el, 'pointermove', 1, 140, 400);
    expect(Math.abs(view().scale - 1)).toBeLessThan(0.06);
    advance(16);
    ptr(el, 'pointermove', 1, 90, 400);
    ptr(el, 'pointermove', 2, 310, 400);
    expect(view().scale).toBeGreaterThan(1.5);
    expect(log.undo).toBe(0);
  });

  it('a fast pinch stops dead when the fingers lift: no glide, no bounce', () => {
    const { el, view } = setup();
    ptr(el, 'pointerdown', 1, 150, 400);
    ptr(el, 'pointerdown', 2, 250, 400);
    for (let i = 1; i <= 6; i++) {
      advance(8);
      ptr(el, 'pointermove', 1, 150 - i * 30, 400 + i * 20);
      ptr(el, 'pointermove', 2, 250 + i * 30, 400 + i * 20);
    }
    const lifted = { ...view() };
    ptr(el, 'pointerup', 1, 0, 0);
    ptr(el, 'pointerup', 2, 0, 0);
    advance(500);
    expect(view()).toEqual(lifted);
  });

  it('a trackpad pinch zooms at once, 1:1, even though its wheelDelta looks like a notch', () => {
    const { el, view } = setup();
    const ev = new Event('wheel', { cancelable: true });
    const props = { deltaX: 0, deltaY: -10, deltaMode: 0, wheelDeltaY: 120, ctrlKey: true };
    for (const [k, v] of Object.entries({ ...props, clientX: 100, clientY: 100 }))
      Object.defineProperty(ev, k, { value: v });
    el.dispatchEvent(ev);
    // Applied in the event itself, no glide: e^(10/100).
    expect(view().scale).toBeCloseTo(Math.exp(0.1), 6);
  });

  it('two fingers moving together pan, even though their events arrive one at a time', () => {
    const { el, view } = setup();
    ptr(el, 'pointerdown', 1, 100, 400);
    ptr(el, 'pointerdown', 2, 160, 400);
    advance(16);
    for (let i = 1; i <= 4; i++) {
      ptr(el, 'pointermove', 2, 160 + i * 40, 400);
      ptr(el, 'pointermove', 1, 100 + i * 40, 400);
      advance(16);
    }
    expect(view().scale).toBeCloseTo(1, 6);
    expect(view().tx).toBeCloseTo(160, 6);
  });

  it('a pinch does not turn an upright canvas by a few degrees', () => {
    const { el, view } = setup();
    ptr(el, 'pointerdown', 1, 150, 400);
    ptr(el, 'pointerdown', 2, 250, 400);
    ptr(el, 'pointermove', 1, 100, 400);
    advance(16);
    ptr(el, 'pointermove', 1, 90, 405);
    ptr(el, 'pointermove', 2, 310, 395);
    expect(view().rotation).toBe(0);
  });

  it('a deliberate rotation goes through', () => {
    const { el, view } = setup();
    ptr(el, 'pointerdown', 1, 150, 400);
    ptr(el, 'pointerdown', 2, 250, 400);
    ptr(el, 'pointermove', 1, 100, 400);
    advance(16);
    // The pair turns by ~30°.
    ptr(el, 'pointermove', 1, 163, 375);
    ptr(el, 'pointermove', 2, 237, 425);
    expect(Math.abs(view().rotation)).toBeGreaterThan(0.3);
  });

  it('three fingers tapped together redo', () => {
    const { el, log } = setup();
    ptr(el, 'pointerdown', 1, 100, 400);
    ptr(el, 'pointerdown', 2, 200, 400);
    advance(20);
    ptr(el, 'pointerdown', 3, 300, 400);
    advance(60);
    ptr(el, 'pointerup', 1, 100, 400);
    ptr(el, 'pointerup', 2, 200, 400);
    ptr(el, 'pointerup', 3, 300, 400);
    expect(log.redo).toBe(1);
    expect(log.undo).toBe(0);
  });

  it('a slow two-finger press is not a tap', () => {
    const { el, log } = setup();
    ptr(el, 'pointerdown', 1, 100, 400);
    ptr(el, 'pointerdown', 2, 200, 400);
    advance(600);
    ptr(el, 'pointerup', 1, 100, 400);
    ptr(el, 'pointerup', 2, 200, 400);
    expect(log.undo).toBe(0);
  });

  it('the finger left after a gesture does not paint or pan', () => {
    const { el, log, view } = setup();
    ptr(el, 'pointerdown', 1, 100, 400);
    ptr(el, 'pointerdown', 2, 200, 400);
    ptr(el, 'pointermove', 1, 60, 400);
    advance(16);
    ptr(el, 'pointermove', 1, 20, 400);
    ptr(el, 'pointerup', 2, 200, 400);
    const before = view();
    advance(16);
    ptr(el, 'pointermove', 1, 300, 500);
    expect(view()).toEqual(before);
    advance(200);
    expect(log.begin).toBe(0);
  });
});

describe('pencil and palms', () => {
  it('fingers landing while the pencil is down do not end its stroke', () => {
    const { el, log } = setup();
    ptr(el, 'pointerdown', 9, 100, 100, { pointerType: 'pen', pressure: 0.4 });
    ptr(el, 'pointerdown', 1, 300, 600);
    ptr(el, 'pointerdown', 2, 340, 600);
    advance(500);
    expect(log.begin).toBe(1);
    expect(log.end).toBe(0);
    ptr(el, 'pointerup', 9, 100, 100, { pointerType: 'pen' });
    expect(log.end).toBe(1);
  });

  it('the pencil landing drops a finger stroke in progress', () => {
    const { el, log } = setup();
    ptr(el, 'pointerdown', 1, 100, 100);
    advance(INTENT_MS + 10);
    ptr(el, 'pointerdown', 9, 200, 200, { pointerType: 'pen' });
    expect(log.end).toBe(1);
    expect(log.begin).toBe(2);
  });

  it('a wide contact is a palm', () => {
    const { el, log } = setup();
    ptr(el, 'pointerdown', 1, 100, 100, { width: 80, height: 80 });
    advance(200);
    ptr(el, 'pointermove', 1, 150, 150, { width: 80, height: 80 });
    expect(log.begin).toBe(0);
  });

  it('with fingers set to navigate, a drag pans and a quick tap is a tap', () => {
    const { el, cap, log, view } = setup();
    cap.fingerPaints = false;
    ptr(el, 'pointerdown', 1, 100, 100);
    advance(16);
    ptr(el, 'pointermove', 1, 160, 130);
    expect(view().tx).toBe(60);
    expect(view().ty).toBe(30);
    ptr(el, 'pointerup', 1, 160, 130);
    ptr(el, 'pointerdown', 1, 200, 200);
    advance(50);
    ptr(el, 'pointerup', 1, 200, 200);
    expect(log.taps).toBe(1);
    expect(log.begin).toBe(0);
  });
});
