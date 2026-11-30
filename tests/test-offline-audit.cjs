'use strict';
/**
 * test-offline-audit.cjs — Offline Resource Audit
 * Scans frontend/src for external URL references that would break offline mode.
 */

const fs = require('fs');
const path = require('path');

const FRONTEND_SRC = path.join(__dirname, '..', 'frontend', 'src');
const EXTERNAL_PATTERNS = [
  /https:\/\/fonts\.googleapis\.com/g,
  /https:\/\/fonts\.gstatic\.com/g,
  /https:\/\/cdn\./g,
  /https:\/\/unpkg\.com/g,
  /https:\/\/jsdelivr\.net/g,
  /https:\/\/cdnjs\.cloudflare\.com/g,
];

let passed = 0, failed = 0;
const violations = [];

function scanDir(dir) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!['node_modules', '.git', 'dist'].includes(entry.name)) scanDir(fullPath);
    } else if (entry.isFile() && /\.(js|jsx|ts|tsx|css|html)$/.test(entry.name)) {
      const content = fs.readFileSync(fullPath, 'utf8');
      for (const pattern of EXTERNAL_PATTERNS) {
        const matches = content.match(pattern);
        if (matches) {
          violations.push({ file: path.relative(process.cwd(), fullPath), matches });
        }
      }
    }
  }
}

function test(name, condition, detail = '') {
  if (condition) { passed++; console.log(`  \x1b[32m✓ PASS\x1b[0m ${name}`); }
  else { failed++; console.log(`  \x1b[31m✗ FAIL\x1b[0m ${name}${detail ? '\n    → ' + detail : ''}`); }
}

async function main() {
  console.log('\n[test-offline-audit] Auditoria de recursos externos...\n');

  if (!fs.existsSync(FRONTEND_SRC)) {
    console.error('  SKIP: frontend/src não encontrado. Execute do diretório raiz do projeto.');
    process.exit(0);
  }

  scanDir(FRONTEND_SRC);

  test('A01: index.css sem Google Fonts CDN import',
    violations.filter(v => v.file.includes('index.css') && v.matches.some(m => m.includes('fonts.googleapis'))).length === 0,
    violations.filter(v => v.file.includes('index.css')).map(v => v.file).join(', ')
  );

  test('A02: Sem referências diretas a CDN externas no código fonte',
    violations.length === 0,
    violations.length > 0
      ? violations.map(v => `${v.file}: ${v.matches.join(', ')}`).join('\n    → ')
      : ''
  );

  // Check vite.config.js for host: true
  const viteConfig = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'vite.config.js'), 'utf8');
  test('A03: vite.config.js tem host: true para acesso LAN', viteConfig.includes('host: true'), 'Adicione host: true ao server config');

  // Check fonts directory exists
  const fontsDir = path.join(__dirname, '..', 'frontend', 'public', 'fonts');
  test('A04: Diretório frontend/public/fonts/ existe', fs.existsSync(fontsDir), 'Execute: mkdir frontend/public/fonts');

  // Check index.css has @font-face
  const indexCss = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'index.css'), 'utf8');
  test('A05: index.css tem declarações @font-face locais', indexCss.includes('@font-face'), 'Google Fonts import ainda presente?');

  // Check Phase 5E GLB + offline Meshopt compliance
  const crowdGlb = path.join(__dirname, '..', 'frontend', 'public', 'models', 'robot-crowd.glb');
  test('A06: Modelo 3D robot-crowd.glb existe localmente em frontend/public/models/', fs.existsSync(crowdGlb), crowdGlb);
  const crowdJsx = fs.readFileSync(path.join(__dirname, '..', 'frontend', 'src', 'components', 'stage', 'CrowdBleachers3D.jsx'), 'utf8');
  test('A07: CrowdBleachers3D usa Meshopt local sem Draco CDN', crowdJsx.includes('useGLTF(CROWD_GLB_PATH, false, true)') && !crowdJsx.includes('gstatic'));

  if (violations.length > 0) {
    console.log('\n\x1b[33mReferências externas encontradas:\x1b[0m');
    violations.forEach(v => {
      console.log(`  ${v.file}:`);
      v.matches.forEach(m => console.log(`    → ${m}`));
    });
  }

  console.log(`\n[test-offline-audit] PASS: ${passed} | FAIL: ${failed} | TOTAL: ${passed + failed}`);
  if (failed > 0) {
    console.log('\x1b[33mAuditoria offline detectou recursos externos. Revise antes do show local.\x1b[0m');
    process.exit(1);
  }
  process.exit(0);
}

main();
