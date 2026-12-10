/**
 * Autonomous AI rival driver controller for Midnight Districts.
 * Pilots a rival CarSystem strictly via its public `car.setInput(...)` interface
 * (plus `shiftUp()` in manual drag mode and `reset()` if stuck > 2.8 s).
 * Guarantees 0 heap allocations inside `update(dt, cars)`.
 * Units: meters (m), seconds (s), m/s, radians (rad).
 */

import { buildRacingLine } from './racingLine.js';

const CORNER_CAPTURE_RADIUS = 10.5;
const STRAIGHT_CAPTURE_RADIUS = 14.0;
const MAX_SAFE_LANE_OFFSET = 4.0;
const DRAG_MAX_LANE_OFFSET = 3.6;
const STUCK_SPEED_THRESHOLD = 1.5;
const STUCK_REVERSE_TIME = 1.45;
const STUCK_RESET_TIME = 2.8;

/**
 * Clamps a numeric value to [min, max].
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Creates an AI rival pilot bound to a CarSystem instance.
 * @param {{
 *   car: object,
 *   checkpoints: Array<{ x: number, z: number, heading?: number, radius?: number, isFinish?: boolean }>,
 *   raceType?: 'circuit' | 'sprint' | 'drift' | 'drag',
 *   difficulty?: number,
 *   laneOffset?: number
 * }} options - Rival AI configuration.
 * @returns {{
 *   update: (dt: number, cars?: Array<object>) => void,
 *   reset: () => void,
 *   dispose: () => void
 * }} RivalAI controller API.
 */
