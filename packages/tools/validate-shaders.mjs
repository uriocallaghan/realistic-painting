#!/usr/bin/env node
// Validates every WGSL shader with naga (via naga-wasm) — no GPU needed.
// Includes are resolved exactly like packages/engine/src/gpu/ShaderCatalog.ts,
// and shaders that mix pigment are validated once per pigment model.
// Also attempts an MSL translation so Metal-portability problems surface early.
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as naga from 'naga-wasm';

const here = dirname(fileURLToPath(import.meta.url));
const dir = join(here, '..', 'engine', 'src', 'shaders');
const INCLUDES = new Set(['common.wgsl', 'layers.wgsl', 'wash.wgsl']);
const PIGMENT_MODELS = ['pigment_km_lite.wgsl', 'pigment_rgb_lite.wgsl'];

const read = (name) => readFileSync(join(dir, name), 'utf8');

function compose(source, seen = new Set()) {
  return source.replace(/^\/\/\s*#include\s+"([^"]+)"\s*$/gm, (_, inc) => {
    if (seen.has(inc)) return '';
    seen.add(inc);
    return `// ---- begin ${inc}\n${compose(read(inc), seen)}\n// ---- end ${inc}\n`;
  });
}

const files = readdirSync(dir).filter(
  (f) => f.endsWith('.wgsl') && !INCLUDES.has(f) && !PIGMENT_MODELS.includes(f),
);
let failures = 0;
let checked = 0;

function check(label, source) {
  checked++;
  let mod;
  let info;
  try {
    mod = naga.parseWgsl(source);
    info = naga.validate(mod);
  } catch (err) {
    failures++;
    console.error(`✗ ${label}\n${String(err?.message ?? err)}\n`);
    try {
      mod?.free?.();
    } catch {
      /* ignore */
    }
    return;
  }
  let msl = 'skipped';
  if (typeof naga.writeMsl === 'function') {
    try {
      const out = naga.writeMsl(mod, info, {});
      msl = `msl ok (${(typeof out === 'string' ? out : (out?.source ?? '')).length} chars)`;
    } catch (err) {
      msl = `msl translation FAILED: ${String(err?.message ?? err).split('\n')[0]}`;
    }
  }
  console.log(`✓ ${label} — ${msl}`);
  try {
    info.free?.();
    mod.free?.();
  } catch {
    /* ignore */
  }
}

for (const f of files) {
  const src = compose(read(f));
  if (/\bpig_(mix|layer)\s*\(/.test(src)) {
    for (const pm of PIGMENT_MODELS) check(`${f} + ${pm}`, read(pm) + '\n' + src);
  } else {
    check(f, src);
  }
}

console.log(`\n${checked - failures}/${checked} shader variants valid.`);
if (failures) process.exit(1);
