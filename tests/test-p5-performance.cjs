/**
 * tests/test-p5-performance.cjs — Validação Automatizada da Etapa P5 (Performance 3D e Arquibancadas)
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

function read(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), 'utf8');
}

async function run() {
  let passed = 0;
  let failed = 0;

  function check(name, fn) {
    try {
      fn();
      console.log(`  ✓ PASS ${name}`);
      passed += 1;
    } catch (err) {
      console.error(`  ✗ FAIL ${name}: ${err.message}`);
      failed += 1;
    }
  }

  console.log('\n[test-p5-performance] Validando P5 (Crowd, Sombras, Qualidade Adaptativa e Camera)...\n');

  const utilsUrl = pathToFileURL(
    path.join(ROOT, 'frontend', 'src', 'components', 'stage', 'crowdQualityUtils.js')
  ).href;
  const utils = await import(utilsUrl);

  const crowdSrc = read('frontend/src/components/stage/CrowdBleachers3D.jsx');
  const fallbackSrc = read('frontend/src/components/stage/CrowdBleachersFallback.jsx');
  const chairSrc = read('frontend/src/components/Chair.jsx');
  const sceneSrc = read('frontend/src/components/StudioScene.jsx');
  const canvasSrc = read('frontend/src/components/StudioCanvas.jsx');
  const registrySrc = read('frontend/src/experiences/experienceRegistry.js');

  // P5.1 — Crowd animation & memory
  check('P5.1-01: Pool compartilhado de materiais + dispose por refCount em CrowdBleachers3D', () => {
    assert(crowdSrc.includes('acquireSharedStageMaterial'), 'acquireSharedStageMaterial ausente');
    assert(crowdSrc.includes('releaseMaterialPoolRef'), 'releaseMaterialPoolRef ausente');
    assert(crowdSrc.includes('mat.dispose?.()'), 'dispose de material ausente');
    assert(crowdSrc.includes('mixer.uncacheRoot(root)'), 'uncacheRoot ausente');
    assert(crowdSrc.includes('mixer.uncacheClip(clip)'), 'uncacheClip ausente');
  });

  check('P5.1-02: Frustum culling de AnimationMixer + scratch objects fora do useFrame', () => {
    assert(crowdSrc.includes('const _frustum = new THREE.Frustum()'), 'Scratch _frustum ausente');
    assert(crowdSrc.includes('intersectsSphere(_sectorSphere)'), 'intersectsSphere ausente');
    assert(crowdSrc.includes('entry.hiddenDt += dt'), 'Acúmulo hiddenDt ausente');
  });

  // P5.2 — Shadows, lights & GPU
  check('P5.2-01: Chair.jsx remove castShadow dos 5 spotlights individuais', () => {
    const spotBlock = chairSrc.match(/<spotLight[\s\S]*?\/>/)?.[0] || '';
    assert(spotBlock.length > 0, 'spotLight nao encontrado em Chair.jsx');
    assert(!spotBlock.includes('castShadow'), 'Chair spotLight ainda possui castShadow');
    assert(!spotBlock.includes('shadow-mapSize'), 'Chair spotLight ainda possui shadow-mapSize');
  });

  check('P5.2-02: StudioScene mantém apenas 1 luz com castShadow (directionalLight 1024x1024)', () => {
    const spotMatches = sceneSrc.match(/<spotLight[\s\S]*?\/>/g) || [];
    for (const s of spotMatches) {
      assert(!s.includes('castShadow'), 'spotLight do TieredPitchStage nao deveria ter castShadow');
    }
    const dirBlock = sceneSrc.match(/<directionalLight[\s\S]*?castShadow[\s\S]*?\/>/)?.[0] || '';
    assert(dirBlock.includes('shadow-mapSize={[1024, 1024]}'), 'DirectionalLight deve usar shadow-mapSize 1024x1024');
    assert(dirBlock.includes('shadow-normalBias'), 'DirectionalLight deve configurar shadow-normalBias');
  });

  check('P5.2-03: LiveShowScene usa ContactShadows frames={1} e StudioCanvas usa dpr={[1, 1.5]} + preserveDrawingBuffer: false', () => {
    assert(canvasSrc.includes('dpr={[1, 1.5]}'), 'Canvas dpr deveria ser [1, 1.5]');
    assert(canvasSrc.includes('preserveDrawingBuffer: false'), 'preserveDrawingBuffer deveria ser false');
    const csBlock = registrySrc.match(/ContactShadows,\s*\{[\s\S]*?\}/)?.[0] || '';
    assert(csBlock.includes('frames: 1'), 'ContactShadows deveria usar frames: 1');
    assert(csBlock.includes('resolution: 512'), 'ContactShadows deveria definir resolution: 512');
  });

  // P5.3 — Adaptive Quality & Complement Fallback
  check('P5.3-01: parseCrowdQualityParam e isPerfTelemetryEnabled tratam query params corretamente', () => {
    assert.strictEqual(utils.parseCrowdQualityParam(''), 'full');
    assert.strictEqual(utils.parseCrowdQualityParam('?crowd=balanced'), 'balanced');
    assert.strictEqual(utils.parseCrowdQualityParam('?crowd=reduced'), 'reduced');
    assert.strictEqual(utils.parseCrowdQualityParam('?crowd=low'), 'low');
    assert.strictEqual(utils.parseCrowdQualityParam('?crowd=off'), 'off');
    assert.strictEqual(utils.parseCrowdQualityParam('?crowd=invalid'), 'full');
    assert.strictEqual(utils.isPerfTelemetryEnabled(''), false);
    assert.strictEqual(utils.isPerfTelemetryEnabled('?perf=1'), true);
    assert.strictEqual(utils.isPerfTelemetryEnabled('?perf=true'), true);
  });

  check('P5.3-02: Setores complementares preservam arquibancada completa (6 setores) em reduced e low', () => {
    assert.deepStrictEqual([...utils.getFallbackComplementIds('full')], []);
    assert.deepStrictEqual([...utils.getFallbackComplementIds('balanced')], []);
    assert.deepStrictEqual([...utils.getFallbackComplementIds('reduced')], ['L2', 'R2']);
    assert.deepStrictEqual([...utils.getFallbackComplementIds('low')], ['L1', 'L3', 'R1', 'R3']);
    assert(fallbackSrc.includes('sectorIds = null'), 'CrowdBleachersFallback deve aceitar prop sectorIds');
  });

  check('P5.3-03: Tier balanced congela back sectors e reduz stride dos front/mid', () => {
    assert.strictEqual(utils.getAnimationStrideForSector('back', false, 'balanced'), Infinity);
    assert.strictEqual(utils.getAnimationStrideForSector('front', false, 'balanced'), 3);
    assert.strictEqual(utils.getAnimationStrideForSector('front', true, 'full'), 1);
    assert.strictEqual(utils.getAnimationStrideForSector('front', false, 'full'), 2);
    assert.strictEqual(utils.getAnimationStrideForSector('back', false, 'full'), 3);
  });

  check('P5.3-04: Máquina de estados adaptativa respeita cooldown, degrau progressivo e recuperação', () => {
    const tracker = utils.createAdaptiveTracker(0);
    // Antes do cooldown (8s), nenhuma transição ocorre
    assert.strictEqual(utils.evaluateAdaptiveStep('full', 0.04, 3000, tracker, 'full'), null);

    // Após 8s com FPS baixo (<31fps), full -> balanced primeiro (não pula direto para 4/2 setores)
    const step1 = utils.evaluateAdaptiveStep('full', 0.036, 9000, tracker, 'full');
    assert.deepStrictEqual(step1, { nextMode: 'balanced', reason: 'downgrade' });

    // Cooldown bloqueia degrau imediato seguinte
    assert.strictEqual(utils.evaluateAdaptiveStep('balanced', 0.05, 11000, tracker, 'full'), null);

    // Após cooldown, balanced -> reduced
    const step2 = utils.evaluateAdaptiveStep('balanced', 0.045, 18000, tracker, 'full');
    assert.deepStrictEqual(step2, { nextMode: 'reduced', reason: 'downgrade' });

    // Recuperação exige 3 janelas saudáveis consecutivas e respeita teto maxAllowedMode
    assert.strictEqual(utils.evaluateAdaptiveStep('reduced', 0.016, 30000, tracker, 'full'), null);
    assert.strictEqual(utils.evaluateAdaptiveStep('reduced', 0.016, 31000, tracker, 'full'), null);
    const rec = utils.evaluateAdaptiveStep('reduced', 0.016, 32000, tracker, 'full');
    assert.deepStrictEqual(rec, { nextMode: 'balanced', reason: 'recovery' });

    // Se usuário forçou ?crowd=reduced, nunca recupera acima de reduced
    const lockedTracker = utils.createAdaptiveTracker(0);
    assert.strictEqual(utils.evaluateAdaptiveStep('reduced', 0.015, 15000, lockedTracker, 'reduced'), null);
  });

  // P5.4 — Camera & Visibility
  check('P5.4-01: Presets de câmera ampliam visibilidade sem cortar cadeiras ou telão em 16:9 e viewports estreitos', () => {
    const frontal = utils.computeStageCameraConfig('frontal', 16 / 9);
    const wide = utils.computeStageCameraConfig('wide', 16 / 9);
    const narrow = utils.computeStageCameraConfig('frontal', 1.0);

    // Em frontal 16:9, half-HFOV deve cobrir L3/R3 (x=18.82, z=-8.18) com folga
    const halfVfovRad = ((frontal.fov / 2) * Math.PI) / 180;
    const halfHfovRad = Math.atan(Math.tan(halfVfovRad) * (16 / 9));
    const dzL3 = frontal.position[2] - (-8.18);
    const angleL3 = Math.atan(18.82 / dzL3);
    assert(angleL3 < halfHfovRad, `L3 (${angleL3.toFixed(3)} rad) fora do half-HFOV (${halfHfovRad.toFixed(3)} rad)`);

    // Em wide 16:9, half-HFOV deve cobrir inclusive L2/R2 (x=20.52, z=2.0) por completo
    const wideHalfVfov = ((wide.fov / 2) * Math.PI) / 180;
    const wideHalfHfov = Math.atan(Math.tan(wideHalfVfov) * (16 / 9));
    const angleL2Wide = Math.atan(20.52 / (wide.position[2] - 2.0));
    assert(angleL2Wide < wideHalfHfov, `Wide nao cobre L2/R2 completamente`);

    // Em viewport estreito (1.0), FOV vertical compensa acima do baseFov
    assert(narrow.fov > frontal.fov && narrow.fov <= 68, `FOV responsivo inválido em aspect 1.0: ${narrow.fov}`);
  });

  console.log(`\n[test-p5-performance] PASS: ${passed} | FAIL: ${failed} | TOTAL: ${passed + failed}\n`);
  process.exit(failed > 0 ? 1 : 0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
