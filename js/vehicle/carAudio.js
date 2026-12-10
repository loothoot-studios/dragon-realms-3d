/**
 * 100% procedural Web Audio API vehicle synthesizer ('carAudio').
 * Synthesizes multi-oscillator engine note (RPM + throttle load + lift-off backfire),
 * turbo/nitro spool + blow-off valve, drift tire screech, and race/collision SFX.
 * Lazily unlocks AudioContext on first user gesture and runs silently in headless Node.
 * Zero allocations inside update(dt).
 */

import { CONFIG } from '../core/config.js';
import { EVENTS } from '../core/events.js';
import { GAME_STATES } from '../core/gameState.js';

const UNLOCK_EVENTS = ['pointerdown', 'keydown', 'touchstart'];

/**
 * Clamps scalar v to [min, max].
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Creates a mono white-noise AudioBuffer of given duration in seconds.
 * @param {BaseAudioContext} actx
 * @param {number} durationSec
 * @returns {AudioBuffer}
 */
function createWhiteNoiseBuffer(actx, durationSec) {
  const rate = actx.sampleRate || 44100;
  const length = Math.max(1, Math.floor(rate * durationSec));
  const buffer = actx.createBuffer(1, length, rate);
  const data = buffer.getChannelData(0);
  let seed = 0x9e3779b9;
  for (let i = 0; i < length; i++) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    data[i] = (seed / 0xffffffff) * 2 - 1;
  }
  return buffer;
}

/**
 * Creates the procedural vehicle & race audio GameSystem ('carAudio').
 * @returns {{
 *   init: (ctx: object) => void,
 *   update: (dt: number) => void,
 *   dispose: () => void,
 *   setMuted: (muted: boolean) => boolean,
 *   toggleMute: () => boolean,
 *   isMuted: () => boolean,
 *   isUnlocked: () => boolean
 * }} CarAudio system API.
 */
