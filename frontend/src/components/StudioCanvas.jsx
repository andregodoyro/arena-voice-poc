import React, { Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import { OrbitControls } from '@react-three/drei';
import { EffectComposer, Bloom, ToneMapping } from '@react-three/postprocessing';
import { ToneMappingMode } from 'postprocessing';
import * as THREE from 'three';
import { getExperienceDefinition, getStandbyCameraPreset } from '../experiences/experienceRegistry';
import { orbitToCartesian } from './stage/standby/standbyUtils';
import {
  applyCameraFov,
  computeStageCameraConfig,
  isPerfTelemetryEnabled,
} from './stage/crowdQualityUtils';

function ResponsiveCameraController({ viewMode, experienceDef, standbyCameraPreset, standbyCameraPose }) {
  const { camera, size, controls } = useThree();
  const aspect = size.height > 0 ? size.width / size.height : 16 / 9;
  const lastExperienceRef = useRef(null);
  const lastStandbyKeyRef = useRef(null);
  const desiredPosRef = useRef(new THREE.Vector3());
  const desiredTargetRef = useRef(new THREE.Vector3());
  const desiredFovRef = useRef(46);
  const dampLambdaRef = useRef(4.5);
  const isTransitioningRef = useRef(false);

  useEffect(() => {
    const preset = experienceDef?.cameraPreset;
    const switchedExperience = lastExperienceRef.current !== experienceDef?.id;
    lastExperienceRef.current = experienceDef?.id;

    if (!preset || preset.supportsViewParam) {
      isTransitioningRef.current = false;
      lastStandbyKeyRef.current = null;
      const next = computeStageCameraConfig(viewMode, aspect);
      applyCameraFov(camera, next.fov);
      if (switchedExperience) {
        camera.position.set(...next.position);
      }
      return;
    }

    const isCustomOrbit =
      experienceDef?.id === 'standby-station' && standbyCameraPose?.mode === 'custom';

    let resolved = preset;
    if (experienceDef?.id === 'standby-station') {
      if (isCustomOrbit) {
        const base = orbitToCartesian(standbyCameraPose);
        const narrowDelta = Math.max(0, 1.55 - Math.max(0.75, aspect));
        resolved = {
          id: `custom:${standbyCameraPose.seq || 0}`,
          position: base.position,
          target: base.target,
          fov: Math.min(66, +(base.fov + narrowDelta * 12).toFixed(2)),
        };
      } else {
        resolved = getStandbyCameraPreset(standbyCameraPreset, aspect);
      }
    }

    desiredPosRef.current.set(...resolved.position);
    desiredTargetRef.current.set(...resolved.target);
    desiredFovRef.current = resolved.fov;
    dampLambdaRef.current = isCustomOrbit ? 8.5 : 4.5;

    const poseChanged =
      lastStandbyKeyRef.current !== null && lastStandbyKeyRef.current !== resolved.id;
    lastStandbyKeyRef.current = resolved.id;

    if (switchedExperience || !poseChanged) {
      isTransitioningRef.current = false;
      camera.position.copy(desiredPosRef.current);
      if (controls?.target) {
        controls.target.copy(desiredTargetRef.current);
        controls.update();
      } else {
        camera.lookAt(desiredTargetRef.current);
      }
      applyCameraFov(camera, resolved.fov);
      return;
    }

    isTransitioningRef.current = true;
  }, [camera, controls, viewMode, aspect, experienceDef, standbyCameraPreset, standbyCameraPose]);

  useFrame((_, delta) => {
    if (!isTransitioningRef.current) return;
    const dt = Math.min(delta, 0.05);
    const lambda = dampLambdaRef.current;

    camera.position.x = THREE.MathUtils.damp(camera.position.x, desiredPosRef.current.x, lambda, dt);
    camera.position.y = THREE.MathUtils.damp(camera.position.y, desiredPosRef.current.y, lambda, dt);
    camera.position.z = THREE.MathUtils.damp(camera.position.z, desiredPosRef.current.z, lambda, dt);

    if (controls?.target) {
      controls.target.x = THREE.MathUtils.damp(controls.target.x, desiredTargetRef.current.x, lambda, dt);
      controls.target.y = THREE.MathUtils.damp(controls.target.y, desiredTargetRef.current.y, lambda, dt);
      controls.target.z = THREE.MathUtils.damp(controls.target.z, desiredTargetRef.current.z, lambda, dt);
      controls.update();
    } else {
      camera.lookAt(desiredTargetRef.current);
    }

    if (Math.abs(camera.fov - desiredFovRef.current) > 0.05) {
      camera.fov = THREE.MathUtils.damp(camera.fov, desiredFovRef.current, lambda, dt);
      camera.updateProjectionMatrix();
    } else if (camera.fov !== desiredFovRef.current) {
      applyCameraFov(camera, desiredFovRef.current);
    }

    const posDone = camera.position.distanceToSquared(desiredPosRef.current) < 0.0004;
    const targetDone = !controls?.target || controls.target.distanceToSquared(desiredTargetRef.current) < 0.0004;
    const fovDone = Math.abs(camera.fov - desiredFovRef.current) <= 0.05;
    if (posDone && targetDone && fovDone) {
      camera.position.copy(desiredPosRef.current);
      if (controls?.target) {
        controls.target.copy(desiredTargetRef.current);
        controls.update();
      }
      applyCameraFov(camera, desiredFovRef.current);
      isTransitioningRef.current = false;
    }
  });

  return null;
}

function StagePerfMemoryProbe({ enabled, experienceId }) {
  const { gl } = useThree();
  const statsRef = useRef({ frames: 0, elapsed: 0 });

  useFrame((_, delta) => {
    if (!enabled) return;
    const stats = statsRef.current;
    stats.frames += 1;
    stats.elapsed += Math.min(delta, 0.2);

    if (stats.elapsed >= 0.5) {
      const fps = Math.round(stats.frames / stats.elapsed);
      const avgFrameMs = Number(((stats.elapsed * 1000) / stats.frames).toFixed(1));
      const prev = window.__ARENA_PERF__ || {};
      window.__ARENA_PERF__ = {
        ...prev,
        experienceId,
        fps: experienceId === 'standby-station' ? fps : prev.fps ?? fps,
        avgFrameMs: experienceId === 'standby-station' ? avgFrameMs : prev.avgFrameMs ?? avgFrameMs,
        qualityMode: experienceId === 'standby-station' ? 'standby' : prev.qualityMode ?? 'high',
        glbSectors: experienceId === 'standby-station' ? 2 : prev.glbSectors ?? 0,
        animatedInFrustum: experienceId === 'standby-station' ? 2 : prev.animatedInFrustum ?? 0,
        drawCalls: gl.info.render.calls,
        triangles: gl.info.render.triangles,
        geometries: gl.info.memory.geometries,
        textures: gl.info.memory.textures,
      };
      stats.frames = 0;
      stats.elapsed = 0;
    }
  });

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
      {`XP: ${perf.experienceId || 'live-show'} | FPS: ${perf.fps} (${perf.avgFrameMs}ms) | Tier: ${perf.qualityMode} | Draws: ${perf.drawCalls ?? '-'} | Tris: ${perf.triangles ?? '-'} | Geo: ${perf.geometries ?? '-'} | Tex: ${perf.textures ?? '-'}`}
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
  experienceId = 'live-show',
  experienceState = null,
  standbyCameraPose = null,
}) {
  const experienceDef = getExperienceDefinition(experienceId);
  const SceneComponent = experienceDef.sceneComponent;
  const preset = experienceDef.cameraPreset;

  const showPerfHud = useMemo(() => {
    if (typeof window === 'undefined') return false;
    return isPerfTelemetryEnabled(window.location.search);
  }, []);

  // Configuração dinâmica de enquadramento institucional e FOV responsivo (P5.4 / P6.5)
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

  const standbyCameraPreset = experienceState?.policy?.standbyCameraPreset;
  const isStandbyLocked = Boolean(preset?.lockControls);
  const initialStandbyPreset =
    experienceDef.id === 'standby-station'
      ? getStandbyCameraPreset(standbyCameraPreset, typeof window !== 'undefined' && window.innerHeight > 0 ? window.innerWidth / window.innerHeight : 16 / 9)
      : null;
  const initialPreset = preset?.supportsViewParam ? cameraConfig : (initialStandbyPreset || preset);
  const fogColor = preset?.fogColor || '#0a0807';
  const fogNear = preset?.fogNear ?? 32;
  const fogFar = preset?.fogFar ?? 95;

  return (
    <div
      style={{
        position: 'absolute',
        inset: 0,
        background:
          experienceDef.id === 'standby-station'
            ? 'radial-gradient(ellipse at center top, #131c2e 0%, #070b12 65%, #04060a 100%)'
            : 'radial-gradient(ellipse at center top, #241b14 0%, #0c0907 65%, #050403 100%)',
      }}
    >
      <Canvas
        shadows="soft"
        dpr={[1, 1.5]} // pixel ratio balanceado para nitidez HD/4K e estabilidade de fill-rate
        camera={{
          position: initialPreset.position,
          fov: initialPreset.fov,
          near: 0.1,
          far: 160,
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
        <color attach="background" args={[fogColor]} />
        <fog attach="fog" args={[fogColor, fogNear, fogFar]} />

        <ResponsiveCameraController
          viewMode={cameraConfig.viewMode}
          experienceDef={experienceDef}
          standbyCameraPreset={standbyCameraPreset}
          standbyCameraPose={standbyCameraPose}
        />

        {showPerfHud && (
          <StagePerfMemoryProbe enabled={showPerfHud} experienceId={experienceDef.id} />
        )}

        {/* ── Controles de Câmera Institucional ───────────────────────────── */}
        <OrbitControls
          key={experienceDef.id}
          makeDefault
          enablePan={false}
          enableRotate={!isStandbyLocked}
          enableZoom={!isStandbyLocked}
          minPolarAngle={preset?.minPolarAngle ?? Math.PI / 4.8}
          maxPolarAngle={preset?.maxPolarAngle ?? Math.PI / 2.08}
          minDistance={preset?.minDistance ?? 8}
          maxDistance={preset?.maxDistance ?? 44}
          rotateSpeed={0.5}
          zoomSpeed={0.7}
          enableDamping
          dampingFactor={0.07}
          target={initialPreset.target}
        />

        {/* ── Iluminação Ambiente Indireta Quente (3000K Arquitetural) ───── */}
        <hemisphereLight
          skyColor={experienceDef.id === 'standby-station' ? '#6b85b5' : '#4d3725'}
          groundColor="#140f0b"
          intensity={experienceDef.id === 'standby-station' ? 0.65 : 0.82}
        />

        {/* ── Cena Ativa Única dentro de Suspense (nunca duas cenas montadas) ─ */}
        <Suspense fallback={null}>
          <SceneComponent
            key={experienceDef.id}
            chairs={chairs}
            branding={branding}
            pitchState={pitchState}
            currentProject={currentProject}
            currentEvent={currentEvent}
            experienceState={experienceState}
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
