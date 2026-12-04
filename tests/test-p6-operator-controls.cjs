const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

function run() {
  console.log('=== P6.4 Verification: Operator Experience Controls & Sync ===');

  const apiSrc = read('frontend/src/api/experienceApi.js');
  assert(apiSrc.includes("request('/api/experience')"), 'experienceApi must call GET /api/experience');
  assert(apiSrc.includes("request('/api/experience', {"), 'experienceApi must call POST /api/experience');
  console.log('[1/5] PASS: experienceApi.js wraps authoritative GET/POST /api/experience endpoints.');

  const busSrc = read('frontend/src/services/experienceEventBus.js');
  assert(busSrc.includes("EXPERIENCE_CHANGED: 'ExperienceChanged'"), 'experienceEventBus must define EXPERIENCE_CHANGED');

  const signalrSrc = read('frontend/src/services/useSignalR.js');
  assert(signalrSrc.includes("connection.on('ExperienceChanged'"), 'useSignalR must subscribe to ExperienceChanged');
  assert(signalrSrc.includes("connection.on('StandbyCameraUpdated'"), 'useSignalR must subscribe to StandbyCameraUpdated');
  assert(signalrSrc.includes('sendStandbyCameraPose'), 'useSignalR must expose sendStandbyCameraPose');
  assert(signalrSrc.includes('onExperienceChanged'), 'useSignalR must expose onExperienceChanged callback');
  console.log('[2/5] PASS: SignalR hook & experienceEventBus wire ExperienceChanged and StandbyCameraUpdated.');

  const ctxSrc = read('frontend/src/contexts/OperatorContext.jsx');
  assert(ctxSrc.includes('stateData?.experience'), 'OperatorContext must hydrate experience from GET /api/state snapshot');
  assert(ctxSrc.includes('onExperienceChanged: handleExperienceChanged'), 'OperatorContext must react to SignalR ExperienceChanged');
  assert(ctxSrc.includes('updateExperience'), 'OperatorContext must expose authoritative updateExperience dispatcher');
  console.log('[3/5] PASS: OperatorContext hydrates, subscribes, and dispatches authoritative experience state.');

  const controlSrc = read('frontend/src/components/operator/ExperienceModeControl.jsx');
  for (const mode of ["id: 'manual'", "id: 'automatic'", "id: 'hybrid'"]) {
    assert(controlSrc.includes(mode), `ExperienceModeControl missing mode ${mode}`);
  }
  for (const camKey of ['StandbyCameraRemoteControl', 'standbyCameraPreset']) {
    assert(controlSrc.includes(camKey), `ExperienceModeControl missing standby camera control ${camKey}`);
  }
  const remoteSrc = read('frontend/src/components/operator/StandbyCameraRemoteControl.jsx');
  for (const testId of ['standby-camera-orbit-pad', 'standby-camera-left', 'standby-camera-right', 'standby-camera-up', 'standby-camera-down', 'standby-camera-zoom-in', 'standby-camera-zoom-out', 'standby-camera-reset']) {
    assert(remoteSrc.includes(testId), `StandbyCameraRemoteControl missing ${testId}`);
  }
  const registrySrc = read('frontend/src/experiences/experienceRegistry.js');
  for (const camPreset of ["'frontal-hero'", "'platform-wide'", "'station-angle'"]) {
    assert(registrySrc.includes(camPreset), `experienceRegistry missing standby camera preset ${camPreset}`);
  }
  for (const trigger of [
    'triggerOnEventStartBeforeFirstPitch',
    'triggerWhenNoActiveProject',
    'triggerAfterPitchFinished',
    'triggerAfterVotingClosed',
    'triggerDuringBreak',
    'triggerAfterEventFinished',
    'activationDelaySeconds',
    'minimumHoldSeconds',
    'autoReturnOnPitchStart',
    'autoReturnOnVotingStart',
    'afterEventBehavior',
    'defaultSessionExperienceId',
    'standbyAudioEnabled',
  ]) {
    assert(controlSrc.includes(trigger), `ExperienceModeControl missing policy control ${trigger}`);
  }
  assert(controlSrc.includes('standby-pitch-active-alert'), 'ExperienceModeControl must warn if pitch/voting runs during Standby');
  assert(!/https?:\/\//i.test(controlSrc), 'ExperienceModeControl must remain 100% offline with zero external URLs');
  console.log('[4/5] PASS: ExperienceModeControl covers modes, presets, 6 triggers, delays, auto-return, and alerts.');

  const cockpitSrc = read('frontend/src/pages/operator/OperatorCockpitTab.jsx');
  assert(cockpitSrc.includes('<ExperienceModeControl />'), 'OperatorCockpitTab must render ExperienceModeControl');

  const headerSrc = read('frontend/src/components/operator/OperatorHeader.jsx');
  assert(headerSrc.includes('header-experience-pill'), 'OperatorHeader must render active Stage experience pill');
  assert(headerSrc.includes('STAGE: STANDBY CPTM') && headerSrc.includes('STAGE: LIVE SHOW'), 'OperatorHeader must reflect active experience label');
  console.log('[5/5] PASS: OperatorCockpitTab & OperatorHeader integrate P6.4 controls cleanly.');

  console.log('ALL P6.4 CHECKS PASSED (5/5).');
}

run();
