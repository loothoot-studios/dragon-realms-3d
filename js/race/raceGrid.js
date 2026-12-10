/**
 * Staggered starting grid calculator and AI rival fleet manager for `raceManager`.
 * Keeps vehicles within the 14 m street width (+/- 3.2 m lateral, 7.0 m row spacing).
 * Zero allocations during per-frame update/render/summary sync.
 * Units: meters (m), seconds (s), radians (rad).
 */

import { RIVAL_PRESETS } from './raceCatalog.js';
import { createRivalAI } from '../ai/rivalAI.js';

const GRID_LANE_OFFSET = 3.2; // +/- 3.2 m lateral inside 14 m wide street
const GRID_ROW_START_BACK = 4.5; // First row setback behind startBeacon (m)
const GRID_ROW_SPACING = 7.0; // Longitudinal distance between rows (m)

/**
 * Computes world coordinates for a staggered 2-wide starting grid slot behind `beacon`.
 * @param {{ x: number, z: number, heading: number }} beacon - Start beacon position & heading.
 * @param {number} slotIndex - 0-based grid slot (0 = front-left, 1 = front-right, ...).
 * @param {{ x: number, y: number, z: number }} outPos - Pre-allocated output vector (m).
 * @returns {number} Signed lateral lane offset in meters (-3.2 or +3.2).
 */
export function computeGridSlotPosition(beacon, slotIndex, outPos) {
  const h = beacon.heading || 0;
  const fx = -Math.sin(h);
  const fz = -Math.cos(h);
  const rx = Math.cos(h);
  const rz = -Math.sin(h);

  const row = Math.floor(slotIndex / 2);
  const latOffset = slotIndex % 2 === 1 ? GRID_LANE_OFFSET : -GRID_LANE_OFFSET;
  const backDist = GRID_ROW_START_BACK + row * GRID_ROW_SPACING;

  outPos.x = beacon.x - fx * backDist + rx * latOffset;
  outPos.y = 0;
  outPos.z = beacon.z - fz * backDist + rz * latOffset;
  return latOffset;
}

/**
 * Creates a reusable manager for active rival vehicles, AI pilots, and RivalSummary records.
 * @param {{ createCar?: (options?: object) => object }} [deps] - Injected vehicle factory.
 * @returns {{
 *   spawnGrid: (params: {
 *     ctx: object | null,
 *     def: object,
 *     playerCar: object | null,
 *     maxRivals: number
 *   }) => {
 *     racerDescriptors: Array<{ carId: string, name: string, isPlayer: boolean, car: object }>,
 *     startRivalsMeta: Array<{ id: string, name: string, colorHex: string }>
 *   },
 *   stepCountdown: (dt: number) => void,
 *   stepRunning: (dt: number, checkpointTracker: object) => void,
 *   stepFinished: (dt: number) => void,
 *   unfreezeAll: () => void,
 *   brakeAllToStop: () => void,
 *   syncSummaries: (checkpointTracker: object) => void,
 *   render: (alpha: number) => void,
 *   getSummaries: () => Array<object>,
 *   destroyAll: () => void
 * }} RivalFleet API.
 */
