/**
 * CPU twin of the ink wash (ink_deposit.wgsl, wash_step.wgsl, wash_lay.wgsl): water and suspended ink
 * spreading through the paper, ink fixing into the fibres. Same order, same arithmetic: each step reads
 * a snapshot of the state and writes the live one; the caught ink joins the film once per advance, as
 * wash_lay does once per frame.
 */
import { WASH, granulation, inkAbsorb, inkHueLock, inkStrength } from '../stroke/wash';
import type { PigmentMath, RGB } from '../pigment/PigmentMath';
import { beadSurface, waterResist } from '../stroke/media';

const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smoothstep = (e0: number, e1: number, x: number) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
/** deposit.wgsl GROUND */
const GROUND: RGB = [0.82, 0.78, 0.7];
/** 8 neighbours: orthogonal at full weight, diagonal at half (a rounder spread on a square grid). */
const NB: readonly [number, number, number][] = [
  [1, 0, 1],
  [-1, 0, 1],
  [0, 1, 1],
  [0, -1, 1],
  [1, 1, 0.5],
  [-1, 1, 0.5],
  [1, -1, 0.5],
  [-1, -1, 0.5],
];

/** Share of the suspended ink that goes with water flowing into a pixel holding `w` µm of water. */
const carry = (w: number) => (w > WASH.WET ? WASH.CARRY : WASH.CARRY_FRONT);

/** Film planes the fixed ink is written into (CpuPipeline's). */
export interface FilmPlanes {
  paint: Float32Array;
  height: Float32Array;
  phys: Float32Array;
  /** relief, absorbency, tone, fibre connectivity */
  substrate: Float32Array;
  kCov: number;
  scatterLen: number;
}

export class CpuWash {
  /** water, µm */
  readonly W: Float32Array;
  /** suspended ink solids, µm */
  readonly S: Float32Array;
  /** fixed ink not yet added to the film, µm */
  readonly F: Float32Array;
  /** masstone (linear rgb) and hiding of the suspended ink */
  readonly M: Float32Array;
  private readonly sW: Float32Array;
  private readonly sS: Float32Array;
  private readonly sM: Float32Array;
  /** Pixels that may hold water (inclusive), or null when the paper is dry. */
  private box: { x0: number; y0: number; x1: number; y1: number } | null = null;
  private clock = 0;

  constructor(
    readonly w: number,
    readonly h: number,
    private readonly pigment: PigmentMath,
  ) {
    const n = w * h;
    this.W = new Float32Array(n);
    this.S = new Float32Array(n);
    this.F = new Float32Array(n);
    this.M = new Float32Array(n * 4);
    this.sW = new Float32Array(n);
    this.sS = new Float32Array(n);
    this.sM = new Float32Array(n * 4);
    this.seal = new Float32Array(n).fill(1);
    this.bead = new Float32Array(n);
  }

  get wet(): boolean {
    return this.box !== null;
  }

  /**
   * ink_deposit.wgsl: an ink brush lays `liquid` µm of ink and water at pixel q. `water` is the water
   * fraction of what the hair carries (0 ink from the stone .. 1 clean water), `dense` how much thicker a hair
   * running dry lays it.
   */
  deposit(q: number, liquid: number, water: number, pig: RGB, hiding: number, dense = 1): void {
    if (liquid <= 0) return;
    const solids = liquid * inkStrength(water) * WASH.SOLIDS * dense;
    const s0 = this.S[q]!;
    if (solids > 0) {
      const m = s0 > 1e-6 ? this.pigment.mix(this.mrgb(q), s0, pig, solids) : pig;
      const o = q * 4;
      this.M[o] = m[0];
      this.M[o + 1] = m[1];
      this.M[o + 2] = m[2];
      this.M[o + 3] = (this.M[o + 3]! * s0 + hiding * solids) / (s0 + solids);
    }
    this.W[q] = this.W[q]! + liquid;
    this.S[q] = s0 + solids;
    const x = q % this.w;
    const y = (q - x) / this.w;
    this.grow(x, y);
  }

