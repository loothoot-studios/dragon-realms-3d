/**
 * Generic object pool with zero allocations during steady-state acquire/release.
 */

/**
 * Creates a reusable object pool.
 * @template T
 * @param {object} options
 * @param {() => T} options.create - Factory creating a new item when pool is empty.
 * @param {(item: T) => void} [options.reset] - Optional reset hook called when releasing an item.
 * @param {number} [options.initialSize=0] - Number of items to preallocate immediately.
 * @returns {{
 *   acquire: () => T,
 *   release: (item: T) => boolean,
 *   releaseAll: () => void,
 *   activeCount: () => number,
 *   freeCount: () => number
 * }} Object pool API.
 */
export function createPool({ create, reset, initialSize = 0 }) {
  if (typeof create !== 'function') {
    throw new TypeError('createPool requires a create() factory function');
  }

  /** @type {T[]} */
  const free = [];
  /** @type {T[]} */
  const active = [];

  for (let i = 0; i < initialSize; i++) {
    free.push(create());
  }

  /**
   * Acquires an item from the pool or allocates one if none are free.
   * @returns {T}
   */
  function acquire() {
    const item = free.length > 0 ? free.pop() : create();
    active.push(item);
    return item;
  }

  /**
   * Releases an active item back into the pool and invokes reset(item) if provided.
   * @param {T} item - Active item to return.
   * @returns {boolean} True if item was active and released, false otherwise.
   */
  function release(item) {
    let foundIdx = -1;
    for (let i = active.length - 1; i >= 0; i--) {
      if (active[i] === item) {
        foundIdx = i;
        break;
      }
    }
    if (foundIdx === -1) return false;

    const lastIdx = active.length - 1;
    if (foundIdx !== lastIdx) {
      active[foundIdx] = active[lastIdx];
    }
    active.pop();

    if (reset) {
      reset(item);
    }
    free.push(item);
    return true;
  }

  /**
   * Releases all currently active items back into the free pool.
   */
  function releaseAll() {
    while (active.length > 0) {
      const item = active.pop();
      if (reset) {
        reset(item);
      }
      free.push(item);
    }
  }

  /**
   * Returns the number of currently active items.
   * @returns {number}
   */
  function activeCount() {
    return active.length;
  }

  /**
   * Returns the number of currently free pooled items.
   * @returns {number}
   */
  function freeCount() {
    return free.length;
  }

  return { acquire, release, releaseAll, activeCount, freeCount };
}
