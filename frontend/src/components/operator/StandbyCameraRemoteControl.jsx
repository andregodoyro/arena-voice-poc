import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Camera,
  CheckCircle2,
  Move,
  RotateCcw,
  WifiOff,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useOperatorContext } from '../../contexts/OperatorContext';
import {
  DEFAULT_STANDBY_CAMERA_PRESET,
  STANDBY_CAMERA_PRESETS,
  getStandbyCameraPreset,
} from '../../experiences/experienceRegistry';
import {
  STANDBY_CAMERA_ORBIT_BOUNDS,
  cartesianToOrbit,
  clampStandbyOrbit,
} from '../stage/standby/standbyUtils';

const CAMERA_OPTIONS = Object.values(STANDBY_CAMERA_PRESETS);

const SENSITIVITY_OPTIONS = [
  { id: 'low', label: 'Baixa', factor: 0.55 },
  { id: 'medium', label: 'Média', factor: 1.0 },
  { id: 'high', label: 'Alta', factor: 1.65 },
];

export function StandbyCameraRemoteControl({
  selectedPresetId,
  isSubmitting,
  onSelectPreset,
}) {
  const {
    standbyCameraPose,
    standbyCameraAck,
    sendStandbyCameraPose,
    connectionStatus,
  } = useOperatorContext();

  const [sensitivityId, setSensitivityId] = useState('medium');
  const dragRef = useRef(null);

  const sensitivityFactor =
    SENSITIVITY_OPTIONS.find((s) => s.id === sensitivityId)?.factor ?? 1.0;

  const currentOrbit = useMemo(() => {
    if (standbyCameraPose?.mode === 'custom') {
      return clampStandbyOrbit(standbyCameraPose);
    }
    const activePreset = getStandbyCameraPreset(
      selectedPresetId || DEFAULT_STANDBY_CAMERA_PRESET
    );
    return cartesianToOrbit(activePreset.position, activePreset.target, activePreset.fov);
  }, [standbyCameraPose, selectedPresetId]);

  const isCustomMode = standbyCameraPose?.mode === 'custom';
  const activePresetLabel =
    STANDBY_CAMERA_PRESETS[selectedPresetId]?.label ||
    STANDBY_CAMERA_PRESETS[DEFAULT_STANDBY_CAMERA_PRESET].label;

  const dispatchOrbitDelta = (dAzimuth, dPolar, dDistance, immediate = false) => {
    const next = clampStandbyOrbit({
      azimuth: currentOrbit.azimuth + dAzimuth,
      polar: currentOrbit.polar + dPolar,
      distance: currentOrbit.distance + dDistance,
      target: currentOrbit.target,
      fov: currentOrbit.fov,
    });
    sendStandbyCameraPose({ mode: 'custom', ...next }, { immediate });
  };

  const handlePointerDown = (e) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    dragRef.current = {
      x: e.clientX,
      y: e.clientY,
      orbit: currentOrbit,
    };
  };

  const handlePointerMove = (e) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.x;
    const dy = e.clientY - dragRef.current.y;
    const azScale = 0.0032 * sensitivityFactor;
    const polScale = 0.0022 * sensitivityFactor;

    const next = clampStandbyOrbit({
      azimuth: dragRef.current.orbit.azimuth - dx * azScale,
      polar: dragRef.current.orbit.polar - dy * polScale,
      distance: dragRef.current.orbit.distance,
      target: dragRef.current.orbit.target,
      fov: dragRef.current.orbit.fov,
    });
    sendStandbyCameraPose({ mode: 'custom', ...next });
  };

  const handlePointerUp = (e) => {
    if (!dragRef.current) return;
    e.currentTarget.releasePointerCapture?.(e.pointerId);
    dragRef.current = null;
  };

  const handleWheel = (e) => {
    e.preventDefault();
    const step = (e.deltaY > 0 ? 1.1 : -1.1) * sensitivityFactor;
    dispatchOrbitDelta(0, 0, step, false);
  };

  const handlePresetClick = async (presetId) => {
    const preset = getStandbyCameraPreset(presetId);
    const orbit = cartesianToOrbit(preset.position, preset.target, preset.fov);
    await onSelectPreset(presetId);
    sendStandbyCameraPose({ mode: 'preset', presetId, ...orbit }, { immediate: true });
  };

  const isDisconnected = connectionStatus !== 'CONECTADO';

  return (
    <div className="space-y-3" data-testid="standby-camera-remote-control">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 flex items-center gap-1.5">
          <Camera className="w-3.5 h-3.5 text-sky-400" />
          Controle Remoto da Câmera (Stand-by)
        </span>

        <div className="flex items-center gap-2">
          <span
            data-testid="standby-camera-mode-badge"
            className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
              isCustomMode
                ? 'bg-amber-500/15 border-amber-400/40 text-amber-200'
                : 'bg-sky-500/15 border-sky-400/40 text-sky-200'
            }`}
          >
            {isCustomMode ? 'Modo Personalizado' : `Preset: ${activePresetLabel}`}
          </span>

          {isDisconnected ? (
            <span className="flex items-center gap-1 text-[10px] text-rose-300">
              <WifiOff className="w-3 h-3" />
              SignalR {connectionStatus.toLowerCase()}
            </span>
          ) : standbyCameraAck?.status === 'applied' ? (
            <span
              data-testid="standby-camera-ack"
              className="flex items-center gap-1 text-[10px] text-emerald-300"
            >
              <CheckCircle2 className="w-3 h-3" />
              Aplicado no Stage
            </span>
          ) : null}
        </div>
      </div>

      {/* Presets + Restaurar Padrão */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2">
        {CAMERA_OPTIONS.map((cam) => {
          const selected = !isCustomMode && selectedPresetId === cam.id;
          return (
            <button
              key={cam.id}
              type="button"
              disabled={isSubmitting}
              data-testid={`standby-camera-${cam.id}`}
              onClick={() => handlePresetClick(cam.id)}
              className={`p-2 rounded-xl text-left border transition-colors cursor-pointer ${
                selected
                  ? 'bg-sky-500/20 border-sky-400/50 text-sky-100'
                  : 'bg-white/5 border-white/10 text-gray-300 hover:bg-white/10 hover:text-white'
              }`}
            >
              <span className="text-xs font-semibold block">{cam.label}</span>
              <span className="text-[10px] text-gray-400 block mt-0.5 leading-snug">{cam.description}</span>
            </button>
          );
        })}

        <button
          type="button"
          disabled={isSubmitting}
          data-testid="standby-camera-reset"
          onClick={() => handlePresetClick(DEFAULT_STANDBY_CAMERA_PRESET)}
          className="p-2 rounded-xl text-left border border-white/10 bg-white/[0.03] hover:bg-white/10 text-gray-200 flex items-center gap-2 transition-colors cursor-pointer"
          title="Restaurar enquadramento padrão frontal-hero"
        >
          <RotateCcw className="w-4 h-4 text-sky-400 shrink-0" />
          <div>
            <span className="text-xs font-semibold block">Restaurar Padrão</span>
            <span className="text-[10px] text-gray-400 block">Voltar ao frontal-hero</span>
          </div>
        </button>
      </div>

      {/* Pad Orbital + Setas + Zoom + Sensibilidade */}
      <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5 items-stretch">
        {/* Pad de arraste (mouse/touch + scroll) */}
        <div
          data-testid="standby-camera-orbit-pad"
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onWheel={handleWheel}
          className="md:col-span-6 rounded-xl border border-sky-400/25 bg-slate-950/70 p-3 flex flex-col justify-between select-none touch-none cursor-grab active:cursor-grabbing min-h-[104px]"
        >
          <div className="flex items-center justify-between text-[11px] text-gray-300">
            <span className="flex items-center gap-1.5 font-medium">
              <Move className="w-3.5 h-3.5 text-sky-400" />
              Arraste para orbitar • Scroll para zoom
            </span>
            <span className="text-[10px] font-mono text-gray-400">
              Az {(currentOrbit.azimuth * 57.3).toFixed(0)}° • Dist {currentOrbit.distance.toFixed(1)}m
            </span>
          </div>

          <div className="mt-2 flex items-center justify-between gap-2 text-[10px] text-gray-400">
            <span>Sensibilidade:</span>
            <div className="flex gap-1">
              {SENSITIVITY_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={() => setSensitivityId(opt.id)}
                  className={`px-2 py-0.5 rounded-md border text-[10px] font-semibold cursor-pointer ${
                    sensitivityId === opt.id
                      ? 'bg-sky-500/25 border-sky-400/50 text-sky-200'
                      : 'bg-white/5 border-white/10 text-gray-400 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Setas Direcionais */}
        <div className="md:col-span-4 rounded-xl border border-white/10 bg-slate-950/50 p-2.5 flex items-center justify-center">
          <div className="grid grid-cols-3 gap-1.5 w-36">
            <div />
            <button
              type="button"
              data-testid="standby-camera-up"
              onClick={() => dispatchOrbitDelta(0, -0.03 * sensitivityFactor, 0, true)}
              className="p-2 rounded-lg bg-white/5 hover:bg-sky-500/20 border border-white/10 text-gray-200 flex items-center justify-center cursor-pointer"
              title="Inclinar para cima"
            >
              <ArrowUp className="w-4 h-4" />
            </button>
            <div />
            <button
              type="button"
              data-testid="standby-camera-left"
              onClick={() => dispatchOrbitDelta(-0.06 * sensitivityFactor, 0, 0, true)}
              className="p-2 rounded-lg bg-white/5 hover:bg-sky-500/20 border border-white/10 text-gray-200 flex items-center justify-center cursor-pointer"
              title="Girar para esquerda"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              data-testid="standby-camera-down"
              onClick={() => dispatchOrbitDelta(0, 0.03 * sensitivityFactor, 0, true)}
              className="p-2 rounded-lg bg-white/5 hover:bg-sky-500/20 border border-white/10 text-gray-200 flex items-center justify-center cursor-pointer"
              title="Inclinar para baixo"
            >
              <ArrowDown className="w-4 h-4" />
            </button>
            <button
              type="button"
              data-testid="standby-camera-right"
              onClick={() => dispatchOrbitDelta(0.06 * sensitivityFactor, 0, 0, true)}
              className="p-2 rounded-lg bg-white/5 hover:bg-sky-500/20 border border-white/10 text-gray-200 flex items-center justify-center cursor-pointer"
              title="Girar para direita"
            >
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Zoom + / - */}
        <div className="md:col-span-2 rounded-xl border border-white/10 bg-slate-950/50 p-2.5 flex flex-col justify-center gap-1.5">
          <button
            type="button"
            data-testid="standby-camera-zoom-in"
            disabled={currentOrbit.distance <= STANDBY_CAMERA_ORBIT_BOUNDS.minDistance + 0.05}
            onClick={() => dispatchOrbitDelta(0, 0, -1.4 * sensitivityFactor, true)}
            className="px-2.5 py-2 rounded-lg bg-white/5 hover:bg-sky-500/20 border border-white/10 text-xs text-gray-200 flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            <ZoomIn className="w-3.5 h-3.5" />
            <span>Aproximar</span>
          </button>
          <button
            type="button"
            data-testid="standby-camera-zoom-out"
            disabled={currentOrbit.distance >= STANDBY_CAMERA_ORBIT_BOUNDS.maxDistance - 0.05}
            onClick={() => dispatchOrbitDelta(0, 0, 1.4 * sensitivityFactor, true)}
            className="px-2.5 py-2 rounded-lg bg-white/5 hover:bg-sky-500/20 border border-white/10 text-xs text-gray-200 flex items-center justify-center gap-1.5 disabled:opacity-40 cursor-pointer"
          >
            <ZoomOut className="w-3.5 h-3.5" />
            <span>Afastar</span>
          </button>
        </div>
      </div>
    </div>
  );
}

export default StandbyCameraRemoteControl;