export function createCarAudio() {
  let ctx = null;
  let audioCtx = null;
  let muted = false;
  let unlocked = false;
  let disposed = false;
  let gestureListenersBound = false;

  let masterGain = null;
  let noiseBuffer = null;
  let noiseLoopSource = null;

  // Persistent continuous engine chain
  let oscSaw = null;
  let oscTri = null;
  let oscSub = null;
  let engineFilter = null;
  let engineGain = null;
  let popFilter = null;
  let popGain = null;

  // Persistent turbo/nitro & blow-off chain
  let turboFilter = null;
  let turboWhistleOsc = null;
  let turboWhistleGain = null;
  let turboGain = null;
  let bovFilter = null;
  let bovGain = null;

  // Persistent tire skid chain
  let tireFilter = null;
  let tireGain = null;

  // Unsubscribe handles
  const unsubs = [];

  // Preallocated state payload
  const statePayload = {
    muted: false,
    unlocked: false,
  };

  // Zero-allocation update tracking primitives
  let prevThrottle = 0;
  let prevNitro = 1;
  let wasNitroActive = false;
  let popCooldown = 0;
  let limiterPhase = 0;

  /**
   * Resolves gain constants from active ctx.config or global CONFIG.
   * @returns {typeof CONFIG.AUDIO}
   */
  function getAudioCfg() {
    return (ctx && ctx.config && ctx.config.AUDIO) || CONFIG.AUDIO;
  }

  /**
   * Emits EVENTS.AUDIO_STATE_CHANGED with preallocated payload.
   */
  function emitAudioState() {
    statePayload.muted = muted;
    statePayload.unlocked = unlocked;
    if (ctx && ctx.bus && typeof ctx.bus.emit === 'function') {
      ctx.bus.emit(EVENTS.AUDIO_STATE_CHANGED, statePayload);
    }
  }

  /**
   * Detaches window gesture unlock listeners if bound.
   */
  function removeGestureListeners() {
    if (!gestureListenersBound || typeof window === 'undefined' || typeof window.removeEventListener !== 'function') {
      gestureListenersBound = false;
      return;
    }
    for (let i = 0; i < UNLOCK_EVENTS.length; i++) {
      window.removeEventListener(UNLOCK_EVENTS[i], unlockOnce);
    }
    gestureListenersBound = false;
  }

  /**
   * Lazily initializes AudioContext and builds persistent synth nodes on first user gesture.
   */
  function unlockOnce() {
    if (disposed || unlocked) {
      removeGestureListeners();
      return;
    }
    removeGestureListeners();

    const AudioCtx =
      typeof window !== 'undefined'
        ? window.AudioContext || window.webkitAudioContext
        : typeof globalThis !== 'undefined'
          ? globalThis.AudioContext || globalThis.webkitAudioContext
          : null;

    if (typeof AudioCtx !== 'function') {
      return;
    }

    try {
      audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        audioCtx.resume().catch(() => {});
      }

      const now = audioCtx.currentTime || 0;
      const cfg = getAudioCfg();

      masterGain = audioCtx.createGain();
      masterGain.gain.setValueAtTime(muted ? 0 : cfg.MASTER_GAIN, now);
      masterGain.connect(audioCtx.destination);

      noiseBuffer = createWhiteNoiseBuffer(audioCtx, 1.5);

      // Engine: detuned sawtooth + triangle + sub-bass sine -> lowpass -> engineGain
      engineFilter = audioCtx.createBiquadFilter();
      engineFilter.type = 'lowpass';
      engineFilter.frequency.setValueAtTime(320, now);
      engineFilter.Q.setValueAtTime(2.1, now);

      engineGain = audioCtx.createGain();
      engineGain.gain.setValueAtTime(0, now);
      engineFilter.connect(engineGain);
      engineGain.connect(masterGain);

      oscSaw = audioCtx.createOscillator();
      oscSaw.type = 'sawtooth';
      oscSaw.frequency.setValueAtTime(85, now);
      const sawGain = audioCtx.createGain();
      sawGain.gain.setValueAtTime(0.45, now);
      oscSaw.connect(sawGain);
      sawGain.connect(engineFilter);

      oscTri = audioCtx.createOscillator();
      oscTri.type = 'triangle';
      oscTri.frequency.setValueAtTime(128, now);
      oscTri.detune.setValueAtTime(9, now);
      const triGain = audioCtx.createGain();
      triGain.gain.setValueAtTime(0.42, now);
      oscTri.connect(triGain);
      triGain.connect(engineFilter);

      oscSub = audioCtx.createOscillator();
      oscSub.type = 'sine';
      oscSub.frequency.setValueAtTime(42.5, now);
      const subGain = audioCtx.createGain();
      subGain.gain.setValueAtTime(0.48, now);
      oscSub.connect(subGain);
      subGain.connect(engineFilter);

      oscSaw.start(now);
      oscTri.start(now);
      oscSub.start(now);

      // Shared persistent looping white noise source for backfire, turbo, blow-off, and tires
      noiseLoopSource = audioCtx.createBufferSource();
      noiseLoopSource.buffer = noiseBuffer;
      noiseLoopSource.loop = true;

      // Exhaust lift-off pop (petardeo)
      popFilter = audioCtx.createBiquadFilter();
      popFilter.type = 'bandpass';
      popFilter.frequency.setValueAtTime(210, now);
      popFilter.Q.setValueAtTime(2.4, now);
      popGain = audioCtx.createGain();
      popGain.gain.setValueAtTime(0, now);
      noiseLoopSource.connect(popFilter);
      popFilter.connect(popGain);
      popGain.connect(masterGain);

      // Turbo / Nitro air rush + high sine whistle
      turboFilter = audioCtx.createBiquadFilter();
      turboFilter.type = 'bandpass';
      turboFilter.frequency.setValueAtTime(2100, now);
      turboFilter.Q.setValueAtTime(2.8, now);

      turboGain = audioCtx.createGain();
      turboGain.gain.setValueAtTime(0, now);
      noiseLoopSource.connect(turboFilter);
      turboFilter.connect(turboGain);

      turboWhistleOsc = audioCtx.createOscillator();
      turboWhistleOsc.type = 'sine';
      turboWhistleOsc.frequency.setValueAtTime(2000, now);
      turboWhistleGain = audioCtx.createGain();
      turboWhistleGain.gain.setValueAtTime(0.24, now);
      turboWhistleOsc.connect(turboWhistleGain);
      turboWhistleGain.connect(turboGain);
      turboWhistleOsc.start(now);
      turboGain.connect(masterGain);

      // Turbo blow-off valve on nitro release
      bovFilter = audioCtx.createBiquadFilter();
      bovFilter.type = 'bandpass';
      bovFilter.frequency.setValueAtTime(2700, now);
      bovFilter.Q.setValueAtTime(4.8, now);
      bovGain = audioCtx.createGain();
      bovGain.gain.setValueAtTime(0, now);
      noiseLoopSource.connect(bovFilter);
      bovFilter.connect(bovGain);
      bovGain.connect(masterGain);

      // Drift / tire screech bandpass noise (900..1600 Hz, Q ~ 6)
      tireFilter = audioCtx.createBiquadFilter();
      tireFilter.type = 'bandpass';
      tireFilter.frequency.setValueAtTime(1250, now);
      tireFilter.Q.setValueAtTime(6.2, now);
      tireGain = audioCtx.createGain();
      tireGain.gain.setValueAtTime(0, now);
      noiseLoopSource.connect(tireFilter);
      tireFilter.connect(tireGain);
      tireGain.connect(masterGain);

      noiseLoopSource.start(now);

      unlocked = true;
      emitAudioState();
    } catch (_err) {
      audioCtx = null;
      unlocked = false;
    }
  }

  /**
   * Plays a short synthesized tone burst for discrete UI/race cues.
   * @param {number} freqStart - Initial frequency (Hz).
   * @param {number} freqEnd - End frequency (Hz).
   * @param {number} duration - Tone duration (s).
   * @param {OscillatorType} type - Waveform type.
   * @param {number} gainPeak - Peak gain relative to SFX_GAIN.
   * @param {number} [delay=0] - Start offset from currentTime (s).
   */
  function triggerTone(freqStart, freqEnd, duration, type, gainPeak, delay = 0) {
    if (!unlocked || muted || !audioCtx || !masterGain) return;
    try {
      if (audioCtx.state === 'suspended' && typeof audioCtx.resume === 'function') {
        audioCtx.resume().catch(() => {});
      }
      const t0 = audioCtx.currentTime + delay;
      const t1 = t0 + duration;
      const vol = clamp(gainPeak * getAudioCfg().SFX_GAIN, 0.001, 1.0);

      const osc = audioCtx.createOscillator();
      const g = audioCtx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(freqStart, t0);
      if (freqEnd !== freqStart) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(20, freqEnd), t1);
      }
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + Math.min(0.012, duration * 0.25));
      g.gain.exponentialRampToValueAtTime(0.0001, t1);

      osc.connect(g);
      g.connect(masterGain);
      osc.start(t0);
      osc.stop(t1 + 0.01);
    } catch (_err) {
      // Ignore WebAudio scheduling exceptions
    }
  }

  /**
   * Synthesizes low thud + short crunch noise burst scaled by collision impulse.
   * @param {object} payload - CAR_COLLISION payload.
   */
  function onCarCollision(payload) {
    if (!unlocked || muted || !audioCtx || !masterGain || !payload) return;
    const roleScale = payload.isPlayer === false ? 0.35 : 1.0;
    const intensity = clamp(((payload.impulse || 600) / 14000) * roleScale, 0.14, 1.0);
    triggerTone(145, 38, 0.16, 'triangle', 0.85 * intensity, 0);

    if (!noiseBuffer) return;
    try {
      const t0 = audioCtx.currentTime;
      const dur = 0.13;
      const src = audioCtx.createBufferSource();
      src.buffer = noiseBuffer;
      const filt = audioCtx.createBiquadFilter();
      filt.type = 'lowpass';
      filt.frequency.setValueAtTime(950 + intensity * 1400, t0);
      const g = audioCtx.createGain();
      const peak = clamp(intensity * getAudioCfg().SFX_GAIN * 0.8, 0.01, 0.9);
      g.gain.setValueAtTime(peak, t0);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(filt);
      filt.connect(g);
      g.connect(masterGain);
      src.start(t0);
      src.stop(t0 + dur + 0.01);
    } catch (_err) {
      // Ignore WebAudio scheduling exceptions
    }
  }

  /**
   * Synthesizes race countdown beep (3-2-1) and high GO! tone (0).
   * @param {object} payload - RACE_COUNTDOWN payload.
   */
  function onRaceCountdown(payload) {
    if (!payload) return;
    if (payload.value === 0) {
      triggerTone(880, 932, 0.26, 'sawtooth', 0.62, 0);
      triggerTone(1320, 1320, 0.24, 'triangle', 0.45, 0);
    } else {
      triggerTone(440, 440, 0.12, 'triangle', 0.55, 0);
    }
  }

  /**
   * Synthesizes subtle checkpoint chime for the player.
   * @param {object} payload - RACE_CHECKPOINT payload.
   */
  function onRaceCheckpoint(payload) {
    if (payload && payload.isPlayer === false) return;
    triggerTone(659.25, 659.25, 0.08, 'sine', 0.36, 0);
    triggerTone(880.0, 880.0, 0.12, 'triangle', 0.42, 0.06);
  }

  /**
   * Synthesizes mechanical shift click + Drag rating cue.
   * @param {object} payload - DRAG_SHIFT payload.
   */
  function onDragShift(payload) {
    if (!payload) return;
    triggerTone(190, 95, 0.055, 'triangle', 0.48, 0);
    if (payload.rating === 'perfect') {
      triggerTone(987.77, 1318.5, 0.16, 'triangle', 0.55, 0.02);
    } else if (payload.rating === 'good') {
      triggerTone(783.99, 987.77, 0.12, 'sine', 0.40, 0.02);
    } else if (payload.rating === 'overrev' || payload.rating === 'wheelspin' || payload.rating === 'late') {
      triggerTone(170, 135, 0.15, 'sawtooth', 0.42, 0.02);
    }
  }

  /**
   * Synthesizes finish line chord.
   * @param {object} payload - RACE_FINISH payload.
   */
  function onRaceFinish(payload) {
    const won = Boolean(payload && (payload.won || payload.position === 1));
    if (won) {
      triggerTone(523.25, 523.25, 0.28, 'triangle', 0.46, 0);
      triggerTone(659.25, 659.25, 0.30, 'triangle', 0.44, 0.07);
      triggerTone(783.99, 1046.5, 0.38, 'sawtooth', 0.42, 0.14);
    } else {
      triggerTone(440.0, 440.0, 0.22, 'triangle', 0.40, 0);
      triggerTone(523.25, 493.88, 0.30, 'sine', 0.38, 0.10);
    }
  }

  /**
   * Sets mute state, smoothly ramps master gain, and emits AUDIO_STATE_CHANGED.
   * @param {boolean} nextMuted - True to mute, false to unmute.
   * @returns {boolean} Active muted state.
   */
  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    if (unlocked && audioCtx && masterGain) {
      const target = muted ? 0 : getAudioCfg().MASTER_GAIN;
      masterGain.gain.setTargetAtTime(target, audioCtx.currentTime, 0.025);
    }
    emitAudioState();
    return muted;
  }

  /**
   * Toggles mute state and emits AUDIO_STATE_CHANGED.
   * @returns {boolean} Updated muted state.
   */
  function toggleMute() {
    return setMuted(!muted);
  }

  /**
   * Returns whether audio is currently muted.
   * @returns {boolean}
   */
  function isMuted() {
    return muted;
  }

  /**
   * Returns whether AudioContext has been unlocked by a user gesture.
   * @returns {boolean}
   */
  function isUnlocked() {
    return unlocked;
  }

  /**
   * Attaches lazy gesture unlock listeners and EventBus SFX/mute subscriptions.
   * Never creates AudioContext synchronously prior to user gesture.
   * @param {object} nextCtx - Shared GameContext from engine.
   */
  function init(nextCtx) {
    ctx = nextCtx || null;
    disposed = false;

    if (!unlocked && typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      for (let i = 0; i < UNLOCK_EVENTS.length; i++) {
        window.addEventListener(UNLOCK_EVENTS[i], unlockOnce, { passive: true });
      }
      gestureListenersBound = true;
    }

    if (ctx && ctx.bus && typeof ctx.bus.on === 'function') {
      unsubs.push(
        ctx.bus.on(EVENTS.AUDIO_MUTE_SET, (payload) => {
          if (!payload) return;
          if (payload.toggle) {
            toggleMute();
          } else if (payload.muted !== undefined) {
            setMuted(Boolean(payload.muted));
          }
        }),
        ctx.bus.on(EVENTS.CAR_COLLISION, onCarCollision),
        ctx.bus.on(EVENTS.RACE_COUNTDOWN, onRaceCountdown),
        ctx.bus.on(EVENTS.RACE_CHECKPOINT, onRaceCheckpoint),
        ctx.bus.on(EVENTS.DRAG_SHIFT, onDragShift),
        ctx.bus.on(EVENTS.RACE_FINISH, onRaceFinish)
      );
    }

    emitAudioState();
  }

  /**
   * Modulates continuous engine, turbo, blow-off, backfire, and tire synth parameters (0 allocations).
   * @param {number} dt - Fixed step duration in seconds (s).
   */
  function update(dt) {
    if (!ctx) return;

    if (ctx.input && typeof ctx.input.consumeEdge === 'function' && ctx.input.consumeEdge('mute')) {
      toggleMute();
    }

    if (!unlocked || !audioCtx || !masterGain) return;

    if (popCooldown > 0) {
      popCooldown = dt < popCooldown ? popCooldown - dt : 0;
    }

    const now = audioCtx.currentTime;
    const tau = 0.03;
    const gameState = ctx.state && typeof ctx.state.getState === 'function'
      ? ctx.state.getState()
      : GAME_STATES.FREE_ROAM;
    const drivingActive = !muted && (gameState === GAME_STATES.FREE_ROAM || gameState === GAME_STATES.RACE);

    if (!drivingActive) {
      engineGain.gain.setTargetAtTime(0, now, 0.04);
      turboGain.gain.setTargetAtTime(0, now, 0.04);
      tireGain.gain.setTargetAtTime(0, now, 0.04);
      wasNitroActive = false;
      return;
    }

    const playerCar = typeof ctx.getSystem === 'function' ? ctx.getSystem('playerCar') : null;
    const carState = playerCar && typeof playerCar.getState === 'function' ? playerCar.getState() : null;
    if (!carState) return;

    const actions = ctx.input && typeof ctx.input.getActions === 'function' ? ctx.input.getActions() : null;
    const throttle = actions ? actions.throttle : 0;
    const cfg = getAudioCfg();

    // 1. Engine pitch & lowpass cutoff from RPM + throttle load
    const idleRpm = 1000;
    const maxRpm = 8000;
    const rpmNorm = clamp((carState.rpm - idleRpm) / (maxRpm - idleRpm), 0, 1);
    let baseFreq = 80 + rpmNorm * 260;
    if (carState.overRev) {
      limiterPhase += dt * 70;
      baseFreq *= 1 + 0.025 * Math.sin(limiterPhase);
    }

    oscSaw.frequency.setTargetAtTime(baseFreq, now, tau);
    oscTri.frequency.setTargetAtTime(baseFreq * 1.498, now, tau);
    oscSub.frequency.setTargetAtTime(baseFreq * 0.5, now, tau);

    const cutoff = 250 + rpmNorm * 1950 + throttle * 920;
    engineFilter.frequency.setTargetAtTime(cutoff, now, tau);

    const limiterDuck = carState.overRev && Math.sin(limiterPhase) < -0.2 ? 0.52 : 1.0;
    const targetEngineGain = cfg.ENGINE_GAIN * (0.42 + 0.34 * rpmNorm + 0.24 * throttle) * limiterDuck;
    engineGain.gain.setTargetAtTime(targetEngineGain, now, tau);

    // Exhaust lift-off backfire (petardeo) using persistent noise filter/gain (0 allocations)
    if (prevThrottle > 0.55 && throttle < 0.12 && rpmNorm > 0.62 && popCooldown <= 0) {
      popCooldown = 0.26;
      const popPeak = cfg.ENGINE_GAIN * 0.65;
      popGain.gain.cancelScheduledValues(now);
      popGain.gain.setValueAtTime(popPeak, now);
      popGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
    }
    prevThrottle = throttle;

    // 2. Turbo / Nitro spool + blow-off valve on release
    const frozen = typeof playerCar.isFrozen === 'function' ? playerCar.isFrozen() : false;
    const nitroConsuming = Boolean(
      !frozen &&
      actions &&
      actions.nitro &&
      carState.nitro > 0.005 &&
      (carState.nitro < prevNitro - 1e-5 || actions.brake <= 0.1)
    );
    prevNitro = carState.nitro;

    if (nitroConsuming) {
      const whistleFreq = 1800 + rpmNorm * 1400;
      turboWhistleOsc.frequency.setTargetAtTime(whistleFreq, now, 0.04);
      turboFilter.frequency.setTargetAtTime(1600 + rpmNorm * 1100, now, 0.04);
      turboGain.gain.setTargetAtTime(cfg.TURBO_GAIN, now, 0.035);
    } else {
      turboGain.gain.setTargetAtTime(0, now, 0.045);
      if (wasNitroActive) {
        const bovPeak = cfg.TURBO_GAIN * 0.85;
        bovFilter.frequency.cancelScheduledValues(now);
        bovFilter.frequency.setValueAtTime(2950, now);
        bovFilter.frequency.exponentialRampToValueAtTime(1050, now + 0.18);
        bovGain.gain.cancelScheduledValues(now);
        bovGain.gain.setValueAtTime(bovPeak, now);
        bovGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);
      }
    }
    wasNitroActive = nitroConsuming;

    // 3. Drift / tire skid bandpass noise (900..1600 Hz, Q ~ 6)
    const absLat = carState.lateralSpeed < 0 ? -carState.lateralSpeed : carState.lateralSpeed;
    let skidFactor = 0;
    if (!frozen && carState.speed > 3.0) {
      if (carState.drifting) {
        skidFactor = clamp(0.32 + absLat / 12.0, 0.25, 1.0);
      } else if (absLat > 2.2) {
        skidFactor = clamp((absLat - 2.2) / 9.0, 0, 0.75);
      }
    }
    const skidFreq = 900 + clamp(carState.speed / 55, 0, 1) * 420 + skidFactor * 280;
    tireFilter.frequency.setTargetAtTime(clamp(skidFreq, 900, 1600), now, tau);
    tireGain.gain.setTargetAtTime(skidFactor * cfg.TIRE_GAIN, now, 0.035);
  }

  /**
   * Unsubscribes all listeners, stops persistent audio nodes, and closes AudioContext.
   */
  function dispose() {
    disposed = true;
    removeGestureListeners();

    for (let i = 0; i < unsubs.length; i++) {
      if (typeof unsubs[i] === 'function') unsubs[i]();
    }
    unsubs.length = 0;

    if (audioCtx) {
      try {
        if (oscSaw) oscSaw.stop();
        if (oscTri) oscTri.stop();
        if (oscSub) oscSub.stop();
        if (turboWhistleOsc) turboWhistleOsc.stop();
        if (noiseLoopSource) noiseLoopSource.stop();
      } catch (_err) {
        // Ignore already-stopped nodes
      }
      if (typeof audioCtx.close === 'function') {
        audioCtx.close().catch(() => {});
      }
    }

    audioCtx = null;
    masterGain = null;
    noiseBuffer = null;
    noiseLoopSource = null;
    oscSaw = null;
    oscTri = null;
    oscSub = null;
    engineFilter = null;
    engineGain = null;
    popFilter = null;
    popGain = null;
    turboFilter = null;
    turboWhistleOsc = null;
    turboWhistleGain = null;
    turboGain = null;
    bovFilter = null;
    bovGain = null;
    tireFilter = null;
    tireGain = null;
    unlocked = false;
    ctx = null;
  }

  return {
    init,
    update,
    dispose,
    setMuted,
    toggleMute,
    isMuted,
    isUnlocked,
  };
}
