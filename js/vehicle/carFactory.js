/**
 * Vehicle factory ('createCar') for both the player vehicle and AI rival cars.
 * Integrates arcade physics, procedural 3D car model, world static collisions,
 * and zero-allocation 2D circle-vs-circle car-to-car collisions across active vehicles.
 * Units: meters (m), seconds (s), m/s, radians (rad).
 */

import { EVENTS } from '../core/events.js';
import { GAME_STATES } from '../core/gameState.js';
import { BASE_CAR_STATS, DEFAULT_VISUAL, computeStats } from './carStats.js';
import { createCarPhysics } from './carPhysics.js';
import { resolveCarToCarCollision } from './carCollision.js';
import { createCarModel } from './carModel.js';

const COLLISION_IMPULSE_THRESHOLD = 450;
const CAR_HIT_EVENT_COOLDOWN = 0.18;

/** Module-internal registry of initialized active vehicles (no window globals). */
const activeCars = [];

/** Preallocated scratch result for pairwise car-to-car collision resolution. */
const carHitScratch = {
  hit: false,
  impulse: 0,
  nx: 0,
  nz: 0,
};

let autoCarSeq = 0;

/**
 * Instantiates a complete vehicle system (physics + 3D model + world & car-to-car collisions).
 * @param {object} [options]
 * @param {string} [options.id] - Unique vehicle identifier (defaults to 'player' or 'car_<N>').
 * @param {boolean} [options.isPlayer=false] - Whether this vehicle is driven by player input.
 * @param {object} [options.stats] - Initial stats or tuning modifiers.
 * @param {object} [options.visual] - Initial visual appearance options.
 * @param {'auto' | 'manual'} [options.transmissionMode='auto'] - Initial gearbox mode.
 * @returns {{
 *   id: string,
 *   isPlayer: boolean,
 *   init: (ctx: object) => void,
 *   update: (dt: number) => void,
 *   render: (alpha: number) => void,
 *   dispose: () => void,
 *   getState: () => object,
 *   getLastCollision: () => object,
 *   setInput: (input: object | null) => void,
 *   applyVisual: (visual: object) => void,
 *   applyStats: (stats: object) => void,
 *   reset: (position?: { x?: number, y?: number, z?: number }, heading?: number) => void,
 *   setTransmissionMode: (mode: 'auto' | 'manual') => void,
 *   getTransmissionMode: () => 'auto' | 'manual',
 *   shiftUp: () => number,
 *   shiftDown: () => number,
 *   setFrozen: (frozen: boolean) => void,
 *   isFrozen: () => boolean,
 *   applySpeedBoost: (deltaMs: number) => void
 * }} CarSystem API.
 */
