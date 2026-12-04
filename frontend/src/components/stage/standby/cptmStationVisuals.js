import * as THREE from 'three';

/**
 * Gera textura procedural de concreto aparente / piso urbano em Canvas 2D (100% offline).
 */
export function createConcreteTexture({
  baseHex = '#8d939a',
  speckleHex = '#6e747c',
  highlightHex = '#a6acb3',
  repeatX = 6,
  repeatY = 6,
} = {}) {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = baseHex;
  ctx.fillRect(0, 0, size, size);

  // Variação mineral determinística (sem Math.random para consistência visual)
  let seed = 1337;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < 2400; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const r = 0.6 + rand() * 1.8;
    ctx.globalAlpha = 0.08 + rand() * 0.14;
    ctx.fillStyle = rand() > 0.45 ? speckleHex : highlightHex;
    ctx.fillRect(x, y, r, r);
  }

  // Juntas sutis de concreto
  ctx.globalAlpha = 0.12;
  ctx.strokeStyle = speckleHex;
  ctx.lineWidth = 1;
  for (let p = 64; p < size; p += 64) {
    ctx.beginPath();
    ctx.moveTo(0, p);
    ctx.lineTo(size, p);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeatX, repeatY);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Gera textura procedural de lastro de brita ferroviária (100% offline).
 */
export function createBallastTexture() {
  if (typeof document === 'undefined') return null;
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.fillStyle = '#26292e';
  ctx.fillRect(0, 0, size, size);

  let seed = 4242;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  const tones = ['#3e434b', '#1b1d21', '#525760', '#31353b'];
  for (let i = 0; i < 4200; i++) {
    const x = rand() * size;
    const y = rand() * size;
    const w = 1.5 + rand() * 3.0;
    const h = 1.5 + rand() * 2.5;
    ctx.globalAlpha = 0.35 + rand() * 0.45;
    ctx.fillStyle = tones[Math.floor(rand() * tones.length)];
    ctx.fillRect(x, y, w, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(24, 60);
  tex.needsUpdate = true;
  return tex;
}

/**
 * Gera placa de sinalização suspensa inspirada na comunicação visual da CPTM (100% offline).
 */
export function createCptmSignTexture(title = 'Via 2  •  Arena Voice', subtitle = 'Plataforma Central') {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  // Fundo vermelho institucional CPTM
  ctx.fillStyle = '#b91c1c';
  ctx.fillRect(0, 0, 512, 128);

  // Tarja superior escura discreta
  ctx.fillStyle = '#18181b';
  ctx.fillRect(0, 0, 512, 16);

  // Losango branco característico à esquerda
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(46, 46);
  ctx.lineTo(66, 66);
  ctx.lineTo(46, 86);
  ctx.lineTo(26, 66);
  ctx.closePath();
  ctx.fill();

  // Texto principal
  ctx.fillStyle = '#ffffff';
  ctx.font = 'bold 34px sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 86, 56);

  ctx.fillStyle = '#f3f4f6';
  ctx.font = '600 20px sans-serif';
  ctx.fillText(subtitle, 86, 94);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Detecta a altura exata da superfície da plataforma via Raycaster em world-space
 * para apoiar a faixa tátil amarela sem flutuar nem causar z-fighting.
 */
export function probePlatformSurfaceY(stationRoot, sampleX = -2.4, sampleZ = 0) {
  if (!stationRoot) return 0.92;
  stationRoot.updateMatrixWorld(true);
  const raycaster = new THREE.Raycaster(
    new THREE.Vector3(sampleX, 3.2, sampleZ),
    new THREE.Vector3(0, -1, 0),
    0.1,
    3.1
  );
  const hits = raycaster.intersectObject(stationRoot, true);
  const validHit = hits.find((h) => h.point.y > 0.25 && h.point.y < 2.2);
  return validHit ? validHit.point.y : 0.92;
}

/**
 * Aplica paleta industrial metropolitana CPTM aos 5 materiais independentes de train-station.glb.
 */
export function applyCptmStationMaterials(stationRoot, textures) {
  const clonedMaterials = [];
  stationRoot.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    obj.castShadow = false;
    obj.receiveShadow = true;

    const mat = obj.material.clone();
    clonedMaterials.push(mat);

    if (mat.name === 'lambert2') {
      // Pisos das plataformas, pilares principais e muretas -> cinza urbano médio
      mat.color = new THREE.Color('#969ca3');
      mat.roughness = 0.84;
      mat.metalness = 0.06;
      if (textures.platform) mat.map = textures.platform;
    } else if (mat.name === 'lambert4') {
      // Vigas, escadas e bordas estruturais -> concreto aparente cinza-bege
      mat.color = new THREE.Color('#8a8277');
      mat.roughness = 0.86;
      mat.metalness = 0.06;
      if (textures.concrete) mat.map = textures.concrete;
    } else if (mat.name === 'lambert6') {
      // Cobertura/mezanino -> concreto industrial mais escuro
      mat.color = new THREE.Color('#5a554e');
      mat.roughness = 0.88;
      mat.metalness = 0.08;
      if (textures.concrete) mat.map = textures.concrete;
    } else if (mat.name === 'lambert3') {
      // Trilhos, dormentes, bancos e corrimãos metálicos
      mat.color = new THREE.Color('#3b3f46');
      mat.roughness = 0.44;
      mat.metalness = 0.58;
    } else {
      // lambert1 -> detalhes cinza
      mat.color = new THREE.Color('#73777d');
      mat.roughness = 0.8;
      mat.metalness = 0.1;
    }

    mat.needsUpdate = true;
    obj.material = mat;
  });
  return clonedMaterials;
}
