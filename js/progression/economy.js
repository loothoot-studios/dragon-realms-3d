/**
 * Player cash economy system for Midnight Districts.
 * Credits race winnings via EVENTS.RACE_FINISH and validates spending.
 * Pure JS module importing exclusively from js/core/*.
 */

import { CONFIG } from '../core/config.js';
import { EVENTS } from '../core/events.js';

/**
 * Creates the player economy system registered as 'economy'.
 * @returns {{
 *   init: (ctx: object) => void,
 *   update: (dt: number) => void,
 *   dispose: () => void,
 *   getBalance: () => number,
 *   addMoney: (amount: number, reason?: string) => number,
 *   spend: (amount: number, reason?: string) => boolean,
 *   reset: () => void
 * }} Economy system API.
 */
export function createEconomy() {
  let balance = CONFIG.ECONOMY.INITIAL_MONEY;
  /** @type {object | null} */
  let bus = null;
  /** @type {(() => void) | null} */
  let unsubRaceFinish = null;

  /**
   * Emits EVENTS.MONEY_CHANGED when an EventBus is attached.
   * @param {number} delta - Signed currency delta ($).
   * @param {string} reason - Reason tag for the transaction.
   */
  function emitMoneyChanged(delta, reason) {
    if (bus && typeof bus.emit === 'function') {
      bus.emit(EVENTS.MONEY_CHANGED, {
        balance,
        delta,
        reason,
      });
    }
  }

  /**
   * Returns the current player cash balance ($).
   * @returns {number} Current balance in dollars ($).
   */
  function getBalance() {
    return balance;
  }

  /**
   * Adds positive cash to the player's balance and emits EVENTS.MONEY_CHANGED.
   * @param {number} amount - Amount to credit ($); ignored if <= 0 or non-finite.
   * @param {string} [reason='reward'] - Transaction reason identifier.
   * @returns {number} Updated balance ($).
   */
  function addMoney(amount, reason = 'reward') {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) {
      return balance;
    }
    balance += amount;
    emitMoneyChanged(amount, reason);
    return balance;
  }

  /**
   * Attempts to spend `amount` from the player's balance.
   * Emits EVENTS.MONEY_CHANGED on success; leaves balance untouched if insufficient.
   * @param {number} amount - Non-negative cost ($).
   * @param {string} [reason='purchase'] - Transaction reason identifier.
   * @returns {boolean} True if purchase succeeded, false otherwise.
   */
  function spend(amount, reason = 'purchase') {
    if (typeof amount !== 'number' || !Number.isFinite(amount) || amount < 0) {
      return false;
    }
    if (balance < amount) {
      return false;
    }
    balance -= amount;
    const delta = amount === 0 ? 0 : -amount;
    emitMoneyChanged(delta, reason);
    return true;
  }

  /**
   * Resets player balance back to CONFIG.ECONOMY.INITIAL_MONEY.
   */
  function reset() {
    const prev = balance;
    balance = CONFIG.ECONOMY.INITIAL_MONEY;
    emitMoneyChanged(balance - prev, 'reset');
  }

  /**
   * Handles EVENTS.RACE_FINISH to credit podium cash rewards.
   * @param {{ rewardMoney?: number }} [payload] - Race finish payload.
   */
  function onRaceFinish(payload) {
    if (payload && typeof payload.rewardMoney === 'number' && payload.rewardMoney > 0) {
      addMoney(payload.rewardMoney, 'race_reward');
    }
  }

  /**
   * Initializes the economy system with the shared game context.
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
    getBalance,
    addMoney,
    spend,
    reset,
  };
}
