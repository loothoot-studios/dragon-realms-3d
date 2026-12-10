/**
 * Discipline-specific race mechanics for Drift (combo, multiplier, decay, collision break)
 * and Drag (countdown RPM launch evaluation and manual gear shift timing windows).
 * Zero allocations per frame. Units: speed (m/s), angles (rad), time (s / ms).
 */

import { CONFIG } from '../core/config.js';
import { EVENTS } from '../core/events.js';

const MAX_RACERS = 8;
const COLLISION_BREAK_IMPULSE = 700;
const DRIFT_EMIT_INTERVAL = 1 / 15;
const LAUNCH_GOOD_MIN_RPM = 3800;
const LAUNCH_GOOD_MAX_RPM = 6800;

/**
 * Creates the Drift race scoring controller for player and AI rivals (0 allocations in update).
 * @returns {{
 *   setup: (raceId: string, targetScore: number, racers: Array<{ carId: string, isPlayer: boolean }>) => void,
 *   updateRacer: (slotIdx: number, carState: object, dt: number, bus: object | null) => number,
 *   onCollision: (payload: object, bus: object | null) => void,
 *   bankRacer: (slotIdx: number, bus: object | null) => number,
 *   getSlot: (slotIdx: number) => { totalScore: number, comboPoints: number, multiplier: number, active: boolean, angle: number } | null,
 *   reset: () => void
 * }} DriftTracker API.
 */
