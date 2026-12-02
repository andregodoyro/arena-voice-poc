#!/usr/bin/env node
/**
 * optimize-standby-glbs.mjs — Pipeline Offline de Sanitização e Otimização 3D (P6.1)
 *
 * Processa os modelos brutos para o modo Standby CPTM:
 * 1) tue_serie_9000_cptm 1.glb -> frontend/public/models/cptm-serie-9000.glb
 *    - Remoção determinística de objetos auxiliares/descartáveis do Blender
 *    - Downscale 4K -> 1024x512 das texturas RGB PNG (redução real de VRAM GPU)
 *    - Alinhamento de pivô (rodas apoiadas em Y=0, centralizado em X/Z)
 *    - Preservação de materiais semânticos light_whit e red_light (prontos p/ emissivo)
 *    - Compressão EXTMeshoptCompression offline
 *
 * 2) train_station.glb -> frontend/public/models/train-station.glb
 *    - Correção de escala (0.01 * 11.58x baseado na bitola 0.114 vs 1.32m das rodas CPTM)
 *    - Alinhamento do eixo da Via 2 em X=0, topo dos trilhos em Y=0, estação centrada em Z=0
 *    - flatten() + join() por material (745 meshes/draw calls -> 5 draw calls)
 *    - Compressão EXTMeshoptCompression offline
 *
 * Uso:
 *   node scripts/optimize-standby-glbs.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';

const require = createRequire(path.resolve(process.cwd(), 'frontend', 'package.json'));
const { NodeIO } = require('@gltf-transform/core');
const { ALL_EXTENSIONS, EXTMeshoptCompression } = require('@gltf-transform/extensions');
const { dedup, flatten, join, prune, weld, getBounds } = require('@gltf-transform/functions');
const { MeshoptEncoder, MeshoptDecoder } = require('meshoptimizer');

const DEFAULT_TRAIN_IN =
  process.env.CPTM_GLB_INPUT || 'C:\\Users\\ANDREROC\\Downloads\\tue_serie_9000_cptm 1.glb';
const DEFAULT_STATION_IN =
  process.env.STATION_GLB_INPUT || 'C:\\Users\\ANDREROC\\Downloads\\train_station.glb';

const TRAIN_OUT = path.resolve(process.cwd(), 'frontend', 'public', 'models', 'cptm-serie-9000.glb');
const STATION_OUT = path.resolve(process.cwd(), 'frontend', 'public', 'models', 'train-station.glb');

// Identificação determinística de nós descartáveis em tue_serie_9000_cptm 1.glb
// (objetos de backdrop, pisos extras e peças booleanas/backups abaixo da origem no Blender)
const DISPOSABLE_TRAIN_NODES = new Set([
  'Cubo.001',
  'Cilindro',
  'Cubo.002',
  'Cubo.003',
  'corte porta',
  'Cubo.005',
  'Cubo.006',
  'Cubo.008',
  'Cubo.009',
  'Cubo.010',
  'Cubo.012',
  'Cubo.013',
  'Cubo.015',
  'Cubo.016',
  'Plano',
  'Plano.001',
]);

// Fator de escala validado por bitola: rodas CPTM = 1.32m; trilhos brutos = 0.114m => 1.32 / 0.114 = 11.5789
const STATION_SCALE_FACTOR = 1.32 / 0.114;
// Centro bruto da Via 2 e topo dos trilhos (lambert3) medidos em train_station.glb
const RAW_TRACK2_CENTER_X = -0.349;
const RAW_RAIL_TOP_Y = -0.016;

// --- Mini codec PNG puro Node/zlib (sem dependências externas) para redução real de VRAM ---
function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let k = 0; k < 8; k++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function makePngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngRgb(buffer) {
  const pngSig = '89504e470d0a1a0a';
  if (buffer.subarray(0, 8).toString('hex') !== pngSig) {
    throw new Error('Invalid PNG signature');
  }
  let offset = 8;
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  const idatParts = [];

  while (offset + 8 <= buffer.length) {
    const length = buffer.readUInt32BE(offset);
    const type = buffer.subarray(offset + 4, offset + 8).toString('ascii');
    const data = buffer.subarray(offset + 8, offset + 8 + length);
    offset += 12 + length;

    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idatParts.push(data);
    } else if (type === 'IEND') {
      break;
    }
  }

  if (bitDepth !== 8 || (colorType !== 2 && colorType !== 6)) {
    throw new Error(`Unsupported PNG format: bitDepth=${bitDepth}, colorType=${colorType}`);
  }

  const bpp = colorType === 6 ? 4 : 3;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idatParts));
  const pixels = Buffer.alloc(height * stride);

  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + stride);
    const filter = raw[rowStart];
    const outRow = y * stride;
    const prevRow = (y - 1) * stride;

    for (let x = 0; x < stride; x++) {
      const filtByte = raw[rowStart + 1 + x];
      const a = x >= bpp ? pixels[outRow + x - bpp] : 0;
      const b = y > 0 ? pixels[prevRow + x] : 0;
      const c = y > 0 && x >= bpp ? pixels[prevRow + x - bpp] : 0;
      let val;
      if (filter === 0) val = filtByte;
      else if (filter === 1) val = (filtByte + a) & 0xff;
      else if (filter === 2) val = (filtByte + b) & 0xff;
      else if (filter === 3) val = (filtByte + ((a + b) >> 1)) & 0xff;
      else if (filter === 4) val = (filtByte + paethPredictor(a, b, c)) & 0xff;
      else throw new Error(`Unsupported PNG filter: ${filter}`);
      pixels[outRow + x] = val;
    }
  }

  return { width, height, bpp, colorType, pixels };
}

function downsampleBox(decoded, factor) {
  const { width, height, bpp, pixels } = decoded;
  const newW = Math.max(1, Math.floor(width / factor));
  const newH = Math.max(1, Math.floor(height / factor));
  const out = Buffer.alloc(newW * newH * bpp);
  const count = factor * factor;

  for (let ny = 0; ny < newH; ny++) {
    for (let nx = 0; nx < newW; nx++) {
      const dstIdx = (ny * newW + nx) * bpp;
      for (let c = 0; c < bpp; c++) {
        let sum = 0;
        for (let dy = 0; dy < factor; dy++) {
          const sy = ny * factor + dy;
          for (let dx = 0; dx < factor; dx++) {
            const sx = nx * factor + dx;
            sum += pixels[(sy * width + sx) * bpp + c];
          }
        }
        out[dstIdx + c] = Math.round(sum / count);
      }
    }
  }
  return { width: newW, height: newH, bpp, colorType: decoded.colorType, pixels: out };
}

function encodePng(img) {
  const { width, height, bpp, colorType, pixels } = img;
  const stride = width * bpp;
  const raw = Buffer.alloc(height * (1 + stride));
  for (let y = 0; y < height; y++) {
    const rawRow = y * (1 + stride);
    raw[rawRow] = 1; // Sub filter melhora compressão deflate para texturas
    const srcRow = y * stride;
    for (let x = 0; x < stride; x++) {
      const left = x >= bpp ? pixels[srcRow + x - bpp] : 0;
      raw[rawRow + 1 + x] = (pixels[srcRow + x] - left) & 0xff;
    }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = colorType;

  const sig = Buffer.from('89504e470d0a1a0a', 'hex');
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    sig,
    makePngChunk('IHDR', ihdr),
    makePngChunk('IDAT', compressed),
    makePngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function inspectSummary(doc, bytesCount) {
  const root = doc.getRoot();
  let verts = 0;
  let tris = 0;
  let primitives = 0;
  for (const m of root.listMeshes()) {
    for (const p of m.listPrimitives()) {
      primitives += 1;
      const pos = p.getAttribute('POSITION');
      const idx = p.getIndices();
      if (pos) verts += pos.getCount();
      if (idx) tris += Math.floor(idx.getCount() / 3);
      else if (pos) tris += Math.floor(pos.getCount() / 3);
    }
  }
  let texBytes = 0;
  let vramBytes = 0;
  const texDims = [];
  for (const tex of root.listTextures()) {
    const buf = Buffer.from(tex.getImage() || []);
    texBytes += buf.length;
    if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) {
      const w = buf.readUInt32BE(16);
      const h = buf.readUInt32BE(20);
      vramBytes += w * h * 4;
      texDims.push(`${w}x${h}`);
    }
  }
  const scene = root.getDefaultScene();
  const bounds = scene ? getBounds(scene) : null;
  const size = bounds
    ? bounds.max.map((v, i) => +(v - bounds.min[i]).toFixed(3))
    : [0, 0, 0];

  return {
    mb: +(bytesCount / (1024 * 1024)).toFixed(2),
    bytes: bytesCount,
    meshes: root.listMeshes().length,
    drawCallsEst: primitives,
    materials: root.listMaterials().length,
    verts,
    tris,
    textures: root.listTextures().length,
    texDims: texDims.join(', ') || 'none',
    vramMB: +(vramBytes / (1024 * 1024)).toFixed(2),
    sizeMeters: size.join(' x '),
  };
}

function recenterTrainMaterials(doc) {
  for (const mat of doc.getRoot().listMaterials()) {
    const name = mat.getName();
    if (name === 'light_whit') {
      mat.setEmissiveFactor([1.0, 0.95, 0.78]);
    } else if (name === 'red_light') {
      mat.setEmissiveFactor([0.95, 0.12, 0.12]);
    }
  }
}

async function optimizeTrain(io, inputPath, outPath) {
  const rawBytes = new Uint8Array(fs.readFileSync(inputPath));
  const baseDoc = await io.readBinary(rawBytes);
  const before = inspectSummary(baseDoc, rawBytes.byteLength);

  const doc = await io.readBinary(rawBytes);
  const root = doc.getRoot();

  // 1. Remoção determinística de nós descartáveis preservando toda carroceria, cabine, rodas e sanfona
  const removedNames = [];
  for (const node of root.listNodes()) {
    if (DISPOSABLE_TRAIN_NODES.has(node.getName())) {
      removedNames.push(node.getName());
      node.dispose();
    }
  }

  // 2. Downscale real de texturas 4K -> 1024x512 e 1024 -> 512 para cortar VRAM GPU
  for (const tex of root.listTextures()) {
    const buf = Buffer.from(tex.getImage() || []);
    if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) {
      const w = buf.readUInt32BE(16);
      const h = buf.readUInt32BE(20);
      if (w >= 4096 || h >= 4096) {
        const dec = decodePngRgb(buf);
        const down = downsampleBox(dec, 4);
        tex.setImage(new Uint8Array(encodePng(down)));
      } else if (w >= 1024 && h >= 1024) {
        const dec = decodePngRgb(buf);
        const down = downsampleBox(dec, 2);
        tex.setImage(new Uint8Array(encodePng(down)));
      }
    }
  }

  // 3. Prepara materiais semânticos farol/lanterna (emissivo sutil)
  recenterTrainMaterials(doc);

  await doc.transform(dedup(), prune({ keepLeaves: false }));

  // 4. Alinha pivô do carro único: X centrado em 0, Z centrado em 0, base das rodas em Y=0
  const scene = root.getDefaultScene();
  const bounds = getBounds(scene);
  const cx = (bounds.min[0] + bounds.max[0]) / 2;
  const cz = (bounds.min[2] + bounds.max[2]) / 2;
  const minY = bounds.min[1];

  const alignPivot = doc.createNode('CPTM_AlignedRoot');
  alignPivot.setTranslation([-cx, -minY, -cz]);
  for (const child of scene.listChildren()) {
    alignPivot.addChild(child);
  }
  scene.addChild(alignPivot);

  await doc.transform(weld());
  doc.createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });

  const outBuf = await io.writeBinary(doc);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, outBuf);

  const verifyDoc = await io.readBinary(outBuf);
  const after = inspectSummary(verifyDoc, outBuf.byteLength);
  return { removedNames, before, after };
}

async function optimizeStation(io, inputPath, outPath) {
  const rawBytes = new Uint8Array(fs.readFileSync(inputPath));
  const baseDoc = await io.readBinary(rawBytes);
  const before = inspectSummary(baseDoc, rawBytes.byteLength);

  const doc = await io.readBinary(rawBytes);
  const root = doc.getRoot();
  const scene = root.getDefaultScene();
  const bounds = getBounds(scene);
  const rawCenterZ = (bounds.min[2] + bounds.max[2]) / 2;

  // 1. Centraliza Via 2 em X=0, topo do trilho em Y=0 e estação centrada em Z=0, escalando pela bitola (11.58x)
  const stationAlign = doc.createNode('Station_AlignedRoot');
  stationAlign.setScale([STATION_SCALE_FACTOR, STATION_SCALE_FACTOR, STATION_SCALE_FACTOR]);
  stationAlign.setTranslation([
    -RAW_TRACK2_CENTER_X * STATION_SCALE_FACTOR,
    -RAW_RAIL_TOP_Y * STATION_SCALE_FACTOR,
    -rawCenterZ * STATION_SCALE_FACTOR,
  ]);
  for (const child of scene.listChildren()) {
    stationAlign.addChild(child);
  }
  scene.addChild(stationAlign);

  // 2. Flatten + Join por material (745 draw calls -> 5 draw calls, preservando 100% os 5 materiais)
  await doc.transform(
    flatten(),
    join({ keepNamed: false }),
    dedup(),
    weld(),
    prune({ keepLeaves: false })
  );

  doc.createExtension(EXTMeshoptCompression)
    .setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.FILTER });

  const outBuf = await io.writeBinary(doc);
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, outBuf);

  const verifyDoc = await io.readBinary(outBuf);
  const after = inspectSummary(verifyDoc, outBuf.byteLength);
  return { scaleFactor: +STATION_SCALE_FACTOR.toFixed(4), before, after };
}

async function main() {
  await MeshoptEncoder.ready;
  await MeshoptDecoder.ready;

  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'meshopt.decoder': MeshoptDecoder,
      'meshopt.encoder': MeshoptEncoder,
    });

  if (!fs.existsSync(DEFAULT_TRAIN_IN)) {
    throw new Error(`Input GLB not found: ${DEFAULT_TRAIN_IN}`);
  }
  if (!fs.existsSync(DEFAULT_STATION_IN)) {
    throw new Error(`Input GLB not found: ${DEFAULT_STATION_IN}`);
  }

  console.log('\n=== P6.1 — OTIMIZAÇÃO DE MODELOS STANDBY CPTM ===\n');
  const trainRes = await optimizeTrain(io, DEFAULT_TRAIN_IN, TRAIN_OUT);
  console.log('Removed disposable train nodes:', trainRes.removedNames.join(', '));
  console.table([
    { asset: 'cptm-serie-9000 (BEFORE)', ...trainRes.before },
    { asset: 'cptm-serie-9000 (AFTER)', ...trainRes.after },
  ]);

  const stationRes = await optimizeStation(io, DEFAULT_STATION_IN, STATION_OUT);
  console.log('Applied station scale factor:', stationRes.scaleFactor);
  console.table([
    { asset: 'train-station (BEFORE)', ...stationRes.before },
    { asset: 'train-station (AFTER)', ...stationRes.after },
  ]);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
