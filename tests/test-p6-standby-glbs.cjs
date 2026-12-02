/**
 * tests/test-p6-standby-glbs.cjs — Validação de integridade e performance dos GLBs P6.1
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

const ROOT = path.resolve(__dirname, '..');
const requireFrontend = createRequire(path.join(ROOT, 'frontend', 'package.json'));

async function run() {
  const { NodeIO } = requireFrontend('@gltf-transform/core');
  const { ALL_EXTENSIONS } = requireFrontend('@gltf-transform/extensions');
  const { getBounds } = requireFrontend('@gltf-transform/functions');
  const { MeshoptDecoder } = requireFrontend('meshoptimizer');
  await MeshoptDecoder.ready;

  const THREE = await import(
    new URL('./frontend/node_modules/three/build/three.module.js', 'file://' + ROOT.replace(/\\/g, '/') + '/').href
  );
  const { GLTFLoader } = await import(
    new URL('./frontend/node_modules/three/examples/jsm/loaders/GLTFLoader.js', 'file://' + ROOT.replace(/\\/g, '/') + '/').href
  );

  globalThis.self = globalThis;
  globalThis.createImageBitmap = async () => ({ width: 1, height: 1, close() {} });

  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({ 'meshopt.decoder': MeshoptDecoder });

  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);

  let passed = 0;
  let failed = 0;
  async function test(name, fn) {
    try {
      await fn();
      console.log(`  ✓ PASS ${name}`);
      passed += 1;
    } catch (err) {
      console.error(`  ✗ FAIL ${name}: ${err.message}`);
      failed += 1;
    }
  }

  console.log('\n[test-p6-standby-glbs] Validando assets otimizados P6.1 (CPTM + Estação)...\n');

  const trainPath = path.join(ROOT, 'frontend', 'public', 'models', 'cptm-serie-9000.glb');
  const stationPath = path.join(ROOT, 'frontend', 'public', 'models', 'train-station.glb');
  const attributionsPath = path.join(ROOT, 'frontend', 'public', 'models', 'ATTRIBUTIONS.md');

  await test('P6.1-01: Arquivos otimizados e ATTRIBUTIONS.md existem localmente', () => {
    assert(fs.existsSync(trainPath), 'cptm-serie-9000.glb ausente');
    assert(fs.existsSync(stationPath), 'train-station.glb ausente');
    const attr = fs.readFileSync(attributionsPath, 'utf8');
    assert(attr.includes('lael.eugenio') && attr.includes('suveer__10'), 'Créditos CC-BY-4.0 ausentes');
  });

  await test('P6.1-02: cptm-serie-9000.glb usa Meshopt offline (sem Draco), <= 2 MB e VRAM <= 10 MB', async () => {
    const bytes = fs.readFileSync(trainPath);
    assert(bytes.byteLength <= 2 * 1024 * 1024, `Tamanho excede 2MB: ${bytes.byteLength}`);
    const json = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
    assert(json.extensionsRequired?.includes('EXT_meshopt_compression'), 'EXT_meshopt_compression ausente');
    assert(!json.extensionsRequired?.includes('KHR_draco_mesh_compression'), 'Draco não deve ser usado');

    const doc = await io.readBinary(new Uint8Array(bytes));
    const root = doc.getRoot();
    assert.strictEqual(root.listMeshes().length, 18, 'Trem deve ter 18 meshes úteis (lixo removido)');
    let vram = 0;
    for (const tex of root.listTextures()) {
      const buf = Buffer.from(tex.getImage());
      const w = buf.readUInt32BE(16);
      const h = buf.readUInt32BE(20);
      assert(w <= 1024 && h <= 1024, `Textura ainda > 1024px: ${w}x${h}`);
      vram += w * h * 4;
    }
    assert(vram <= 8 * 1024 * 1024, `VRAM excede 8MB: ${vram}`);

    const matNames = root.listMaterials().map((m) => m.getName());
    assert(matNames.includes('light_whit') && matNames.includes('red_light'), 'Materiais light_whit/red_light ausentes');
    const lw = root.listMaterials().find((m) => m.getName() === 'light_whit');
    assert(lw.getEmissiveFactor()[0] > 0.5, 'light_whit deve ter emissiveFactor preparado');
  });

  await test('P6.1-03: train-station.glb reduzido para <= 5 meshes (draw calls) e escala alinhada', async () => {
    const bytes = fs.readFileSync(stationPath);
    assert(bytes.byteLength <= 2 * 1024 * 1024, `Tamanho excede 2MB: ${bytes.byteLength}`);
    const json = JSON.parse(bytes.toString('utf8', 20, 20 + bytes.readUInt32LE(12)));
    assert(json.extensionsRequired?.includes('EXT_meshopt_compression'), 'EXT_meshopt_compression ausente');

    const doc = await io.readBinary(new Uint8Array(bytes));
    const root = doc.getRoot();
    assert(root.listMeshes().length <= 5, `Estação deve ter <=5 meshes (merge por material), tem ${root.listMeshes().length}`);
    assert.strictEqual(root.listMaterials().length, 5, '5 materiais originais devem ser preservados');

    const bounds = getBounds(root.getDefaultScene());
    const lenZ = bounds.max[2] - bounds.min[2];
    const heightY = bounds.max[1] - bounds.min[1];
    assert(lenZ > 45 && lenZ < 65, `Comprimento da estação fora do esperado: ${lenZ.toFixed(2)}m`);
    assert(heightY > 7 && heightY < 11, `Altura da estação fora do esperado: ${heightY.toFixed(2)}m`);
  });

  await test('P6.1-04: Carregamento conjunto via Three.js GLTFLoader + MeshoptDecoder e alinhamento roda/trilho', async () => {
    const load = (p) => {
      const b = fs.readFileSync(p);
      return new Promise((res, rej) => loader.parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '', res, rej));
    };
    const trainGltf = await load(trainPath);
    const stationGltf = await load(stationPath);

    trainGltf.scene.updateMatrixWorld(true);
    stationGltf.scene.updateMatrixWorld(true);
    const tb = new THREE.Box3().setFromObject(trainGltf.scene);
    const tSize = new THREE.Vector3();
    tb.getSize(tSize);

    assert(Math.abs(tb.min.y) < 0.02, `Rodas do trem devem apoiar em Y=0, minY=${tb.min.y.toFixed(3)}`);
    assert(tSize.x > 2.0 && tSize.x < 2.5, `Largura do trem inesperada: ${tSize.x.toFixed(2)}m`);
    assert(tSize.y > 3.0 && tSize.y < 3.6, `Altura do trem inesperada: ${tSize.y.toFixed(2)}m`);
    assert(tSize.z > 15.0 && tSize.z < 17.0, `Comprimento de 1 carro inesperado: ${tSize.z.toFixed(2)}m`);
  });

  console.log(`\n[test-p6-standby-glbs] PASS: ${passed} | FAIL: ${failed} | TOTAL: ${passed + failed}\n`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