export function createRivalFleet({ createCar } = {}) {
  /** @type {Array<object>} */
  const rivalCars = [];
  /** @type {Array<object>} */
  const rivalAIs = [];
  /** @type {Array<object>} */
  const rivalSummaries = [];
  /** @type {Array<object>} */
  const allCars = [];
  /** @type {Array<{ carId: string, name: string, isPlayer: boolean, car: object }>} */
  const racerDescriptors = [];

  const gridPosScratch = { x: 0, y: 0, z: 0 };
  const stopInput = {
    throttle: 0,
    brake: 0.7,
    steer: 0,
    handbrake: false,
    nitro: false,
  };

  /**
   * Disposes all active rival AI pilots and rival CarSystem instances.
   */
  function destroyAll() {
    for (let i = 0; i < rivalAIs.length; i++) {
      if (rivalAIs[i] && typeof rivalAIs[i].dispose === 'function') {
        rivalAIs[i].dispose();
      }
    }
    for (let i = 0; i < rivalCars.length; i++) {
      if (rivalCars[i] && typeof rivalCars[i].dispose === 'function') {
        rivalCars[i].dispose();
      }
    }
    rivalAIs.length = 0;
    rivalCars.length = 0;
    rivalSummaries.length = 0;
    allCars.length = 0;
    racerDescriptors.length = 0;
  }

  /**
   * Places player and spawns up to `min(def.rivalCount, maxRivals)` AI rivals on the starting grid.
   * @param {{
   *   ctx: object | null,
   *   def: object,
   *   playerCar: object | null,
   *   maxRivals: number
   * }} params
   * @returns {{
   *   racerDescriptors: Array<{ carId: string, name: string, isPlayer: boolean, car: object }>,
   *   startRivalsMeta: Array<{ id: string, name: string, colorHex: string }>
   * }}
   */
  function spawnGrid({ ctx, def, playerCar, maxRivals }) {
    destroyAll();

    const rivalCount =
      typeof createCar === 'function' ? Math.max(0, Math.min(def.rivalCount, maxRivals)) : 0;
    const isDrag = def.type === 'drag';
    const heading = def.startBeacon.heading || 0;

    // Drag puts player and rival side-by-side in row 0; other modes stagger player behind rivals
    const playerGridSlot = isDrag ? 0 : rivalCount;
    computeGridSlotPosition(def.startBeacon, playerGridSlot, gridPosScratch);

    if (playerCar) {
      if (typeof playerCar.reset === 'function') {
        playerCar.reset(gridPosScratch, heading);
      }
      if (typeof playerCar.setTransmissionMode === 'function') {
        playerCar.setTransmissionMode(isDrag ? 'manual' : 'auto');
      }
      if (typeof playerCar.setFrozen === 'function') {
        playerCar.setFrozen(true);
      }
      allCars.push(playerCar);
    }

    racerDescriptors.push({
      carId: (playerCar && playerCar.id) || 'player',
      name: 'Tú',
      isPlayer: true,
      car: playerCar,
    });

    /** @type {Array<{ id: string, name: string, colorHex: string }>} */
    const startRivalsMeta = [];
    let presetSeed = 0;
    for (let c = 0; c < def.id.length; c++) {
      presetSeed = (presetSeed + def.id.charCodeAt(c)) % RIVAL_PRESETS.length;
    }

    for (let i = 0; i < rivalCount; i++) {
      const preset = RIVAL_PRESETS[(presetSeed + i) % RIVAL_PRESETS.length];
      const rivalId = `rival_${i + 1}`;
      const gridSlot = isDrag ? i + 1 : i;
      const laneOffset = computeGridSlotPosition(def.startBeacon, gridSlot, gridPosScratch);

      const blendedDiff = Math.min(
        1,
        Math.max(0.15, def.rivalDifficulty * 0.7 + preset.difficulty * 0.3)
      );
      const speedScale = 0.92 + blendedDiff * 0.12;
      const rivalStats = Object.assign({}, preset.stats, {
        maxSpeedMult: ((preset.stats && preset.stats.maxSpeedMult) || 1) * speedScale,
      });

      const rCar = createCar({
        id: rivalId,
        isPlayer: false,
        stats: rivalStats,
        visual: preset.visual,
        transmissionMode: isDrag ? 'manual' : 'auto',
      });

      if (ctx && typeof rCar.init === 'function') {
        rCar.init(ctx);
      }
      if (typeof rCar.reset === 'function') {
        rCar.reset(gridPosScratch, heading);
      }
      if (typeof rCar.setTransmissionMode === 'function') {
        rCar.setTransmissionMode(isDrag ? 'manual' : 'auto');
      }
      if (typeof rCar.setFrozen === 'function') {
        rCar.setFrozen(true);
      }

      const ai = createRivalAI({
        car: rCar,
        checkpoints: def.checkpoints,
        raceType: def.type,
        difficulty: blendedDiff,
        laneOffset: isDrag ? laneOffset : laneOffset * 0.75,
      });

      rivalCars.push(rCar);
      rivalAIs.push(ai);
      allCars.push(rCar);

      rivalSummaries.push({
        id: rivalId,
        name: preset.name,
        colorHex: preset.colorHex,
        x: gridPosScratch.x,
        z: gridPosScratch.z,
        heading,
        position: i + 1,
        lap: 1,
        checkpointIndex: 0,
        driftScore: 0,
        finished: false,
      });

      racerDescriptors.push({
        carId: rivalId,
        name: preset.name,
        isPlayer: false,
        car: rCar,
      });

      startRivalsMeta.push({
        id: rivalId,
        name: preset.name,
        colorHex: preset.colorHex,
      });
    }

    return { racerDescriptors, startRivalsMeta };
  }

  /**
   * Steps frozen rival AIs & vehicles during COUNTDOWN (0 allocations).
   * @param {number} dt - Fixed timestep in seconds (s).
   */
  function stepCountdown(dt) {
    for (let i = 0; i < rivalCars.length; i++) {
      rivalAIs[i].update(dt, allCars);
      if (typeof rivalCars[i].update === 'function') {
        rivalCars[i].update(dt);
      }
    }
  }

  /**
   * Steps rival AIs & vehicles during RUNNING (0 allocations).
   * @param {number} dt - Fixed timestep in seconds (s).
   * @param {object} checkpointTracker - Active CheckpointTracker instance.
   */
  function stepRunning(dt, checkpointTracker) {
    for (let i = 0; i < rivalCars.length; i++) {
      const slot = checkpointTracker.getSlot(i + 1);
      if (slot && slot.finished) {
        rivalCars[i].setInput(stopInput);
      } else {
        rivalAIs[i].update(dt, allCars);
      }
      if (typeof rivalCars[i].update === 'function') {
        rivalCars[i].update(dt);
      }
    }
  }

  /**
   * Gently decelerates rival vehicles after race finish (0 allocations).
   * @param {number} dt - Fixed timestep in seconds (s).
   */
  function stepFinished(dt) {
    for (let i = 0; i < rivalCars.length; i++) {
      if (rivalCars[i] && typeof rivalCars[i].update === 'function') {
        rivalCars[i].update(dt);
      }
    }
  }

  /**
   * Releases grid freeze on all rival cars when countdown hits zero.
   */
  function unfreezeAll() {
    for (let i = 0; i < rivalCars.length; i++) {
      if (typeof rivalCars[i].setFrozen === 'function') {
        rivalCars[i].setFrozen(false);
      }
    }
  }

  /**
   * Applies gentle braking input to all rival cars once the race finishes.
   */
  function brakeAllToStop() {
    for (let i = 0; i < rivalCars.length; i++) {
      if (rivalCars[i] && typeof rivalCars[i].setInput === 'function') {
        rivalCars[i].setInput(stopInput);
      }
    }
  }

  /**
   * Synchronizes RivalSummary items in-place (0 allocations).
   * @param {object} checkpointTracker - Active CheckpointTracker instance.
   */
  function syncSummaries(checkpointTracker) {
    for (let i = 0; i < rivalCars.length; i++) {
      const rCar = rivalCars[i];
      const summary = rivalSummaries[i];
      const slot = checkpointTracker.getSlot(i + 1);
      const st = rCar && typeof rCar.getState === 'function' ? rCar.getState() : null;

      if (st && st.position) {
        summary.x = st.position.x;
        summary.z = st.position.z;
        summary.heading = st.heading || 0;
      }
      if (slot) {
        summary.position = slot.position;
        summary.lap = slot.lap;
        summary.checkpointIndex =
          slot.checkpointIndex < slot.totalCheckpoints
            ? slot.checkpointIndex
            : Math.max(0, slot.totalCheckpoints - 1);
        summary.driftScore = Math.round(slot.driftScore);
        summary.finished = slot.finished;
      }
    }
  }

  /**
   * Interpolates 3D models of all active rivals (0 allocations).
   * @param {number} alpha - Render interpolation factor in [0, 1).
   */
  function render(alpha) {
    for (let i = 0; i < rivalCars.length; i++) {
      if (rivalCars[i] && typeof rivalCars[i].render === 'function') {
        rivalCars[i].render(alpha);
      }
    }
  }

  /**
   * Returns live RivalSummary array.
   * @returns {Array<object>}
   */
  function getSummaries() {
    return rivalSummaries;
  }

  return {
    spawnGrid,
    stepCountdown,
    stepRunning,
    stepFinished,
    unfreezeAll,
    brakeAllToStop,
    syncSummaries,
    render,
    getSummaries,
    destroyAll,
  };
}
