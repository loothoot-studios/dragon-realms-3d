/**
 * Arcade chase camera system ('chaseCamera').
 * Features speed-dependent follow distance/height, smooth drift-lag yaw tracking,
 * dynamic speed/nitro FOV, damped collision shake, and 2D building occlusion avoidance.
 * Zero allocations in update() and render().
 * Units: meters (m), seconds (s), m/s, radians (rad), degrees (deg).
 */

import { EVENTS } from '../core/events.js';

const CAMERA_MARGIN = 0.65;
const MIN_WALL_T = 0.24;

/**
 * Clamps v to [min, max].
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Wraps an angle in radians into (-PI, PI].
 * @param {number} a
 * @returns {number}
 */
function wrapAngle(a) {
  let out = a;
  while (out > Math.PI) out -= Math.PI * 2;
  while (out < -Math.PI) out += Math.PI * 2;
  return out;
}

/**
 * Computes normalized ray hit parameter t in [0, 1] against a 2D AABB, or 1 if no hit.
 * @param {number} ox
 * @param {number} oz
 * @param {number} dx
 * @param {number} dz
 * @param {number} minX
 * @param {number} maxX
 * @param {number} minZ
 * @param {number} maxZ
 * @returns {number}
 */
function intersectRayAabb2D(ox, oz, dx, dz, minX, maxX, minZ, maxZ) {
  let tMin = 0;
  let tMax = 1;

  if (Math.abs(dx) < 1e-6) {
    if (ox < minX || ox > maxX) return 1;
  } else {
    const inv = 1 / dx;
    let t1 = (minX - ox) * inv;
    let t2 = (maxX - ox) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return 1;
  }

  if (Math.abs(dz) < 1e-6) {
    if (oz < minZ || oz > maxZ) return 1;
  } else {
    const inv = 1 / dz;
    let t1 = (minZ - oz) * inv;
    let t2 = (maxZ - oz) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    if (t1 > tMin) tMin = t1;
    if (t2 < tMax) tMax = t2;
    if (tMin > tMax) return 1;
  }

  return tMin >= 0 && tMin <= 1 ? tMin : 1;
}

/**
 * Computes normalized ray hit parameter t in [0, 1] against a 2D circle, or 1 if no hit.
 * @param {number} ox
 * @param {number} oz
 * @param {number} dx
 * @param {number} dz
 * @param {number} cx
 * @param {number} cz
 * @param {number} radius
 * @returns {number}
 */
function intersectRayCircle2D(ox, oz, dx, dz, cx, cz, radius) {
  const fx = ox - cx;
  const fz = oz - cz;
  const a = dx * dx + dz * dz;
  if (a < 1e-8) return 1;
  const b = 2 * (fx * dx + fz * dz);
  const c = fx * fx + fz * fz - radius * radius;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return 1;
  const sqrtD = Math.sqrt(disc);
  const t = (-b - sqrtD) / (2 * a);
  if (t >= 0 && t <= 1) return t;
  return 1;
}

/**
 * Creates the chase camera GameSystem ('chaseCamera').
 * @param {object} [options]
 * @param {number} [options.followDistance=6.1] - Base follow distance behind car (m).
 * @param {number} [options.followHeight=2.25] - Base camera height above road (m).
 * @param {number} [options.lookAhead=4.2] - Forward look-ahead distance past car (m).
 * @returns {{
 *   init: (ctx: object) => void,
 *   update: (dt: number) => void,
 *   render: (alpha: number) => void,
 *   dispose: () => void,
 *   reset: () => void,
 *   triggerShake: (intensity: number) => void
 * }} ChaseCameraSystem API.
 */
