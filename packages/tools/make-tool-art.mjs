// Draws the radiographs of the pencil, oil pastel and ink tools for the tool box, in the same film as the brushes
// in packages/app/public/tools/: one 60 × 300 mm frame per tool, working end up, centred on x = 30, every part a
// tint of #f2f3f1 whose opacity is how dense it is (wood and plastic faint, wax and graphite brighter, steel
// brightest), softened by a slight blur.
//
//   node packages/tools/make-tool-art.mjs [id ...]
//
// Writes packages/app/public/tools/<id>.svg for the tools listed below; the oil brushes are left alone.
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const OUT = fileURLToPath(new URL('../app/public/tools/', import.meta.url));
const INK = '#f2f3f1';
const C = 30;
const f = (n) => +n.toFixed(2);

/** A seeded random, so the drawings come out the same every time. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function svg(id, body) {
  const a = `a${id.replace(/-/g, '')}`;
  const defs =
    `<filter id="${a}-s" x="-20%" y="-5%" width="140%" height="110%"><feGaussianBlur stdDeviation="0.28"></feGaussianBlur></filter>` +
    `<filter id="${a}-h" x="-30%" y="-10%" width="160%" height="120%"><feGaussianBlur stdDeviation="0.8"></feGaussianBlur></filter>` +
    `<linearGradient id="${a}-rod" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${INK}" stop-opacity=".05"></stop><stop offset=".5" stop-color="${INK}" stop-opacity=".24"></stop><stop offset="1" stop-color="${INK}" stop-opacity=".05"></stop></linearGradient>` +
    `<linearGradient id="${a}-tube" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${INK}" stop-opacity=".95"></stop><stop offset=".14" stop-color="${INK}" stop-opacity=".62"></stop><stop offset=".5" stop-color="${INK}" stop-opacity=".4"></stop><stop offset=".86" stop-color="${INK}" stop-opacity=".62"></stop><stop offset="1" stop-color="${INK}" stop-opacity=".95"></stop></linearGradient>` +
    `<linearGradient id="${a}-wax" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="${INK}" stop-opacity=".62"></stop><stop offset=".2" stop-color="${INK}" stop-opacity=".4"></stop><stop offset=".55" stop-color="${INK}" stop-opacity=".3"></stop><stop offset=".85" stop-color="${INK}" stop-opacity=".4"></stop><stop offset="1" stop-color="${INK}" stop-opacity=".62"></stop></linearGradient>`;
  const ctx = {
    rod: `url(#${a}-rod)`,
    tube: `url(#${a}-tube)`,
    wax: `url(#${a}-wax)`,
    halo: `url(#${a}-h)`,
  };
  return `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="1200" viewBox="0 0 60 300"><defs>${defs}</defs><g filter="url(#${a}-s)">${body(ctx).join('')}</g></svg>`;
}

const fill = (d, o, extra = '') =>
  `<path d="${d}" fill="${INK}" fill-opacity="${o}"${extra}></path>`;
const paint = (d, url) => `<path d="${d}" fill="${url}"></path>`;
const line = (d, o, w = 0.25) =>
  `<path d="${d}" fill="none" stroke="${INK}" stroke-opacity="${o}" stroke-width="${w}" stroke-linecap="round"></path>`;
const dark = (d, o) => `<path d="${d}" fill="#000" fill-opacity="${o}"></path>`;

/** A polygon through points. */
const poly = (pts) => `M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join(' L')} Z`;
/** A straight bar, with an optional rounded far end. */
const bar = (x0, x1, y0, y1, round = 0) =>
  round
    ? `M${f(x0)} ${f(y0)} H${f(x1)} V${f(y1 - round)} Q${f(x1)} ${f(y1)} ${f((x0 + x1) / 2)} ${f(y1)} Q${f(x0)} ${f(y1)} ${f(x0)} ${f(y1 - round)} Z`
    : `M${f(x0)} ${f(y0)} H${f(x1)} V${f(y1)} H${f(x0)} Z`;