export function createRivalAI({
  car,
  checkpoints = [],
  raceType = 'circuit',
  difficulty = 0.5,
  laneOffset = 0,
} = {}) {
  const diff = clamp(typeof difficulty === 'number' ? difficulty : 0.5, 0, 1);
  const isLoop = raceType === 'circuit' || raceType === 'drift';
  const isDrag = raceType === 'drag';
  const isDrift = raceType === 'drift';

  const baseLaneOffset = clamp(
    typeof laneOffset === 'number' ? laneOffset : 0,
    isDrag ? -DRAG_MAX_LANE_OFFSET : -MAX_SAFE_LANE_OFFSET,
    isDrag ? DRAG_MAX_LANE_OFFSET : MAX_SAFE_LANE_OFFSET
  );

  const initialCarState = car && typeof car.getState === 'function' ? car.getState() : null;
  const startPos =
    initialCarState && initialCarState.position
      ? {
          x: initialCarState.position.x,
          z: initialCarState.position.z,
          heading: initialCarState.heading || 0,
        }
      : null;

  const waypoints = buildRacingLine(checkpoints, {
    isLoop,
    startPosition: startPos,
  });

  // Pre-allocated command and scratch objects for zero-allocation update()
  const inputCmd = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    nitro: false,
  };

  const respawnPos = {
    x: 0,
    y: 0,
    z: 0,
  };

  let wpIndex = 0;
  let currentOffset = baseLaneOffset;
  let stuckTimer = 0;
  let driftPulseTimer = 0;
  let shiftCooldown = 0;
  let disposed = false;

  // Tuned skill parameters derived from difficulty [0..1]
  const baseCruiseSpeed = 48 + diff * 15; // 48..63 m/s
  const corner90Speed = 18.5 + diff * 5.0; // 18.5..23.5 m/s
  const brakingDecel = 11.5 + diff * 3.0; // m/s^2 lookahead deceleration
  const steerGain = 1.9 + diff * 0.55;
  const dragLaunchTargetRpm = 5250 + diff * 750; // 5250..6000 RPM (inside sweet spot)
  const dragShiftTargetRpm = 6650 + diff * 500; // 6650..7150 RPM

  /**
   * Resets internal waypoint index, lateral offset, and stuck timers.
   */
  function reset() {
    wpIndex = 0;
    currentOffset = baseLaneOffset;
    stuckTimer = 0;
    driftPulseTimer = 0;
    shiftCooldown = 0;
    inputCmd.throttle = 0;
    inputCmd.brake = 0;
    inputCmd.steer = 0;
    inputCmd.handbrake = false;
    inputCmd.nitro = false;
  }

  /**
   * Advances AI perception and driving controls by fixed timestep `dt` (0 allocations).
   * @param {number} dt - Fixed timestep in seconds (s).
   * @param {Array<object>} [cars] - Optional list of active CarSystem instances for evasion & rubber-banding.
   */
  function update(dt, cars) {
    if (disposed || !car || typeof car.setInput !== 'function' || dt <= 0) {
      return;
    }

    const st = typeof car.getState === 'function' ? car.getState() : null;
    if (!st || !st.position) {
      return;
    }

    // Countdown / starting grid rev behavior while vehicle is frozen
    if (typeof car.isFrozen === 'function' && car.isFrozen()) {
      stuckTimer = 0;
      inputCmd.brake = 0;
      inputCmd.steer = 0;
      inputCmd.handbrake = false;
      inputCmd.nitro = false;
      if (isDrag) {
        const rpmErr = dragLaunchTargetRpm - (st.rpm || 1000);
        inputCmd.throttle = clamp(0.48 + rpmErr * 0.00045, 0.1, 0.95);
      } else {
        inputCmd.throttle = 0.4 + diff * 0.35;
      }
      car.setInput(inputCmd);
      return;
    }

    const wpCount = waypoints.length;
    if (wpCount === 0) {
      inputCmd.throttle = 0;
      inputCmd.brake = 1;
      inputCmd.steer = 0;
      inputCmd.handbrake = false;
      inputCmd.nitro = false;
      car.setInput(inputCmd);
      return;
    }

    const px = st.position.x;
    const pz = st.position.z;
    const heading = st.heading || 0;
    const speed = st.speed || 0;

    // Advance active waypoint when inside capture radius or past straight plane
    for (let guard = 0; guard < 2; guard++) {
      const wpCheck = waypoints[wpIndex];
      const dxW = wpCheck.x - px;
      const dzW = wpCheck.z - pz;
      const distW = Math.hypot(dxW, dzW);
      const isCornerWp = wpCheck.turnAngle > 0.35;
      const captureR = isCornerWp ? CORNER_CAPTURE_RADIUS : STRAIGHT_CAPTURE_RADIUS;

      // Check if passed straight waypoint plane within street corridor
      const alongIn = (px - wpCheck.x) * wpCheck.inX + (pz - wpCheck.z) * wpCheck.inZ;
      const latIn = Math.abs((px - wpCheck.x) * wpCheck.rightX + (pz - wpCheck.z) * wpCheck.rightZ);
      const passedStraight = !isCornerWp && alongIn >= 0 && latIn <= 14;

      if (distW <= captureR || passedStraight) {
        if (wpIndex < wpCount - 1) {
          wpIndex++;
        } else if (isLoop) {
          wpIndex = 0;
        } else {
          break;
        }
      } else {
        break;
      }
    }

    const wp = waypoints[wpIndex];
    const isFinalNonLoopWp = !isLoop && wpIndex === wpCount - 1;

    // Car unit axes
    const carFx = -Math.sin(heading);
    const carFz = -Math.cos(heading);
    const carRx = Math.cos(heading);
    const carRz = -Math.sin(heading);

    // Nearby vehicle evasion + subtle player rubber-banding (0 allocations)
    let evadeOffset = 0;
    let blockedAhead = false;
    let rubberBandMult = 1.0;

    if (Array.isArray(cars)) {
      const nCars = cars.length;
      for (let i = 0; i < nCars; i++) {
        const other = cars[i];
        if (!other || other === car || typeof other.getState !== 'function') continue;
        const ost = other.getState();
        if (!ost || !ost.position) continue;

        const relX = ost.position.x - px;
        const relZ = ost.position.z - pz;
        const fwdProj = relX * carFx + relZ * carFz;
        const latProj = relX * carRx + relZ * carRz;

        if (other.isPlayer) {
          // Positive fwdProj => player is ahead of rival -> gentle boost up to +10%
          // Negative fwdProj => player is behind rival -> gentle ease down to -9%
          const gapNorm = clamp(fwdProj / 140, -1, 1);
          rubberBandMult = 1.0 + gapNorm * (gapNorm >= 0 ? 0.1 : 0.09);
        }

        if (!isDrag && fwdProj > -1.8 && fwdProj < 16.5) {
          const absLat = Math.abs(latProj);
          if (absLat < 3.4) {
            const pushDir = latProj >= 0 ? -1 : 1;
            const urgency = (16.5 - fwdProj) / 16.5;
            evadeOffset += pushDir * (2.6 - absLat * 0.5) * urgency;
            if (fwdProj > 0.5 && fwdProj < 5.8 && absLat < 2.0 && speed > (ost.speed || 0) + 2) {
              blockedAhead = true;
            }
          }
        }
      }
    }

    // Compute safe lateral street offset
    let targetOffset = baseLaneOffset;
    if (!isDrag) {
      targetOffset = clamp(baseLaneOffset + evadeOffset, -MAX_SAFE_LANE_OFFSET, MAX_SAFE_LANE_OFFSET);
    }

    const rawDx = wp.x - px;
    const rawDz = wp.z - pz;
    const distToWp = Math.hypot(rawDx, rawDz);

    // Center car before 90-degree intersections so inner/outer building corners are never clipped
    if (!isDrag && wp.turnAngle > 0.35 && distToWp < 38) {
      const centerBlend = clamp((distToWp - 10) / 28, 0, 1);
      targetOffset *= centerBlend;
    }

    const offsetLerp = clamp(dt * 4.5, 0, 1);
    currentOffset += (targetOffset - currentOffset) * offsetLerp;

    // Aim point (project 35 m past final gate on Sprint/Drag so rival crosses finish at full speed)
    let aimX = wp.x + wp.rightX * currentOffset;
    let aimZ = wp.z + wp.rightZ * currentOffset;
    if (isFinalNonLoopWp && distToWp < 24) {
      aimX += wp.outX * 35;
      aimZ += wp.outZ * 35;
    } else if (!isDrag && distToWp > 26) {
      // Pure-pursuit style carrot point 22 m ahead along the street centerline + offset
      const alongBack = rawDx * wp.inX + rawDz * wp.inZ;
      if (alongBack > 24) {
        const pullBack = alongBack - 22;
        aimX -= wp.inX * pullBack;
        aimZ -= wp.inZ * pullBack;
      }
    }

    const toAimX = aimX - px;
    const toAimZ = aimZ - pz;
    const localFwd = toAimX * carFx + toAimZ * carFz;
    const localRight = toAimX * carRx + toAimZ * carRz;
    const angleError = Math.atan2(localRight, localFwd);

    // Corner speed lookahead kinematics: v_allow = sqrt(v_corner^2 + 2 * a * d)
    const distToCorner = distToWp + wp.distToCorner;
    const cornerAngle = wp.turnAngle > 0.35 ? wp.turnAngle : wp.nextCornerAngle;
    let desiredSpeed = baseCruiseSpeed * rubberBandMult;

    if (!isDrag && cornerAngle > 0.35 && distToCorner < 160) {
      const severity = clamp(cornerAngle / (Math.PI * 0.5), 0.35, 1.25);
      const vCorner = (corner90Speed / severity) * clamp(rubberBandMult, 0.94, 1.06);
      const brakeDist = Math.max(0, distToCorner - 9);
      const allowedSpeed = Math.sqrt(vCorner * vCorner + 2 * brakingDecel * brakeDist);
      if (allowedSpeed < desiredSpeed) {
        desiredSpeed = allowedSpeed;
      }
    }

    // Steering command (+1 right, -1 left)
    let steerCmd = clamp(angleError * steerGain - (st.angularVelocity || 0) * 0.08, -1, 1);
    if (isDrag) {
      steerCmd = clamp(steerCmd, -0.35, 0.35);
    }

    // Throttle & brake modulation
    let throttleCmd = 1.0;
    let brakeCmd = 0.0;

    if (speed > desiredSpeed + 2.2) {
      throttleCmd = 0;
      brakeCmd = clamp((speed - desiredSpeed) * 0.14, 0.15, 0.95);
    } else if (speed > desiredSpeed) {
      throttleCmd = 0.22;
      brakeCmd = 0;
    } else {
      const steerPenalty = isDrag ? 0 : Math.abs(steerCmd) * 0.22;
      throttleCmd = clamp((1.0 - steerPenalty) * clamp(rubberBandMult, 0.88, 1.0), 0.35, 1.0);
    }

    if (blockedAhead) {
      throttleCmd *= 0.45;
      brakeCmd = Math.max(brakeCmd, 0.25);
    }

    // Drift mode handbrake initiation entering corners
    let handbrakeCmd = false;
    if (isDrift) {
      if (driftPulseTimer > 0) {
        driftPulseTimer -= dt;
        handbrakeCmd = true;
      } else if (
        wp.turnAngle > 0.55 &&
        distToWp < 22 &&
        distToWp > 8 &&
        speed > 14 &&
        Math.abs(angleError) > 0.18 &&
        !st.drifting
      ) {
        driftPulseTimer = 0.16;
        handbrakeCmd = true;
      }
    }

    // Nitro activation on clean straights
    const nitroCmd =
      !blockedAhead &&
      brakeCmd === 0 &&
      (isDrag
        ? (st.gear || 1) >= 2 && speed > 18 && (st.nitro || 0) > 0.2
        : distToCorner > 95 &&
          Math.abs(angleError) < 0.09 &&
          speed > 22 &&
          (st.nitro || 0) > 0.38 &&
          rubberBandMult >= 0.98);

    // Manual gear shifting for AI rivals in Drag mode
    if (isDrag) {
      if (shiftCooldown > 0) {
        shiftCooldown -= dt;
      } else if (
        typeof car.getTransmissionMode === 'function' &&
        car.getTransmissionMode() === 'manual' &&
        typeof car.shiftUp === 'function' &&
        (st.gear || 1) < 6 &&
        ((st.rpm || 0) >= dragShiftTargetRpm || st.overRev)
      ) {
        car.shiftUp();
        shiftCooldown = 0.18;
      }
    }

    // Stuck detection & clean street recovery (> 2.8 s at < 1.5 m/s)
    if (speed < STUCK_SPEED_THRESHOLD) {
      stuckTimer += dt;
      if (stuckTimer > STUCK_RESET_TIME) {
        stuckTimer = 0;
        if (typeof car.reset === 'function') {
          // Place cleanly back on the incoming street centerline facing active waypoint
          const backStep = Math.min(12, wp.segLen * 0.35);
          respawnPos.x = wp.x - wp.inX * backStep + wp.rightX * clamp(baseLaneOffset * 0.5, -2.5, 2.5);
          respawnPos.y = 0;
          respawnPos.z = wp.z - wp.inZ * backStep + wp.rightZ * clamp(baseLaneOffset * 0.5, -2.5, 2.5);
          const resetHeading = Math.atan2(-wp.inX, -wp.inZ);
          car.reset(respawnPos, resetHeading);
        }
      } else if (stuckTimer > STUCK_REVERSE_TIME) {
        // Temporary reverse manoeuvre before hard respawn
        throttleCmd = 0;
        brakeCmd = 1;
        steerCmd = angleError >= 0 ? -0.8 : 0.8;
        handbrakeCmd = false;
      }
    } else {
      stuckTimer = 0;
    }

    inputCmd.throttle = throttleCmd;
    inputCmd.brake = brakeCmd;
    inputCmd.steer = steerCmd;
    inputCmd.handbrake = handbrakeCmd;
    inputCmd.nitro = nitroCmd;
    car.setInput(inputCmd);
  }

  /**
   * Releases controller state and zeroes out vehicle inputs.
   */
  function dispose() {
    if (disposed) return;
    disposed = true;
    if (car && typeof car.setInput === 'function') {
      inputCmd.throttle = 0;
      inputCmd.brake = 0;
      inputCmd.steer = 0;
      inputCmd.handbrake = false;
      inputCmd.nitro = false;
      car.setInput(inputCmd);
    }
  }

  return {
    update,
    reset,
    dispose,
  };
}