export function createDriftTracker() {
  const driftCfg = CONFIG.RACE.DRIFT;
  /** @type {Array<{ carId: string, isPlayer: boolean, totalScore: number, comboPoints: number, multiplier: number, decayTimer: number, active: boolean, angle: number, emitTimer: number }>} */
  const slots = new Array(MAX_RACERS);

  for (let i = 0; i < MAX_RACERS; i++) {
    slots[i] = {
      carId: '',
      isPlayer: false,
      totalScore: 0,
      comboPoints: 0,
      multiplier: 1,
      decayTimer: 0,
      active: false,
      angle: 0,
      emitTimer: 0,
    };
  }

  let activeRaceId = '';
  let targetDriftScore = 0;
  let racerCount = 0;

  const driftEventPayload = {
    raceId: null,
    carId: '',
    totalScore: 0,
    comboPoints: 0,
    multiplier: 1,
    active: false,
    angle: 0,
    targetScore: 0,
  };

  /**
   * Emits EVENTS.DRIFT_SCORE for a slot using the pre-allocated payload.
   * @param {object} s - Drift slot.
   * @param {object | null} bus - EventBus instance.
   */
  function emitDriftScore(s, bus) {
    if (!bus || typeof bus.emit !== 'function') return;
    driftEventPayload.raceId = activeRaceId || null;
    driftEventPayload.carId = s.carId;
    driftEventPayload.totalScore = Math.round(s.totalScore);
    driftEventPayload.comboPoints = Math.round(s.comboPoints);
    driftEventPayload.multiplier = s.multiplier;
    driftEventPayload.active = s.active;
    driftEventPayload.angle = s.angle;
    driftEventPayload.targetScore = targetDriftScore;
    bus.emit(EVENTS.DRIFT_SCORE, driftEventPayload);
    s.emitTimer = 0;
  }

  /**
   * Configures drift slots for a newly started drift event.
   * @param {string} raceId - Active race ID.
   * @param {number} targetScore - Target drift score for the race.
   * @param {Array<{ carId: string, isPlayer: boolean }>} racers - Participating racers.
   */
  function setup(raceId, targetScore, racers) {
    activeRaceId = raceId || '';
    targetDriftScore = targetScore || 0;
    racerCount = Math.min(MAX_RACERS, racers ? racers.length : 0);
    for (let i = 0; i < racerCount; i++) {
      const s = slots[i];
      s.carId = racers[i].carId;
      s.isPlayer = Boolean(racers[i].isPlayer);
      s.totalScore = 0;
      s.comboPoints = 0;
      s.multiplier = 1;
      s.decayTimer = 0;
      s.active = false;
      s.angle = 0;
      s.emitTimer = 0;
    }
  }

  /**
   * Advances drift scoring for a single racer by `dt` seconds (0 allocations).
   * Returns effective live score (`totalScore + comboPoints * multiplier`) for standings.
   * @param {number} slotIdx - Racer slot index.
   * @param {object} carState - Vehicle physics state.
   * @param {number} dt - Timestep in seconds (s).
   * @param {object | null} bus - EventBus instance.
   * @returns {number} Effective live drift score.
   */
  function updateRacer(slotIdx, carState, dt, bus) {
    if (slotIdx < 0 || slotIdx >= racerCount || !carState || dt <= 0) {
      return 0;
    }
    const s = slots[slotIdx];
    const speed = typeof carState.speed === 'number' ? carState.speed : 0;
    const rawAngle = typeof carState.driftAngle === 'number' ? Math.abs(carState.driftAngle) : 0;
    const yawRate =
      typeof carState.angularVelocity === 'number' ? Math.abs(carState.angularVelocity) : 0;

    // Player uses exact physical drift flags; AI rivals also score when sliding/cornering hard
    let effectiveAngle = rawAngle;
    let isDriftingNow =
      Boolean(carState.drifting) &&
      speed >= driftCfg.MIN_SPEED &&
      rawAngle >= driftCfg.MIN_ANGLE;

    if (!isDriftingNow && !s.isPlayer && speed >= driftCfg.MIN_SPEED && yawRate >= 0.42) {
      isDriftingNow = true;
      effectiveAngle = rawAngle >= driftCfg.MIN_ANGLE ? rawAngle : Math.min(0.55, yawRate * 0.36);
    }

    s.angle = isDriftingNow ? effectiveAngle : rawAngle;
    const prevMultiplier = s.multiplier;
    const wasActive = s.active;

    if (isDriftingNow) {
      const gained = speed * effectiveAngle * driftCfg.POINTS_PER_SEC_BASE * dt;
      s.comboPoints += gained;
      const calcMult = 1 + Math.floor(s.comboPoints / driftCfg.COMBO_STEP_POINTS);
      s.multiplier = calcMult > driftCfg.MAX_MULTIPLIER ? driftCfg.MAX_MULTIPLIER : calcMult;
      s.decayTimer = driftCfg.COMBO_DECAY_SECONDS;
      s.active = true;

      if (s.isPlayer) {
        s.emitTimer += dt;
        if (!wasActive || s.multiplier !== prevMultiplier || s.emitTimer >= DRIFT_EMIT_INTERVAL) {
          emitDriftScore(s, bus);
        }
      }
    } else if (s.comboPoints > 0) {
      s.decayTimer -= dt;
      if (s.decayTimer <= 0) {
        // Combo decay window expired cleanly without collision: consolidate points!
        s.totalScore += Math.round(s.comboPoints * s.multiplier);
        s.comboPoints = 0;
        s.multiplier = 1;
        s.decayTimer = 0;
        s.active = false;
        if (s.isPlayer) {
          emitDriftScore(s, bus);
        }
      } else if (s.isPlayer) {
        s.emitTimer += dt;
        if (s.emitTimer >= DRIFT_EMIT_INTERVAL) {
          emitDriftScore(s, bus);
        }
      }
    } else {
      s.active = false;
    }

    return Math.round(s.totalScore + s.comboPoints * s.multiplier);
  }

  /**
   * Breaks an active drift combo if a strong collision (impulse > 700) occurs.
   * @param {{ carId?: string, isPlayer?: boolean, impulse?: number }} payload - CAR_COLLISION payload.
   * @param {object | null} bus - EventBus instance.
   */
  function onCollision(payload, bus) {
    if (!payload || typeof payload.impulse !== 'number' || payload.impulse <= COLLISION_BREAK_IMPULSE) {
      return;
    }
    for (let i = 0; i < racerCount; i++) {
      const s = slots[i];
      const matches =
        (payload.carId && s.carId === payload.carId) ||
        (payload.isPlayer === true && s.isPlayer === true);
      if (matches && s.comboPoints > 0) {
        s.comboPoints = 0;
        s.multiplier = 1;
        s.decayTimer = 0;
        s.active = false;
        if (s.isPlayer) {
          emitDriftScore(s, bus);
        }
        break;
      }
    }
  }

  /**
   * Consolidates any pending combo points into totalScore (used when crossing finish line).
   * @param {number} slotIdx - Racer slot index.
   * @param {object | null} bus - EventBus instance.
   * @returns {number} Final consolidated integer drift score.
   */
  function bankRacer(slotIdx, bus) {
    if (slotIdx < 0 || slotIdx >= racerCount) return 0;
    const s = slots[slotIdx];
    if (s.comboPoints > 0) {
      s.totalScore += Math.round(s.comboPoints * s.multiplier);
      s.comboPoints = 0;
      s.multiplier = 1;
      s.decayTimer = 0;
      s.active = false;
      if (s.isPlayer) {
        emitDriftScore(s, bus);
      }
    }
    return Math.round(s.totalScore);
  }

  /**
   * Returns the drift tracker slot for a racer.
   * @param {number} slotIdx - Racer slot index.
   * @returns {object | null}
   */
  function getSlot(slotIdx) {
    if (slotIdx < 0 || slotIdx >= racerCount) return null;
    return slots[slotIdx];
  }

  /**
   * Resets all drift slots.
   */
  function reset() {
    activeRaceId = '';
    targetDriftScore = 0;
    racerCount = 0;
    for (let i = 0; i < MAX_RACERS; i++) {
      slots[i].carId = '';
      slots[i].totalScore = 0;
      slots[i].comboPoints = 0;
      slots[i].multiplier = 1;
      slots[i].decayTimer = 0;
      slots[i].active = false;
      slots[i].angle = 0;
      slots[i].emitTimer = 0;
    }
  }

  return {
    setup,
    updateRacer,
    onCollision,
    bankRacer,
    getSlot,
    reset,
  };
}