/** A tapering body from (w0 at y0) to (w1 at y1), centred. */
const taper = (w0, w1, y0, y1, round = 0) => {
  const a = C - w0 / 2,
    b = C + w0 / 2,
    c = C + w1 / 2,
    d = C - w1 / 2;
  return round
    ? `M${f(a)} ${f(y0)} L${f(b)} ${f(y0)} L${f(c)} ${f(y1 - round)} Q${f(c)} ${f(y1)} ${C} ${f(y1)} Q${f(d)} ${f(y1)} ${f(d)} ${f(y1 - round)} Z`
    : poly([
        [a, y0],
        [b, y0],
        [c, y1],
        [d, y1],
      ]);
};

/** A handle or barrel: faint, brighter down the middle, with the grain or seam running along it. */
function rod(c, w0, w1, y0, y1, grain = 4, seed = 1) {
  const r = rng(seed);
  const out = [paint(taper(w0, w1, y0, y1, Math.min(w1, 3)), c.rod)];
  for (let i = 0; i < grain; i++) {
    const u = (i + 0.5) / grain - 0.5 + (r() - 0.5) * 0.12;
    out.push(
      line(`M${f(C + u * w0 * 0.8)} ${f(y0 + 4)} L${f(C + u * w1 * 0.8)} ${f(y1 - 4)}`, 0.06, 0.35),
    );
  }
  return out;
}

/** A metal sleeve: bright edges, a crimp line across. */
function tube(c, w0, w1, y0, y1, crimps = [0.15]) {
  const out = [paint(taper(w0, w1, y0, y1), c.tube)];
  for (const k of crimps) {
    const y = y0 + (y1 - y0) * k;
    const w = w0 + (w1 - w0) * k;
    out.push(
      line(
        `M${f(C - w / 2 + 0.03)} ${f(y)} Q${C} ${f(y + 0.5)} ${f(C + w / 2 - 0.03)} ${f(y)}`,
        0.9,
        0.8,
      ),
    );
  }
  return out;
}

/** A tuft of hair from a ferrule of width `w` at `base` to a tip at `tip`; `shape` gives the half width at t. */
function hair(c, w, tip, base, shape, n, seed, o = 0.16) {
  const r = rng(seed);
  const out = [];
  const outline = [];
  const steps = 24;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    outline.push([C + shape(t) * (w / 2), tip + (base - tip) * t]);
  }
  for (let i = steps; i >= 0; i--) {
    const t = i / steps;
    outline.push([C - shape(t) * (w / 2), tip + (base - tip) * t]);
  }
  out.push(fill(poly(outline), 0.13, ` filter="${c.halo}"`));
  for (let i = 0; i < n; i++) {
    const u = (r() * 2 - 1) * 0.92;
    const start = 0.02 + r() * 0.18;
    const pts = [];
    for (let k = 0; k <= 8; k++) {
      const t = start + (1 - start) * (k / 8);
      pts.push([C + u * shape(t) * (w / 2), tip + (base - tip) * t]);
    }
    out.push(line(`M${pts.map(([x, y]) => `${f(x)} ${f(y)}`).join(' L')}`, o, 0.25));
  }
  out.push(fill(poly(outline), 0.1));
  return out;
}

/* ---- pencils ------------------------------------------------------ */

/**
 * A wooden pencil, sharpened: the hexagonal barrel, the cone of shaved wood with its scalloped edge, and the lead
 * running all the way through it (the brightest part of the film, as graphite is denser than cedar). `dense` is how
 * much the lead shows, softer grades carrying more graphite; a `blunt` point is worn round; `grade` is the foil
 * stamp on the barrel, denser than the lacquer, so the grades tell apart at a glance.
 */
