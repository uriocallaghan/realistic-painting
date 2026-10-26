/**
 * Shader catalog: WGSL sources with a tiny `// #include "x.wgsl"` resolver.
 * The validation tool (packages/tools/validate-shaders.mjs) resolves includes
 * the same way, so what is validated is exactly what is compiled.
 * A Metal backend would register MSL translations here under the same names.
 */
import common from '../shaders/common.wgsl?raw';
import layers from '../shaders/layers.wgsl?raw';
import substrate from '../shaders/substrate.wgsl?raw';
import shade from '../shaders/shade.wgsl?raw';
import render from '../shaders/render.wgsl?raw';
import bristleLoad from '../shaders/bristle_load.wgsl?raw';
import deposit from '../shaders/deposit.wgsl?raw';
import displace from '../shaders/displace.wgsl?raw';
import paste from '../shaders/paste.wgsl?raw';
import mixwet from '../shaders/mixwet.wgsl?raw';
import dry from '../shaders/dry.wgsl?raw';
import merge from '../shaders/merge.wgsl?raw';
import wash from '../shaders/wash.wgsl?raw';
import inkDeposit from '../shaders/ink_deposit.wgsl?raw';
import washFlow from '../shaders/wash_flow.wgsl?raw';
import washFix from '../shaders/wash_fix.wgsl?raw';

export type ShaderName =
  | 'substrate'
  | 'shade'
  | 'render'
  | 'bristle_load'
  | 'deposit'
  | 'displace'
  | 'paste'
  | 'mixwet'
  | 'dry'
  | 'merge'
  | 'ink_deposit'
  | 'wash_flow'
  | 'wash_fix';

const sources: Record<string, string> = {
  'common.wgsl': common,
  'layers.wgsl': layers,
  substrate,
  shade,
  render,
  bristle_load: bristleLoad,
  deposit,
  displace,
  paste,
  mixwet,
  dry,
  merge,
  'wash.wgsl': wash,
  ink_deposit: inkDeposit,
  wash_flow: washFlow,
  wash_fix: washFix,
};

function resolveIncludes(src: string, seen: Set<string>): string {
  return src.replace(/^\/\/\s*#include\s+"([^"]+)"\s*$/gm, (_m, inc: string) => {
    if (seen.has(inc)) return '';
    seen.add(inc);
    const body = sources[inc];
    if (body === undefined) throw new Error(`Unknown shader include ${inc}`);
    return `// ---- begin ${inc}\n${resolveIncludes(body, seen)}\n// ---- end ${inc}\n`;
  });
}

/** Full WGSL for a shader; pigment-mixing shaders get the pigment model prepended. */
export function composeShader(name: ShaderName, pigmentWgsl?: string): string {
  const src = sources[name];
  if (src === undefined) throw new Error(`Unknown shader ${name}`);
  const body = resolveIncludes(src, new Set());
  const needsPigment = /\bpig_(mix|layer)\s*\(/.test(body);
  if (needsPigment && !pigmentWgsl) throw new Error(`Shader ${name} needs a pigment model`);
  return (needsPigment ? pigmentWgsl + '\n' : '') + body;
}
