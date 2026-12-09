import { EVENTS } from './events.js';

/**
 * Frozen catalog of valid high-level game states.
 */
export const GAME_STATES = Object.freeze({
  FREE_ROAM: 'FREE_ROAM',
  RACE: 'RACE',
  GARAGE: 'GARAGE',
  MENU: 'MENU',
  MAP: 'MAP',
});

/**
 * Checks whether a state value belongs to GAME_STATES.
 * @param {string} state
 * @returns {boolean}
 */
function isValidState(state) {
  return (
    state === GAME_STATES.FREE_ROAM ||
    state === GAME_STATES.RACE ||
    state === GAME_STATES.GARAGE ||
    state === GAME_STATES.MENU ||
    state === GAME_STATES.MAP
  );
}

/**
 * Creates the centralized game state machine.
 * Emits EVENTS.STATE_CHANGED on transitions.
 * @param {{ emit: (event: string, payload?: any) => void }} bus - EventBus instance.
 * @param {string} [initialState=GAME_STATES.FREE_ROAM] - Initial valid game state.
 * @returns {{
 *   getState: () => string,
 *   getPreviousState: () => string | null,
 *   setState: (nextState: string, meta?: any) => boolean,
 *   is: (state: string) => boolean
 * }} GameState API.
 */
export function createGameState(bus, initialState = GAME_STATES.FREE_ROAM) {
  if (!isValidState(initialState)) {
    throw new Error(`Invalid initial game state: ${String(initialState)}`);
  }

  let current = initialState;
  /** @type {string | null} */
  let previous = null;

  /**
   * Returns the current active game state.
   * @returns {string}
   */
  function getState() {
    return current;
  }

  /**
   * Returns the previous game state before the last transition, or null.
   * @returns {string | null}
   */
  function getPreviousState() {
    return previous;
  }

  /**
   * Transitions to nextState if valid and different from the current state.
   * Emits EVENTS.STATE_CHANGED with { prev, current, meta }.
   * @param {string} nextState - Target state from GAME_STATES.
   * @param {*} [meta=null] - Optional metadata describing transition context.
   * @returns {boolean} True if transition occurred, false if state was already active.
   */
  function setState(nextState, meta = null) {
    if (!isValidState(nextState)) {
      throw new Error(`Invalid target game state: ${String(nextState)}`);
    }
    if (nextState === current) {
      return false;
    }
    const prev = current;
    previous = prev;
    current = nextState;
    if (bus && typeof bus.emit === 'function') {
      bus.emit(EVENTS.STATE_CHANGED, { prev, current, meta });
    }
    return true;
  }

  /**
   * Checks whether state matches the current active state.
   * @param {string} state - State identifier from GAME_STATES.
   * @returns {boolean}
   */
  function is(state) {
    return current === state;
  }

  return { getState, getPreviousState, setState, is };
}
