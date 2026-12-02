/**
 * tests/test-judge-avatar-offline.cjs — Valida remoção de ui-avatars, fallback sólido offline e upload de foto de jurado
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function walkFiles(dir, exts, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === 'node_modules' || entry.name === 'bin' || entry.name === 'obj' || entry.name === 'dist') continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkFiles(full, exts, out);
    } else if (exts.some((ext) => entry.name.endsWith(ext))) {
      out.push(full);
    }
  }
  return out;
}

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

console.log('\n[test-judge-avatar-offline] Validando avatares offline e upload de foto de jurados...\n');

const avatarSrc = read('frontend/src/components/JudgeAvatar.jsx');
const stageHudSrc = read('frontend/src/components/stage/StageHUD.jsx');
const juryTabSrc = read('frontend/src/pages/operator/OperatorJuryTab.jsx');
const judgeModalSrc = read('frontend/src/components/operator/JudgeModal.jsx');
const programCs = read('backend/Program.cs');

check('J01: Nenhuma referência a ui-avatars ou api/?name= em frontend/src ou backend', () => {
  const files = [
    ...walkFiles(path.join(ROOT, 'frontend', 'src'), ['.js', '.jsx', '.ts', '.tsx']),
    ...walkFiles(path.join(ROOT, 'backend'), ['.cs']),
  ];
  for (const f of files) {
    const content = fs.readFileSync(f, 'utf8');
    assert(!content.includes('ui-avatars'), `Referencia ui-avatars encontrada em ${path.relative(ROOT, f)}`);
    assert(!content.includes('api/?name='), `Referencia api/?name= encontrada em ${path.relative(ROOT, f)}`);
  }
});

check('J02: Nenhuma referência a /samples/judges/*.png inexistente em StageHUD, OperatorJuryTab, JudgeModal ou backend', () => {
  const files = [
    ...walkFiles(path.join(ROOT, 'frontend', 'src'), ['.js', '.jsx']),
    ...walkFiles(path.join(ROOT, 'backend'), ['.cs']),
  ].filter((f) => !f.endsWith('JudgeAvatar.jsx'));
  for (const f of files) {
    const content = fs.readFileSync(f, 'utf8');
    assert(!content.includes('/samples/judges/'), `Caminho inexistente /samples/judges/ em ${path.relative(ROOT, f)}`);
  }
});

check('J03: JudgeAvatar usa resolveMediaUrl e fallback sólido sem retry em loop no onError', () => {
  assert(avatarSrc.includes('resolveMediaUrl(avatarUrl)'), 'resolveMediaUrl ausente');
  assert(avatarSrc.includes('failedUrl !== resolvedUrl'), 'Controle de falha única ausente');
  assert(avatarSrc.includes('onError={() => setFailedUrl(resolvedUrl)}'), 'onError deve marcar URL falha uma única vez');
  assert(avatarSrc.includes('style={{ backgroundColor: fallbackColor }}'), 'Fallback de cor sólida ausente');
});

check('J04: StageHUD e OperatorJuryTab usam JudgeAvatar em vez de <img> com fallback externo', () => {
  assert(stageHudSrc.includes('<JudgeAvatar'), 'StageHUD nao usa JudgeAvatar');
  assert(!stageHudSrc.includes('ui-avatars'), 'StageHUD ainda contem ui-avatars');
  assert(juryTabSrc.includes('<JudgeAvatar'), 'OperatorJuryTab nao usa JudgeAvatar');
  assert(!juryTabSrc.includes('ui-avatars'), 'OperatorJuryTab ainda contem ui-avatars');
});

check('J05: JudgeModal permite upload via projectsApi.uploadMedia e foto opcional', () => {
  assert(judgeModalSrc.includes('projectsApi.uploadMedia(file)'), 'JudgeModal nao reutiliza projectsApi.uploadMedia');
  assert(judgeModalSrc.includes('isValidMediaUrl'), 'JudgeModal deve validar midia via isValidMediaUrl');
  assert(!judgeModalSrc.includes("A URL da foto/avatar é obrigatória."), 'JudgeModal nao deve exigir avatarUrl obrigatoriamente');
  assert(judgeModalSrc.includes('<JudgeAvatar'), 'JudgeModal deve exibir preview com JudgeAvatar');
});

check('J06: Backend aceita AvatarUrl vazio na criacao e permite limpeza na edicao', () => {
  assert(programCs.includes('AvatarUrl = dto.AvatarUrl?.Trim() ?? string.Empty'), 'POST /api/judges deve aceitar AvatarUrl vazio');
  assert(programCs.includes('if (dto.AvatarUrl != null)'), 'PUT /api/judges/{id} deve permitir atualizar/limpar AvatarUrl');
});

console.log(`\n[test-judge-avatar-offline] PASS: ${passed} | FAIL: ${failed} | TOTAL: ${passed + failed}\n`);
process.exit(failed > 0 ? 1 : 0);
