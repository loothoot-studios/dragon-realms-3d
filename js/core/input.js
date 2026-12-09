/**
 * Unified input system (keyboard, Gamepad API, and touch controls) at fixed step.
 * Action convention:
 *   throttle: 0..1, brake: 0..1, steer: -1 (left) .. +1 (right),
 *   handbrake/nitro/interact/pause/map/debug/shiftUp/shiftDown/mute: boolean.
 */

const EDGE_ACTIONS = [
  'interact',
  'pause',
  'map',
  'debug',
  'handbrake',
  'nitro',
  'shiftUp',
  'shiftDown',
  'mute',
];

/**
 * Clamps a numeric value to [min, max].
 * @param {number} v
 * @param {number} min
 * @param {number} max
 * @returns {number}
 */
function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Creates the unified input handler.
 * @param {object} [bus] - Optional EventBus instance.
 * @returns {{
 *   update: () => void,
 *   getActions: () => {
 *     throttle: number,
 *     brake: number,
 *     steer: number,
 *     handbrake: boolean,
 *     nitro: boolean,
 *     interact: boolean,
 *     pause: boolean,
 *     map: boolean,
 *     debug: boolean,
 *     shiftUp: boolean,
 *     shiftDown: boolean,
 *     mute: boolean
 *   },
 *   consumeEdge: (actionName: string) => boolean,
 *   setTouchState: (partial: {
 *     throttle?: number,
 *     brake?: number,
 *     steer?: number,
 *     handbrake?: boolean,
 *     nitro?: boolean,
 *     interact?: boolean,
 *     pause?: boolean,
 *     map?: boolean,
 *     shiftUp?: boolean,
 *     shiftDown?: boolean,
 *     mute?: boolean
 *   }) => void,
 *   dispose: () => void
 * }} Input system API.
 */
