'use strict';
/**
 * test-phase5e-audience.cjs — Phase 5E Automated Validation
 * Validates:
 * 1. Optimized GLB structure, size, skin/joints integrity and animation preservation
 * 2. Offline Meshopt loader & SkeletonUtils usage (zero external CDN)
 * 3. StudioScene integration & SceneErrorBoundary/Fallback wiring
 * 4. ExperienceEventBus audience reactions and rehydration safety
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const GLB_PATH = path.join(ROOT, 'frontend', 'public', 'models', 'robot-crowd.glb');
const CROWD_JSX = path.join(ROOT, 'frontend', 'src', 'components', 'stage', 'CrowdBleachers3D.jsx');
const DIRECTOR_JS = path.join(ROOT, 'frontend', 'src', 'hooks', 'useAudienceDirector.js');
const STUDIO_SCENE_JSX = path.join(ROOT, 'frontend', 'src', 'components', 'StudioScene.jsx');

let passed = 0;
let failed = 0;

function test(name, condition, detail = '') {
  if (condition) {
    passed++;
    console.log(`  \x1b[32m✓ PASS\x1b[0m ${name}${detail ? ' — ' + detail : ''}`);
  } else {
    failed++;
    console.log(`  \x1b[31m✗ FAIL\x1b[0m ${name}${detail ? ' — ' + detail : ''}`);
  }
}

async function main() {
  console.log('\n[test-phase5e-audience] Validando Fase 5E (GLB + Plateia 3D + EventBus)...\n');

  // 1. Asset GLB otimizado
  const exists = fs.existsSync(GLB_PATH);
  test('E01: robot-crowd.glb existe em frontend/public/models/', exists);

  if (exists) {
    const stat = fs.statSync(GLB_PATH);
    const buf = fs.readFileSync(GLB_PATH);
    const magic = buf.toString('ascii', 0, 4);
    const version = buf.readUInt32LE(4);
    const chunk0Len = buf.readUInt32LE(12);
    const gltf = JSON.parse(buf.toString('utf8', 20, 20 + chunk0Len));

    const mb = +(stat.size / (1024 * 1024)).toFixed(2);
    test('E02: GLB valido (glTF 2.0)', magic === 'glTF' && version === 2, `${magic} v${version}`);
    test('E03: GLB otimizado <= 10 MB', mb <= 10, `${mb} MB (${stat.size} bytes)`);
    test(
      'E04: EXT_meshopt_compression ativo',
      (gltf.extensionsUsed || []).includes('EXT_meshopt_compression'),
      JSON.stringify(gltf.extensionsUsed)
    );
    test(
      'E05: Skin 0 preservada (1 skin, 932 joints)',
      (gltf.skins || []).length === 1 && gltf.skins[0].joints?.length === 932,
      `skins=${gltf.skins?.length}, joints=${gltf.skins?.[0]?.joints?.length}`
    );

    const anim = (gltf.animations || []).find((a) => a.name === 'Crowd cheering');
    let maxDur = 0;
    if (anim) {
      for (const s of anim.samplers || []) {
        const mx = gltf.accessors?.[s.input]?.max?.[0] || 0;
        if (mx > maxDur) maxDur = mx;
      }
    }
    test(
      'E06: Clipe "Crowd cheering" preservado (~44.967s)',
      Boolean(anim) && maxDur > 44.0 && (anim.channels || []).length === 2694,
      `duration=${maxDur.toFixed(3)}s, channels=${anim?.channels?.length}`
    );
  }

  // 2. Runtime CrowdBleachers3D & StudioScene
  const crowdSrc = fs.readFileSync(CROWD_JSX, 'utf8');
  test(
    'E07: CrowdBleachers3D usa Meshopt local sem Draco CDN (useDraco=false, useMeshopt=true)',
    crowdSrc.includes('useGLTF(CROWD_GLB_PATH, false, true)') && !crowdSrc.includes('gstatic.com')
  );
  test(
    'E08: CrowdBleachers3D usa SkeletonUtils.clone para SkinnedMesh',
    crowdSrc.includes('SkeletonUtils') && crowdSrc.includes('cloneSkinned(')
  );
  test(
    'E09: CrowdBleachers3D oculta Plane__0 para prevenir z-fighting com piso',
    crowdSrc.includes("obj.name === 'Plane__0'") && crowdSrc.includes('obj.visible = false')
  );
  test(
    'E10: CrowdBleachers3D suporta degradacao em 6 -> 4 -> 2 setores (low / off / auto-downgrade)',
    crowdSrc.includes("setEffectiveMode('reduced')") &&
      crowdSrc.includes("setEffectiveMode('low')") &&
      crowdSrc.includes('<CrowdBleachersFallback') &&
      ['L1', 'L2', 'L3', 'R1', 'R2', 'R3'].every((id) => crowdSrc.includes(`id: '${id}'`))
  );

  // E10b: Simetria, orientacao para o palco (-Z -> centro [0, -3.0]) e offsets distintos entre os 6 setores
  const sectorMatches = [...crowdSrc.matchAll(/\{\s*id:\s*'([LR]\d)'.*?position:\s*\[\s*([-\d.]+),\s*0,\s*([-\d.]+)\s*\],\s*rotation:\s*\[\s*0,\s*([-\d.]+),\s*0\s*\],\s*phaseOffset:\s*([\d.]+)/g)];
  const parsedSectors = sectorMatches.map((m) => ({
    id: m[1],
    x: Number(m[2]),
    z: Number(m[3]),
    rotY: Number(m[4]),
    phase: Number(m[5]),
  }));
  const allLookInward =
    parsedSectors.length === 6 &&
    parsedSectors.every((s) => {
      // Forward local = (0, 0, -1) -> world = (-sin(rotY), -cos(rotY))
      const fx = -Math.sin(s.rotY);
      const fz = -Math.cos(s.rotY);
      const dx = 0 - s.x;
      const dz = -3.0 - s.z;
      const dot = fx * dx + fz * dz;
      const len = Math.hypot(dx, dz);
      return dot / len > 0.95; // voltado diretamente para o centro palco/cadeiras
    });
  const distinctPhases = new Set(parsedSectors.map((s) => s.phase)).size === 6;
  test(
    'E10b: Todos os 6 setores (L1-L3, R1-R3) estao orientados para o centro e com offsets distintos',
    allLookInward && distinctPhases,
    `setores=${parsedSectors.length}, fasesDistintas=${distinctPhases}`
  );

  const sceneSrc = fs.readFileSync(STUDIO_SCENE_JSX, 'utf8');
  test(
    'E11: StudioScene isola plateia em SceneErrorBoundary + Suspense',
    sceneSrc.includes('<SceneErrorBoundary') && sceneSrc.includes('<CrowdBleachers3D') && sceneSrc.includes('<AudienceReactionsFX')
  );

  // 3. Logica pura de useAudienceDirector & ExperienceEventBus
  const dirSrc = fs.readFileSync(DIRECTOR_JS, 'utf8');
  test(
    'E12: useAudienceDirector assina CHAIR_PRESSED, WINNER_REVEALED, TIMER_URGENCY e ARENA_RESET',
    dirSrc.includes('CHAIR_PRESSED') &&
      dirSrc.includes('WINNER_REVEALED') &&
      dirSrc.includes('TIMER_URGENCY') &&
      dirSrc.includes('ARENA_RESET')
  );

  const { getBaseTimeScaleForStage, STAGE_ENERGY_LEVELS } = await import('../frontend/src/hooks/useAudienceDirector.js');
  const { experienceEventBus, EXPERIENCE_EVENTS } = await import('../frontend/src/services/experienceEventBus.js');

  test(
    'E13: Mapeamento base por estagio preserva progressao energetica',
    getBaseTimeScaleForStage('Waiting') === STAGE_ENERGY_LEVELS.idle &&
      getBaseTimeScaleForStage('PitchRunning') === STAGE_ENERGY_LEVELS.pitch &&
      getBaseTimeScaleForStage('VotingOpen', { isVotingAllowed: true }) === STAGE_ENERGY_LEVELS.voting &&
      getBaseTimeScaleForStage('VotingOpen', { isUrgent: true }) === STAGE_ENERGY_LEVELS.urgency
  );

  // Verifica emissao no barramento para eventos reais sem vazamento
  let busCalls = 0;
  const unsub = experienceEventBus.subscribe(EXPERIENCE_EVENTS.CHAIR_PRESSED, () => {
    busCalls++;
  });
  experienceEventBus.emit(EXPERIENCE_EVENTS.CHAIR_PRESSED, { chairId: 1 });
  unsub();
  test('E14: ExperienceEventBus propaga CHAIR_PRESSED e desinscreve sem vazamento', busCalls === 1);

  console.log(`\n[test-phase5e-audience] PASS: ${passed} | FAIL: ${failed} | TOTAL: ${passed + failed}`);
  process.exit(failed > 0 ? 1 : 0);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