function pencil(
  id,
  { lead, point, cone = 18, round = false, grainy = false, blunt = false, dense = 0.72, grade, seed },
) {
  return svg(id, (c) => {
    const W = 7.2;
    const top = 44; // the shaved edge
    const coneTip = top - cone; // where the wood ends and bare lead starts
    const tip = coneTip - point;
    const r = rng(seed);
    const out = [];
    // Barrel: faint wood, hexagon facets as two lines (a round barrel has none).
    out.push(paint(bar(C - W / 2, C + W / 2, top, 290, 1.2), c.rod));
    if (!round)
      for (const u of [-0.22, 0.22])
        out.push(line(`M${f(C + u * W)} ${top + 2} L${f(C + u * W)} 288`, 0.1, 0.3));
    // Lacquer: the edges of the barrel catch a little more.
    out.push(line(`M${f(C - W / 2 + 0.15)} ${top} V289`, 0.18, 0.3));
    out.push(line(`M${f(C + W / 2 - 0.15)} ${top} V289`, 0.18, 0.3));
    // Shaved cone, with the scallops the blade leaves at the lacquer.
    const scallop = [];
    const k = 6;
    for (let i = 0; i <= k; i++) {
      const x = C - W / 2 + (W * i) / k;
      scallop.push([x, top + (i % 2 ? -1.2 - r() * 0.6 : 0.2)]);
    }
    const coneD =
      `M${f(C - lead / 2 - 0.15)} ${f(coneTip)} L${f(C + lead / 2 + 0.15)} ${f(coneTip)} ` +
      scallop
        .slice()
        .reverse()
        .map(([x, y]) => `L${f(x)} ${f(y)}`)
        .join(' ') +
      ' Z';
    out.push(fill(coneD, 0.2));
    out.push(fill(coneD, 0.1, ` filter="${c.halo}"`));
    // Knife facets on the cone.
    for (let i = 0; i < 4; i++) {
      const x = C - W / 2 + W * (0.15 + 0.23 * i + (r() - 0.5) * 0.06);
      out.push(
        line(`M${f(x)} ${f(top - 0.8)} L${f(C + (x - C) * 0.25)} ${f(coneTip + 1)}`, 0.14, 0.22),
      );
    }
    // The lead through the wood.
    out.push(fill(bar(C - lead / 2, C + lead / 2, coneTip, 289), 0.2 + 0.2 * dense));
    // The bare point.
    const pointD = blunt
      ? `M${f(C - lead / 2)} ${f(coneTip)} L${f(C + lead / 2)} ${f(coneTip)} L${f(C + lead * 0.26)} ${f(tip + 0.9)} Q${C} ${f(tip - 0.5)} ${f(C - lead * 0.26)} ${f(tip + 0.9)} Z`
      : grainy
      ? poly([
          [C - lead / 2, coneTip],
          [C + lead / 2, coneTip],
          [C + lead * 0.22, tip + 0.6],
          [C + 0.15, tip],
          [C - 0.3, tip + 0.3],
          [C - lead * 0.28, tip + 1.2],
        ])
      : poly([
          [C - lead / 2, coneTip],
          [C + lead / 2, coneTip],
          [C + 0.18, tip + 0.3],
          [C - 0.18, tip + 0.3],
        ]);
    out.push(fill(pointD, dense));
    out.push(fill(pointD, 0.2, ` filter="${c.halo}"`));
    if (grainy)
      for (let i = 0; i < 9; i++)
        out.push(
          fill(
            `M${f(C + (r() - 0.5) * lead * 0.8)} ${f(coneTip - r() * point * 0.8)} m-0.2 0 a0.2 0.2 0 1 0 0.4 0 a0.2 0.2 0 1 0 -0.4 0`,
            0.5,
          ),
        );
    // The polish the paper leaves on the point.
    out.push(
      line(`M${f(C - lead * 0.18)} ${f(coneTip - 0.5)} L${f(C - 0.05)} ${f(tip + 1)}`, 0.5, 0.3),
    );
    // The grade, stamped along the barrel just below the shaving, reading up the pencil.
    if (grade)
      out.push(
        `<text x="${C}" y="${top + 13}" transform="rotate(-90 ${C} ${top + 13})" text-anchor="middle" dominant-baseline="central" font-family="Helvetica, Arial, sans-serif" font-weight="700" font-size="5.2" letter-spacing="0.3" fill="${INK}" fill-opacity="0.78">${grade}</text>`,
        `<path d="M${f(C - W / 2 + 0.6)} ${top + 21} H${f(C + W / 2 - 0.6)}" fill="none" stroke="${INK}" stroke-opacity="0.42" stroke-width="0.5"></path>`,
      );
    return out;
  });
}