  private mrgb(q: number, src = this.M): RGB {
    return [src[q * 4]!, src[q * 4 + 1]!, src[q * 4 + 2]!];
  }

  private grow(x: number, y: number): void {
    const r = WASH.REACH;
    const b = this.box;
    const x0 = Math.max(0, x - r),
      y0 = Math.max(0, y - r),
      x1 = Math.min(this.w - 1, x + r),
      y1 = Math.min(this.h - 1, y + r);
    if (!b) this.box = { x0, y0, x1, y1 };
    else {
      b.x0 = Math.min(b.x0, x0);
      b.y0 = Math.min(b.y0, y0);
      b.x1 = Math.max(b.x1, x1);
      b.y1 = Math.max(b.y1, y1);
    }
    this.clock = 0;
  }

  /** Advance the wash by `seconds` of document time (whole steps of 1 / WASH.HZ), then lay. */
  advance(seconds: number, film: FilmPlanes): void {
    if (!this.box) return;
    let steps = Math.round(seconds * WASH.HZ);
    let final = false;
    this.readFilm(film);
    while (steps-- > 0) {
      this.clock += 1 / WASH.HZ;
      final = this.clock >= WASH.SECONDS;
      this.step();
      if (final) break;
    }
    const wet = this.layAll(film, final);
    // Nothing left to move: the paper is dry, the wash is over.
    if (final || !wet) {
      if (!final) this.layAll(film, true);
      this.box = null;
    }
  }

  /** Let the wash run until the paper is dry (or the wash time is up). */
  settle(film: FilmPlanes): void {
    while (this.box) this.advance(0.25, film);
  }

  /** 1 − water_resist of the film at a pixel, and its bead surface, for the step being run. */
  private readonly seal: Float32Array;
  private readonly bead: Float32Array;

  /** Substrate of the twin: set by CpuPipeline. */
  substrate: Float32Array = new Float32Array(0);

  /* ---- wash_step.wgsl ----------------------------------------------- */

  /**
   * wash_step reads the film once per tile: what sheds water seals the paper and raises the surface the water
   * sees. The film only changes when ink is laid, after the steps of an advance.
   */
  private readFilm(film: FilmPlanes): void {
    const b = this.box!;
    const { w } = this;
    for (let y = Math.max(0, b.y0 - 1); y <= Math.min(this.h - 1, b.y1 + 1); y++)
      for (let x = Math.max(0, b.x0 - 1); x <= Math.min(w - 1, b.x1 + 1); x++) {
        const i = y * w + x;
        const r = waterResist(film.height[i]!, film.phys[i * 4 + 1]!);
        this.seal[i] = 1 - r;
        this.bead[i] = beadSurface(x, y, r);
      }
  }