/**
 * Creates the Drag race launch & manual shift timing evaluator (0 allocations in update).
 * @returns {{
 *   setup: (raceId: string) => void,
 *   evaluateLaunch: (playerCar: object, bus: object | null) => string,
 *   updateRunning: (dt: number, playerCar: object, input: object | null, bus: object | null) => void,
 *   reset: () => void
 * }} DragController API.
 */
export function createDragController() {
  const dragCfg = CONFIG.RACE.DRAG;
  let activeRaceId = '';
  let wheelspinTimer = 0;

  const dragShiftPayload = {
    raceId: '',
    carId: 'player',
    kind: 'launch',
    rating: 'good',
    gear: 1,
    rpm: 1000,
    boostMs: 0,
  };

  /**
   * Configures drag controller for an active drag race.
   * @param {string} raceId - Active race identifier.
   */
  function setup(raceId) {
    activeRaceId = raceId || '';
    wheelspinTimer = 0;
  }

  /**
   * Evaluates player engine RPM on COUNTDOWN -> RUNNING transition and emits EVENTS.DRAG_SHIFT.
   * @param {object} playerCar - Player CarSystem instance.
   * @param {object | null} bus - EventBus instance.
   * @returns {'perfect' | 'good' | 'wheelspin' | 'early'} Launch rating.
   */
  function evaluateLaunch(playerCar, bus) {
    if (!playerCar || typeof playerCar.getState !== 'function') {
      return 'early';
    }
    const st = playerCar.getState();
    const rpm = typeof st.rpm === 'number' ? st.rpm : 1000;
    const gear = typeof st.gear === 'number' ? st.gear : 1;

    /** @type {'perfect' | 'good' | 'wheelspin' | 'early'} */
    let rating = 'early';
    let boostMs = 0;

    if (rpm >= dragCfg.LAUNCH_SWEET_MIN_RPM && rpm <= dragCfg.LAUNCH_SWEET_MAX_RPM) {
      rating = 'perfect';
      boostMs = 650;
      if (typeof playerCar.applySpeedBoost === 'function') {
        playerCar.applySpeedBoost(dragCfg.PERFECT_BOOST_SPEED);
      }
    } else if (rpm >= LAUNCH_GOOD_MIN_RPM && rpm <= LAUNCH_GOOD_MAX_RPM) {
      rating = 'good';
      boostMs = 350;
      if (typeof playerCar.applySpeedBoost === 'function') {
        playerCar.applySpeedBoost(dragCfg.GOOD_BOOST_SPEED);
      }
    } else if (rpm > LAUNCH_GOOD_MAX_RPM) {
      rating = 'wheelspin';
      boostMs = 0;
      wheelspinTimer = dragCfg.WHEELSPIN_PENALTY;
    } else {
      rating = 'early';
      boostMs = 0;
    }

    if (bus && typeof bus.emit === 'function') {
      dragShiftPayload.raceId = activeRaceId;
      dragShiftPayload.carId = playerCar.id || 'player';
      dragShiftPayload.kind = 'launch';
      dragShiftPayload.rating = rating;
      dragShiftPayload.gear = gear;
      dragShiftPayload.rpm = Math.round(rpm);
      dragShiftPayload.boostMs = boostMs;
      bus.emit(EVENTS.DRAG_SHIFT, dragShiftPayload);
    }

    return rating;
  }

  /**
   * Consumes manual shiftUp / shiftDown edge actions during RUNNING in Drag races,
   * evaluates RPM timing BEFORE calling playerCar.shiftUp(), and emits EVENTS.DRAG_SHIFT.
   * @param {number} dt - Fixed timestep in seconds (s).
   * @param {object} playerCar - Player CarSystem instance.
   * @param {object | null} input - Shared InputSystem instance.
   * @param {object | null} bus - EventBus instance.
   */
  function updateRunning(dt, playerCar, input, bus) {
    if (!playerCar || typeof playerCar.getState !== 'function') return;

    if (wheelspinTimer > 0 && dt > 0) {
      const step = dt < wheelspinTimer ? dt : wheelspinTimer;
      wheelspinTimer -= step;
      const stNow = playerCar.getState();
      if (
        stNow &&
        stNow.forwardSpeed > 1.5 &&
        typeof playerCar.applySpeedBoost === 'function'
      ) {
        playerCar.applySpeedBoost(-3.2 * step);
      }
    }

    if (!input || typeof input.consumeEdge !== 'function') return;

    const wantUp = input.consumeEdge('shiftUp');
    const wantDown = input.consumeEdge('shiftDown');

    if (wantUp) {
      const st = playerCar.getState();
      const currentGear = typeof st.gear === 'number' ? st.gear : 1;
      if (currentGear < 6 && typeof playerCar.shiftUp === 'function') {
        const rpmBefore = typeof st.rpm === 'number' ? st.rpm : 1000;
        const wasOverRev = Boolean(st.overRev);
        const nextGear = playerCar.shiftUp();

        /** @type {'perfect' | 'good' | 'early' | 'late' | 'overrev'} */
        let rating = 'good';
        let boostMs = 0;

        if (
          !wasOverRev &&
          rpmBefore >= dragCfg.SHIFT_PERFECT_MIN_RPM &&
          rpmBefore <= dragCfg.SHIFT_PERFECT_MAX_RPM
        ) {
          rating = 'perfect';
          boostMs = 600;
          if (typeof playerCar.applySpeedBoost === 'function') {
            playerCar.applySpeedBoost(dragCfg.PERFECT_BOOST_SPEED);
          }
        } else if (
          !wasOverRev &&
          rpmBefore >= dragCfg.SHIFT_GOOD_MIN_RPM &&
          rpmBefore < dragCfg.SHIFT_PERFECT_MIN_RPM
        ) {
          rating = 'good';
          boostMs = 320;
          if (typeof playerCar.applySpeedBoost === 'function') {
            playerCar.applySpeedBoost(dragCfg.GOOD_BOOST_SPEED);
          }
        } else if (rpmBefore < dragCfg.SHIFT_GOOD_MIN_RPM) {
          rating = 'early';
          boostMs = 0;
        } else if (wasOverRev) {
          rating = 'overrev';
          boostMs = 0;
        } else {
          rating = 'late';
          boostMs = 0;
        }

        if (bus && typeof bus.emit === 'function') {
          dragShiftPayload.raceId = activeRaceId;
          dragShiftPayload.carId = playerCar.id || 'player';
          dragShiftPayload.kind = 'shift';
          dragShiftPayload.rating = rating;
          dragShiftPayload.gear = nextGear;
          dragShiftPayload.rpm = Math.round(rpmBefore);
          dragShiftPayload.boostMs = boostMs;
          bus.emit(EVENTS.DRAG_SHIFT, dragShiftPayload);
        }
      }
    }

    if (wantDown) {
      const st = playerCar.getState();
      const currentGear = typeof st.gear === 'number' ? st.gear : 1;
      if (currentGear > 1 && typeof playerCar.shiftDown === 'function') {
        playerCar.shiftDown();
      }
    }
  }

  /**
   * Resets drag controller state.
   */
  function reset() {
    activeRaceId = '';
    wheelspinTimer = 0;
  }

  return {
    setup,
    evaluateLaunch,
    updateRunning,
    reset,
  };
}