export function createInput(bus) {
  void bus;

  /** @type {Record<string, boolean>} */
  const keysDown = Object.create(null);

  const latchedKeys = {
    interact: false,
    pause: false,
    map: false,
    debug: false,
    shiftUp: false,
    shiftDown: false,
    mute: false,
  };

  const touchState = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    nitro: false,
    interact: false,
    pause: false,
    map: false,
    shiftUp: false,
    shiftDown: false,
    mute: false,
  };

  const actions = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    nitro: false,
    interact: false,
    pause: false,
    map: false,
    debug: false,
    shiftUp: false,
    shiftDown: false,
    mute: false,
  };

  const prevActions = {
    handbrake: false,
    nitro: false,
    interact: false,
    pause: false,
    map: false,
    debug: false,
    shiftUp: false,
    shiftDown: false,
    mute: false,
  };

  const edges = {
    handbrake: false,
    nitro: false,
    interact: false,
    pause: false,
    map: false,
    debug: false,
    shiftUp: false,
    shiftDown: false,
    mute: false,
  };

  const gpScratch = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    nitro: false,
    interact: false,
    pause: false,
    map: false,
    shiftUp: false,
    shiftDown: false,
  };

  const hasDom = typeof window !== 'undefined' && typeof document !== 'undefined';

  /**
   * Checks whether event target is an editable field where keys should not be captured.
   * @param {EventTarget | null} target
   * @returns {boolean}
   */
  function isEditableTarget(target) {
    if (!target || typeof target !== 'object') return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || Boolean(target.isContentEditable);
  }

  /**
   * @param {KeyboardEvent} e
   */
  function onKeyDown(e) {
    if (isEditableTarget(e.target)) return;
    const code = e.code;
    keysDown[code] = true;

    if (!e.repeat) {
      if (code === 'KeyE' || code === 'Enter') latchedKeys.interact = true;
      else if (code === 'Escape' || code === 'KeyP') latchedKeys.pause = true;
      else if (code === 'KeyM') latchedKeys.map = true;
      else if (code === 'F3') latchedKeys.debug = true;
      else if (code === 'KeyQ' || code === 'Period' || code === 'BracketRight') latchedKeys.shiftUp = true;
      else if (code === 'KeyZ' || code === 'Comma' || code === 'BracketLeft') latchedKeys.shiftDown = true;
      else if (code === 'KeyU') latchedKeys.mute = true;
    }

    if (
      code === 'ArrowUp' ||
      code === 'ArrowDown' ||
      code === 'ArrowLeft' ||
      code === 'ArrowRight' ||
      code === 'Space' ||
      code === 'F3'
    ) {
      e.preventDefault();
    }
  }

  /**
   * @param {KeyboardEvent} e
   */
  function onKeyUp(e) {
    keysDown[e.code] = false;
  }

  /**
   * Clears held keyboard state when window loses focus.
   */
  function clearKeys() {
    const codes = Object.keys(keysDown);
    for (let i = 0; i < codes.length; i++) {
      keysDown[codes[i]] = false;
    }
  }

  function onVisibilityChange() {
    if (typeof document !== 'undefined' && document.hidden) {
      clearKeys();
    }
  }

  if (hasDom) {
    window.addEventListener('keydown', onKeyDown, { passive: false });
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', clearKeys);
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  /**
   * Polls the first connected Gamepad into gpScratch without allocating.
   */
  function readGamepad() {
    gpScratch.throttle = 0;
    gpScratch.brake = 0;
    gpScratch.steer = 0;
    gpScratch.handbrake = false;
    gpScratch.nitro = false;
    gpScratch.interact = false;
    gpScratch.pause = false;
    gpScratch.map = false;
    gpScratch.shiftUp = false;
    gpScratch.shiftDown = false;

    if (typeof navigator === 'undefined' || typeof navigator.getGamepads !== 'function') {
      return;
    }

    const pads = navigator.getGamepads();
    if (!pads) return;

    let gp = null;
    for (let i = 0; i < pads.length; i++) {
      if (pads[i] && pads[i].connected) {
        gp = pads[i];
        break;
      }
    }
    if (!gp) return;

    const axes = gp.axes;
    if (axes && axes.length > 0) {
      const rawX = axes[0] || 0;
      const absX = rawX < 0 ? -rawX : rawX;
      const deadzone = 0.15;
      if (absX > deadzone) {
        const scaled = (absX - deadzone) / (1 - deadzone);
        gpScratch.steer = rawX < 0 ? -clamp(scaled, 0, 1) : clamp(scaled, 0, 1);
      }
    }

    const buttons = gp.buttons;
    if (!buttons) return;

    if (buttons[7]) gpScratch.throttle = clamp(buttons[7].value || 0, 0, 1);
    if (buttons[6]) gpScratch.brake = clamp(buttons[6].value || 0, 0, 1);
    if (buttons[14] && buttons[14].pressed) gpScratch.steer = -1;
    else if (buttons[15] && buttons[15].pressed) gpScratch.steer = 1;

    gpScratch.handbrake = Boolean(buttons[0] && buttons[0].pressed);
    gpScratch.nitro = Boolean(buttons[2] && buttons[2].pressed);
    gpScratch.interact = Boolean(buttons[3] && buttons[3].pressed);
    gpScratch.pause = Boolean(buttons[9] && buttons[9].pressed);
    gpScratch.map = Boolean(buttons[8] && buttons[8].pressed);
    gpScratch.shiftUp = Boolean(buttons[5] && buttons[5].pressed);
    gpScratch.shiftDown = Boolean(buttons[4] && buttons[4].pressed);
  }

  /**
   * Updates unified actions and rising-edge flags for one fixed step (zero allocations).
   */
  function update() {
    readGamepad();

    const kbThrottle = keysDown.KeyW || keysDown.ArrowUp ? 1 : 0;
    const kbBrake = keysDown.KeyS || keysDown.ArrowDown ? 1 : 0;
    const kbLeft = keysDown.KeyA || keysDown.ArrowLeft ? 1 : 0;
    const kbRight = keysDown.KeyD || keysDown.ArrowRight ? 1 : 0;
    const kbSteer = kbRight - kbLeft;

    const kbHandbrake = Boolean(keysDown.Space);
    const kbNitro = Boolean(keysDown.ShiftLeft || keysDown.ShiftRight || keysDown.KeyN);
    const kbInteract = Boolean(keysDown.KeyE || keysDown.Enter);
    const kbPause = Boolean(keysDown.Escape || keysDown.KeyP);
    const kbMap = Boolean(keysDown.KeyM);
    const kbDebug = Boolean(keysDown.F3);
    const kbShiftUp = Boolean(keysDown.KeyQ || keysDown.Period || keysDown.BracketRight);
    const kbShiftDown = Boolean(keysDown.KeyZ || keysDown.Comma || keysDown.BracketLeft);
    const kbMute = Boolean(keysDown.KeyU);

    actions.throttle = clamp(
      Math.max(kbThrottle, gpScratch.throttle, touchState.throttle),
      0,
      1
    );
    actions.brake = clamp(
      Math.max(kbBrake, gpScratch.brake, touchState.brake),
      0,
      1
    );
    actions.steer = clamp(kbSteer + gpScratch.steer + touchState.steer, -1, 1);

    actions.handbrake = kbHandbrake || gpScratch.handbrake || touchState.handbrake;
    actions.nitro = kbNitro || gpScratch.nitro || touchState.nitro;
    actions.interact = kbInteract || gpScratch.interact || touchState.interact;
    actions.pause = kbPause || gpScratch.pause || touchState.pause;
    actions.map = kbMap || gpScratch.map || touchState.map;
    actions.debug = kbDebug;
    actions.shiftUp = kbShiftUp || gpScratch.shiftUp || touchState.shiftUp;
    actions.shiftDown = kbShiftDown || gpScratch.shiftDown || touchState.shiftDown;
    actions.mute = kbMute || touchState.mute;

    for (let i = 0; i < EDGE_ACTIONS.length; i++) {
      const name = EDGE_ACTIONS[i];
      const curr = actions[name];
      const wasLatched = name in latchedKeys ? latchedKeys[name] : false;
      edges[name] = Boolean((curr && !prevActions[name]) || wasLatched);
      prevActions[name] = curr;
      if (name in latchedKeys) {
        latchedKeys[name] = false;
      }
    }
  }

  /**
   * Returns the preallocated current actions object (do not mutate externally).
   * @returns {typeof actions}
   */
  function getActions() {
    return actions;
  }

  /**
   * Returns true once if the specified boolean action triggered a rising edge on this step,
   * then clears that edge so subsequent callers do not double-trigger.
   * @param {string} actionName - Action identifier (e.g. 'interact', 'pause', 'map', 'debug', 'shiftUp', 'shiftDown', 'mute').
   * @returns {boolean}
   */
  function consumeEdge(actionName) {
    if (!edges[actionName]) return false;
    edges[actionName] = false;
    return true;
  }

  /**
   * Updates touch input overlay state (called by ui/touchControls.js or ui/raceUI.js).
   * @param {object} partial - Partial touch input values.
   */
  function setTouchState(partial) {
    if (!partial || typeof partial !== 'object') return;
    if (partial.throttle !== undefined) touchState.throttle = clamp(partial.throttle, 0, 1);
    if (partial.brake !== undefined) touchState.brake = clamp(partial.brake, 0, 1);
    if (partial.steer !== undefined) touchState.steer = clamp(partial.steer, -1, 1);
    if (partial.handbrake !== undefined) touchState.handbrake = Boolean(partial.handbrake);
    if (partial.nitro !== undefined) touchState.nitro = Boolean(partial.nitro);
    if (partial.interact !== undefined) touchState.interact = Boolean(partial.interact);
    if (partial.pause !== undefined) touchState.pause = Boolean(partial.pause);
    if (partial.map !== undefined) touchState.map = Boolean(partial.map);
    if (partial.shiftUp !== undefined) touchState.shiftUp = Boolean(partial.shiftUp);
    if (partial.shiftDown !== undefined) touchState.shiftDown = Boolean(partial.shiftDown);
    if (partial.mute !== undefined) touchState.mute = Boolean(partial.mute);
  }

  /**
   * Removes all registered DOM event listeners.
   */
  function dispose() {
    if (!hasDom) return;
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', clearKeys);
    document.removeEventListener('visibilitychange', onVisibilityChange);
    clearKeys();
  }

  return { update, getActions, consumeEdge, setTouchState, dispose };
}