/** A woodless graphite block in its thin lacquer skin, its end worn to a slanted face. */
function graphiteStick(id) {
  return svg(id, (c) => {
    const W = 9;
    const out = [];
    const face = poly([
      [C - W / 2, 26],
      [C + W / 2, 18],
      [C + W / 2, 130],
      [C - W / 2, 130],
    ]);
    out.push(fill(face, 0.38));
    out.push(fill(face, 0.12, ` filter="${c.halo}"`));
    // The worn face: polished, brighter.
    out.push(
      fill(
        poly([
          [C - W / 2, 26],
          [C + W / 2, 18],
          [C + W / 2, 23],
          [C - W / 2, 31],
        ]),
        0.4,
      ),
    );
    // Lacquer skin, stopping short of the worn end.
    out.push(paint(bar(C - W / 2 - 0.25, C + W / 2 + 0.25, 40, 130, 1), c.tube));
    out.push(dark(bar(C - W / 2 + 0.6, C + W / 2 - 0.6, 41, 129), 0.18));
    // The printed band and the edges of the square section.
    out.push(line(`M${f(C - W / 2)} 60 H${f(C + W / 2)}`, 0.5, 0.5));
    out.push(line(`M${f(C - W / 2)} 63 H${f(C + W / 2)}`, 0.3, 0.3));
    for (const u of [-0.25, 0.25]) out.push(line(`M${f(C + u * W)} 27 V128`, 0.12, 0.3));
    return out;
  });
}

/* ---- oil pastels -------------------------------------------------- */

/**
 * A wax stick in its paper wrapper: the bare end worn round or slanted, the paper torn back from it, a seam down
 * its length.
 */
