/**
 * Pure 2D/3D-ground arcade vehicle physics (bicycle/slip model, 6-speed gearbox,
 * controllable drift, nitro boost/regen, and 2D circle-vs-AABB/circle collisions).
 * 100% pure JS (no Three.js or DOM imports). Zero allocations inside step().
 * Units: meters (m), seconds (s), m/s, radians (rad), Newtons (N), kg.
 */

import { CONFIG } from '../core/config.js';
import { BASE_CAR_STATS, computeStats } from './carStats.js';
import { resolveCarCollisions } from './carCollision.js';

const EPS = 1e-6;
const REVERSE_ENGAGE_DELAY = 0.12;
const NITRO_SPEED_BOOST_MULT = 1.18;
const MAX_BOOST_SPEED_MULT = 1.28;
const OVERREV_RPM_RATIO = 0.985;

/**
 * Clamps a scalar value to [min, max].
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Creates a headless arcade car physics simulation instance.
 * @param {object} [initialStats=BASE_CAR_STATS] - Initial vehicle stats (SI units).
 * @returns {{
 *   setInput: (input: { throttle?: number, brake?: number, steer?: number, handbrake?: boolean, nitro?: boolean }) => void,
 *   step: (dt: number, colliders?: Array<object> | null, colliderCount?: number) => void,
 *   getLastCollision: () => { hit: boolean, impulse: number, nx: number, nz: number, colliderType: string },
 *   getState: () => object,
 *   applyStats: (nextStats: object) => void,
 *   reset: (position?: { x?: number, y?: number, z?: number }, heading?: number) => void,
 *   setTransmissionMode: (mode: 'auto' | 'manual') => void,
 *   getTransmissionMode: () => 'auto' | 'manual',
 *   shiftUp: () => number,
 *   shiftDown: () => number,
 *   setFrozen: (frozen: boolean) => void,
 *   isFrozen: () => boolean,
 *   applySpeedBoost: (deltaMs: number) => void
 * }} CarPhysics API.
 */