  private step(): void {
    const b = this.box!;
    const { w } = this;
    const U = this.substrate;
    const seal = this.seal;
    const dt = 1 / WASH.HZ;
    this.sW.set(this.W);
    this.sS.set(this.S);
    this.sM.set(this.M);
    const sW = this.sW,
      sS = this.sS,
      sM = this.sM;
    const inBox = (x: number, y: number) => x >= b.x0 && y >= b.y0 && x <= b.x1 && y <= b.y1;
    for (let y = b.y0; y <= b.y1; y++) {
      for (let x = b.x0; x <= b.x1; x++) {
        const i = y * w + x;
        const Wi = sW[i]!;
        const Si = sS[i]!;
        // Dry paper with no wet neighbour: nothing moves, nothing fixes.
        let anyWet = Wi > WASH.WET || Si > 0;
        for (let n = 0; n < 8 && !anyWet; n++) {
          const nx = x + NB[n]![0],
            ny = y + NB[n]![1];
          anyWet = inBox(nx, ny) && sW[ny * w + nx]! > WASH.WET;
        }
        if (!anyWet) continue;
        let dW = 0;
        let sOut = 0;
        let sIn = 0;
        let dry = 0;
        // Colour of the ink flowing in, weighted by amount (linear: the particles do not react).
        let mr = 0,
          mg = 0,
          mb = 0,
          mh = 0;
        for (let n = 0; n < 8; n++) {
          const [dx, dy, k] = NB[n]!;
          const nx = x + dx,
            ny = y + dy;
          if (!inBox(nx, ny)) continue;
          const j = ny * w + nx;
          const Wj = sW[j]!;
          if (n < 4 && Wj <= WASH.WET) dry += 0.25;
          if (Wi <= WASH.WET && Wj <= WASH.WET) continue;
          const f = this.rate(j, i, k) - this.rate(i, j, k);
          if (f === 0) continue;
          dW += f;
          if (f > 0) {
            // In from j, carrying its ink.
            const s = f * carry(Wi) * (sS[j]! / Math.max(Wj, 1e-4));
            if (s > 0) {
              mr += sM[j * 4]! * s;
              mg += sM[j * 4 + 1]! * s;
              mb += sM[j * 4 + 2]! * s;
              mh += sM[j * 4 + 3]! * s;
              sIn += s;
            }
          } else {
            sOut += -f * carry(Wj) * (Si / Math.max(Wi, 1e-4));
          }
        }
        const sKeep = Math.max(0, Si - sOut);
        const s1 = sKeep + sIn;
        const o = i * 4;
        if (sIn > 0) {
          this.M[o] = (sM[o]! * sKeep + mr) / s1;
          this.M[o + 1] = (sM[o + 1]! * sKeep + mg) / s1;
          this.M[o + 2] = (sM[o + 2]! * sKeep + mb) / s1;
          this.M[o + 3] = (sM[o + 3]! * sKeep + mh) / s1;
        }
        // Evaporation and fixation, on the water the flow left.
        const sl = seal[i]!;
        const a = inkAbsorb(U[o + 1]!) * sl;
        let W1 = Math.max(
          0,
          Wi + dW - dt * (WASH.EVAP + WASH.SINK * a) * (1 + WASH.EDGE_EVAP * dry),
        );
        const gran = 1 + WASH.GRAIN * granulation(this.M[o + 3]!, this.mrgb(i)) * (0.5 - U[o]!) * 2;
        // Long fibres catch more of the passing ink: the halo is feathered along them.
        const fibre = 0.4 + 1.2 * U[o + 3]!;
        // wash_step: wax coats the fibres; ink is caught on it only where the water dries.
        const kfix =
          (WASH.FIX_ABSORB * a + WASH.FIX_EDGE / (W1 + WASH.EDGE_W0)) *
          Math.max(gran, 0) *
          fibre *
          sl;
        let dep = s1 * (1 - Math.exp(-kfix * dt));
        if (W1 <= WASH.WET) {
          dep = s1;
          W1 = 0;
        }
        this.W[i] = W1;
        this.S[i] = s1 - dep;
        this.F[i] = this.F[i]! + dep;
      }
    }
  }

  /**
   * Water flowing from `src` to `dst` in one step (≥ 0). A wet fibre takes water from a wetter neighbour
   * in proportion to the difference; a dry one only once the water next to it stands higher than its
   * pinning threshold (surface tension at the front), which is lower along well-connected fibres and on
   * absorbent paper. Glue slows dense ink; standing water runs towards the hollows of the paper.
   */
  private rate(src: number, dst: number, k: number): number {
    const Ws = this.sW[src]!;
    if (Ws <= WASH.WET) return 0;
    const U = this.substrate;
    const fs = U[src * 4 + 3]!,
      fd = U[dst * 4 + 3]!;
    // wash_step: a film that sheds water seals the paper under it and raises the surface the water sees.
    const ad = inkAbsorb(U[dst * 4 + 1]!) * this.seal[dst]!;
    const Wd = this.sW[dst]!;
    const level = Wd > WASH.WET ? Wd : (WASH.PIN * (0.2 + 4 * (1 - fd))) / (0.25 + ad);
    // Never more head than the water there is to push.
    const head = Math.min(
      Ws -
        level +
        WASH.GRAVITY * (U[src * 4]! - U[dst * 4]!) +
        WASH.BEAD * (this.bead[src]! - this.bead[dst]!),
      Ws,
    );
    if (head <= 0) return 0;
    const perm = 0.5 * (fs + fd) * (0.3 + 0.7 * ad);
    const conc = this.sS[src]! / Ws;
    const glue = 1 / (1 + (WASH.GLUE * conc) / WASH.GLUE_REF);
    return WASH.FLOW * k * perm * glue * head;
  }

