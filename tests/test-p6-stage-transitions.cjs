const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const ROOT = path.resolve(__dirname, '..');

async function importModule(rel) {
  return import(pathToFileURL(path.join(ROOT, rel)).href);
}

function read(rel) {
  return fs.readFileSync(path.join(ROOT, rel), 'utf8');
}

async function run() {
  console.log('=== P6.5 Verification: Stage Transitions, Single Canvas & Audio Sync ===');

  const { AudioEventSubscriber } = await importModule('frontend/src/audio/AudioEventSubscriber.js');
  const { experienceEventBus: bus, EXPERIENCE_EVENTS } = await importModule('frontend/src/services/experienceEventBus.js');

  const playedBuffers = [];
  const stoppedLoops = [];
  const playedEvents = [];
  const fakeBuffers = new Map();
  const mockEngine = {
    buffers: fakeBuffers,
    async loadBuffer(key) {
      fakeBuffers.set(key, { key });
      return fakeBuffers.get(key);
    },
    playBuffer(key, opts) {
      playedBuffers.push({ key, ...opts });
      return { key };
    },
    stopLoop(bus, fadeMs) {
      stoppedLoops.push({ bus, fadeMs });
    },
    playEvent(key) {
      playedEvents.push(key);
    },
  };

  const sub = new AudioEventSubscriber({ bus, engine: mockEngine });
  sub.attach(bus, mockEngine);

  // 1. Live Show chair press plays normally
  bus.emit(EXPERIENCE_EVENTS.CHAIR_PRESSED, { chairId: 1 });
  assert(playedBuffers.length >= 1, 'Live show chair press should trigger audio');

  // 2. Enter Standby -> stops music, starts ambient if standbyAudioEnabled
  bus.emit(EXPERIENCE_EVENTS.EXPERIENCE_CHANGED, {
    experience: {
      activeExperienceId: 'standby-station',
      policy: { standbyAudioEnabled: true },
    },
  });
  await new Promise((r) => setTimeout(r, 20));
  assert(
    stoppedLoops.some((s) => s.bus === 'music' && s.fadeMs >= 500),
    'Switching to Standby must fade out music loop'
  );
  assert(
    playedBuffers.some((p) => p.key === 'standby-station-ambient' && p.bus === 'ambient' && p.loop === true),
    'Standby with audio enabled must play subtle offline ambient loop'
  );
  console.log('[1/4] PASS: EXPERIENCE_CHANGED transitions Live Show -> Standby audio cleanly.');

  // 3. Chair/pitch/winner SFX blocked while Standby is active
  const beforeCount = playedBuffers.length;
  bus.emit(EXPERIENCE_EVENTS.CHAIR_PRESSED, { chairId: 2 });
  bus.emit(EXPERIENCE_EVENTS.VOTING_STARTED, { stage: 'VotingOpen' });
  bus.emit(EXPERIENCE_EVENTS.TIMER_URGENCY, { isCritical: true });
  bus.emit(EXPERIENCE_EVENTS.WINNER_REVEALED, { score: 5 });
  bus.emit(EXPERIENCE_EVENTS.STAGE_CHANGED, { stage: 'PitchRunning' });
  assert.equal(
    playedBuffers.length,
    beforeCount,
    'Live SFX/fanfare must stay muted while Standby is visually displayed'
  );
  console.log('[2/4] PASS: Chair, pitch, countdown, and winner SFX suppressed during Standby.');

  // 4. Standby with audio disabled stops ambient; returning to Live Show restores chair SFX & stops ambient
  bus.emit(EXPERIENCE_EVENTS.EXPERIENCE_CHANGED, {
    experience: {
      activeExperienceId: 'standby-station',
      policy: { standbyAudioEnabled: false },
    },
  });
  assert(
    stoppedLoops.some((s) => s.bus === 'ambient'),
    'Disabling standbyAudioEnabled must stop ambient loop'
  );

  bus.emit(EXPERIENCE_EVENTS.EXPERIENCE_CHANGED, {
    experience: { activeExperienceId: 'live-show', policy: { standbyAudioEnabled: true } },
  });
  bus.emit(EXPERIENCE_EVENTS.CHAIR_PRESSED, { chairId: 3 });
  assert(playedBuffers.length > beforeCount, 'Returning to Live Show re-enables chair audio');
  sub.detach();
  bus.dispose();
  console.log('[3/4] PASS: Standby audio disable & return to Live Show restore normal audio flow.');

  // 5. StudioCanvas & StagePage structural invariants
  const canvasSrc = read('frontend/src/components/StudioCanvas.jsx');
  assert(!canvasSrc.includes('<ContactShadows'), 'StudioCanvas must NOT mount global ContactShadows outside LiveShowScene');
  assert(canvasSrc.includes('<SceneComponent') && canvasSrc.includes('key={experienceDef.id}'), 'StudioCanvas must mount single active SceneComponent keyed by experience id');
  assert(canvasSrc.includes('OrbitControls') && canvasSrc.includes('key={experienceDef.id}'), 'StudioCanvas must re-seat camera & OrbitControls per active experience');

  const stageSrc = read('frontend/src/pages/StagePage.jsx');
  assert(stageSrc.includes('stage-transition-curtain'), 'StagePage must include smooth fade transition curtain');
  assert(stageSrc.includes('nextDef.preload?.()'), 'StagePage must preload target experience assets before swapping');
  assert(stageSrc.includes('<HudComponent'), 'StagePage must render experience-specific HUD');
  assert(!/<button\b/i.test(stageSrc), 'StagePage must remain 100% contemplative without operational buttons');
  console.log('[4/4] PASS: StudioCanvas & StagePage single-Canvas transitions and HUD isolation verified.');

  console.log('ALL P6.5 CHECKS PASSED (4/4).');
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
