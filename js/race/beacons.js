/**
 * Free-roam race beacon proximity detector and 3D marker synchronizer.
 * Registered in the engine as 'beacons'. Zero allocations in update(dt).
 * Units: positions/radii in meters (m), speed in m/s, angles in radians (rad).
 */

import { CONFIG } from '../core/config.js';
import { EVENTS } from '../core/events.js';
import { GAME_STATES } from '../core/gameState.js';
import { RACE_CATALOG } from './raceCatalog.js';

/**
 * Creates the race beacons system ('beacons').
 * @returns {{
 *   init: (ctx: object) => void,
 *   update: (dt: number) => void,
 *   dispose: () => void,
 *   getBeacons: () => Array<object>,
 *   getActiveBeacon: () => object | null
 * }} Beacons system API.
 */
export function createBeacons() {
  const defaultRadius = CONFIG.RACE.BEACON_RADIUS;
  const stopSpeed = CONFIG.RACE.BEACON_STOP_SPEED;

  /** @type {object | null} */
  let ctx = null;
  /** @type {Array<object>} */
  const beacons = [];
  /** @type {Array<object>} */
  const emptyMarkers = [];
  /** @type {object | null} */
  let activeBeacon = null;
  let currentRep = 0;
  let worldSynced = false;

  /** @type {Array<() => void>} */
  const unsubs = [];

  // Pre-allocated payloads for zero-allocation event emission in update()
  const availablePayload = {
    raceId: '',
    title: '',
    type: 'circuit',
    districtId: 'district_1',
    laps: 1,
    distance: 0,
    rewardMoney: 0,
    rewardRep: 0,
    reward: 0,
    targetDriftScore: 0,
    requiredRep: 0,
    locked: false,
    x: 0,
    z: 0,
  };

  const requestStartPayload = {
    raceId: '',
  };

  /**
   * Copies active beacon metadata into the pre-allocated RACE_AVAILABLE payload.
   * @param {object} beacon - Active BeaconInfo record.
   * @returns {object} Pre-allocated payload object.
   */
  function fillAvailablePayload(beacon) {
    availablePayload.raceId = beacon.raceId;
    availablePayload.title = beacon.title;
    availablePayload.type = beacon.type;
    availablePayload.districtId = beacon.districtId;
    availablePayload.laps = beacon.laps;
    availablePayload.distance = beacon.distance;
    availablePayload.rewardMoney = beacon.rewardMoney;
    availablePayload.rewardRep = beacon.rewardRep;
    availablePayload.reward = beacon.reward;
    availablePayload.targetDriftScore = beacon.targetDriftScore;
    availablePayload.requiredRep = beacon.requiredRep;
    availablePayload.locked = beacon.locked;
    availablePayload.x = beacon.x;
    availablePayload.z = beacon.z;
    return availablePayload;
  }

  /**
   * Rebuilds the beacon list from RACE_CATALOG and refreshes lock states.
   */
  function buildBeacons() {
    beacons.length = 0;
    for (let i = 0; i < RACE_CATALOG.length; i++) {
      const def = RACE_CATALOG[i];
      beacons.push({
        id: `beacon_${def.id}`,
        raceId: def.id,
        title: def.title,
        type: def.type,
        districtId: def.districtId,
        x: def.startBeacon.x,
        z: def.startBeacon.z,
        heading: def.startBeacon.heading,
        radius: defaultRadius,
        laps: def.laps,
        distance: def.distance,
        rewardMoney: def.rewardMoney,
        rewardRep: def.rewardRep,
        reward: def.rewardMoney,
        targetDriftScore: def.targetDriftScore,
        requiredRep: def.requiredRep,
        locked: currentRep < def.requiredRep,
      });
    }
  }

  /**
   * Updates `locked` flag on every beacon based on current player reputation.
   * @returns {boolean} True if the currently active beacon changed its lock state.
   */
  function refreshLockFlags() {
    let activeChanged = false;
    for (let i = 0; i < beacons.length; i++) {
      const b = beacons[i];
      const nextLocked = currentRep < b.requiredRep;
      if (b.locked !== nextLocked) {
        b.locked = nextLocked;
        if (b === activeBeacon) {
          activeChanged = true;
        }
      }
    }
    return activeChanged;
  }

  /**
   * Synchronizes 3D beacon pillars with the world system based on game state.
   */
  function syncWorldMarkers() {
    if (!ctx || typeof ctx.getSystem !== 'function') return;
    const world = ctx.getSystem('world');
    if (!world || typeof world.setBeaconMarkers !== 'function') {
      worldSynced = false;
      return;
    }
    const inRace = ctx.state && ctx.state.is(GAME_STATES.RACE);
    world.setBeaconMarkers(inRace ? emptyMarkers : beacons);
    worldSynced = true;
  }

  /**
   * Clears the active beacon and emits RACE_AVAILABLE with null if needed.
   */
  function clearActiveBeacon() {
    if (activeBeacon !== null) {
      activeBeacon = null;
      if (ctx && ctx.bus) {
        ctx.bus.emit(EVENTS.RACE_AVAILABLE, null);
      }
    }
  }

  /**
   * Handles EVENTS.REP_CHANGED to unlock beacons dynamically.
   * @param {{ rep?: number }} [payload]
   */
  function onRepChanged(payload) {
    if (payload && typeof payload.rep === 'number') {
      currentRep = payload.rep;
    } else if (ctx && typeof ctx.getSystem === 'function') {
      const repSys = ctx.getSystem('reputation');
      if (repSys && typeof repSys.getRep === 'function') {
        currentRep = repSys.getRep();
      }
    }
    const activeChanged = refreshLockFlags();
    syncWorldMarkers();
    if (activeChanged && activeBeacon !== null && ctx && ctx.bus) {
      ctx.bus.emit(EVENTS.RACE_AVAILABLE, fillAvailablePayload(activeBeacon));
    }
  }

  /**
   * Handles EVENTS.STATE_CHANGED to show beacons in FREE_ROAM and hide them in RACE.
   * @param {{ current?: string }} [payload]
   */
  function onStateChanged(payload) {
    const current = payload && payload.current;
    if (current !== GAME_STATES.FREE_ROAM) {
      clearActiveBeacon();
    }
    if (current === GAME_STATES.FREE_ROAM || current === GAME_STATES.RACE) {
      syncWorldMarkers();
    }
  }

  /**
   * Initializes beacons, queries initial reputation, and attaches EventBus handlers.
   * @param {object} nextCtx - Shared engine GameContext.
   */
  function init(nextCtx) {
    dispose();
    ctx = nextCtx || null;
    currentRep = 0;
    if (ctx && typeof ctx.getSystem === 'function') {
      const repSys = ctx.getSystem('reputation');
      if (repSys && typeof repSys.getRep === 'function') {
        currentRep = repSys.getRep();
      }
    }
    buildBeacons();
    syncWorldMarkers();

    if (ctx && ctx.bus && typeof ctx.bus.on === 'function') {
      unsubs.push(ctx.bus.on(EVENTS.REP_CHANGED, onRepChanged));
      unsubs.push(ctx.bus.on(EVENTS.STATE_CHANGED, onStateChanged));
    }
  }

  /**
   * Fixed-step proximity and interaction check in FREE_ROAM (0 allocations).
   * @param {number} dt - Fixed timestep in seconds (s).
   */
  function update(dt) {
    void dt;
    if (!ctx) return;

    if (!worldSynced) {
      syncWorldMarkers();
    }

    if (ctx.state && !ctx.state.is(GAME_STATES.FREE_ROAM)) {
      if (activeBeacon !== null) {
        clearActiveBeacon();
      }
      return;
    }

    const playerCar = typeof ctx.getSystem === 'function' ? ctx.getSystem('playerCar') : null;
    if (!playerCar || typeof playerCar.getState !== 'function') {
      return;
    }

    const carState = playerCar.getState();
    if (!carState || !carState.position) {
      return;
    }

    const px = carState.position.x;
    const pz = carState.position.z;
    const speed = typeof carState.speed === 'number' ? carState.speed : 0;

    /** @type {object | null} */
    let candidate = null;
    if (speed <= stopSpeed) {
      let bestDistSq = Infinity;
      for (let i = 0; i < beacons.length; i++) {
        const b = beacons[i];
        const dx = px - b.x;
        const dz = pz - b.z;
        const distSq = dx * dx + dz * dz;
        const r = b.radius;
        if (distSq <= r * r && distSq < bestDistSq) {
          bestDistSq = distSq;
          candidate = b;
        }
      }
    }

    if (candidate !== null) {
      if (candidate !== activeBeacon) {
        activeBeacon = candidate;
        if (ctx.bus) {
          ctx.bus.emit(EVENTS.RACE_AVAILABLE, fillAvailablePayload(activeBeacon));
        }
      }

      if (
        !activeBeacon.locked &&
        ctx.input &&
        typeof ctx.input.consumeEdge === 'function' &&
        ctx.input.consumeEdge('interact')
      ) {
        requestStartPayload.raceId = activeBeacon.raceId;
        if (ctx.bus) {
          ctx.bus.emit(EVENTS.RACE_REQUEST_START, requestStartPayload);
        }
      }
    } else if (activeBeacon !== null) {
      clearActiveBeacon();
    }
  }

  /**
   * Returns all configured race beacons with live lock state.
   * @returns {Array<object>} Array of BeaconInfo objects.
   */
  function getBeacons() {
    return beacons;
  }

  /**
   * Returns the currently triggered free-roam beacon, or null if none.
   * @returns {object | null} Active BeaconInfo or null.
   */
  function getActiveBeacon() {
    return activeBeacon;
  }

  /**
   * Releases EventBus subscriptions and clears active beacon state.
   */
  function dispose() {
    for (let i = 0; i < unsubs.length; i++) {
      unsubs[i]();
    }
    unsubs.length = 0;
    activeBeacon = null;
    worldSynced = false;
    ctx = null;
  }

  return {
    init,
    update,
    dispose,
    getBeacons,
    getActiveBeacon,
  };
}