export function createCar(options = {}) {
  const opts = options || {};
  const isPlayer = opts.isPlayer !== undefined ? Boolean(opts.isPlayer) : false;
  const carId = opts.id || (isPlayer ? 'player' : 'car_' + (++autoCarSeq));
  const currentStats = computeStats(BASE_CAR_STATS, opts.stats || null);
  const currentVisual = Object.assign({}, DEFAULT_VISUAL, opts.visual || {});

  const physics = createCarPhysics(currentStats);
  if (opts.transmissionMode === 'manual' || opts.transmissionMode === 'auto') {
    physics.setTransmissionMode(opts.transmissionMode);
  }

  let ctx = null;
  let model = null;
  let unsubQuality = null;
  let unsubPartEquipped = null;
  let manualInputActive = false;
  let hasExplicitReset = false;
  let carHitCooldown = 0;

  const modelRoleOptions = { isPlayer };
  const colliderScratch = [];

  const activeInput = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    nitro: false,
  };

  const manualInput = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    nitro: false,
  };

  const visualUpdateArg = {
    steer: 0,
    forwardSpeed: 0,
    dt: 1 / 60,
    braking: false,
    nitroActive: false,
    drifting: false,
  };

  const collisionPayload = {
    carId,
    isPlayer,
    impulse: 0,
    nx: 0,
    nz: 0,
    colliderType: '',
  };

  const carCollisionPayload = {
    carId,
    isPlayer,
    impulse: 0,
    nx: 0,
    nz: 0,
    colliderType: 'car',
  };

  const respawnPayload = {
    carId,
    isPlayer,
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
  };

  /**
   * Records a car-to-car impact on lastCollision and emits CAR_COLLISION with brief cooldown.
   * @param {number} impulse - Normal collision impulse (N*s).
   * @param {number} nx - Outward unit normal X toward this car.
   * @param {number} nz - Outward unit normal Z toward this car.
   */
  function recordAndEmitCarCollision(impulse, nx, nz) {
    const lastCol = physics.getLastCollision();
    if (!lastCol.hit || impulse > lastCol.impulse) {
      lastCol.hit = true;
      lastCol.impulse = impulse;
      lastCol.nx = nx;
      lastCol.nz = nz;
      lastCol.colliderType = 'car';
    }
    if (impulse > COLLISION_IMPULSE_THRESHOLD && carHitCooldown <= 0 && ctx && ctx.bus) {
      carHitCooldown = CAR_HIT_EVENT_COOLDOWN;
      carCollisionPayload.carId = carId;
      carCollisionPayload.isPlayer = isPlayer;
      carCollisionPayload.impulse = impulse;
      carCollisionPayload.nx = nx;
      carCollisionPayload.nz = nz;
      carCollisionPayload.colliderType = 'car';
      ctx.bus.emit(EVENTS.CAR_COLLISION, carCollisionPayload);
    }
  }

  const registryEntry = {
    id: carId,
    isPlayer,
    getState: physics.getState,
    getRadius() {
      return currentStats.collisionRadius;
    },
    getMass() {
      return currentStats.mass;
    },
    isFrozen: physics.isFrozen,
    onCarHit: recordAndEmitCarCollision,
  };

  /**
   * Snaps 3D model root directly to current physics pose without interpolation.
   */
  function snapModelToState() {
    if (!model) return;
    const s = physics.getState();
    model.root.position.set(s.position.x, s.position.y, s.position.z);
    model.root.rotation.y = s.heading;
  }

  /**
   * Initializes 3D car model, registers in activeCars, and spawns player on road if not pre-positioned.
   * @param {object} nextCtx - Shared GameContext from engine.
   */
  function init(nextCtx) {
    ctx = nextCtx || null;

    if (activeCars.indexOf(registryEntry) === -1) {
      activeCars.push(registryEntry);
    }

    const qualityName = ctx && ctx.perf && typeof ctx.perf.getQuality === 'function' ? ctx.perf.getQuality() : 'PC';
    const qualityProfile = ctx && ctx.config && ctx.config.QUALITY_PROFILES
      ? ctx.config.QUALITY_PROFILES[qualityName] || ctx.config.QUALITY_PROFILES.PC
      : null;

    if (ctx && ctx.THREE) {
      if (model) {
        if (ctx.scene && typeof ctx.scene.remove === 'function') {
          ctx.scene.remove(model.root);
        }
        model.dispose();
      }
      model = createCarModel(ctx.THREE, currentVisual, qualityProfile, modelRoleOptions);
      if (ctx.scene && typeof ctx.scene.add === 'function') {
        ctx.scene.add(model.root);
      }
    }

    if (!hasExplicitReset && isPlayer) {
      const world = ctx && typeof ctx.getSystem === 'function' ? ctx.getSystem('world') : null;
      const spawn = world && typeof world.getSpawnPoint === 'function' ? world.getSpawnPoint() : null;
      if (spawn) {
        physics.reset(spawn, spawn.heading || 0);
      } else {
        physics.reset({ x: 0, y: 0, z: 0 }, 0);
      }
    }
    snapModelToState();

    if (isPlayer && ctx && ctx.bus && typeof ctx.bus.on === 'function') {
      unsubQuality = ctx.bus.on(EVENTS.QUALITY_CHANGED, (payload) => {
        if (!model || !payload || !payload.profile || typeof model.root.traverse !== 'function') return;
        const shadows = Boolean(payload.profile.shadows);
        model.root.traverse((obj) => {
          if (obj.isMesh && obj.material && obj.material.isMeshStandardMaterial) {
            obj.castShadow = shadows;
          }
        });
      });
    }
  }

  /**
   * Overrides control inputs externally (used by rivalAI and unit tests). Pass null to restore ctx.input.
   * @param {{ throttle?: number, brake?: number, steer?: number, handbrake?: boolean, nitro?: boolean } | null} nextInput
   */
  function setInput(nextInput) {
    if (nextInput === null || nextInput === undefined) {
      manualInputActive = false;
      return;
    }
    manualInputActive = true;
    manualInput.throttle = nextInput.throttle !== undefined ? nextInput.throttle : 0;
    manualInput.brake = nextInput.brake !== undefined ? nextInput.brake : 0;
    manualInput.steer = nextInput.steer !== undefined ? nextInput.steer : 0;
    manualInput.handbrake = Boolean(nextInput.handbrake);
    manualInput.nitro = Boolean(nextInput.nitro);
    physics.setInput(manualInput);
  }

  /**
   * Advances vehicle simulation at fixed 60 Hz step with zero allocations.
   * @param {number} dt - Fixed step duration (s).
   */
  function update(dt) {
    if (carHitCooldown > 0) {
      carHitCooldown = dt < carHitCooldown ? carHitCooldown - dt : 0;
    }

    if (manualInputActive) {
      activeInput.throttle = manualInput.throttle;
      activeInput.brake = manualInput.brake;
      activeInput.steer = manualInput.steer;
      activeInput.handbrake = manualInput.handbrake;
      activeInput.nitro = manualInput.nitro;
    } else if (isPlayer && ctx && ctx.input) {
      const gameState = ctx.state ? ctx.state.getState() : GAME_STATES.FREE_ROAM;
      if (gameState === GAME_STATES.FREE_ROAM || gameState === GAME_STATES.RACE) {
        const actions = ctx.input.getActions();
        activeInput.throttle = actions.throttle;
        activeInput.brake = actions.brake;
        activeInput.steer = actions.steer;
        activeInput.handbrake = actions.handbrake;
        activeInput.nitro = actions.nitro;

        // In FREE_ROAM manual mode, consume shift edges directly (in RACE, raceManager consumes them).
        if (
          gameState === GAME_STATES.FREE_ROAM &&
          physics.getTransmissionMode() === 'manual' &&
          typeof ctx.input.consumeEdge === 'function'
        ) {
          if (ctx.input.consumeEdge('shiftUp')) {
            physics.shiftUp();
          }
          if (ctx.input.consumeEdge('shiftDown')) {
            physics.shiftDown();
          }
        }
      } else {
        activeInput.throttle = 0;
        activeInput.brake = 0;
        activeInput.steer = 0;
        activeInput.handbrake = false;
        activeInput.nitro = false;
      }
    } else {
      activeInput.throttle = 0;
      activeInput.brake = 0;
      activeInput.steer = 0;
      activeInput.handbrake = false;
      activeInput.nitro = false;
    }

    physics.setInput(activeInput);

    const s = physics.getState();
    const world = ctx && typeof ctx.getSystem === 'function' ? ctx.getSystem('world') : null;
    let colliderCount = 0;
    if (world && typeof world.queryColliders === 'function') {
      const absSpeed = s.speed < 0 ? -s.speed : s.speed;
      const queryR = currentStats.collisionRadius + absSpeed * dt + 1.0;
      colliderCount = world.queryColliders(s.position.x, s.position.z, queryR, colliderScratch);
    }

    physics.step(dt, colliderScratch, colliderCount);

    const col = physics.getLastCollision();
    if (col.hit && col.impulse > COLLISION_IMPULSE_THRESHOLD && ctx && ctx.bus) {
      collisionPayload.carId = carId;
      collisionPayload.isPlayer = isPlayer;
      collisionPayload.impulse = col.impulse;
      collisionPayload.nx = col.nx;
      collisionPayload.nz = col.nz;
      collisionPayload.colliderType = col.colliderType;
      ctx.bus.emit(EVENTS.CAR_COLLISION, collisionPayload);
    }

    // Zero-allocation 2D circular car-to-car collision resolution against all other active vehicles.
    const selfFrozen = physics.isFrozen();
    const selfRadius = currentStats.collisionRadius;
    const selfMass = currentStats.mass;
    for (let i = 0; i < activeCars.length; i++) {
      const other = activeCars[i];
      if (other === registryEntry) continue;

      const hit = resolveCarToCarCollision(
        s,
        selfRadius,
        selfMass,
        selfFrozen,
        other.getState(),
        other.getRadius(),
        other.getMass(),
        other.isFrozen(),
        carHitScratch
      );
      if (hit) {
        recordAndEmitCarCollision(carHitScratch.impulse, carHitScratch.nx, carHitScratch.nz);
        other.onCarHit(carHitScratch.impulse, -carHitScratch.nx, -carHitScratch.nz);
      }
    }

    if (model) {
      visualUpdateArg.steer = activeInput.steer;
      visualUpdateArg.forwardSpeed = s.forwardSpeed;
      visualUpdateArg.dt = dt;
      visualUpdateArg.braking = (activeInput.brake > 0.05 && s.forwardSpeed > 0.1) || activeInput.handbrake;
      visualUpdateArg.nitroActive = Boolean(activeInput.nitro && s.nitro > 0 && activeInput.brake <= 0.1 && !selfFrozen);
      visualUpdateArg.drifting = s.drifting;
      model.updateVisuals(visualUpdateArg);
    }
  }

  /**
   * Interpolates 3D car transform between prevState and currentState (zero allocations).
   * @param {number} alpha - Frame interpolation factor in [0, 1).
   */
  function render(alpha) {
    if (!model) return;
    const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    const s = physics.getState();
    const p = s.position;
    const prev = s.prevPosition;

    model.root.position.set(
      prev.x + (p.x - prev.x) * a,
      prev.y + (p.y - prev.y) * a,
      prev.z + (p.z - prev.z) * a
    );
    model.root.rotation.y = s.prevHeading + (s.heading - s.prevHeading) * a;
  }

  /**
   * Updates visual appearance in real time.
   * @param {object} nextVisual - Partial or complete visual customization descriptor.
   */
  function applyVisual(nextVisual) {
    if (!nextVisual || typeof nextVisual !== 'object') return;
    Object.assign(currentVisual, nextVisual);
    if (model) {
      model.applyVisual(nextVisual);
    }
  }

  /**
   * Updates physical vehicle stats in real time.
   * @param {object} nextStats - Stats overrides or tuning modifiers.
   */
  function applyStats(nextStats) {
    if (!nextStats || typeof nextStats !== 'object') return;
    const merged = computeStats(BASE_CAR_STATS, nextStats);
    const keys = Object.keys(merged);
    for (let i = 0; i < keys.length; i++) {
      const k = keys[i];
      currentStats[k] = k === 'gearRatios' ? merged.gearRatios.slice() : merged[k];
    }
    physics.applyStats(currentStats);
  }

  /**
   * Repositions vehicle to given coordinates and heading, emitting CAR_RESPAWN.
   * @param {{ x?: number, y?: number, z?: number }} [position] - World position (m).
   * @param {number} [heading=0] - Heading in radians (0 = -Z).
   */
  function reset(position, heading = 0) {
    hasExplicitReset = true;
    carHitCooldown = 0;
    physics.reset(position, heading);
    snapModelToState();

    if (ctx && ctx.bus) {
      const s = physics.getState();
      respawnPayload.carId = carId;
      respawnPayload.isPlayer = isPlayer;
      respawnPayload.x = s.position.x;
      respawnPayload.y = s.position.y;
      respawnPayload.z = s.position.z;
      respawnPayload.heading = s.heading;
      ctx.bus.emit(EVENTS.CAR_RESPAWN, respawnPayload);
    }
  }

  /**
   * Returns current preallocated CarState snapshot.
   * @returns {object}
   */
  function getState() {
    return physics.getState();
  }

  /**
   * Returns preallocated last collision result.
   * @returns {object}
   */
  function getLastCollision() {
    return physics.getLastCollision();
  }

  /**
   * Removes vehicle from activeCars registry, removes 3D model from scene, and frees GPU/listener resources.
   */
  function dispose() {
    const idx = activeCars.indexOf(registryEntry);
    if (idx !== -1) {
      activeCars.splice(idx, 1);
    }
    if (unsubQuality) {
      unsubQuality();
      unsubQuality = null;
    }
    if (unsubPartEquipped) {
      unsubPartEquipped();
      unsubPartEquipped = null;
    }
    if (model) {
      if (ctx && ctx.scene && typeof ctx.scene.remove === 'function') {
        ctx.scene.remove(model.root);
      }
      model.dispose();
      model = null;
    }
    colliderScratch.length = 0;
    ctx = null;
  }

  return {
    id: carId,
    isPlayer,
    init,
    update,
    render,
    dispose,
    getState,
    getLastCollision,
    setInput,
    applyVisual,
    applyStats,
    reset,
    setTransmissionMode: physics.setTransmissionMode,
    getTransmissionMode: physics.getTransmissionMode,
    shiftUp: physics.shiftUp,
    shiftDown: physics.shiftDown,
    setFrozen: physics.setFrozen,
    isFrozen: physics.isFrozen,
    applySpeedBoost: physics.applySpeedBoost,
  };
}
