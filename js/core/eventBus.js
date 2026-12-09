/**
 * Lightweight, allocation-free-on-emit synchronous EventBus for cross-domain messaging.
 */

/**
 * Creates an isolated EventBus instance.
 * @returns {{
 *   on: (event: string, handler: Function) => () => void,
 *   off: (event: string, handler: Function) => void,
 *   once: (event: string, handler: Function) => () => void,
 *   emit: (event: string, payload?: any) => void,
 *   clear: (event?: string) => void
 * }} EventBus API.
 */
export function createEventBus() {
  /** @type {Record<string, { handlers: Array<Function|null>, isOnce: Array<boolean>, depth: number, dirty: boolean }>} */
  const buckets = Object.create(null);

  /**
   * Gets or creates the listener bucket for an event.
   * @param {string} event
   */
  function getOrCreateBucket(event) {
    let bucket = buckets[event];
    if (!bucket) {
      bucket = {
        handlers: [],
        isOnce: [],
        depth: 0,
        dirty: false,
      };
      buckets[event] = bucket;
    }
    return bucket;
  }

  /**
   * Compacts null tombstones in-place without allocating arrays.
   * @param {{ handlers: Array<Function|null>, isOnce: Array<boolean>, depth: number, dirty: boolean }} bucket
   */
  function compactBucket(bucket) {
    const handlers = bucket.handlers;
    const isOnce = bucket.isOnce;
    let write = 0;
    for (let i = 0; i < handlers.length; i++) {
      if (handlers[i] !== null) {
        handlers[write] = handlers[i];
        isOnce[write] = isOnce[i];
        write++;
      }
    }
    handlers.length = write;
    isOnce.length = write;
    bucket.dirty = false;
  }

  /**
   * Registers a handler for an event and returns an unsubscribe function.
   * @param {string} event - Event key from EVENTS.
   * @param {Function} handler - Listener callback.
   * @returns {() => void} Unsubscribe callback.
   */
  function on(event, handler) {
    if (typeof handler !== 'function') {
      throw new TypeError('EventBus handler must be a function');
    }
    const bucket = getOrCreateBucket(event);
    bucket.handlers.push(handler);
    bucket.isOnce.push(false);
    let active = true;
    return function unsubscribe() {
      if (!active) return;
      active = false;
      off(event, handler);
    };
  }

  /**
   * Registers a one-time handler that auto-unsubscribes before execution.
   * @param {string} event - Event key from EVENTS.
   * @param {Function} handler - Listener callback.
   * @returns {() => void} Unsubscribe callback.
   */
  function once(event, handler) {
    if (typeof handler !== 'function') {
      throw new TypeError('EventBus handler must be a function');
    }
    const bucket = getOrCreateBucket(event);
    bucket.handlers.push(handler);
    bucket.isOnce.push(true);
    let active = true;
    return function unsubscribe() {
      if (!active) return;
      active = false;
      off(event, handler);
    };
  }

  /**
   * Removes a registered handler for an event. Safe to call during emit().
   * @param {string} event - Event key from EVENTS.
   * @param {Function} handler - Previously registered callback.
   */
  function off(event, handler) {
    const bucket = buckets[event];
    if (!bucket) return;
    const handlers = bucket.handlers;
    const isOnce = bucket.isOnce;
    const len = handlers.length;
    for (let i = 0; i < len; i++) {
      if (handlers[i] === handler) {
        if (bucket.depth > 0) {
          handlers[i] = null;
          isOnce[i] = false;
          bucket.dirty = true;
        } else {
          for (let j = i; j < len - 1; j++) {
            handlers[j] = handlers[j + 1];
            isOnce[j] = isOnce[j + 1];
          }
          handlers.length = len - 1;
          isOnce.length = len - 1;
        }
        return;
      }
    }
  }

  /**
   * Synchronously dispatches an event with zero allocations.
   * @param {string} event - Event key from EVENTS.
   * @param {*} [payload] - Optional event payload.
   */
  function emit(event, payload) {
    const bucket = buckets[event];
    if (!bucket) return;
    const handlers = bucket.handlers;
    const isOnce = bucket.isOnce;
    const len = handlers.length;
    if (len === 0) return;

    bucket.depth++;
    for (let i = 0; i < len; i++) {
      const fn = handlers[i];
      if (fn === null) continue;
      if (isOnce[i]) {
        handlers[i] = null;
        isOnce[i] = false;
        bucket.dirty = true;
      }
      fn(payload);
    }
    bucket.depth--;

    if (bucket.depth === 0 && bucket.dirty) {
      compactBucket(bucket);
    }
  }

  /**
   * Removes listeners for a single event, or all events if omitted.
   * @param {string} [event] - Optional event key.
   */
  function clear(event) {
    if (event !== undefined) {
      const bucket = buckets[event];
      if (!bucket) return;
      if (bucket.depth > 0) {
        for (let i = 0; i < bucket.handlers.length; i++) {
          bucket.handlers[i] = null;
          bucket.isOnce[i] = false;
        }
        bucket.dirty = true;
      } else {
        bucket.handlers.length = 0;
        bucket.isOnce.length = 0;
        bucket.dirty = false;
      }
      return;
    }

    const keys = Object.keys(buckets);
    for (let i = 0; i < keys.length; i++) {
      clear(keys[i]);
    }
  }

  return { on, off, once, emit, clear };
}
