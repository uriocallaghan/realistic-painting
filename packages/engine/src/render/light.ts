import type { StudioLight } from '@linseed/schema';

/** Light direction in canvas space (the lamp is fixed to the studio, so it counter-rotates with the view). */
export function lightDirection(
  light: Pick<StudioLight, 'azimuth' | 'elevation'>,
  viewRotation: number,
): [number, number, number] {
  const az = light.azimuth - viewRotation;
  const ce = Math.cos(light.elevation);
  return [Math.cos(az) * ce, -Math.sin(az) * ce, Math.sin(light.elevation)];
}
