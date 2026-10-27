/** Deterministic PRNG (mulberry32). Same seed → same sequence on every platform. */
struct Mulberry32 {
  private var a: UInt32

  /** `seed >>> 0`: the seed's low 32 bits, as JS ToUint32 does for any integer. */
  init(_ seed: Int) { a = UInt32(truncatingIfNeeded: seed) }

  /** The next value in [0, 1). Bit-exact twin of the closure returned by the TS `mulberry32`. */
  @inline(__always)
  mutating func next() -> Double {
    a = a &+ 0x6d2b_79f5
    var t = a
    t = (t ^ (t >> 15)) &* (t | 1)
    t ^= t &+ ((t ^ (t >> 7)) &* (t | 61))
    return Double(t ^ (t >> 14)) / 4294967296
  }
}

/** Deterministic PRNG (mulberry32). Same seed → same sequence on every platform. */
func mulberry32(_ seed: Int) -> () -> Double {
  var g = Mulberry32(seed)
  return { g.next() }
}

/** FNV-1a over the UTF-16 code units of `s` (as `charCodeAt`), unsigned 32-bit. */
func hashString(_ s: String) -> UInt32 {
  var h: UInt32 = 2166136261
  for c in s.utf16 {
    h ^= UInt32(c)
    h = h &* 16777619
  }
  return h
}

@inline(__always)
func clamp<T: Comparable>(_ v: T, _ lo: T, _ hi: T) -> T { v < lo ? lo : v > hi ? hi : v }

@inline(__always)
func lerp<T: FloatingPoint>(_ a: T, _ b: T, _ t: T) -> T { a + (b - a) * t }