  /* ---- wash_lay.wgsl ------------------------------------------------ */

  /**
   * Caught ink thick enough to record joins the film; on paper that has dried, or on the final step,
   * what is left, unless it is too little to see (a trace laid at half-float resolution would only add
   * a grey rim). Returns whether any water or suspended ink is left.
   */
  private layAll(film: FilmPlanes, final: boolean): boolean {
    let left = false;
    const b = this.box!;
    const { w } = this;
    const P = film.paint,
      H = film.height,
      Q = film.phys;
    for (let y = b.y0; y <= b.y1; y++) {
      for (let x = b.x0; x <= b.x1; x++) {
        const i = y * w + x;
        if (final) {
          this.F[i] = this.F[i]! + this.S[i]!;
          this.S[i] = 0;
          this.W[i] = 0;
        }
        const dry = this.W[i]! <= WASH.WET && this.S[i]! <= 0;
        if (!dry) left = true;
        const F = this.F[i]!;
        if (F <= 0) continue;
        const t = (F * this.M[i * 4 + 3]! * WASH.HIDING) / film.scatterLen;
        if (t >= WASH.LAYER_T || (dry && t >= WASH.LAYER_T * 0.05)) {
          this.lay(i, F, film, P, H, Q);
          this.F[i] = 0;
        } else if (dry) this.F[i] = 0;
      }
    }
    return left;
  }

  /** The fixed ink joins the film: a thin, dry, permanent stain over what is there. */
  private lay(
    i: number,
    dep: number,
    film: FilmPlanes,
    P: Float32Array,
    H: Float32Array,
    Q: Float32Array,
  ): void {
    const cov = P[i * 4 + 3]!;
    const hOld = H[i]!;
    const hide = this.M[i * 4 + 3]! * WASH.HIDING;
    const backing: RGB = [
      mix(GROUND[0], P[i * 4]!, cov),
      mix(GROUND[1], P[i * 4 + 1]!, cov),
      mix(GROUND[2], P[i * 4 + 2]!, cov),
    ];
    // Ink stains every fibre it reaches: the tone is in how much fixed there, not in how much of the
    // pixel it covers. The film colour is the stain over whatever was there, at full coverage.
    const m = this.mrgb(i);
    const layered = inkHueLock(
      backing,
      this.pigment.layer(backing, m, (dep * hide) / film.scatterLen),
      m,
    );
    P[i * 4] = layered[0];
    P[i * 4 + 1] = layered[1];
    P[i * 4 + 2] = layered[2];
    P[i * 4 + 3] = 1;
    // The stain adds almost no height: no ridge at its edge, no contact shadow round it.
    const dh = dep * WASH.RELIEF;
    const h = hOld + dh;
    H[i] = h;
    const filmHiding = Math.max(Q[i * 4 + 3]!, 0.2);
    // Dry and locked in the fibres: no wet film for later strokes to move.
    Q[i * 4] = Q[i * 4]! * (hOld / h);
    Q[i * 4 + 1] = Q[i * 4 + 1]! * (hOld / h);
    // Dense ink dries with the glue's soft sheen, a pale wash as matte as the paper.
    Q[i * 4 + 2] = mix(Q[i * 4 + 2]!, mix(0.88, 0.5, smoothstep(0.3, 3, dep)), dh / h);
    Q[i * 4 + 3] = (filmHiding * hOld + hide * dh) / h;
  }

  clear(): void {
    this.W.fill(0);
    this.S.fill(0);
    this.F.fill(0);
    this.box = null;
  }
}
