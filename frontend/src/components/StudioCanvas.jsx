import React, { Suspense, useEffect, useMemo, useState } from 'react';
import { Canvas, useThree } from '@react-three/fiber';
import { OrbitControls, ContactShadows } from '@react-three/drei';
import { EffectComposer, Bloom, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import { StudioScene } from './StudioScene';
import {
  applyCameraFov,
  computeStageCameraConfig,
  isPerfTelemetryEnabled,
} from './stage/crowdQualityUtils';

function ResponsiveCameraController({ viewMode }) {
  const { camera, size } = useThree();
  const aspect = size.height > 0 ? size.width / size.height : 16 / 9;

  useEffect(() => {
    const next = computeStageCameraConfig(viewMode, aspect);
    applyCameraFov(camera, next.fov);
  }, [camera, viewMode, aspect]);

  return null;
}

function StagePerfOverlay() {
  const [perf, setPerf] = useState(null);

  useEffect(() => {
    const id = window.setInterval(() => {
      if (window.__ARENA_PERF__) {
        setPerf({ ...window.__ARENA_PERF__ });
      }
    }, 500);
    return () => window.clearInterval(id);
  }, []);

  if (!perf) return null;

  return (
    <div
      style={{
        position: 'absolute',
        bottom: 12,
        left: 12,
        zIndex: 40,
        padding: '6px 10px',
        borderRadius: 8,
        background: 'rgba(10, 12, 18, 0.82)',
        color: '#e2e8f0',
        fontFamily: 'monospace',
        fontSize: 11,
        pointerEvents: 'none',
        border: '1px solid rgba(255,255,255,0.12)',
      }}
    >
      {`FPS: ${perf.fps} (${perf.avgFrameMs}ms) | Tier: ${perf.qualityMode} | GLB: ${perf.glbSectors} (${perf.animatedInFrustum} anim) | Draws: ${perf.drawCalls ?? '-'} | Tris: ${perf.triangles ?? '-'}`}
    </div>
  );
}

/**
 * StudioCanvas — R3F Canvas container da Arena Voice.
 * Configura renderizador (sRGB, sombras suaves), câmera institucional de keynote,
 * controles de visualização e atmosfera de profundidade cênica.
 * 
 * Milestone 2D.4: Dynamic Theming & Reactive Stage Experience.
 * Integra branding dinâmico reativo e iluminação cênica aprimorada.
 * 
 * Milestone 5A & 5B: Live Show Experience & Immersive Stage (ADR-026 & ADR-027).
 * - Pipeline de postprocessing: EffectComposer + Bloom seletivo + ToneMapping ACES Filmic;
 * - Propagação autoritativa de pitchState para reatividade cênica sincronizada ao show.
 */
export function StudioCanvas({
  chairs = [],
  branding = {},
  pitchState = null,
  currentProject = null,
  currentEvent = null,
}) {
  const showPerfHud = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return isPerfTelemetryEnabled(window.location.search);
  }, []);

  // Configuração dinâmica de enquadramento institucional e FOV responsivo (P5.4)
  const cameraConfig = useMemo(() => {
    let viewMode = 'frontal';
    let aspect = 16 / 9;
    if (typeof window !== 'undefined') {
      const params = new URLSearchParams(window.location.search);
      viewMode = params.get('view') || 'frontal';
      if (window.innerHeight > 0) {
        aspect = window.innerWidth / window.innerHeight;
      }
    }
    return computeStageCameraConfig(viewMode, aspect);
  }, []);

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        background: 'radial-gradient(ellipse at center top, #241b14 0%, #0c0907 65%, #050403 100%)',
      }}
    >
      <Canvas
        shadows="soft"
        dpr={[1, 1.5]} // pixel ratio balanceado para nitidez HD/4K e estabilidade de fill-rate
        camera={{
          position: cameraConfig.position,
          fov: cameraConfig.fov,
          near: 0.1,
          far: 140,
        }}
        gl={{
          antialias: true,
          powerPreference: 'high-performance',
          outputColorSpace: THREE.SRGBColorSpace,
          // toneMapping delegado ao EffectComposer (ToneMapping ACES Filmic effect)
          toneMapping: THREE.NoToneMapping,
          toneMappingExposure: 1.25,
          preserveDrawingBuffer: false,
        }}
        onCreated={({ gl }) => {
          gl.shadowMap.enabled = true;
          gl.shadowMap.type = THREE.PCFSoftShadowMap;
        }}
      >
        {/* Cor de fundo cênica profunda em tons quentes de grafite/ébano */}
        <color attach="background" args={['#0a0807']} />

        {/* Neblina atmosférica quente com gradiente suave */}
        <fog attach="fog" args={['#0a0807', 32, 95]} />

        <ResponsiveCameraController viewMode={cameraConfig.viewMode} />

        {/* ── Controles de Câmera Institucional ───────────────────────────── */}
        <OrbitControls
          makeDefault
          enablePan={false}
          minPolarAngle={Math.PI / 4.8}
          maxPolarAngle={Math.PI / 2.08}
          minDistance={8}
          maxDistance={44}
          rotateSpeed={0.5}
          zoomSpeed={0.7}
          enableDamping
          dampingFactor={0.07}
          target={cameraConfig.target}
        />

        {/* ── Iluminação Ambiente Indireta Quente (3000K Arquitetural) ───── */}
        <hemisphereLight skyColor="#4d3725" groundColor="#140f0b" intensity={0.82} />

        {/* ── Cena Principal dentro de Suspense ───────────────────────────── */}
        <Suspense fallback={null}>
          <StudioScene
            chairs={chairs}
            branding={branding}
            pitchState={pitchState}
            currentProject={currentProject}
            currentEvent={currentEvent}
          />

          {/* Sombra de contato suave no piso nobre da arena */}
          <ContactShadows
            position={[0, -0.01, 0]}
            opacity={0.7}
            scale={36}
            blur={2.4}
            far={10}
            frames={1}
            resolution={512}
            color="#000000"
          />
        </Suspense>

        {/* ── Pipeline de Postprocessing (Milestone 5A, ADR-026) ──────────── */}
        {/* multisampling=0 evita artefatos combinados com postprocessing     */}
        <EffectComposer multisampling={0}>
          {/* Bloom seletivo para realce dos halos arquiteturais e consoles     */}
          <Bloom
            luminanceThreshold={0.88}
            luminanceSmoothing={0.85}
            intensity={1.2}
            mipmapBlur
          />
          {/* ToneMapping ACES Filmic — substitui gl.toneMapping do renderer  */}
          <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
        </EffectComposer>
      </Canvas>
      {showPerfHud && <StagePerfOverlay />}
    </div>
  );
}

export default StudioCanvas;
