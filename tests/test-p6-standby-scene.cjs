/**
 * tests/test-p6-standby-scene.cjs — Validação do Registry, Cinemática 2-Carros e StandbyHUD (P6.3 / P6.4)
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

async function run() {
  let passed = 0;
  let failed = 0;

  function test(name, fn) {
    try {
      fn();
      console.log(`  ✓ PASS ${name}`);
      passed += 1;
    } catch (err) {
      console.error(`  ✗ FAIL ${name}: ${err.message}`);
      failed += 1;
    }
  }

  console.log('\n[test-p6-standby-scene] Validando P6.3 Registry, Cinemática e StandbyHUD...\n');

  const utilsUrl = pathToFileURL(
    path.join(ROOT, 'frontend', 'src', 'components', 'stage', 'standby', 'standbyUtils.js')
  ).href;
  const standbyUtils = await import(utilsUrl);

  const registrySrc = read('frontend/src/experiences/experienceRegistry.js');
  const sceneSrc = read('frontend/src/components/stage/standby/StandbyStationScene.jsx');
  const hudSrc = read('frontend/src/components/stage/standby/StandbyHUD.jsx');

  test('P6.3-01: experienceRegistry declara live-show e standby-station com campos obrigatórios', () => {
    for (const key of [
      "'live-show'",
      "'standby-station'",
      'sceneComponent',
      'hudComponent',
      'cameraPreset',
      'resources',
      'audioPolicy',
      'acceptsChairEvents',
      'ContactShadows',
    ]) {
      assert(registrySrc.includes(key), `Campo ou entrada ausente no registry: ${key}`);
    }
  });

  test('P6.3-02: StandbyStationScene usa Meshopt local offline, composição de 2 carros acoplados e dispose', () => {
    assert(sceneSrc.includes('useGLTF(STATION_GLB_PATH, false, true)'), 'Estação deve usar Meshopt offline');
    assert(sceneSrc.includes('useGLTF(CPTM_TRAIN_GLB_PATH, false, true)'), 'Trem deve usar Meshopt offline');
    assert(!sceneSrc.includes('gstatic.com'), 'Nenhuma referência externa permitida');
    assert(sceneSrc.includes('prepareCar(trainGltf.scene, -SINGLE_CAR_HALF_OFFSET_Z, 0)'), 'Carro líder ausente');
    assert(sceneSrc.includes('prepareCar(trainGltf.scene, SINGLE_CAR_HALF_OFFSET_Z, Math.PI)'), 'Carro traseiro acoplado ausente');
    assert(sceneSrc.includes('mat.dispose?.()'), 'Dispose explícito de materiais clonados ausente');
  });

  test('P6.3-03: Cinemática do loop de 26s mantém continuidade sem teletransporte visível', () => {
    const start = standbyUtils.computeTrainKinematics(0);
    const midApproach = standbyUtils.computeTrainKinematics(4);
    const stopped = standbyUtils.computeTrainKinematics(10);
    const departing = standbyUtils.computeTrainKinematics(18);
    const resetPhase = standbyUtils.computeTrainKinematics(23);
    const nextCycle = standbyUtils.computeTrainKinematics(26.01);

    assert(start.visible && start.z < -70, 'Início deve entrar pelo extremo -Z');
    assert(midApproach.visible && midApproach.z > start.z && midApproach.z < 0, 'Deve avançar em direção a Z=0');
    assert.strictEqual(stopped.z, 0, 'Deve parar alinhado à plataforma em Z=0');
    assert.strictEqual(stopped.phase, 'stopped');
    assert(departing.visible && departing.z > 0, 'Deve partir em direção a +Z');
    assert.strictEqual(resetPhase.visible, false, 'Reposicionamento entre ciclos deve ocorrer oculto');
    assert(nextCycle.visible && nextCycle.z < -80, 'Ciclo seguinte deve reiniciar suavemente de -Z');
  });

  test('P6.3-04: StandbyHUD oculta placar 0/5, cadeiras, jurados, cartão de boas-vindas e não possui botões interativos', () => {
    assert(!hudSrc.includes('<button'), 'StandbyHUD não pode ter botões operacionais');
    assert(!hudSrc.includes('Apoio da Banca'), 'Não deve mostrar placar de banca');
    assert(!hudSrc.includes('jury'), 'Não deve mostrar dock de jurados');
    assert(!hudSrc.includes('BEM-VINDO'), 'Não deve mostrar cartão de boas-vindas no Stand-by');
    assert(hudSrc.includes('Arena em Stand-by'), 'Deve preservar indicador Arena em Stand-by');
  });

  test('P6.3-05: Limites orbitais da câmera Stand-by respeitam bounds e impedem invasão do trem', () => {
    const clamped = standbyUtils.clampStandbyOrbit({ azimuth: 9, polar: 0.1, distance: 2, fov: 120 });
    assert.strictEqual(clamped.azimuth, standbyUtils.STANDBY_CAMERA_ORBIT_BOUNDS.maxAzimuth);
    assert.strictEqual(clamped.polar, standbyUtils.STANDBY_CAMERA_ORBIT_BOUNDS.minPolar);
    assert.strictEqual(clamped.distance, standbyUtils.STANDBY_CAMERA_ORBIT_BOUNDS.minDistance);
    assert.strictEqual(clamped.fov, standbyUtils.STANDBY_CAMERA_ORBIT_BOUNDS.maxFov);

    const cart = standbyUtils.orbitToCartesian({ azimuth: 0, polar: 1.46, distance: 18.5, target: [0, 1.25, -4.0] });
    assert(cart.position[2] >= 14.0, 'Câmera deve permanecer fora da área do trem');
  });

  console.log(`\n[test-p6-standby-scene] PASS: ${passed} | FAIL: ${failed} | TOTAL: ${passed + failed}\n`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
