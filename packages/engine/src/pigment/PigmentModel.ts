/**
 * Pigment mixing behind a replaceable interface.
 *
 * Every model has a TypeScript implementation (the reference, unit tested, in
 * `PigmentMath.ts`) and an equivalent WGSL fragment that is prepended to the
 * shaders that mix or shade paint. The conformance test asserts both agree.
 */
import kmLiteWgsl from '../shaders/pigment_km_lite.wgsl?raw';
import rgbLiteWgsl from '../shaders/pigment_rgb_lite.wgsl?raw';
import { kmLiteMath, rgbLiteMath, type PigmentMath } from './PigmentMath';

export type { RGB } from './PigmentMath';
export { ksFromReflectance, reflectanceFromKs } from './PigmentMath';

export interface PigmentModel extends PigmentMath {
  /** WGSL source defining `pig_mix` and `pig_layer`. */
  readonly wgsl: string;
}

export const kmLite: PigmentModel = { ...kmLiteMath, wgsl: kmLiteWgsl };
export const rgbLite: PigmentModel = { ...rgbLiteMath, wgsl: rgbLiteWgsl };

export const pigmentModels: Record<PigmentModel['id'], PigmentModel> = {
  'km-lite': kmLite,
  'rgb-lite': rgbLite,
};
