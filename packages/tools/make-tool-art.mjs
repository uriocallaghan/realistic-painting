// Draws the radiographs of the pencil, oil pastel and ink tools for the tool box, in the same film as the brushes
// in packages/app/public/tools/: one 60 × 300 mm frame per tool, working end up, centred on x = 30, every part a
// tint of #f2f3f1 whose opacity is how dense it is (wood and plastic faint, wax and graphite brighter, steel
// brightest), softened by a slight blur.
//
//   node packages/tools/make-tool-art.mjs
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
 * running all the way through it (the brightest part of the film, as graphite is denser than cedar).
 */
function pencil(id, { lead, point, cone = 18, round = false, grainy = false, seed }) {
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
    out.push(fill(bar(C - lead / 2, C + lead / 2, coneTip, 289), 0.34));
    // The bare point.
    const pointD = grainy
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
    out.push(fill(pointD, 0.72));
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

/** A technical pen: a plastic barrel, a steel cone and the fine tube that draws. */
function fineliner(id) {
  return svg(id, (c) => {
    const out = [];
    out.push(...rod(c, 9, 9, 52, 200, 2, 21));
    // Grip section, ribbed.
    out.push(paint(taper(7.6, 9, 32, 52), c.rod));
    for (let y = 36; y < 50; y += 2.2)
      out.push(line(`M${f(C - 3.8)} ${y} H${f(C + 3.8)}`, 0.12, 0.4));
    // Steel cone and tube.
    out.push(paint(taper(1.4, 7.6, 20, 32), c.tube));
    out.push(fill(bar(C - 0.45, C + 0.45, 11, 21), 0.85));
    out.push(fill(bar(C - 0.12, C + 0.12, 11, 30), 0.5));
    // The ink chamber and fibre feed seen through the barrel.
    out.push(fill(bar(C - 2.6, C + 2.6, 56, 190, 2), 0.1));
    out.push(fill(bar(C - 0.8, C + 0.8, 26, 60), 0.22));
    return out;
  });
}

/** A pointed steel nib in a holder: the slit, the breather hole, the shoulders. */
function dipPen(id) {
  return svg(id, (c) => {
    const out = [];
    out.push(...rod(c, 8.4, 5.6, 64, 280, 5, 31));
    out.push(...tube(c, 8.6, 8.4, 46, 64, [0.18, 0.82]));
    const nib = `M${C} 10 C${f(C + 1.2)} 18 ${f(C + 3.2)} 26 ${f(C + 3.6)} 34 L${f(C + 3.2)} 48 L${f(C - 3.2)} 48 L${f(C - 3.6)} 34 C${f(C - 3.2)} 26 ${f(C - 1.2)} 18 ${C} 10 Z`;
    out.push(fill(nib, 0.7));
    out.push(fill(nib, 0.15, ` filter="${c.halo}"`));
    out.push(dark(`M${C} 11 L${f(C + 0.12)} 27 L${f(C - 0.12)} 27 Z`, 0.75));
    out.push(dark(`M${C} 27.4 m-0.9 0 a0.9 1.2 0 1 0 1.8 0 a0.9 1.2 0 1 0 -1.8 0`, 0.7));
    // Shoulders and the embossed arc.
    out.push(line(`M${f(C - 3.4)} 36 Q${C} 33.5 ${f(C + 3.4)} 36`, 0.5, 0.35));
    return out;
  });
}

/** A brush pen: a fine pointed tip of fibre and hair in a pen barrel. */
function brushPen(id) {
  return svg(id, (c) => {
    const out = [];
    out.push(...rod(c, 9.4, 9.4, 50, 200, 2, 41));
    out.push(...tube(c, 6.4, 8.4, 38, 50, [0.25]));
    out.push(...hair(c, 6, 9, 39, (t) => Math.pow(t, 0.62) * (1 - 0.15 * t), 22, 41, 0.18));
    out.push(fill(bar(C - 2.8, C + 2.8, 54, 190, 2), 0.1));
    return out;
  });
}

/** A broad, square-cut nib with its brass reservoir under it, in a holder. */
function broadNib(id) {
  return svg(id, (c) => {
    const out = [];
    out.push(...rod(c, 8.4, 5.6, 64, 280, 5, 51));
    out.push(...tube(c, 8.6, 8.4, 46, 64, [0.18, 0.82]));
    const nib = poly([
      [C - 3.2, 12],
      [C + 3.2, 12],
      [C + 3.4, 30],
      [C + 3.6, 48],
      [C - 3.6, 48],
      [C - 3.4, 30],
    ]);
    out.push(fill(nib, 0.66));
    out.push(fill(nib, 0.15, ` filter="${c.halo}"`));
    // The square edge, a little brighter where it is ground.
    out.push(line(`M${f(C - 3.2)} 12.2 H${f(C + 3.2)}`, 0.95, 0.5));
    out.push(dark(`M${C} 12.5 L${f(C + 0.12)} 24 L${f(C - 0.12)} 24 Z`, 0.7));
    // Reservoir clip, seen through the nib.
    out.push(
      fill(
        poly([
          [C - 1.6, 17],
          [C + 1.6, 17],
          [C + 2.2, 34],
          [C - 2.2, 34],
        ]),
        0.25,
      ),
    );
    out.push(dark(`M${C} 30 m-0.7 0 a0.7 0.7 0 1 0 1.4 0 a0.7 0.7 0 1 0 -1.4 0`, 0.6));
    return out;
  });
}

/** A big goat-hair round on a bamboo handle, its nodes and the lacquered horn collar. */
function sumi(id) {
  return svg(id, (c) => {
    const out = [];
    out.push(...rod(c, 10, 9.4, 66, 285, 3, 61));
    for (const y of [120, 205, 270]) {
      out.push(line(`M${f(C - 4.9)} ${y} Q${C} ${y + 1.2} ${f(C + 4.9)} ${y}`, 0.32, 0.7));
      out.push(
        line(`M${f(C - 4.9)} ${y + 1.4} Q${C} ${y + 2.4} ${f(C + 4.9)} ${y + 1.4}`, 0.12, 0.4),
      );
    }
    // Horn collar: denser than bamboo, not metal.
    out.push(fill(taper(13, 10.4, 54, 67), 0.3));
    out.push(line(`M${f(C - 6.4)} 55 Q${C} 56.5 ${f(C + 6.4)} 55`, 0.5, 0.6));
    out.push(
      ...hair(
        c,
        13,
        10,
        55,
        (t) => Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.5) ** 0.8 * (1 - 0.1 * t),
        46,
        61,
        0.15,
      ),
    );
    return out;
  });
}