export function createChaseCamera(options = {}) {
  const baseFollowDist = options.followDistance || 6.1;
  const baseFollowHeight = options.followHeight || 2.25;
  const baseLookAhead = options.lookAhead || 4.2;

  let ctx = null;
  let unsubCollision = null;
  let unsubRespawn = null;
  let unsubRaceStart = null;
  let unsubDragShift = null;

  let baseFov = 62;
  let maxFov = 78;
  let baseMaxSpeed = 62;

  let camYaw = 0;
  let wallPullT = 1;
  let shakeStrength = 0;
  let shakeTime = 0;
  let dragFovPunch = 0;
  let prevCarNitro = 1;
  let lastAppliedFov = -1;

  const prevCamPos = { x: 0, y: baseFollowHeight, z: baseFollowDist };
  const currCamPos = { x: 0, y: baseFollowHeight, z: baseFollowDist };
  const prevLookPos = { x: 0, y: 1.05, z: -baseLookAhead };
  const currLookPos = { x: 0, y: 1.05, z: -baseLookAhead };

  let prevFov = 62;
  let currFov = 62;
  let hadCarAtInit = false;

  const colliderScratch = [];

  /**
   * Computes smallest occlusion parameter t in [MIN_WALL_T, 1] along car->camera segment.
   * @param {number} carX
   * @param {number} carZ
   * @param {number} camX
   * @param {number} camZ
   * @returns {number}
   */
  function computeWallOcclusion(carX, carZ, camX, camZ) {
    const world = ctx && typeof ctx.getSystem === 'function' ? ctx.getSystem('world') : null;
    if (!world || typeof world.queryColliders !== 'function') return 1;

    const dx = camX - carX;
    const dz = camZ - carZ;
    const segLen = Math.hypot(dx, dz);
    if (segLen < 0.1) return 1;

    const midX = carX + dx * 0.5;
    const midZ = carZ + dz * 0.5;
    const count = world.queryColliders(midX, midZ, segLen * 0.5 + 1.5, colliderScratch);
    if (count <= 0) return 1;

    let bestT = 1;
    for (let i = 0; i < count; i++) {
      const col = colliderScratch[i];
      if (!col) continue;

      let t = 1;
      if (col.type === 'circle') {
        const cr = col.radius || 0;
        if (cr < 0.35) continue;
        t = intersectRayCircle2D(carX, carZ, dx, dz, col.x || 0, col.z || 0, cr + CAMERA_MARGIN);
      } else {
        const minX = (col.minX !== undefined ? col.minX : (col.x || 0) - (col.halfW || 0)) - CAMERA_MARGIN;
        const maxX = (col.maxX !== undefined ? col.maxX : (col.x || 0) + (col.halfW || 0)) + CAMERA_MARGIN;
        const minZ = (col.minZ !== undefined ? col.minZ : (col.z || 0) - (col.halfD || 0)) - CAMERA_MARGIN;
        const maxZ = (col.maxZ !== undefined ? col.maxZ : (col.z || 0) + (col.halfD || 0)) + CAMERA_MARGIN;
        t = intersectRayAabb2D(carX, carZ, dx, dz, minX, maxX, minZ, maxZ);
      }

      if (t < bestT) bestT = t;
    }

    return bestT < MIN_WALL_T ? MIN_WALL_T : bestT;
  }

  /**
   * Immediately snaps camera behind the player vehicle without smoothing lag.
   */
  function reset() {
    const playerCar = ctx && typeof ctx.getSystem === 'function' ? ctx.getSystem('playerCar') : null;
    const car = playerCar && typeof playerCar.getState === 'function' ? playerCar.getState() : null;

    const carX = car ? car.position.x : 0;
    const carY = car ? car.position.y : 0;
    const carZ = car ? car.position.z : 0;
    const heading = car ? car.heading : 0;

    camYaw = heading;
    wallPullT = 1;
    shakeStrength = 0;
    prevCarNitro = car ? car.nitro : 1;

    const fx = -Math.sin(camYaw);
    const fz = -Math.cos(camYaw);
    const rawCamX = carX - fx * baseFollowDist;
    const rawCamZ = carZ - fz * baseFollowDist;
    const occT = computeWallOcclusion(carX, carZ, rawCamX, rawCamZ);
    wallPullT = occT;

    const camX = carX + (rawCamX - carX) * occT;
    const camY = carY + baseFollowHeight + (1 - occT) * 1.1;
    const camZ = carZ + (rawCamZ - carZ) * occT;

    prevCamPos.x = camX;
    prevCamPos.y = camY;
    prevCamPos.z = camZ;
    currCamPos.x = camX;
    currCamPos.y = camY;
    currCamPos.z = camZ;

    const lookX = carX + fx * baseLookAhead;
    const lookY = carY + 1.05;
    const lookZ = carZ + fz * baseLookAhead;

    prevLookPos.x = lookX;
    prevLookPos.y = lookY;
    prevLookPos.z = lookZ;
    currLookPos.x = lookX;
    currLookPos.y = lookY;
    currLookPos.z = lookZ;

    prevFov = baseFov;
    currFov = baseFov;

    if (ctx && ctx.camera) {
      ctx.camera.position.set(camX, camY, camZ);
      ctx.camera.lookAt(lookX, lookY, lookZ);
      if (ctx.camera.fov !== baseFov) {
        ctx.camera.fov = baseFov;
        if (typeof ctx.camera.updateProjectionMatrix === 'function') {
          ctx.camera.updateProjectionMatrix();
        }
      }
      lastAppliedFov = baseFov;
    }
  }

  /**
   * Triggers a damped impact camera shake.
   * @param {number} intensity - Shake amplitude (0..1.5).
   */
  function triggerShake(intensity) {
    if (typeof intensity !== 'number' || !Number.isFinite(intensity) || intensity <= 0) return;
    const clamped = intensity > 1.5 ? 1.5 : intensity;
    if (clamped > shakeStrength) {
      shakeStrength = clamped;
    }
  }

  /**
   * Initializes chase camera, reads config bounds, subscribes to car/race events, and snaps to car.
   * @param {object} nextCtx - Shared GameContext from engine.
   */
  function init(nextCtx) {
    ctx = nextCtx || null;

    if (ctx && ctx.config) {
      if (ctx.config.CAMERA) {
        baseFov = ctx.config.CAMERA.BASE_FOV || 62;
        maxFov = ctx.config.CAMERA.MAX_FOV || 78;
      }
      if (ctx.config.PHYSICS) {
        baseMaxSpeed = ctx.config.PHYSICS.BASE_MAX_SPEED || 62;
      }
    }

    const playerCarAtInit = typeof ctx?.getSystem === 'function' ? ctx.getSystem('playerCar') : null;
    hadCarAtInit = Boolean(playerCarAtInit);
    reset();

    if (ctx && ctx.bus && typeof ctx.bus.on === 'function') {
      unsubCollision = ctx.bus.on(EVENTS.CAR_COLLISION, (payload) => {
        if (!payload || payload.isPlayer === false) return;
        const scaled = clamp((payload.impulse || 0) / 22000, 0.08, 1.0);
        triggerShake(scaled);
      });
      unsubRespawn = ctx.bus.on(EVENTS.CAR_RESPAWN, (payload) => {
        if (!payload || payload.isPlayer !== false) {
          reset();
        }
      });
      unsubRaceStart = ctx.bus.on(EVENTS.RACE_START, () => {
        reset();
      });
      unsubDragShift = ctx.bus.on(EVENTS.DRAG_SHIFT, (payload) => {
        if (!payload || payload.rating !== 'perfect') return;
        const playerCar = typeof ctx?.getSystem === 'function' ? ctx.getSystem('playerCar') : null;
        if (payload.carId && playerCar && playerCar.id && payload.carId !== playerCar.id) return;
        triggerShake(0.14);
        dragFovPunch = 3.2;
      });
    }
  }

  /**
   * Advances camera spring tracking, FOV smoothing, collision occlusion, and shake decay (0 allocations).
   * @param {number} dt - Fixed step duration in seconds (s).
   */
  function update(dt) {
    if (!ctx || !(dt > 0)) return;

    const playerCar = typeof ctx.getSystem === 'function' ? ctx.getSystem('playerCar') : null;
    const car = playerCar && typeof playerCar.getState === 'function' ? playerCar.getState() : null;
    if (!car) return;

    if (!hadCarAtInit) {
      hadCarAtInit = true;
      reset();
    }

    prevCamPos.x = currCamPos.x;
    prevCamPos.y = currCamPos.y;
    prevCamPos.z = currCamPos.z;
    prevLookPos.x = currLookPos.x;
    prevLookPos.y = currLookPos.y;
    prevLookPos.z = currLookPos.z;
    prevFov = currFov;

    const speedNorm = clamp(car.speed / baseMaxSpeed, 0, 1);
    const nitroFiring = (prevCarNitro - car.nitro) > 1e-4 || car.speed > baseMaxSpeed + 0.5;
    prevCarNitro = car.nitro;

    // 1. Smooth yaw follow with cinematic lag during drifts (reversing stays behind rear bumper).
    const driftOffset = car.forwardSpeed > 2.0 ? car.driftAngle * 0.42 : 0;
    const targetYaw = car.heading - driftOffset;
    const yawDiff = wrapAngle(targetYaw - camYaw);
    const yawStiff = car.drifting ? 4.2 : 6.8;
    camYaw += yawDiff * (1 - Math.exp(-yawStiff * dt));

    // 2. Desired follow offset & look-ahead target.
    const desiredDist = baseFollowDist + speedNorm * 0.95 + (nitroFiring ? 0.45 : 0);
    const desiredHeight = baseFollowHeight - speedNorm * 0.22;
    const lookDist = baseLookAhead + speedNorm * 2.4;

    const cFx = -Math.sin(camYaw);
    const cFz = -Math.cos(camYaw);
    const carFx = -Math.sin(car.heading);
    const carFz = -Math.cos(car.heading);

    const carX = car.position.x;
    const carY = car.position.y;
    const carZ = car.position.z;

    const rawCamX = carX - cFx * desiredDist;
    const rawCamZ = carZ - cFz * desiredDist;

    // 3. Building occlusion avoidance with asymmetric fast-in / smooth-out response.
    const targetWallT = computeWallOcclusion(carX, carZ, rawCamX, rawCamZ);
    const wallStiff = targetWallT < wallPullT ? 22.0 : 6.5;
    wallPullT += (targetWallT - wallPullT) * (1 - Math.exp(-wallStiff * dt));

    const targetCamX = carX + (rawCamX - carX) * wallPullT;
    const targetCamY = Math.max(0.95, carY + desiredHeight + (1 - wallPullT) * 1.15);
    const targetCamZ = carZ + (rawCamZ - carZ) * wallPullT;

    const posBlend = 1 - Math.exp(-13.5 * dt);
    currCamPos.x += (targetCamX - currCamPos.x) * posBlend;
    currCamPos.y += (targetCamY - currCamPos.y) * posBlend;
    currCamPos.z += (targetCamZ - currCamPos.z) * posBlend;

    const targetLookX = carX + carFx * lookDist;
    const targetLookY = carY + 1.05;
    const targetLookZ = carZ + carFz * lookDist;

    const lookBlend = 1 - Math.exp(-15.0 * dt);
    currLookPos.x += (targetLookX - currLookPos.x) * lookBlend;
    currLookPos.y += (targetLookY - currLookPos.y) * lookBlend;
    currLookPos.z += (targetLookZ - currLookPos.z) * lookBlend;

    // 4. Dynamic FOV between BASE_FOV and MAX_FOV (including decaying Drag perfect-shift punch).
    if (dragFovPunch > 0.01) {
      dragFovPunch *= Math.exp(-5.5 * dt);
    } else {
      dragFovPunch = 0;
    }
    const fovNorm = speedNorm * 0.78 + (nitroFiring ? 0.22 : 0);
    const targetFov = clamp(baseFov + (maxFov - baseFov) * fovNorm + dragFovPunch, baseFov, maxFov);
    currFov += (targetFov - currFov) * (1 - Math.exp(-5.5 * dt));

    // 5. Damped impact shake.
    if (shakeStrength > 0.001) {
      shakeTime += dt;
      shakeStrength *= Math.exp(-9.0 * dt);
    } else {
      shakeStrength = 0;
    }
  }

  /**
   * Applies interpolated camera pose, shake, and FOV to ctx.camera (0 allocations).
   * @param {number} alpha - Frame interpolation factor in [0, 1).
   */
  function render(alpha) {
    if (!ctx || !ctx.camera) return;
    const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;

    let cx = prevCamPos.x + (currCamPos.x - prevCamPos.x) * a;
    let cy = prevCamPos.y + (currCamPos.y - prevCamPos.y) * a;
    let cz = prevCamPos.z + (currCamPos.z - prevCamPos.z) * a;

    const lx = prevLookPos.x + (currLookPos.x - prevLookPos.x) * a;
    const ly = prevLookPos.y + (currLookPos.y - prevLookPos.y) * a;
    const lz = prevLookPos.z + (currLookPos.z - prevLookPos.z) * a;

    if (shakeStrength > 0.001) {
      const amp = shakeStrength * 0.35;
      cx += Math.sin(shakeTime * 47.0) * amp;
      cy += Math.cos(shakeTime * 59.0) * amp * 0.75;
      cz += Math.sin(shakeTime * 41.0 + 1.1) * amp * 0.6;
    }

    ctx.camera.position.set(cx, cy, cz);
    ctx.camera.lookAt(lx, ly, lz);

    const interpFov = prevFov + (currFov - prevFov) * a;
    if (Math.abs(interpFov - lastAppliedFov) > 0.01) {
      ctx.camera.fov = interpFov;
      if (typeof ctx.camera.updateProjectionMatrix === 'function') {
        ctx.camera.updateProjectionMatrix();
      }
      lastAppliedFov = interpFov;
    }
  }

  /**
   * Unsubscribes all EventBus listeners and releases scratch references.
   */
  function dispose() {
    if (unsubCollision) { unsubCollision(); unsubCollision = null; }
    if (unsubRespawn) { unsubRespawn(); unsubRespawn = null; }
    if (unsubRaceStart) { unsubRaceStart(); unsubRaceStart = null; }
    if (unsubDragShift) { unsubDragShift(); unsubDragShift = null; }
    colliderScratch.length = 0;
    ctx = null;
  }

  return { init, update, render, dispose, reset, triggerShake };
}
