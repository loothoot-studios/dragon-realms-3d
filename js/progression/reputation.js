/**
 * Street reputation and level progression system for Midnight Districts.
 * Credits race reputation via EVENTS.RACE_FINISH and emits level-up notifications.
 * Pure JS module importing exclusively from js/core/*.
 */

import { CONFIG } from '../core/config.js';
import { EVENTS } from '../core/events.js';

/**
 * Creates the player street reputation system registered as 'reputation'.
 * @returns {{
 *   init: (ctx: object) => void,
 *   update: (dt: number) => void,
 *   dispose: () => void,
 *   getRep: () => number,
 *   getLevel: () => number,
 *   getProgressToNextLevel: () => number,
 *   addRep: (amount: number, reason?: string) => number,
 *   reset: () => void
 * }} Reputation system API.
 */
export function createReputation() {
  const repPerLevel = CONFIG.ECONOMY.REP_PER_LEVEL;
  let rep = CONFIG.ECONOMY.INITIAL_REP;
  /** @type {object | null} */
  let bus = null;
  /** @type {(() => void) | null} */
  let unsubRaceFinish = null;

  /**
   * Returns total accumulated reputation points.
   * @returns {number} Current reputation points.
   */
  function getRep() {
    return rep;
  }

  /**
   * Computes current reputation level (starts at level 1).
   * @returns {number} Current integer level >= 1.
   */
  function getLevel() {
    return Math.floor(rep / repPerLevel) + 1;
  }

  /**
   * Returns normalized progress [0, 1) toward the next reputation level.
   * @returns {number} Fractional progress in [0, 1).
   */
  function getProgressToNextLevel() {
    const rem = ((rep % repPerLevel) + repPerLevel) % repPerLevel;
    return rem / repPerLevel;
  }

  /**
   * Emits EVENTS.REP_CHANGED when an EventBus is attached.
   * @param {number} delta - Reputation points gained.
   * @param {number} level - Current player reputation level.
   */
  function emitRepChanged(delta, level) {
    if (bus && typeof bus.emit === 'function') {
      bus.emit(EVENTS.REP_CHANGED, {
        rep,
        delta,
        level,
      });
    }
  }

  /**
   * Adds positive reputation points, updates level, and emits EVENTS.REP_CHANGED
   * plus EVENTS.NOTIFICATION (kind: 'unlock') when leveling up.
   * @param {number} amount - Reputation points to add; ignored if <= 0 or non-finite.
   * @param {string} [reason='reward'] - Optional reason tag.
   * @returns {number} Updated total reputation points.
   */
  function addRep(amount, reason = 'reward') {
    void reason;
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      return rep;
    }
    const prevLevel = getLevel();
    rep += amount;
    const level = getLevel();

    emitRepChanged(amount, level);

    if (level > prevLevel && bus && typeof bus.emit === 'function') {
      bus.emit(EVENTS.NOTIFICATION, {
        id: `rep_level_${level}`,
        title: `¡Nivel ${level} Alcanzado!`,
        message: 'Tu reputación callejera ha subido. Nuevos eventos disponibles en el mapa.',
        kind: 'unlock',
        durationMs: 4200,
      });
    }

    return rep;
  }

  /**
   * Resets reputation back to CONFIG.ECONOMY.INITIAL_REP.
   */
  function reset() {
    const prev = rep;
    rep = CONFIG.ECONOMY.INITIAL_REP;
    emitRepChanged(rep - prev, getLevel());
  }

  /**
   * Handles EVENTS.RACE_FINISH to credit podium reputation rewards.
   * @param {{ rewardRep?: number }} [payload] - Race finish payload.
   */
  function onRaceFinish(payload) {
    if (payload && typeof payload.rewardRep === 'number' && payload.rewardRep > 0) {
      addRep(payload.rewardRep, 'race_reward');
    }
  }

  /**
   * Initializes the reputation system with the shared game context.
   * @param {object} ctx - Shared engine GameContext.
   */
  function init(ctx) {
    if (unsubRaceFinish) {
      unsubRaceFinish();
      unsubRaceFinish = null;
    }
    bus = (ctx && ctx.bus) || null;
    if (bus && typeof bus.on === 'function') {
      unsubRaceFinish = bus.on(EVENTS.RACE_FINISH, onRaceFinish);
    }
  }

  /**
   * Fixed-step update hook (no-op, zero allocations).
   * @param {number} dt - Fixed timestep in seconds (s).
   */
  function update(dt) {
    void dt;
  }

  /**
   * Detaches EventBus listeners.
   */
  function dispose() {
    if (unsubRaceFinish) {
      unsubRaceFinish();
      unsubRaceFinish = null;
    }
    bus = null;
  }

  return {
    init,
    update,
    dispose,
    getRep,
    getLevel,
    getProgressToNextLevel,
    addRep,
    reset,
  };
}