/** A hake: a wide, thin goat-hair flat sewn into a flat wooden handle. */
function hake(id) {
  return svg(id, (c) => {
    const out = [];
    const W = 38;
    // The flat handle, widest at the hair.
    out.push(paint(taper(W + 2, 16, 52, 130, 4), c.rod));
    for (let i = 0; i < 6; i++) {
      const u = (i + 0.5) / 6 - 0.5;
      out.push(line(`M${f(C + u * W)} 56 L${f(C + u * 15)} 126`, 0.06, 0.35));
    }
    // Stitching across and the hanging hole.
    for (const y of [55, 58.4])
      for (let x = C - W / 2 + 1.5; x < C + W / 2 - 1; x += 2.6)
        out.push(line(`M${f(x)} ${y} h1.3`, 0.42, 0.35));
    out.push(dark(`M${C} 118 m-1.6 0 a1.6 1.6 0 1 0 3.2 0 a1.6 1.6 0 1 0 -3.2 0`, 0.6));
    out.push(line(`M${C} 118 m-1.6 0 a1.6 1.6 0 1 0 3.2 0 a1.6 1.6 0 1 0 -3.2 0`, 0.3, 0.4));
    out.push(...hair(c, W, 16, 54, (t) => 0.9 + 0.1 * Math.min(1, t * 3), 70, 71, 0.13));
    return out;
  });
}

const TOOLS = {
  'pencil-2h': () => pencil('pencil-2h', { lead: 1.9, point: 7.5, cone: 18, seed: 1 }),
  'pencil-hb': () => pencil('pencil-hb', { lead: 2.1, point: 5.5, cone: 17, seed: 2 }),
  'pencil-6b': () => pencil('pencil-6b', { lead: 2.9, point: 4, cone: 15, seed: 3 }),
  'charcoal-pencil': () =>
    pencil('charcoal-pencil', { lead: 3.4, point: 4.5, cone: 14, grainy: true, seed: 4 }),
  'colour-pencil': () =>
    pencil('colour-pencil', { lead: 3.3, point: 4.2, cone: 16, round: true, seed: 5 }),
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
  fineliner: () => fineliner('fineliner'),
  'dip-pen': () => dipPen('dip-pen'),
  'brush-pen': () => brushPen('brush-pen'),
  'calligraphy-nib': () => broadNib('calligraphy-nib'),
  'sumi-brush': () => sumi('sumi-brush'),
  'ink-wash': () => hake('ink-wash'),
};

for (const [id, draw] of Object.entries(TOOLS)) {
  writeFileSync(`${OUT}${id}.svg`, draw());
  console.log(`wrote ${id}.svg`);
}