function waxStick(
  id,
  { W, top, bottom, wrapTop, end = 'round', crumbs = 0, cone = 0, bands = [], seed },
) {
  return svg(id, (c) => {
    const r = rng(seed);
    const out = [];
    let tipD;
    if (end === 'round') {
      tipD = `M${f(C - W / 2)} ${f(top + W * 0.45)} Q${f(C - W / 2 + 0.6)} ${f(top + 0.4)} ${f(C + 0.6)} ${f(top)} Q${f(C + W / 2 - 0.3)} ${f(top + 0.6)} ${f(C + W / 2)} ${f(top + W * 0.6)} L${f(C + W / 2)} ${f(bottom - 1.5)} Q${f(C + W / 2)} ${f(bottom)} ${C} ${f(bottom)} Q${f(C - W / 2)} ${f(bottom)} ${f(C - W / 2)} ${f(bottom - 1.5)} Z`;
    } else if (end === 'slant') {
      tipD = `M${f(C - W / 2)} ${f(top + W * 0.9)} Q${f(C)} ${f(top + W * 0.3)} ${f(C + W / 2)} ${f(top)} L${f(C + W / 2)} ${f(bottom - 1.5)} Q${f(C + W / 2)} ${f(bottom)} ${C} ${f(bottom)} Q${f(C - W / 2)} ${f(bottom)} ${f(C - W / 2)} ${f(bottom - 1.5)} Z`;
    } else if (end === 'cone') {
      tipD = `M${f(C - W / 2)} ${f(top + cone)} L${f(C - 1.4)} ${f(top + 0.8)} Q${C} ${f(top - 0.4)} ${f(C + 1.4)} ${f(top + 0.8)} L${f(C + W / 2)} ${f(top + cone)} L${f(C + W / 2)} ${f(bottom - 1.5)} Q${f(C + W / 2)} ${f(bottom)} ${C} ${f(bottom)} Q${f(C - W / 2)} ${f(bottom)} ${f(C - W / 2)} ${f(bottom - 1.5)} Z`;
    } else {
      // broken: jagged at both ends, worn flat on its side
      const jag = (y, dir) => {
        const p = [];
        for (let i = 0; i <= 5; i++) p.push([C - W / 2 + (W * i) / 5, y + dir * (r() * 1.6)]);
        return p;
      };
      const a = jag(top, -1);
      const b = jag(bottom, 1).reverse();
      tipD = poly([...a, ...b]);
    }
    out.push(paint(tipD, c.wax));
    out.push(fill(tipD, 0.1, ` filter="${c.halo}"`));
    // Wax is not homogeneous: faint mottling.
    for (let i = 0; i < 10; i++) {
      const x = C + (r() - 0.5) * W * 0.7;
      const y = top + 3 + r() * (bottom - top - 6);
      out.push(fill(`M${f(x)} ${f(y)} m-0.5 0 a0.5 0.9 0 1 0 1 0 a0.5 0.9 0 1 0 -1 0`, 0.06));
    }
    // Crumbs about to break off the worn edges.
    for (let i = 0; i < crumbs; i++) {
      const side = r() < 0.5 ? -1 : 1;
      const x = C + side * W * (0.38 + r() * 0.14);
      const y = top + W * 0.5 + r() * 6;
      const s = 0.25 + r() * 0.45;
      out.push(
        fill(
          `M${f(x)} ${f(y)} m-${f(s)} 0 a${f(s)} ${f(s * 0.8)} 0 1 0 ${f(2 * s)} 0 a${f(s)} ${f(s * 0.8)} 0 1 0 -${f(2 * s)} 0`,
          0.42,
        ),
      );
    }
    // A burnished face on the worn end.
    out.push(
      line(
        `M${f(C - W * 0.2)} ${f(top + 2.4)} Q${C} ${f(top + 1.2)} ${f(C + W * 0.25)} ${f(top + 1.8)}`,
        0.4,
        0.5,
      ),
    );
    if (wrapTop !== null) {
      // Paper: thin, but it doubles over at the seam and the torn edge.
      const torn = [];
      for (let i = 0; i <= 8; i++)
        torn.push([
          C - W / 2 - 0.3 + ((W + 0.6) * i) / 8,
          wrapTop + (i % 2 ? r() * 1.4 : -r() * 0.8),
        ]);
      const wrapD = poly([
        ...torn,
        [C + W / 2 + 0.3, bottom - 0.6],
        [C - W / 2 - 0.3, bottom - 0.6],
      ]);
      out.push(fill(wrapD, 0.1));
      out.push(line(`M${torn.map(([x, y]) => `${f(x)} ${f(y)}`).join(' L')}`, 0.45, 0.35));
      out.push(line(`M${f(C + W * 0.28)} ${f(wrapTop + 1)} V${f(bottom - 1)}`, 0.3, 0.4));
      out.push(line(`M${f(C - W / 2 - 0.2)} ${f(wrapTop + 1)} V${f(bottom - 1)}`, 0.22, 0.3));
      out.push(line(`M${f(C + W / 2 + 0.2)} ${f(wrapTop + 1)} V${f(bottom - 1)}`, 0.22, 0.3));
      for (const y of bands)
        out.push(fill(bar(C - W / 2 - 0.3, C + W / 2 + 0.3, y, y + 1.6), 0.16));
    }
    return out;
  });
}

/** A rubber-tipped colour shaper: a firm, smooth tip in a ferrule on a brush handle. */
function colourShaper(id) {
  return svg(id, (c) => {
    const out = [];
    out.push(...rod(c, 6.6, 5.2, 80, 290, 4, 11));
    out.push(...tube(c, 7.2, 6.8, 46, 81, [0.12, 0.88]));
    // The rubber: dense and smooth, no hairs; a soft taper to a rounded point.
    const tip = `M${f(C - 3.5)} 47 C${f(C - 3.8)} 38 ${f(C - 2.4)} 28 ${C} 22 C${f(C + 2.4)} 28 ${f(C + 3.8)} 38 ${f(C + 3.5)} 47 Z`;
    out.push(fill(tip, 0.36));
    out.push(fill(tip, 0.16, ` filter="${c.halo}"`));
    out.push(line(`M${f(C - 1.6)} 44 C${f(C - 1.8)} 36 ${f(C - 1)} 29 ${f(C - 0.2)} 25`, 0.4, 0.4));
    return out;
  });
}

/* ---- ink ---------------------------------------------------------- */

/**
 * A Chinese brush: a bamboo handle with its nodes, a horn or bone collar, and a tuft of hair that swells
 * into a belly and closes to a point. `head` is the tuft's width at its widest, `tip`/`base` where it
 * starts and meets the collar; `coarse` draws fewer, straighter, brighter hairs (stiff horse hair).
 */
