/**
 * Player vehicle controller system ('playerCar').
 * Bridges unified input, arcade physics, 3D procedural car model, world collisions, and EventBus.
 * Zero allocations inside update() and render().
 * Units: meters (m), seconds (s), m/s, radians (rad).
 */

import { EVENTS } from '../core/events.js';
import { GAME_STATES } from '../core/gameState.js';
import { BASE_CAR_STATS, DEFAULT_VISUAL, computeStats } from './carStats.js';
import { createCarPhysics } from './carPhysics.js';
import { createCarModel } from './carModel.js';

const COLLISION_IMPULSE_THRESHOLD = 450;

/**
 * Creates the player vehicle GameSystem controller.
 * @param {object} [options]
 * @param {string} [options.id='player'] - Unique vehicle identifier.
 * @param {boolean} [options.isPlayer=true] - Whether this controller reads ctx.input.
 * @param {object} [options.stats] - Optional initial stats or modifiers.
 * @param {object} [options.visual] - Optional initial visual preset.
 * @returns {{
 *   init: (ctx: object) => void,
 *   update: (dt: number) => void,
 *   render: (alpha: number) => void,
 *   dispose: () => void,
 *   getState: () => object,
 *   getLastCollision: () => object,
 *   setInput: (input: object | null) => void,
 *   applyVisual: (visual: object) => void,
 *   applyStats: (stats: object) => void,
 *   reset: (position?: { x?: number, y?: number, z?: number }, heading?: number) => void
 * }} PlayerCarSystem API.
 */
export function createPlayerCar(options = {}) {
  const carId = options.id || 'player';
  const isPlayer = options.isPlayer !== false;
  const currentStats = computeStats(BASE_CAR_STATS, options.stats || null);
  const currentVisual = Object.assign({}, DEFAULT_VISUAL, options.visual || {});

  const physics = createCarPhysics(currentStats);

  let ctx = null;
  let model = null;
  let unsubQuality = null;
  let manualInputActive = false;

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

  const respawnPayload = {
    carId,
    isPlayer,
    x: 0,
    y: 0,
    z: 0,
    heading: 0,
  };

  /**
   * Synchronizes the 3D model transform directly to current physics state without interpolation.
   */
  function snapModelToState() {
    if (!model) return;
    const s = physics.getState();
    model.root.position.set(s.position.x, s.position.y, s.position.z);
    model.root.rotation.y = s.heading;
  }

  /**
   * Initializes 3D car model, registers quality listener, and spawns vehicle on road.
   * @param {object} nextCtx - Shared GameContext from engine.
   */
  function init(nextCtx) {
    ctx = nextCtx || null;

    const qualityName = ctx && ctx.perf ? ctx.perf.getQuality() : 'PC';
    const qualityProfile = ctx && ctx.config && ctx.config.QUALITY_PROFILES
      ? ctx.config.QUALITY_PROFILES[qualityName] || ctx.config.QUALITY_PROFILES.PC
      : null;

    if (ctx && ctx.THREE) {
      model = createCarModel(ctx.THREE, currentVisual, qualityProfile);
      if (ctx.scene && typeof ctx.scene.add === 'function') {
        ctx.scene.add(model.root);
      }
    }

    const world = ctx && typeof ctx.getSystem === 'function' ? ctx.getSystem('world') : null;
    const spawn = world && typeof world.getSpawnPoint === 'function' ? world.getSpawnPoint() : null;
    if (spawn) {
      physics.reset(spawn, spawn.heading || 0);
    } else {
      physics.reset({ x: 0, y: 0, z: 0 }, 0);
    }
    snapModelToState();

    if (ctx && ctx.bus && typeof ctx.bus.on === 'function') {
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
   * Overrides input manually (for tests or scripted sequences). Pass null to restore ctx.input.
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
   * Advances vehicle simulation at fixed 60 Hz step (zero allocations).
   * @param {number} dt - Fixed step duration (s).
   */
  function update(dt) {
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

    if (model) {
      visualUpdateArg.steer = activeInput.steer;
      visualUpdateArg.forwardSpeed = s.forwardSpeed;
      visualUpdateArg.dt = dt;
      visualUpdateArg.braking = (activeInput.brake > 0.05 && s.forwardSpeed > 0.1) || activeInput.handbrake;
      visualUpdateArg.nitroActive = Boolean(activeInput.nitro && s.nitro > 0 && activeInput.brake <= 0.1);
      visualUpdateArg.drifting = s.drifting;
      model.updateVisuals(visualUpdateArg);
    }
  }

  /**
   * Interpolates 3D car root transform between prevState and currentState (zero allocations).
   * @param {number} alpha - Interpolation factor in [0, 1).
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
   * Updates visual customization in real time.
   * @param {object} nextVisual - Partial or complete visual options.
   */
  function applyVisual(nextVisual) {
    if (!nextVisual || typeof nextVisual !== 'object') return;
    Object.assign(currentVisual, nextVisual);
    if (model) {
      model.applyVisual(nextVisual);
    }
  }

  /**
   * Updates active physical stats in real time.
   * @param {object} nextStats - Updated stats or modifiers.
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
   * Returns current preallocated CarState object.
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
   * Removes 3D model from scene, disposes GPU resources, and unsubscribes listeners.
   */
  function dispose() {
    if (unsubQuality) {
      unsubQuality();
      unsubQuality = null;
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
  };
}
