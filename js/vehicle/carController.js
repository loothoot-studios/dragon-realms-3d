/**
 * Player vehicle controller system ('playerCar').
 * Thin backward-compatible wrapper around createCar() with player defaults.
 * Units: meters (m), seconds (s), m/s, radians (rad).
 */

import { createCar } from './carFactory.js';

/**
 * Creates the player vehicle GameSystem controller ('playerCar').
 * Delegates directly to createCar() while preserving 100% Hito 1 backward compatibility.
 * @param {object} [options]
 * @param {string} [options.id='player'] - Unique vehicle identifier.
 * @param {boolean} [options.isPlayer=true] - Whether this controller reads ctx.input.
 * @param {object} [options.stats] - Optional initial stats or modifiers.
 * @param {object} [options.visual] - Optional initial visual preset.
 * @param {'auto' | 'manual'} [options.transmissionMode='auto'] - Initial gearbox mode.
 * @returns {ReturnType<typeof createCar>} CarSystem API.
 */
export function createPlayerCar(options = {}) {
  const opts = options || {};
  return createCar({
    ...opts,
    id: opts.id || 'player',
    isPlayer: opts.isPlayer !== undefined ? Boolean(opts.isPlayer) : true,
  });
}
