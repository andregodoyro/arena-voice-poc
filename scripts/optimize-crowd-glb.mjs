#!/usr/bin/env node
/**
 * optimize-crowd-glb.mjs — Reproducible & Comparative GLB Optimizer (Phase 5E)
 *
 * Benchmarks and optimizes the skinned animated crowd GLB without external CDNs
 * and with strict protection for SkinnedMesh / bones / AnimationMixer clips.
 *
 * Usage:
 *   node scripts/optimize-crowd-glb.mjs --input "C:\path\to\small_robot_crowd_animated.glb" [--benchmark] [--out frontend/public/models/robot-crowd.glb]
 */

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { performance } from 'node:perf_hooks';

const require = createRequire(
  path.resolve(process.cwd(), 'frontend', 'package.json')
);

const { NodeIO } = require('@gltf-transform/core');
const { ALL_EXTENSIONS, KHRDracoMeshCompression, EXTMeshoptCompression } = require('@gltf-transform/extensions');
const { dedup, prune, resample, quantize, weld, simplify, flatten } = require('@gltf-transform/functions');
const { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } = require('meshoptimizer');
const draco3d = require('draco3dgltf');

function parseArgs(argv) {
  const args = {
    input: process.env.CROWD_GLB_INPUT || 'C:\\Users\\ANDREROC\\Downloads\\small_robot_crowd_animated.glb',
    out: path.resolve(process.cwd(), 'frontend', 'public', 'models', 'robot-crowd.glb'),
    benchmark: false,
    variant: 'B',
  };
  for (let i = 2; i < argv.length; i++) {
    if (argv[i] === '--input' && argv[i + 1]) args.input = argv[++i];
    else if (argv[i] === '--out' && argv[i + 1]) args.out = path.resolve(argv[++i]);
    else if (argv[i] === '--benchmark') args.benchmark = true;
    else if (argv[i] === '--variant' && argv[i + 1]) args.variant = argv[++i].toUpperCase();
  }
  return args;
}

function inspectDocStats(doc, fileBytes) {
  const root = doc.getRoot();
  let verts = 0;
  let tris = 0;
  for (const mesh of root.listMeshes()) {
    for (const prim of mesh.listPrimitives()) {
      const pos = prim.getAttribute('POSITION');
      const idx = prim.getIndices();
      if (pos) verts += pos.getCount();
      if (idx) tris += Math.floor(idx.getCount() / 3);
    }
  }

  let animChannels = 0;
  let animKeyframes = 0;
  let animDuration = 0;
  for (const anim of root.listAnimations()) {
    animChannels += anim.listChannels().length;
    for (const samp of anim.listSamplers()) {
      const inp = samp.getInput();
      if (inp) {
        animKeyframes += inp.getCount();
        const max = inp.getMax([])?.[0] || 0;
        if (max > animDuration) animDuration = max;
      }
    }
  }

  return {
    bytes: fileBytes,
    mb: +(fileBytes / (1024 * 1024)).toFixed(2),
    meshes: root.listMeshes().length,
    materials: root.listMaterials().length,
    prune: root.listSkins().reduce((acc, s) => acc + s.listJoints().length, 0),
    skins: root.listSkins().length,
    joints: root.listSkins().reduce((acc, s) => acc + s.listJoints().length, 0),
    verts,
    tris,
    animChannels,
    animKeyframes,
    animDuration: +animDuration.toFixed(3),
  };
}

async function createIO() {
  await MeshoptEncoder.ready;
  await MeshoptDecoder.ready;
  await MeshoptSimplifier.ready;
  const dracoEncoder = await draco3d.createEncoderModule();
  const dracoDecoder = await draco3d.createDecoderModule();

  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
      'draco3d.decoder': dracoDecoder,
      'draco3d.encoder': dracoEncoder,
    });
  return io;
}