function chineseBrush(id, { head, tip, base, handle, nodes, coarse = false, belly = 1, seed }) {
  return svg(id, (c) => {
    const out = [];
    const col = base + 12;
    out.push(...rod(c, handle, handle * 0.92, col, 285, 3, seed));
    for (const y of nodes) {
      out.push(
        line(`M${f(C - handle / 2)} ${y} Q${C} ${y + 1.2} ${f(C + handle / 2)} ${y}`, 0.32, 0.7),
      );
      out.push(
        line(
          `M${f(C - handle / 2)} ${y + 1.4} Q${C} ${y + 2.4} ${f(C + handle / 2)} ${y + 1.4}`,
          0.12,
          0.4,
        ),
      );
    }
    // Horn collar: denser than bamboo, not metal.
    const cw = Math.max(head * 0.95, handle + 0.6);
    out.push(fill(taper(cw, handle + 0.4, base, col), 0.3));
    out.push(
      line(
        `M${f(C - cw / 2)} ${base + 1} Q${C} ${base + 2.5} ${f(C + cw / 2)} ${base + 1}`,
        0.5,
        0.6,
      ),
    );
    const shape = (t) =>
      Math.sin(Math.min(1, t * (1.1 + 0.3 * belly)) * Math.PI * 0.5) ** (0.8 * belly) *
      (1 - 0.12 * t);
    out.push(...hair(c, head, tip, base + 1, shape, coarse ? 24 : 46, seed, coarse ? 0.3 : 0.15));
    if (coarse) {
      // Stiff hairs stand out of the tuft at the point.
      const r = rng(seed + 1);
      for (let k = 0; k < 7; k++) {
        const x = C + (r() - 0.5) * head * 0.5;
        out.push(
          line(
            `M${f(x)} ${f(tip + 2 + r() * 4)} L${f(x + (r() - 0.5) * 2.4)} ${f(tip - 1 - r() * 3)}`,
            0.35,
            0.3,
          ),
        );
      }
    }
    return out;
  });
}

/** A paibi: several goat brushes on bamboo tubes bound side by side into one wide flat brush. */
function paibi(id) {
  return svg(id, (c) => {
    const out = [];
    const n = 7;
    const tw = 5.2;
    const W = n * tw;
    for (let k = 0; k < n; k++) {
      const x = C - W / 2 + (k + 0.5) * tw;
      out.push(paint(bar(x - tw / 2 + 0.25, x + tw / 2 - 0.25, 56, 150, 1.6), c.rod));
      out.push(line(`M${f(x - tw / 2 + 0.3)} 57 V149`, 0.16, 0.25));
    }
    // Cord binding the tubes, twice.
    for (const y of [70, 128]) {
      out.push(fill(bar(C - W / 2 - 0.4, C + W / 2 + 0.4, y, y + 2.4), 0.34));
      for (let x = C - W / 2; x < C + W / 2; x += 1.6)
        out.push(line(`M${f(x)} ${y} l1 2.4`, 0.3, 0.25));
    }
    out.push(...hair(c, W - 1, 18, 57, (t) => 0.9 + 0.1 * Math.min(1, t * 3), 80, 71, 0.13));
    return out;
  });
}

/** A water brush: a clear reservoir barrel you squeeze, a nylon tip; the water shows with its meniscus. */
function waterBrush(id) {
  return svg(id, (c) => {
    const out = [];
    // Clear barrel: only its walls show, and the water inside it.
    out.push(line(`M${f(C - 5)} 54 V184 Q${C} 190 ${f(C + 5)} 184 V54`, 0.5, 0.5));
    out.push(fill(bar(C - 4.6, C + 4.6, 78, 186, 4), 0.16));
    out.push(line(`M${f(C - 4.6)} 78 Q${C} 80.5 ${f(C + 4.6)} 78`, 0.6, 0.5));
    for (const y of [100, 130, 160])
      out.push(line(`M${f(C - 5)} ${y} h1.6 M${f(C + 3.4)} ${y} h1.6`, 0.3, 0.35));
    // Grip cone and the valve.
    out.push(paint(taper(6.6, 10, 40, 54), c.rod));
    out.push(fill(bar(C - 1, C + 1, 42, 60), 0.3));
    out.push(...tube(c, 4.6, 6.6, 34, 41, [0.5]));
    out.push(...hair(c, 5.2, 12, 35, (t) => Math.pow(t, 0.55) * (1 - 0.1 * t), 24, 81, 0.2));
    return out;
  });
}

