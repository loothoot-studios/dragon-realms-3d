/**
 * Allocation-free checkpoint crossing, lap counting, and race standings tracker.
 * Supports high-speed segment-to-circle intersection so gates are never skipped.
 * Units: positions/radii in meters (m), elapsed/finish times in milliseconds (ms).
 */

import { CONFIG } from '../core/config.js';

const MAX_RACERS = 8;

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
 * Computes squared 2D distance from point (cx, cz) to line segment A(ax, az) -> B(bx, bz).
 * @param {number} ax - Segment start X (m).
 * @param {number} az - Segment start Z (m).
 * @param {number} bx - Segment end X (m).
 * @param {number} bz - Segment end Z (m).
 * @param {number} cx - Target center X (m).
 * @param {number} cz - Target center Z (m).
 * @returns {number} Squared distance (m^2).
 */
export function pointToSegmentDistSq2D(ax, az, bx, bz, cx, cz) {
  const abx = bx - ax;
  const abz = bz - az;
  const lenSq = abx * abx + abz * abz;
  if (lenSq <= 1e-8) {
    const dx = cx - bx;
    const dz = cz - bz;
    return dx * dx + dz * dz;
  }
  const t = clamp(((cx - ax) * abx + (cz - az) * abz) / lenSq, 0, 1);
  const qx = ax + t * abx;
  const qz = az + t * abz;
  const dx = cx - qx;
  const dz = cz - qz;
  return dx * dx + dz * dz;
}

/**
 * Compares two racer slots to determine race ranking (< 0 means `a` ranks ahead of `b`).
 * @param {object} a - First racer slot.
 * @param {object} b - Second racer slot.
 * @param {string} raceType - 'circuit' | 'sprint' | 'drift' | 'drag'.
 * @returns {number} Negative if `a` leads `b`, positive if `b` leads `a`.
 */
function compareRacers(a, b, raceType) {
  if (raceType === 'drift') {
    if (a.driftScore !== b.driftScore) {
      return b.driftScore - a.driftScore;
    }
    if (a.finished && b.finished) {
      return a.finishTimeMs - b.finishTimeMs;
    }
    if (a.finished !== b.finished) {
      return a.finished ? -1 : 1;
    }
  } else {
    if (a.finished && b.finished) {
      return a.finishTimeMs - b.finishTimeMs;
    }
    if (a.finished !== b.finished) {
      return a.finished ? -1 : 1;
    }
  }

  if (a.lap !== b.lap) {
    return b.lap - a.lap;
  }
  if (a.checkpointIndex !== b.checkpointIndex) {
    return b.checkpointIndex - a.checkpointIndex;
  }
  return a.distSqToNext - b.distSqToNext;
}

/**
 * Creates a reusable, zero-allocation checkpoint and standings tracker.
 * @returns {{
 *   setup: (params: {
 *     checkpoints: Array<object>,
 *     totalLaps: number,
 *     raceType: string,
 *     racers: Array<{ carId: string, name: string, isPlayer: boolean, car: object }>
 *   }) => void,
 *   updateRacerProgress: (slotIdx: number, elapsedMs: number, onCrossed?: (slot: object, crossedIndex: number, nextIndex: number) => void) => boolean,
 *   setRacerDriftScore: (slotIdx: number, score: number) => void,
 *   computeStandings: (elapsedMs: number) => { changed: boolean, standings: Array<object> },
 *   getSlot: (slotIdx: number) => object | null,
 *   getPlayerSlot: () => object | null,
 *   getRacerCount: () => number,
 *   getStandings: () => Array<object>,
 *   reset: () => void
 * }} CheckpointTracker API.
 */