async function runVariant(io, inputBytes, mode) {
  const t0 = performance.now();
  const doc = await io.readBinary(inputBytes);

  // Protecao explicita: nunca aplicar instanceall ou remover Plane__0 estrutural sem checar;
  // aqui removemos apenas dados duplicados mantendo todos os nomes de nos/skin/animacao intactos.
  await doc.transform(dedup());

  if (mode === 'A') {
    await doc.transform(
      resample({ tolerance: 0.0005 }),
      quantize(),
      prune({ keepLeaves: true })
    );
    doc.createExtension(EXTMeshoptCompression)
      .setRequired(true)
      .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  } else if (mode === 'B') {
    await doc.transform(
      weld(),
      simplify({ simplifier: MeshoptSimplifier, ratio: 0.20, error: 0.002 }),
      resample({ tolerance: 0.001 }),
      quantize(),
      prune({ keepLeaves: true })
    );
    doc.createExtension(EXTMeshoptCompression)
      .setRequired(true)
      .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  } else if (mode === 'C') {
    await doc.transform(
      weld(),
      simplify({ simplifier: MeshoptSimplifier, ratio: 0.12, error: 0.004 }),
      resample({ tolerance: 0.002 }),
      quantize(),
      prune({ keepLeaves: true })
    );
    doc.createExtension(EXTMeshoptCompression)
      .setRequired(true)
      .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  } else if (mode === 'D') {
    await doc.transform(
      resample({ tolerance: 0.001 }),
      prune({ keepLeaves: true })
    );
    doc.createExtension(KHRDracoMeshCompression)
      .setRequired(true)
      .setEncoderOptions({ method: KHRDracoMeshCompression.EncoderMethod.EDGEBREAKER });
  } else if (mode === 'E') {
    await doc.transform(
      weld(),
      simplify({ simplifier: MeshoptSimplifier, ratio: 0.20, error: 0.002 }),
      resample({ tolerance: 0.001 }),
      prune({ keepLeaves: true })
    );
    doc.createExtension(EXTMeshoptCompression)
      .setRequired(true)
      .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });
  }

  const outBuf = await io.writeBinary(doc);
  const elapsedMs = Math.round(performance.now() - t0);
  const verifyDoc = await io.readBinary(outBuf);
  const stats = inspectDocStats(verifyDoc, outBuf.byteLength);
  return { mode, elapsedMs, stats, buffer: outBuf };
}

async function main() {
  const args = parseArgs(process.argv);
  if (!fs.existsSync(args.input)) {
    console.error(`[ERROR] Input GLB not found: ${args.input}`);
    process.exit(1);
  }

  const inputBytes = new Uint8Array(fs.readFileSync(args.input));
  const io = await createIO();
  const baseDoc = await io.readBinary(inputBytes);
  const baseStats = inspectDocStats(baseDoc, inputBytes.byteLength);

  console.log('\n=== BASELINE GLB STATS ===');
  console.table([baseStats]);

  if (args.benchmark) {
    const variants = ['A', 'B', 'C', 'D', 'E'];
    const results = [];
    for (const v of variants) {
      try {
        console.log(`\nRunning Variant ${v}...`);
        const res = await runVariant(io, inputBytes, v);
        results.push({
          variant: v,
          mb: res.stats.mb,
          bytes: res.stats.bytes,
          reductionPct: +((1 - res.stats.bytes / baseStats.bytes) * 100).toFixed(1),
          tris: res.stats.tris,
          verts: res.stats.verts,
          skins: res.stats.skins,
          joints: res.stats.joints,
          animKeyframes: res.stats.animKeyframes,
          animDuration: res.stats.animDuration,
          elapsedMs: res.elapsedMs,
        });
      } catch (err) {
        results.push({ variant: v, error: err.message });
      }
    }
    console.log('\n=== COMPARATIVE OPTIMIZATION RESULTS ===');
    console.table(results);
    return;
  }

  console.log(`\nGenerating Variant ${args.variant} -> ${args.out}`);
  const chosen = await runVariant(io, inputBytes, args.variant);
  fs.mkdirSync(path.dirname(args.out), { recursive: true });
  fs.writeFileSync(args.out, chosen.buffer);
  console.log('Saved optimized GLB:');
  console.table([chosen.stats]);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
