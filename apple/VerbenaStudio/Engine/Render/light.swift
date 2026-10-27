import Foundation

/** Light direction in canvas space (the lamp is fixed to the studio, so it counter-rotates with the view). */
func lightDirection(azimuth: Double, elevation: Double, _ viewRotation: Double) -> (Double, Double, Double) {
  let az = azimuth - viewRotation
  let ce = cos(elevation)
  return (cos(az) * ce, -sin(az) * ce, sin(elevation))
}

/** Light direction in canvas space (the lamp is fixed to the studio, so it counter-rotates with the view). */
func lightDirection(_ light: StudioLight, _ viewRotation: Double) -> (Double, Double, Double) {
  lightDirection(azimuth: light.azimuth, elevation: light.elevation, viewRotation)
}