export function createCheckpointTracker() {
  const defaultRadius = CONFIG.RACE.CHECKPOINT_RADIUS;

  /** @type {Array<object>} */
  const slots = new Array(MAX_RACERS);
  /** @type {Array<object>} */
  const standingPool = new Array(MAX_RACERS);
  /** @type {Array<number>} */
  const sortOrder = new Array(MAX_RACERS);
  /** @type {Array<string>} */
  const prevStandingsIds = new Array(MAX_RACERS);

  for (let i = 0; i < MAX_RACERS; i++) {
    slots[i] = {
      slotIndex: i,
      carId: '',
      name: '',
      isPlayer: false,
      car: null,
      lap: 1,
      totalLaps: 1,
      checkpointIndex: 0,
      totalCheckpoints: 0,
      finished: false,
      finishTimeMs: 0,
      driftScore: 0,
      distSqToNext: 0,
      position: i + 1,
      prevX: 0,
      prevZ: 0,
      hasPrev: false,
    };
    standingPool[i] = {
      carId: '',
      name: '',
      isPlayer: false,
      position: i + 1,
      lap: 1,
      checkpointIndex: 0,
      elapsedMs: 0,
      driftScore: 0,
      finished: false,
    };
    sortOrder[i] = i;
    prevStandingsIds[i] = '';
  }

  /** @type {Array<object>} */
  const standingsView = [];
  const standingsResult = {
    changed: false,
    standings: standingsView,
  };

  /** @type {Array<object> | null} */
  let checkpoints = null;
  let totalCheckpoints = 0;
  let totalLaps = 1;
  let raceType = 'circuit';
  let racerCount = 0;
  let playerSlotIndex = -1;

  /**
   * Initializes racer slots for a new race without per-frame allocations.
   * @param {{
   *   checkpoints: Array<object>,
   *   totalLaps: number,
   *   raceType: string,
   *   racers: Array<{ carId: string, name: string, isPlayer: boolean, car: object }>
   * }} params
   */
  function setup(params) {
    checkpoints = params.checkpoints || [];
    totalCheckpoints = checkpoints.length;
    totalLaps = Math.max(1, params.totalLaps || 1);
    raceType = params.raceType || 'circuit';

    const inputRacers = params.racers || [];
    racerCount = Math.min(MAX_RACERS, inputRacers.length);
    playerSlotIndex = -1;
    standingsView.length = racerCount;

    for (let i = 0; i < racerCount; i++) {
      const r = inputRacers[i];
      const s = slots[i];
      const st = r.car && typeof r.car.getState === 'function' ? r.car.getState() : null;
      const px = st && st.position ? st.position.x : 0;
      const pz = st && st.position ? st.position.z : 0;

      s.carId = r.carId;
      s.name = r.name;
      s.isPlayer = Boolean(r.isPlayer);
      s.car = r.car;
      s.lap = 1;
      s.totalLaps = totalLaps;
      s.checkpointIndex = 0;
      s.totalCheckpoints = totalCheckpoints;
      s.finished = false;
      s.finishTimeMs = 0;
      s.driftScore = 0;
      s.position = i + 1;
      s.prevX = px;
      s.prevZ = pz;
      s.hasPrev = st !== null;

      if (totalCheckpoints > 0) {
        const cp0 = checkpoints[0];
        const dx = px - cp0.x;
        const dz = pz - cp0.z;
        s.distSqToNext = dx * dx + dz * dz;
      } else {
        s.distSqToNext = 0;
      }

      if (s.isPlayer) {
        playerSlotIndex = i;
      }

      sortOrder[i] = i;
      prevStandingsIds[i] = '';
      standingsView[i] = standingPool[i];
    }
  }

  /**
   * Evaluates checkpoint segment crossing for a single racer slot (0 allocations).
   * @param {number} slotIdx - Index in [0, racerCount - 1].
   * @param {number} elapsedMs - Elapsed race time in milliseconds (ms).
   * @param {(slot: object, crossedIndex: number, nextIndex: number) => void} [onCrossed] - Optional callback fired on gate capture.
   * @returns {boolean} True if at least one checkpoint was crossed during this step.
   */
  function updateRacerProgress(slotIdx, elapsedMs, onCrossed) {
    if (slotIdx < 0 || slotIdx >= racerCount || !checkpoints || totalCheckpoints === 0) {
      return false;
    }
    const s = slots[slotIdx];
    const car = s.car;
    if (!car || typeof car.getState !== 'function') {
      return false;
    }
    const st = car.getState();
    if (!st || !st.position) {
      return false;
    }

    const px = st.position.x;
    const pz = st.position.z;
    const ax = s.hasPrev ? s.prevX : st.prevPosition ? st.prevPosition.x : px;
    const az = s.hasPrev ? s.prevZ : st.prevPosition ? st.prevPosition.z : pz;

    s.prevX = px;
    s.prevZ = pz;
    s.hasPrev = true;

    if (s.finished) {
      s.distSqToNext = 0;
      return false;
    }

    let crossedAny = false;
    // Allow up to 2 consecutive gates in one step if segment spans both
    for (let pass = 0; pass < 2; pass++) {
      if (s.finished) break;
      const cpIdx = s.checkpointIndex;
      const cp = checkpoints[cpIdx];
      const radius = cp.radius || defaultRadius;
      const distSq = pointToSegmentDistSq2D(ax, az, px, pz, cp.x, cp.z);

      if (distSq <= radius * radius) {
        crossedAny = true;
        let nextIndex = cpIdx + 1;
        if (nextIndex >= totalCheckpoints) {
          if (s.lap < totalLaps) {
            s.lap += 1;
            nextIndex = 0;
            s.checkpointIndex = 0;
          } else {
            nextIndex = -1;
            s.checkpointIndex = totalCheckpoints;
            s.finished = true;
            s.finishTimeMs = elapsedMs;
            s.distSqToNext = 0;
          }
        } else {
          s.checkpointIndex = nextIndex;
        }

        if (typeof onCrossed === 'function') {
          onCrossed(s, cpIdx, nextIndex);
        }
      } else {
        break;
      }
    }

    if (!s.finished && s.checkpointIndex < totalCheckpoints) {
      const nextCp = checkpoints[s.checkpointIndex];
      const dx = px - nextCp.x;
      const dz = pz - nextCp.z;
      s.distSqToNext = dx * dx + dz * dz;
    }

    return crossedAny;
  }

  /**
   * Updates stored drift score on a racer slot for drift-mode rankings.
   * @param {number} slotIdx - Racer slot index.
   * @param {number} score - Consolidated or live drift score.
   */
  function setRacerDriftScore(slotIdx, score) {
    if (slotIdx >= 0 && slotIdx < racerCount) {
      slots[slotIdx].driftScore = score;
    }
  }

  /**
   * Sorts active racers in-place via insertion sort and refreshes standings view (0 allocations).
   * @param {number} elapsedMs - Current elapsed race time in milliseconds (ms).
   * @returns {{ changed: boolean, standings: Array<object> }} Pre-allocated standings summary.
   */
  function computeStandings(elapsedMs) {
    // Refresh distance to active checkpoint for unfinished racers
    if (checkpoints && totalCheckpoints > 0) {
      for (let i = 0; i < racerCount; i++) {
        const s = slots[i];
        if (!s.finished && s.checkpointIndex < totalCheckpoints && s.car) {
          const st = s.car.getState();
          if (st && st.position) {
            const cp = checkpoints[s.checkpointIndex];
            const dx = st.position.x - cp.x;
            const dz = st.position.z - cp.z;
            s.distSqToNext = dx * dx + dz * dz;
          }
        }
      }
    }

    // In-place insertion sort on sortOrder[0..racerCount-1]
    for (let i = 1; i < racerCount; i++) {
      const keyIdx = sortOrder[i];
      const keySlot = slots[keyIdx];
      let j = i - 1;
      while (j >= 0 && compareRacers(keySlot, slots[sortOrder[j]], raceType) < 0) {
        sortOrder[j + 1] = sortOrder[j];
        j--;
      }
      sortOrder[j + 1] = keyIdx;
    }

    let orderChanged = false;
    for (let rank = 0; rank < racerCount; rank++) {
      const slot = slots[sortOrder[rank]];
      const pos = rank + 1;
      if (slot.position !== pos || prevStandingsIds[rank] !== slot.carId) {
        orderChanged = true;
      }
      slot.position = pos;
      prevStandingsIds[rank] = slot.carId;

      const row = standingPool[rank];
      row.carId = slot.carId;
      row.name = slot.name;
      row.isPlayer = slot.isPlayer;
      row.position = pos;
      row.lap = slot.lap;
      row.checkpointIndex =
        slot.checkpointIndex < totalCheckpoints ? slot.checkpointIndex : totalCheckpoints - 1;
      row.elapsedMs = slot.finished ? Math.round(slot.finishTimeMs) : Math.round(elapsedMs);
      row.driftScore = Math.round(slot.driftScore);
      row.finished = slot.finished;
      standingsView[rank] = row;
    }

    standingsResult.changed = orderChanged;
    return standingsResult;
  }

  /**
   * Returns a racer slot by index, or null if out of range.
   * @param {number} slotIdx - Slot index.
   * @returns {object | null}
   */
  function getSlot(slotIdx) {
    if (slotIdx < 0 || slotIdx >= racerCount) return null;
    return slots[slotIdx];
  }

  /**
   * Returns the player's racer slot, or null if none registered.
   * @returns {object | null}
   */
  function getPlayerSlot() {
    if (playerSlotIndex < 0 || playerSlotIndex >= racerCount) return null;
    return slots[playerSlotIndex];
  }

  /**
   * Returns the active racer count.
   * @returns {number}
   */
  function getRacerCount() {
    return racerCount;
  }

  /**
   * Returns the pre-allocated standings view array.
   * @returns {Array<object>}
   */
  function getStandings() {
    return standingsView;
  }

  /**
   * Clears references to car instances when a race ends or aborts.
   */
  function reset() {
    for (let i = 0; i < MAX_RACERS; i++) {
      slots[i].car = null;
      slots[i].carId = '';
      slots[i].finished = false;
      slots[i].hasPrev = false;
      prevStandingsIds[i] = '';
    }
    checkpoints = null;
    totalCheckpoints = 0;
    racerCount = 0;
    playerSlotIndex = -1;
    standingsView.length = 0;
  }

  return {
    setup,
    updateRacerProgress,
    setRacerDriftScore,
    computeStandings,
    getSlot,
    getPlayerSlot,
    getRacerCount,
    getStandings,
    reset,
  };
}
