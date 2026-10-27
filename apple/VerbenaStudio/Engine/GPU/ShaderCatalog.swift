/**
 * Shader catalog: the native twin of gpu/ShaderCatalog.ts.
 *
 * The web composes WGSL at runtime (`composeShader(name, pigmentWgsl)`); here
 * every shader is precompiled by packages/tools/emit-msl.mjs, once per pigment
 * model where it mixes paint, and a pipeline names its entry point by key:
 * `"<shader>[__<pigment>].<entry>"` (see ShaderTable.swift).
 */
enum ShaderCatalog {
  /**
   * Entry-point key: `key("deposit", pigment: kmLite)` → "deposit__km_lite.main",
   * `key("dry")` → "dry.main", `key("render", entry: "vs_main")` → "render.vs_main".
   */
  static func key(_ name: String, pigment: PigmentModel? = nil, entry: String = "main") -> String {
    if let pigment { return "\(name)__\(pigment.shaderVariant).\(entry)" }
    return "\(name).\(entry)"
  }
}