const TOOLS = {
  'pencil-2h': () =>
    pencil('pencil-2h', { lead: 1.5, point: 9, cone: 20, dense: 0.5, grade: '2H', seed: 1 }),
  'pencil-hb': () =>
    pencil('pencil-hb', { lead: 2.1, point: 6, cone: 17, dense: 0.66, grade: 'HB', seed: 2 }),
  'pencil-6b': () =>
    pencil('pencil-6b', {
      lead: 3,
      point: 3.2,
      cone: 14,
      blunt: true,
      dense: 0.86,
      grade: '6B',
      seed: 3,
    }),
  'charcoal-pencil': () =>
    pencil('charcoal-pencil', {
      lead: 4.2,
      point: 3.6,
      cone: 12,
      round: true,
      grainy: true,
      dense: 0.92,
      seed: 4,
    }),
  'colour-pencil': () =>
    pencil('colour-pencil', { lead: 3.4, point: 4.5, cone: 16, round: true, dense: 0.7, seed: 5 }),
  'graphite-stick': () => graphiteStick('graphite-stick'),
  'oil-pastel': () =>
    waxStick('oil-pastel', {
      W: 11,
      top: 20,
      bottom: 86,
      wrapTop: 36,
      end: 'round',
      crumbs: 3,
      seed: 6,
    }),
  'soft-oil-pastel': () =>
    waxStick('soft-oil-pastel', {
      W: 13,
      top: 24,
      bottom: 82,
      wrapTop: 40,
      end: 'slant',
      crumbs: 7,
      seed: 7,
    }),
  'pastel-side': () =>
    waxStick('pastel-side', {
      W: 11,
      top: 20,
      bottom: 52,
      wrapTop: null,
      end: 'broken',
      crumbs: 2,
      seed: 8,
    }),
  'wax-crayon': () =>
    waxStick('wax-crayon', {
      W: 8,
      top: 16,
      bottom: 104,
      wrapTop: 30,
      end: 'cone',
      cone: 7,
      bands: [40, 92],
      seed: 9,
    }),
  'oil-bar': () =>
    waxStick('oil-bar', {
      W: 17,
      top: 18,
      bottom: 150,
      wrapTop: 42,
      end: 'round',
      crumbs: 0,
      bands: [60],
      seed: 10,
    }),
  'colour-shaper': () => colourShaper('colour-shaper'),
  'lanzhu-brush': () =>
    chineseBrush('lanzhu-brush', {
      head: 9,
      tip: 12,
      base: 46,
      handle: 7,
      nodes: [110, 200, 262],
      seed: 61,
    }),
  'goat-brush': () =>
    chineseBrush('goat-brush', {
      head: 15,
      tip: 9,
      base: 58,
      handle: 10,
      nodes: [125, 210, 272],
      belly: 1.3,
      seed: 62,
    }),
  'leaf-vein-brush': () =>
    chineseBrush('leaf-vein-brush', {
      head: 4.4,
      tip: 10,
      base: 38,
      handle: 5.6,
      nodes: [96, 180, 250],
      seed: 63,
    }),
  'mountain-horse-brush': () =>
    chineseBrush('mountain-horse-brush', {
      head: 11,
      tip: 18,
      base: 50,
      handle: 8.6,
      nodes: [118, 205],
      coarse: true,
      belly: 0.8,
      seed: 64,
    }),
  paibi: () => paibi('paibi'),
  'water-brush': () => waterBrush('water-brush'),
};

// Only the tools named on the command line, if any.
const only = process.argv.slice(2);
for (const [id, draw] of Object.entries(TOOLS)) {
  if (only.length && !only.includes(id)) continue;
  writeFileSync(`${OUT}${id}.svg`, draw());
  console.log(`wrote ${id}.svg`);
}
