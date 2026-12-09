/**
 * Deterministic Mulberry32 PRNG and spatial coordinate hashing utilities.
 */

/**
 * Hashes a string into an unsigned 32-bit integer (FNV-1a).
 * @param {string} str - Input string.
 * @returns {number} Unsigned 32-bit hash.
 */
function hashString(str) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Mixes integer chunk coordinates and a world seed into a deterministic 32-bit chunk seed.
 * @param {number} cx - Chunk X coordinate (integer index).
 * @param {number} cz - Chunk Z coordinate (integer index).
 * @param {number} [seed=0] - Base world seed.
 * @returns {number} Unsigned 32-bit deterministic seed.
 */
export function hashCoords(cx, cz, seed = 0) {
  let h = (seed | 0) ^ 0x9e3779b9;
  h = Math.imul(h ^ (cx | 0), 0x85ebca6b);
  h = (h ^ (h >>> 13)) >>> 0;
  h = Math.imul(h ^ (cz | 0), 0xc2b2ae35);
  h = (h ^ (h >>> 16)) >>> 0;
  h = Math.imul(h ^ (h >>> 15), 0x27d4eb2f);
  return (h ^ (h >>> 15)) >>> 0;
}

/**
 * Creates a deterministic Mulberry32 PRNG instance.
 * @param {number} [seed=1337420] - Initial 32-bit seed.
 * @returns {{
 *   next: () => number,
 *   range: (min: number, max: number) => number,
 *   int: (min: number, max: number) => number,
 *   bool: (prob?: number) => boolean,
 *   pick: <T>(arr: T[]) => T | undefined,
 *   fork: (salt?: string | number) => any,
 *   getSeed: () => number
 * }} Deterministic PRNG API.
 */
export function createRng(seed = 1337420) {
  const baseSeed = seed >>> 0;
  let state = baseSeed;
  let forkCounter = 0;

  /**
   * Advances state and returns next unsigned 32-bit integer.
   * @returns {number}
   */
  function nextUint32() {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return (t ^ (t >>> 14)) >>> 0;
  }

  /**
   * Returns a deterministic float in [0, 1).
   * @returns {number}
   */
  function next() {
    return nextUint32() / 4294967296;
  }

  /**
   * Returns a deterministic float in [min, max).
   * @param {number} min - Lower bound (inclusive).
   * @param {number} max - Upper bound (exclusive).
   * @returns {number}
   */
  function range(min, max) {
    return min + next() * (max - min);
  }

  /**
   * Returns a deterministic integer in [min, max] (inclusive).
   * @param {number} min - Minimum integer (inclusive).
   * @param {number} max - Maximum integer (inclusive).
   * @returns {number}
   */
  function int(min, max) {
    const lo = Math.ceil(Math.min(min, max));
    const hi = Math.floor(Math.max(min, max));
    return Math.floor(next() * (hi - lo + 1)) + lo;
  }

  /**
   * Returns true with probability prob in [0, 1].
   * @param {number} [prob=0.5] - Probability of returning true.
   * @returns {boolean}
   */
  function bool(prob = 0.5) {
    return next() < prob;
  }

  /**
   * Picks a deterministic element from an array without mutating it.
   * @template T
   * @param {T[]} arr - Source array.
   * @returns {T | undefined} Selected element, or undefined if empty.
   */
  function pick(arr) {
    if (!arr || arr.length === 0) return undefined;
    return arr[Math.floor(next() * arr.length)];
  }

  /**
   * Derives a child deterministic PRNG using baseSeed and salt without altering parent state.
   * If salt is omitted, uses an internal monotonic fork counter.
   * @param {string | number} [salt] - Domain or coordinate salt.
   * @returns {ReturnType<typeof createRng>} Child RNG instance.
   */
  function fork(salt) {
    let saltHash;
    if (salt === undefined) {
      forkCounter = (forkCounter + 1) | 0;
      saltHash = forkCounter >>> 0;
    } else if (typeof salt === 'string') {
      saltHash = hashString(salt);
    } else {
      saltHash = salt | 0;
    }
    return createRng(hashCoords(saltHash, baseSeed, 0x517cc1b7));
  }

  /**
   * Returns the initial 32-bit unsigned seed of this RNG.
   * @returns {number}
   */
  function getSeed() {
    return baseSeed;
  }

  return { next, range, int, bool, pick, fork, getSeed };
}
