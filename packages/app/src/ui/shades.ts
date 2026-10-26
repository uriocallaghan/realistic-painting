/**
 * Tones of one colour: the same hue, darker and lighter. Steps are taken in
 * OKLab lightness so they look evenly spaced, and spread over the room the
 * colour has left (a near-white still gets two distinct lighter tones).
 */

const toLin = (c: number) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));
const toSrgb = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055);

function hexToOklab(hex: string): [number, number, number] {
  const n = parseInt(hex.replace('#', ''), 16);
  const r = toLin(((n >> 16) & 255) / 255);
  const g = toLin(((n >> 8) & 255) / 255);
  const b = toLin((n & 255) / 255);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

function oklabToHex(L: number, a: number, b: number): string {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  const rgb = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return (
    '#' +
    rgb
      .map((c) =>
        Math.round(Math.min(1, Math.max(0, toSrgb(Math.max(0, c)))) * 255)
          .toString(16)
          .padStart(2, '0'),
      )
      .join('')
  );
}

const DARKEST = 0.14;
const LIGHTEST = 0.97;

/** Two darker and two lighter tones: [darkest, darker, lighter, lightest]. */
export function shadesOf(hex: string): [string, string, string, string] {
  const [L, a, b] = hexToOklab(hex);
  const tone = (t: number) => {
    // t < 0 darker, t > 0 lighter, as a share of the room left on that side
    const L2 = t < 0 ? L + (L - DARKEST) * t : L + (LIGHTEST - L) * t;
    // chroma thins towards black and white, as it does when mixing paint
    const c = t < 0 ? 1 + 0.35 * t : 1 - 0.55 * t;
    return oklabToHex(L2, a * c, b * c);
  };
  return [tone(-0.66), tone(-0.33), tone(0.33), tone(0.66)];
}