export function createCarPhysics(initialStats = BASE_CAR_STATS) {
  const stats = computeStats(initialStats || BASE_CAR_STATS);

  const input = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    nitro: false,
  };

  const state = {
    position: { x: 0, y: 0, z: 0 },
    prevPosition: { x: 0, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 0 },
    heading: 0,
    prevHeading: 0,
    speed: 0,
    forwardSpeed: 0,
    lateralSpeed: 0,
    angularVelocity: 0,
    rpm: stats.idleRpm,
    gear: 1,
    nitro: stats.nitroMax,
    drifting: false,
    driftAngle: 0,
    grounded: true,
    transmissionMode: 'auto',
    overRev: false,
  };

  const lastCollision = {
    hit: false,
    impulse: 0,
    nx: 0,
    nz: 0,
    colliderType: '',
  };

  let steerAngle = 0;
  let gearIdx = 0;
  let brakeHoldTime = 0;
  let canReverseFromStop = true;
  let frozen = false;
  let limiterPhase = 0;

  /**
   * Computes instantaneous engine RPM for a specific gear and signed forward speed.
   * @param {number} gear - Active gear (-1 or 1..N).
   * @param {number} forwardSpeed - Longitudinal speed (m/s).
   * @returns {number} Clamped RPM between idleRpm and maxRpm.
   */
  function computeInstantRpm(gear, forwardSpeed) {
    const idleRpm = stats.idleRpm;
    const maxRpm = stats.maxRpm;
    if (gear < 1) {
      const revSpeed = forwardSpeed < 0 ? -forwardSpeed : 0;
      const revNorm = clamp(revSpeed / stats.reverseMaxSpeed, 0, 1);
      return clamp(idleRpm + revNorm * (maxRpm - idleRpm) * 0.85, idleRpm, maxRpm);
    }
    const ratios = stats.gearRatios;
    const numGears = ratios.length;
    const idx = clamp(gear - 1, 0, numGears - 1);
    const topRatio = ratios[numGears - 1];
    const gearTop = stats.maxSpeed * (topRatio / ratios[idx]);
    const absFwd = forwardSpeed > 0 ? forwardSpeed : 0;
    const speedRatio = gearTop > EPS ? clamp(absFwd / gearTop, 0, 1) : 0;
    return clamp(idleRpm + speedRatio * (maxRpm - idleRpm), idleRpm, maxRpm);
  }

  /**
   * Copies new stats into the active mutable stats table without replacing references.
   * @param {object} nextStats - Updated stats object.
   */
  function applyStats(nextStats) {
    if (!nextStats || typeof nextStats !== 'object') return;
    const merged = computeStats(BASE_CAR_STATS, nextStats);
    const keys = Object.keys(merged);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      if (k === 'gearRatios') {
        stats.gearRatios = merged.gearRatios.slice();
      } else {
        stats[k] = merged[k];
      }
    }
    if (state.nitro > stats.nitroMax) {
      state.nitro = stats.nitroMax;
    }
    if (state.gear > stats.gearRatios.length) {
      state.gear = stats.gearRatios.length;
      gearIdx = state.gear - 1;
    }
    state.rpm = clamp(state.rpm, stats.idleRpm, stats.maxRpm);
  }

  /**
   * Sets current control inputs (clamped to valid ranges, zero allocations).
   * @param {{ throttle?: number, brake?: number, steer?: number, handbrake?: boolean, nitro?: boolean }} nextInput
   */
  function setInput(nextInput) {
    if (!nextInput || typeof nextInput !== 'object') return;
    if (nextInput.throttle !== undefined) input.throttle = clamp(Number(nextInput.throttle) || 0, 0, 1);
    if (nextInput.brake !== undefined) input.brake = clamp(Number(nextInput.brake) || 0, 0, 1);
    if (nextInput.steer !== undefined) input.steer = clamp(Number(nextInput.steer) || 0, -1, 1);
    if (nextInput.handbrake !== undefined) input.handbrake = Boolean(nextInput.handbrake);
    if (nextInput.nitro !== undefined) input.nitro = Boolean(nextInput.nitro);
  }

  /**
   * Switches gearbox between automatic ('auto') and manual ('manual') modes.
   * Returning to 'auto' clears overRev.
   * @param {'auto' | 'manual'} mode
   */
  function setTransmissionMode(mode) {
    const nextMode = mode === 'manual' ? 'manual' : 'auto';
    state.transmissionMode = nextMode;
    if (nextMode === 'auto') {
      state.overRev = false;
      if (state.gear >= 1) {
        gearIdx = clamp(state.gear - 1, 0, stats.gearRatios.length - 1);
      }
    } else {
      state.overRev = state.gear >= 1 && state.rpm >= stats.maxRpm * OVERREV_RPM_RATIO;
    }
  }

  /**
   * Returns active transmission mode ('auto' | 'manual').
   * @returns {'auto' | 'manual'}
   */
  function getTransmissionMode() {
    return state.transmissionMode;
  }

  /**
   * Shifts up one gear (-1 -> 1, or 1..N-1 -> gear+1), recalculates RPM and overRev immediately.
   * @returns {number} Updated gear.
   */
  function shiftUp() {
    const maxGear = stats.gearRatios.length;
    if (state.gear < 1) {
      state.gear = 1;
      gearIdx = 0;
    } else if (state.gear < maxGear) {
      state.gear += 1;
      gearIdx = state.gear - 1;
    }
    state.rpm = computeInstantRpm(state.gear, state.forwardSpeed);
    state.overRev = state.transmissionMode === 'manual' && state.gear >= 1 && state.rpm >= stats.maxRpm * OVERREV_RPM_RATIO;
    return state.gear;
  }

  /**
   * Shifts down one gear down to 1 (or -1 when forwardSpeed <= 0.5 m/s), recalculating RPM.
   * @returns {number} Updated gear.
   */
  function shiftDown() {
    if (state.gear > 1) {
      state.gear -= 1;
      gearIdx = state.gear - 1;
    } else if (state.gear === 1 && state.forwardSpeed <= 0.5) {
      state.gear = -1;
      gearIdx = 0;
    }
    state.rpm = computeInstantRpm(state.gear, state.forwardSpeed);
    state.overRev = state.transmissionMode === 'manual' && state.gear >= 1 && state.rpm >= stats.maxRpm * OVERREV_RPM_RATIO;
    return state.gear;
  }

  /**
   * Freezes or unfreezes vehicle translation/rotation (grid countdown launch state).
   * @param {boolean} nextFrozen
   */
  function setFrozen(nextFrozen) {
    frozen = Boolean(nextFrozen);
    if (frozen) {
      state.velocity.x = 0;
      state.velocity.y = 0;
      state.velocity.z = 0;
      state.speed = 0;
      state.forwardSpeed = 0;
      state.lateralSpeed = 0;
      state.angularVelocity = 0;
      state.drifting = false;
      state.driftAngle = 0;
      steerAngle = 0;
    }
  }

  /**
   * Returns whether vehicle movement is currently frozen.
   * @returns {boolean}
   */
  function isFrozen() {
    return frozen;
  }

  /**
   * Applies an instant longitudinal speed delta along current forward vector,
   * clamped to [0, stats.maxSpeed * 1.28], syncing velocity, forwardSpeed, and speed.
   * @param {number} deltaMs - Longitudinal velocity delta (m/s).
   */
  function applySpeedBoost(deltaMs) {
    if (frozen || typeof deltaMs !== 'number' || !Number.isFinite(deltaMs)) return;
    const h = state.heading;
    const fx = -Math.sin(h);
    const fz = -Math.cos(h);
    const rx = Math.cos(h);
    const rz = -Math.sin(h);

    const currFwd = state.velocity.x * fx + state.velocity.z * fz;
    const currLat = state.velocity.x * rx + state.velocity.z * rz;
    const nextFwd = clamp(currFwd + deltaMs, 0, stats.maxSpeed * MAX_BOOST_SPEED_MULT);

    state.velocity.x = nextFwd * fx + currLat * rx;
    state.velocity.y = 0;
    state.velocity.z = nextFwd * fz + currLat * rz;
    state.forwardSpeed = nextFwd;
    state.lateralSpeed = currLat;
    state.speed = Math.hypot(state.velocity.x, state.velocity.z);
  }

  /**
   * Resets vehicle pose and zeroes velocities cleanly.
   * @param {{ x?: number, y?: number, z?: number }} [position] - Spawn coordinates (m).
   * @param {number} [heading=0] - Initial heading around +Y (rad, 0 = -Z).
   */
  function reset(position, heading = 0) {
    const px = position && typeof position.x === 'number' ? position.x : 0;
    const py = position && typeof position.y === 'number' ? position.y : 0;
    const pz = position && typeof position.z === 'number' ? position.z : 0;
    const h = typeof heading === 'number' && Number.isFinite(heading) ? heading : 0;

    state.position.x = px;
    state.position.y = py;
    state.position.z = pz;
    state.prevPosition.x = px;
    state.prevPosition.y = py;
    state.prevPosition.z = pz;
    state.velocity.x = 0;
    state.velocity.y = 0;
    state.velocity.z = 0;

    state.heading = h;
    state.prevHeading = h;
    state.speed = 0;
    state.forwardSpeed = 0;
    state.lateralSpeed = 0;
    state.angularVelocity = 0;
    state.rpm = stats.idleRpm;
    state.gear = 1;
    state.nitro = stats.nitroMax;
    state.drifting = false;
    state.driftAngle = 0;
    state.grounded = true;
    state.overRev = false;

    steerAngle = 0;
    gearIdx = 0;
    brakeHoldTime = 0;
    canReverseFromStop = true;
    limiterPhase = 0;

    lastCollision.hit = false;
    lastCollision.impulse = 0;
    lastCollision.nx = 0;
    lastCollision.nz = 0;
    lastCollision.colliderType = '';
  }

  /**
   * Updates automatic/manual 6-speed gearbox and engine RPM from forward speed.
   * @param {number} dt - Fixed step duration (s).
   * @param {number} forwardSpeed - Signed longitudinal velocity (m/s).
   */
  function updateGearAndRpm(dt, forwardSpeed) {
    const ratios = stats.gearRatios;
    const numGears = ratios.length;
    const topRatio = ratios[numGears - 1];
    const idleRpm = stats.idleRpm;
    const maxRpm = stats.maxRpm;
    const blend = 1 - Math.exp(-16 * dt);

    if (state.transmissionMode === 'manual') {
      if (forwardSpeed < -0.35) {
        state.gear = -1;
        gearIdx = 0;
        state.overRev = false;
        const revNorm = clamp(-forwardSpeed / stats.reverseMaxSpeed, 0, 1);
        const targetRpm = idleRpm + revNorm * (maxRpm - idleRpm) * 0.85;
        state.rpm += (targetRpm - state.rpm) * blend;
        return;
      }

      if (state.gear < 1 && (forwardSpeed > 0.35 || (forwardSpeed >= -0.05 && input.throttle > 0.1 && input.brake <= 0.05))) {
        state.gear = 1;
        gearIdx = 0;
      }

      if (state.gear < 1) {
        state.overRev = false;
        const targetRpm = idleRpm + input.brake * (maxRpm - idleRpm) * 0.35;
        state.rpm += (targetRpm - state.rpm) * blend;
        return;
      }

      gearIdx = clamp(state.gear - 1, 0, numGears - 1);
      state.gear = gearIdx + 1;
      const gearTop = stats.maxSpeed * (topRatio / ratios[gearIdx]);
      const absFwd = forwardSpeed > 0 ? forwardSpeed : 0;
      const speedRatio = gearTop > EPS ? absFwd / gearTop : 0;
      let targetRpm = idleRpm + clamp(speedRatio, 0, 1) * (maxRpm - idleRpm);

      if (absFwd < 4.5 && input.throttle > 0.25) {
        targetRpm += (1 - absFwd / 4.5) * 950 * input.throttle;
      } else if (state.drifting && input.throttle > 0.25) {
        targetRpm += 500 * input.throttle;
      }

      if (speedRatio >= 0.985 && input.throttle > 0.15) {
        limiterPhase += dt * 64;
        targetRpm = maxRpm * (0.993 + 0.006 * Math.sin(limiterPhase));
        if (state.rpm < maxRpm * 0.987) {
          state.rpm = maxRpm * 0.987;
        }
      }

      targetRpm = clamp(targetRpm, idleRpm, maxRpm);
      const rpmBlend = speedRatio >= 0.97 ? Math.min(1, blend * 2.4) : blend;
      state.rpm += (targetRpm - state.rpm) * rpmBlend;
      state.overRev = state.rpm >= maxRpm * OVERREV_RPM_RATIO;
      return;
    }

    state.overRev = false;
    if (forwardSpeed < -0.35) {
      state.gear = -1;
      gearIdx = 0;
      const revNorm = clamp(-forwardSpeed / stats.reverseMaxSpeed, 0, 1);
      const targetRpm = idleRpm + revNorm * (maxRpm - idleRpm) * 0.85;
      state.rpm += (targetRpm - state.rpm) * blend;
      return;
    }

    const absFwd = forwardSpeed > 0 ? forwardSpeed : 0;
    for (let i = 0; i < numGears; i++) {
      const currGearTop = stats.maxSpeed * (topRatio / ratios[gearIdx]);
      if (gearIdx < numGears - 1 && absFwd > currGearTop * 0.94) {
        gearIdx++;
      } else if (gearIdx > 0 && absFwd < stats.maxSpeed * (topRatio / ratios[gearIdx - 1]) * 0.78) {
        gearIdx--;
      } else {
        break;
      }
    }

    state.gear = gearIdx + 1;
    const gearTop = stats.maxSpeed * (topRatio / ratios[gearIdx]);
    const speedRatio = gearTop > EPS ? clamp(absFwd / gearTop, 0, 1) : 0;
    let targetRpm = idleRpm + speedRatio * (maxRpm - idleRpm);

    if (absFwd < 6 && input.throttle > 0.25) {
      targetRpm += (1 - absFwd / 6) * 1400 * input.throttle;
    } else if (state.drifting && input.throttle > 0.25) {
      targetRpm += 650 * input.throttle;
    }

    if (targetRpm > maxRpm) targetRpm = maxRpm;
    state.rpm += (targetRpm - state.rpm) * blend;
  }

  /**
   * Advances vehicle physics by dt seconds (0 allocations).
   * @param {number} dt - Fixed step duration in seconds (s).
   * @param {Array<object> | null} [colliders=null] - Static colliders intersecting query radius.
   * @param {number} [colliderCount] - Active count in colliders array.
   */
  function step(dt, colliders = null, colliderCount = undefined) {
    if (!(dt > 0)) return;

    state.prevPosition.x = state.position.x;
    state.prevPosition.y = state.position.y;
    state.prevPosition.z = state.position.z;
    state.prevHeading = state.heading;

    if (frozen) {
      state.velocity.x = 0;
      state.velocity.y = 0;
      state.velocity.z = 0;
      state.speed = 0;
      state.forwardSpeed = 0;
      state.lateralSpeed = 0;
      state.angularVelocity = 0;
      state.drifting = false;
      state.driftAngle = 0;
      lastCollision.hit = false;
      lastCollision.impulse = 0;
      lastCollision.nx = 0;
      lastCollision.nz = 0;
      lastCollision.colliderType = '';

      const targetRpm = stats.idleRpm + input.throttle * (stats.maxRpm - stats.idleRpm);
      const revRate = targetRpm > state.rpm ? 1 - Math.exp(-8.5 * dt) : 1 - Math.exp(-4.8 * dt);
      let nextRpm = state.rpm + (targetRpm - state.rpm) * revRate;
      if (input.throttle > 0.94 && nextRpm > stats.maxRpm * 0.96) {
        limiterPhase += dt * 62;
        nextRpm += Math.sin(limiterPhase) * (stats.maxRpm * 0.011);
      }
      state.rpm = clamp(nextRpm, stats.idleRpm, stats.maxRpm);
      state.overRev = state.transmissionMode === 'manual' && state.rpm >= stats.maxRpm * OVERREV_RPM_RATIO;
      return;
    }

    const h0 = state.heading;
    let vx = state.velocity.x;
    let vz = state.velocity.z;
    const prevForward = vx * -Math.sin(h0) + vz * -Math.cos(h0);
    const prevAbsFwd = prevForward < 0 ? -prevForward : prevForward;

    // 1. Speed-sensitive steering smoothing (steer=-1 left -> +steerAngle -> +heading).
    const speedNorm = clamp(prevAbsFwd / stats.maxSpeed, 0, 1);
    const effectiveMaxSteer = stats.steerMaxAngle * (1.0 - 0.35 * speedNorm);
    const targetSteerAngle = -input.steer * effectiveMaxSteer;
    const steerDelta = targetSteerAngle - steerAngle;
    const returnMult = input.steer === 0 || steerDelta * steerAngle < 0 ? 1.35 : 1.0;
    const maxSteerStep = stats.steerSpeed * returnMult * dt;
    if (steerDelta > maxSteerStep) steerAngle += maxSteerStep;
    else if (steerDelta < -maxSteerStep) steerAngle -= maxSteerStep;
    else steerAngle = targetSteerAngle;

    // 2. Angular velocity and heading integration.
    let angularVel = 0;
    if (prevAbsFwd > 0.08) {
      const steerFactor = steerAngle / stats.steerMaxAngle;
      const lowSpeedGain = clamp(prevAbsFwd / 7.0, 0, 1);
      const highSpeedDamp = 1.0 / (1.0 + 0.016 * prevAbsFwd);
      const yawBoost = input.handbrake && prevAbsFwd > 3.0 ? 1.35 : state.drifting ? 1.14 : 1.0;
      const dirSign = prevForward >= 0 ? 1 : -1;
      angularVel = steerFactor * 2.45 * lowSpeedGain * highSpeedDamp * yawBoost * dirSign;
    }
    if (state.drifting && input.steer === 0 && !input.handbrake && prevForward > 4.0) {
      angularVel += clamp(state.driftAngle * 1.4, -0.8, 0.8);
    }

    state.angularVelocity = angularVel;
    state.heading += angularVel * dt;

    // Project existing world velocity onto updated car axes.
    const h1 = state.heading;
    const fx = -Math.sin(h1);
    const fz = -Math.cos(h1);
    const rx = Math.cos(h1);
    const rz = -Math.sin(h1);

    let forwardSpeed = vx * fx + vz * fz;
    let lateralSpeed = vx * rx + vz * rz;

    // 3. Drift detection and lateral grip damping.
    const rawSpeed = Math.hypot(forwardSpeed, lateralSpeed);
    const preSlipAngle = rawSpeed > 1.5 && forwardSpeed > 1.0 ? Math.atan2(lateralSpeed, forwardSpeed) : 0;
    const absSteer = input.steer < 0 ? -input.steer : input.steer;

    if (
      rawSpeed > 5.0 &&
      forwardSpeed > 2.0 &&
      ((input.handbrake && (absSteer > 0.1 || Math.abs(lateralSpeed) > 1.2)) ||
        Math.abs(preSlipAngle) > 0.14 ||
        Math.abs(lateralSpeed) > 3.0 ||
        (rawSpeed > 26 && absSteer > 0.88 && input.throttle > 0.5 && Math.abs(lateralSpeed) > 1.8))
    ) {
      state.drifting = true;
    } else if (
      rawSpeed < 4.0 ||
      forwardSpeed < 1.0 ||
      (!input.handbrake && Math.abs(preSlipAngle) < 0.08 && Math.abs(lateralSpeed) < 1.6)
    ) {
      state.drifting = false;
    }

    const activeGrip = input.handbrake ? stats.handbrakeGrip : state.drifting ? stats.driftGrip : stats.lateralGrip;
    const dampedLateral = lateralSpeed * Math.exp(-activeGrip * dt);
    const scrubbedLateral = Math.abs(lateralSpeed - dampedLateral);
    if (!input.handbrake && !state.drifting && forwardSpeed > 1.0) {
      forwardSpeed += scrubbedLateral * 0.25;
    }
    lateralSpeed = dampedLateral;

    // 4. Nitro activation, drain, and regeneration.
    const nitroActive = input.nitro && state.nitro > 0 && input.brake <= 0.1;
    if (nitroActive) {
      state.nitro = Math.max(0, state.nitro - stats.nitroDrainRate * dt);
    } else if (rawSpeed > 2.0 || state.drifting) {
      state.nitro = Math.min(stats.nitroMax, state.nitro + stats.nitroRegenRate * (state.drifting ? 1.5 : 1.0) * dt);
    }

    // 5. Longitudinal forces (accel, brake, reverse, aero drag, rolling resistance).
    let longForce = 0;
    const effectiveMaxSpeed = nitroActive ? stats.maxSpeed * NITRO_SPEED_BOOST_MULT : stats.maxSpeed;
    const isManual = state.transmissionMode === 'manual';
    if (isManual && state.gear < 1 && (forwardSpeed > 0.35 || (forwardSpeed >= -0.05 && input.throttle > 0.1 && input.brake <= 0.05))) {
      state.gear = 1;
      gearIdx = 0;
    }
    const ratios = stats.gearRatios;
    const numGears = ratios.length;
    const topRatio = ratios[numGears - 1];
    const activeGearIdx = clamp(state.gear >= 1 ? state.gear - 1 : 0, 0, numGears - 1);
    const manualGearTop = stats.maxSpeed * (topRatio / ratios[activeGearIdx]);
    const gearCapSpeed = isManual && state.gear >= 1 && activeGearIdx < numGears - 1 ? manualGearTop : effectiveMaxSpeed;

    if (forwardSpeed > 0.35) {
      brakeHoldTime = 0;
      canReverseFromStop = false;
    } else if (input.brake <= 0.05) {
      brakeHoldTime = 0;
      if (Math.abs(forwardSpeed) <= 0.35) canReverseFromStop = true;
    } else {
      brakeHoldTime += dt;
      if (brakeHoldTime >= REVERSE_ENGAGE_DELAY) canReverseFromStop = true;
    }

    if (input.throttle > 0) {
      if (forwardSpeed < -0.35) {
        longForce += stats.brakeForce * input.throttle;
      } else if (forwardSpeed <= gearCapSpeed) {
        if (isManual && state.overRev) {
          const holdForce = stats.dragCoeff * gearCapSpeed * gearCapSpeed + stats.rollingResistance + stats.accelForce * 0.04;
          longForce += holdForce * input.throttle;
        } else {
          const r = clamp(forwardSpeed > 0 ? forwardSpeed / stats.maxSpeed : 0, 0, 1.25);
          const torqueFactor = r <= 0.45 ? 0.80 : Math.max(0.32, 0.80 - 0.48 * ((r - 0.45) / 0.55));
          longForce += stats.accelForce * input.throttle * torqueFactor;
        }
      }
    }

    if (nitroActive && forwardSpeed < gearCapSpeed && !(isManual && state.overRev && activeGearIdx < numGears - 1)) {
      longForce += stats.nitroForce;
    }

    if (input.brake > 0) {
      if (forwardSpeed > 0.35) {
        longForce -= stats.brakeForce * input.brake;
      } else if (input.throttle <= 0.05 && canReverseFromStop && forwardSpeed > -stats.reverseMaxSpeed) {
        longForce -= stats.accelForce * 0.62 * input.brake;
      }
    }

    if (input.handbrake && Math.abs(forwardSpeed) > 0.5) {
      const hbFactor = absSteer > 0.15 && input.throttle > 0.2 ? 0.14 : 0.42;
      longForce -= (forwardSpeed > 0 ? 1 : -1) * stats.brakeForce * hbFactor;
    }

    longForce -= stats.dragCoeff * forwardSpeed * Math.abs(forwardSpeed);
    if (Math.abs(forwardSpeed) > 0.05) {
      longForce -= (forwardSpeed > 0 ? 1 : -1) * stats.rollingResistance;
    }
    if (isManual && state.gear >= 1 && activeGearIdx < numGears - 1 && forwardSpeed > manualGearTop) {
      longForce -= (forwardSpeed - manualGearTop) * stats.mass * 2.4;
    } else if (!nitroActive && forwardSpeed > stats.maxSpeed) {
      longForce -= (forwardSpeed - stats.maxSpeed) * stats.mass * 1.8;
    } else if (nitroActive && forwardSpeed > effectiveMaxSpeed) {
      longForce -= (forwardSpeed - effectiveMaxSpeed) * stats.mass * 1.8;
    }

    const beforeLongFwd = forwardSpeed;
    forwardSpeed += (longForce / stats.mass) * dt;

    if (input.brake > 0 && beforeLongFwd > 0.35 && forwardSpeed < 0) forwardSpeed = 0;
    else if (input.throttle > 0 && beforeLongFwd < -0.35 && forwardSpeed > 0) forwardSpeed = 0;

    if (isManual && state.gear >= 1 && activeGearIdx < numGears - 1) {
      if (beforeLongFwd <= manualGearTop && forwardSpeed > manualGearTop) forwardSpeed = manualGearTop;
    } else if (nitroActive) {
      if (beforeLongFwd <= effectiveMaxSpeed && forwardSpeed > effectiveMaxSpeed) forwardSpeed = effectiveMaxSpeed;
    } else if (beforeLongFwd <= stats.maxSpeed && forwardSpeed > stats.maxSpeed) {
      forwardSpeed = stats.maxSpeed;
    }
    if (forwardSpeed < -stats.reverseMaxSpeed) forwardSpeed = -stats.reverseMaxSpeed;

    if (input.throttle === 0 && input.brake === 0 && !nitroActive) {
      forwardSpeed *= CONFIG.PHYSICS.BASE_FRICTION;
      if (Math.abs(forwardSpeed) < 0.08 && Math.abs(lateralSpeed) < 0.08) {
        forwardSpeed = 0;
        lateralSpeed = 0;
      }
    }

    // 6. Reconstruct world velocity & integrate position.
    vx = forwardSpeed * fx + lateralSpeed * rx;
    vz = forwardSpeed * fz + lateralSpeed * rz;
    state.velocity.x = vx;
    state.velocity.y = 0;
    state.velocity.z = vz;
    state.position.x += vx * dt;
    state.position.y = 0;
    state.position.z += vz * dt;

    // 7. 2D collisions against static colliders.
    const activeCount = colliders ? (colliderCount !== undefined ? colliderCount : colliders.length) : 0;
    resolveCarCollisions(state, stats.collisionRadius, stats.mass, colliders, activeCount, lastCollision);

    vx = state.velocity.x;
    vz = state.velocity.z;
    forwardSpeed = vx * fx + vz * fz;
    lateralSpeed = vx * rx + vz * rz;

    state.forwardSpeed = forwardSpeed;
    state.lateralSpeed = lateralSpeed;
    state.speed = Math.hypot(vx, vz);
    state.driftAngle = state.speed > 1.5 && Math.abs(forwardSpeed) > 0.8
      ? Math.atan2(lateralSpeed, Math.abs(forwardSpeed))
      : 0;

    updateGearAndRpm(dt, forwardSpeed);
  }

  /**
   * Returns preallocated result of the most recent step()'s collision.
   * @returns {{ hit: boolean, impulse: number, nx: number, nz: number, colliderType: string }}
   */
  function getLastCollision() {
    return lastCollision;
  }

  /**
   * Returns preallocated CarState snapshot (do not mutate externally).
   * @returns {typeof state}
   */
  function getState() {
    return state;
  }

  return {
    setInput,
    step,
    getLastCollision,
    getState,
    applyStats,
    reset,
    setTransmissionMode,
    getTransmissionMode,
    shiftUp,
    shiftDown,
    setFrozen,
    isFrozen,
    applySpeedBoost,
  };
}
