import React from 'react';
import { ContactShadows, useGLTF } from '@react-three/drei';
import { StudioScene } from '../components/StudioScene';
import { StageHUD } from '../components/stage/StageHUD';
import { CROWD_GLB_PATH, preloadCrowdGLTF } from '../components/stage/CrowdBleachers3D';
import { StandbyStationScene } from '../components/stage/standby/StandbyStationScene';
import {
  STATION_GLB_PATH,
  CPTM_TRAIN_GLB_PATH,
} from '../components/stage/standby/standbyUtils';
import { StandbyHUD } from '../components/stage/standby/StandbyHUD';

function preloadStandbyModels() {
  useGLTF.preload(STATION_GLB_PATH, false, true);
  useGLTF.preload(CPTM_TRAIN_GLB_PATH, false, true);
}

function LiveShowScene({ chairs, branding, pitchState, currentProject, currentEvent }) {
  return (
    <>
      <StudioScene
        chairs={chairs}
        branding={branding}
        pitchState={pitchState}
        currentProject={currentProject}
        currentEvent={currentEvent}
      />
      {/* Sombra estática isolada na cena Live Show (desmontada ao trocar de experiência) */}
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
    </>
  );
}

/**
 * Registro centralizado e extensível de experiências do Stage (P6.4).
 * Cada entrada define cena 3D, HUD 2D, preset de câmera, recursos, política de áudio e suporte a cadeiras.
 */
export const EXPERIENCE_REGISTRY = Object.freeze({
  'live-show': {
    id: 'live-show',
    label: 'Live Show (Arena 3D)',
    description: 'Palco principal completo com cadeiras, Hero LED Wall e plateia animada.',
    sceneComponent: LiveShowScene,
    hudComponent: StageHUD,
    cameraPreset: {
      supportsViewParam: true,
      position: [0, 5.4, 21.5],
      target: [0, 3.4, -3.0],
      fov: 52,
      fogColor: '#0a0807',
      fogNear: 32,
      fogFar: 95,
      minDistance: 8,
      maxDistance: 44,
      minPolarAngle: Math.PI / 4.8,
      maxPolarAngle: Math.PI / 2.08,
    },
    resources: [CROWD_GLB_PATH],
    preload: preloadCrowdGLTF,
    audioPolicy: {
      mode: 'live-director',
      ambientTrack: null,
      allowPitchSfx: true,
    },
    acceptsChairEvents: true,
  },
  'standby-station': {
    id: 'standby-station',
    label: 'Standby CPTM (Estação 3D)',
    description: 'Cena contemplativa com estação ferroviária e trem CPTM Série 9000 em loop contínuo.',
    sceneComponent: StandbyStationScene,
    hudComponent: StandbyHUD,
    cameraPreset: {
      supportsViewParam: false,
      position: [16.5, 5.2, 22.0],
      target: [0, 2.2, 0],
      fov: 46,
      fogColor: '#090b10',
      fogNear: 38,
      fogFar: 96,
      minDistance: 12,
      maxDistance: 42,
      minPolarAngle: Math.PI / 5.5,
      maxPolarAngle: Math.PI / 2.12,
    },
    resources: [STATION_GLB_PATH, CPTM_TRAIN_GLB_PATH],
    preload: preloadStandbyModels,
    audioPolicy: {
      mode: 'standby-ambient',
      ambientTrack: '/audio/music/idle-keep-moving.mp3',
      allowPitchSfx: false,
    },
    acceptsChairEvents: false,
  },
});

export function getExperienceDefinition(experienceId) {
  if (experienceId && EXPERIENCE_REGISTRY[experienceId]) {
    return EXPERIENCE_REGISTRY[experienceId];
  }
  return EXPERIENCE_REGISTRY['live-show'];
}

export function listExperiences() {
  return Object.values(EXPERIENCE_REGISTRY);
}

export default EXPERIENCE_REGISTRY;
