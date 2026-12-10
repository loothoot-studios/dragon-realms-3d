import { EVENTS } from '../core/events.js';
import { GAME_STATES } from '../core/gameState.js';

const MAX_POINTERS = 16;

const ACTION_LEFT = 0;
const ACTION_RIGHT = 1;
const ACTION_THROTTLE = 2;
const ACTION_BRAKE = 3;
const ACTION_HANDBRAKE = 4;
const ACTION_NITRO = 5;
const ACTION_INTERACT = 6;
const ACTION_SHIFT_UP = 7;
const ACTION_SHIFT_DOWN = 8;
const ACTION_COUNT = 9;

/**
 * Detects whether the current environment defaults to touch controls.
 * Supports ?touch=1 / ?touch=0 URL overrides.
 * @returns {boolean}
 */
function detectInitialTouchVisibility() {
  if (typeof window === 'undefined') return false;
  const search = window.location ? window.location.search : '';
  const params = new URLSearchParams(search);
  const touchParam = params.get('touch');
  if (touchParam === '1') return true;
  if (touchParam === '0') return false;

  const hasTouchStart = 'ontouchstart' in window;
  const maxTouch = typeof navigator !== 'undefined' ? navigator.maxTouchPoints || 0 : 0;
  const coarsePointer =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(pointer: coarse)').matches;

  return hasTouchStart || maxTouch > 0 || coarsePointer;
}

/**
 * Creates the multi-touch driving controls system for #touch-controls.
 * Tracks multiple simultaneous pointers via PointerEvent without per-frame allocations.
 * @returns {{
 *   init: (ctx: object) => void,
 *   update: (dt: number) => void,
 *   render: (alpha: number) => void,
 *   dispose: () => void,
 *   setVisible: (visible: boolean) => boolean,
 *   isVisible: () => boolean,
 *   toggle: () => boolean
 * }} TouchControls GameSystem instance.
 */
export function createTouchControls() {
  /** @type {object | null} */
  let ctx = null;
  /** @type {HTMLElement | null} */
  let container = null;
  /** @type {HTMLDivElement | null} */
  let dragShiftRowEl = null;

  /** @type {Array<HTMLButtonElement | null>} */
  const buttons = new Array(ACTION_COUNT).fill(null);
  const prevPressed = new Uint8Array(ACTION_COUNT);
  const actionCounts = new Int8Array(ACTION_COUNT);

  const pointerIds = new Int32Array(MAX_POINTERS);
  const pointerActions = new Int8Array(MAX_POINTERS);
  pointerIds.fill(-1);
  pointerActions.fill(-1);

  const touchPayload = {
    throttle: 0,
    brake: 0,
    steer: 0,
    handbrake: false,
    nitro: false,
    interact: false,
    shiftUp: false,
    shiftDown: false,
  };

  /** @type {Array<() => void>} */
  const unsubs = [];

  let userVisible = false;
  let stateAllowed = true;
  let currentlyVisible = false;
  let currentGameState = GAME_STATES.FREE_ROAM;
  let beaconUnlocked = false;
  let isDragRace = false;
  let dirty = false;

  /**
   * Recomputes actionCounts and touchPayload from active pointer slots,
   * updating button visual classes and ctx.input.setTouchState only on changes.
   */
  function recomputeState() {
    for (let a = 0; a < ACTION_COUNT; a++) {
      actionCounts[a] = 0;
    }

    for (let i = 0; i < MAX_POINTERS; i++) {
      if (pointerIds[i] !== -1) {
        const act = pointerActions[i];
        if (act >= 0 && act < ACTION_COUNT) {
          actionCounts[act]++;
        }
      }
    }

    for (let a = 0; a < ACTION_COUNT; a++) {
      const pressed = actionCounts[a] > 0 ? 1 : 0;
      if (pressed !== prevPressed[a]) {
        prevPressed[a] = pressed;
        const btn = buttons[a];
        if (btn) {
          if (pressed) {
            btn.classList.add('is-pressed');
          } else {
            btn.classList.remove('is-pressed');
          }
        }
      }
    }

    const left = actionCounts[ACTION_LEFT] > 0 ? 1 : 0;
    const right = actionCounts[ACTION_RIGHT] > 0 ? 1 : 0;
    touchPayload.steer = right - left;
    touchPayload.throttle = actionCounts[ACTION_THROTTLE] > 0 ? 1 : 0;
    touchPayload.brake = actionCounts[ACTION_BRAKE] > 0 ? 1 : 0;
    touchPayload.handbrake = actionCounts[ACTION_HANDBRAKE] > 0;
    touchPayload.nitro = actionCounts[ACTION_NITRO] > 0;
    touchPayload.interact = actionCounts[ACTION_INTERACT] > 0;
    touchPayload.shiftUp = actionCounts[ACTION_SHIFT_UP] > 0;
    touchPayload.shiftDown = actionCounts[ACTION_SHIFT_DOWN] > 0;

    dirty = true;
    pushTouchState();
  }

  /**
   * Sends the preallocated touchPayload to ctx.input without allocations.
   */
  function pushTouchState() {
    if (!dirty || !ctx || !ctx.input || typeof ctx.input.setTouchState !== 'function') {
      return;
    }
    ctx.input.setTouchState(touchPayload);
    dirty = false;
  }

  /**
   * Releases pointers tied to a specific action index when a contextual button hides.
   * @param {number} actionIdx
   */
  function releaseActionPointers(actionIdx) {
    let changed = false;
    for (let i = 0; i < MAX_POINTERS; i++) {
      if (pointerIds[i] !== -1 && pointerActions[i] === actionIdx) {
        pointerIds[i] = -1;
        pointerActions[i] = -1;
        changed = true;
      }
    }
    if (changed) {
      recomputeState();
    }
  }

  /**
   * Clears all tracked pointers and resets touch input state to neutral.
   */
  function clearAllPointers() {
    let hadActive = false;
    for (let i = 0; i < MAX_POINTERS; i++) {
      if (pointerIds[i] !== -1) {
        pointerIds[i] = -1;
        pointerActions[i] = -1;
        hadActive = true;
      }
    }
    if (
      hadActive ||
      touchPayload.throttle ||
      touchPayload.brake ||
      touchPayload.steer ||
      touchPayload.handbrake ||
      touchPayload.nitro ||
      touchPayload.interact ||
      touchPayload.shiftUp ||
      touchPayload.shiftDown
    ) {
      recomputeState();
    }
  }

  /**
   * Applies effective container visibility based on user toggle and active game state.
   */
  function syncContainerVisibility() {
    const nextVisible = userVisible && stateAllowed;
    if (nextVisible === currentlyVisible && container) {
      return;
    }
    currentlyVisible = nextVisible;
    if (!currentlyVisible) {
      clearAllPointers();
    }
    if (container) {
      if (currentlyVisible) {
        container.classList.remove('is-hidden');
      } else {
        container.classList.add('is-hidden');
      }
    }
  }

  /**
   * Handles pointerdown on a touch button, tracking pointerId for multi-touch.
   * @param {PointerEvent} e
   */
  function onButtonPointerDown(e) {
    e.preventDefault();
    const target = /** @type {HTMLButtonElement & { _touchActionIdx?: number }} */ (e.currentTarget);
    const actionIdx = target && target._touchActionIdx !== undefined ? target._touchActionIdx : -1;
    if (actionIdx < 0) return;

    const pid = e.pointerId | 0;
    let freeSlot = -1;
    for (let i = 0; i < MAX_POINTERS; i++) {
      if (pointerIds[i] === pid && pointerActions[i] === actionIdx) {
        return;
      }
      if (pointerIds[i] === -1 && freeSlot === -1) {
        freeSlot = i;
      }
    }

    if (freeSlot !== -1) {
      pointerIds[freeSlot] = pid;
      pointerActions[freeSlot] = actionIdx;
      recomputeState();
    }
  }

  /**
   * Handles pointerup, pointercancel, and pointerleave on a touch button.
   * @param {PointerEvent} e
   */
  function onButtonPointerRelease(e) {
    const target = /** @type {HTMLButtonElement & { _touchActionIdx?: number }} */ (e.currentTarget);
    const actionIdx = target && target._touchActionIdx !== undefined ? target._touchActionIdx : -1;
    const pid = e.pointerId | 0;
    let removed = false;

    for (let i = 0; i < MAX_POINTERS; i++) {
      if (pointerIds[i] === pid && (actionIdx < 0 || pointerActions[i] === actionIdx)) {
        pointerIds[i] = -1;
        pointerActions[i] = -1;
        removed = true;
      }
    }

    if (removed) {
      recomputeState();
    }
  }

  /**
   * Prevents native context menu on long touch press.
   * @param {Event} e
   */
  function onContextMenu(e) {
    e.preventDefault();
  }

  function onWindowBlur() {
    clearAllPointers();
  }

  function onVisibilityChange() {
    if (typeof document !== 'undefined' && document.hidden) {
      clearAllPointers();
    }
  }

  /**
   * Creates a touch button element and attaches multi-touch PointerEvent listeners.
   * @param {number} actionIdx
   * @param {string} actionName
   * @param {string} label
   * @param {string} extraClass
   * @param {string} ariaLabel
   * @returns {HTMLButtonElement}
   */
  function createTouchButton(actionIdx, actionName, label, extraClass, ariaLabel) {
    const btn = /** @type {HTMLButtonElement & { _touchActionIdx?: number }} */ (
      document.createElement('button')
    );
    btn.type = 'button';
    btn.className = 'touch-btn ' + extraClass;
    btn.setAttribute('data-action', actionName);
    btn.setAttribute('aria-label', ariaLabel);
    btn.textContent = label;
    btn._touchActionIdx = actionIdx;

    btn.addEventListener('pointerdown', onButtonPointerDown, { passive: false });
    btn.addEventListener('pointerup', onButtonPointerRelease);
    btn.addEventListener('pointercancel', onButtonPointerRelease);
    btn.addEventListener('pointerleave', onButtonPointerRelease);

    buttons[actionIdx] = btn;
    return btn;
  }

  /**
   * Syncs visibility of contextual COMPETIR button (FREE_ROAM unlocked beacon)
   * and Drag shift row (RACE with type === 'drag').
   */
  function syncContextualButtons() {
    const interactBtn = buttons[ACTION_INTERACT];
    const showInteract = currentGameState === GAME_STATES.FREE_ROAM && beaconUnlocked;
    if (interactBtn) {
      if (showInteract) {
        interactBtn.classList.remove('is-hidden');
      } else {
        interactBtn.classList.add('is-hidden');
        releaseActionPointers(ACTION_INTERACT);
      }
    }

    const showDragShifts = currentGameState === GAME_STATES.RACE && isDragRace;
    if (dragShiftRowEl) {
      if (showDragShifts) {
        dragShiftRowEl.classList.remove('is-hidden');
      } else {
        dragShiftRowEl.classList.add('is-hidden');
        releaseActionPointers(ACTION_SHIFT_UP);
        releaseActionPointers(ACTION_SHIFT_DOWN);
      }
    }
  }

  /**
   * Builds the touch button clusters once inside #touch-controls.
   */
  function buildDom() {
    if (!container) return;
    container.textContent = '';

    const leftCluster = document.createElement('div');
    leftCluster.className = 'touch-cluster touch-cluster-left';
    leftCluster.appendChild(
      createTouchButton(ACTION_LEFT, 'steer-left', '◀', 'touch-btn-steer', 'Girar a la izquierda')
    );
    leftCluster.appendChild(
      createTouchButton(ACTION_RIGHT, 'steer-right', '▶', 'touch-btn-steer', 'Girar a la derecha')
    );

    const rightCluster = document.createElement('div');
    rightCluster.className = 'touch-cluster touch-cluster-right';

    const interactBtn = createTouchButton(
      ACTION_INTERACT,
      'interact',
      'COMPETIR',
      'touch-btn-interact is-hidden',
      'Competir en carrera'
    );

    dragShiftRowEl = document.createElement('div');
    dragShiftRowEl.className = 'touch-row is-hidden';
    dragShiftRowEl.appendChild(
      createTouchButton(
        ACTION_SHIFT_DOWN,
        'shift-down',
        'MARCHA -',
        'touch-btn-shift-down',
        'Bajar marcha'
      )
    );
    dragShiftRowEl.appendChild(
      createTouchButton(
        ACTION_SHIFT_UP,
        'shift-up',
        'MARCHA +',
        'touch-btn-shift-up',
        'Subir marcha'
      )
    );

    const topRow = document.createElement('div');
    topRow.className = 'touch-row';
    topRow.appendChild(
      createTouchButton(ACTION_HANDBRAKE, 'handbrake', 'DRIFT', 'touch-btn-drift', 'Freno de mano y derrape')
    );
    topRow.appendChild(
      createTouchButton(ACTION_NITRO, 'nitro', 'NITRO', 'touch-btn-nitro', 'Activar nitro')
    );

    const bottomRow = document.createElement('div');
    bottomRow.className = 'touch-row';
    bottomRow.appendChild(
      createTouchButton(ACTION_BRAKE, 'brake', 'FRENO', 'touch-btn-brake', 'Frenar o marcha atrás')
    );
    bottomRow.appendChild(
      createTouchButton(ACTION_THROTTLE, 'throttle', 'ACEL', 'touch-btn-throttle', 'Acelerar')
    );

    rightCluster.appendChild(interactBtn);
    rightCluster.appendChild(dragShiftRowEl);
    rightCluster.appendChild(topRow);
    rightCluster.appendChild(bottomRow);

    container.appendChild(leftCluster);
    container.appendChild(rightCluster);
    container.addEventListener('contextmenu', onContextMenu);
  }

  /**
   * Initializes touch controls in #touch-controls and binds EventBus + window listeners.
   * @param {object} context - Shared game context (ctx).
   */
  function init(context) {
    ctx = context;
    userVisible = detectInitialTouchVisibility();
    currentGameState =
      ctx && ctx.state && typeof ctx.state.getState === 'function'
        ? ctx.state.getState()
        : GAME_STATES.FREE_ROAM;
    stateAllowed =
      currentGameState === GAME_STATES.FREE_ROAM || currentGameState === GAME_STATES.RACE;
    beaconUnlocked = false;
    isDragRace = false;

    const rm = ctx && typeof ctx.getSystem === 'function' ? ctx.getSystem('raceManager') : null;
    const rState =
      rm && typeof rm.getActiveRaceState === 'function' ? rm.getActiveRaceState() : null;
    if (rState && rState.active && rState.type === 'drag') {
      isDragRace = true;
    }

    if (typeof document !== 'undefined') {
      container = document.getElementById('touch-controls');
      buildDom();
      document.addEventListener('visibilitychange', onVisibilityChange);
    }

    if (typeof window !== 'undefined') {
      window.addEventListener('blur', onWindowBlur);
    }

    const bus = ctx && ctx.bus;
    if (bus && typeof bus.on === 'function') {
      unsubs.push(
        bus.on(EVENTS.STATE_CHANGED, (payload) => {
          if (!payload || !payload.current) return;
          currentGameState = payload.current;
          stateAllowed =
            currentGameState === GAME_STATES.FREE_ROAM ||
            currentGameState === GAME_STATES.RACE;
          if (currentGameState === GAME_STATES.FREE_ROAM) {
            isDragRace = false;
          }
          syncContainerVisibility();
          syncContextualButtons();
        })
      );

      unsubs.push(
        bus.on(EVENTS.RACE_AVAILABLE, (payload) => {
          beaconUnlocked = Boolean(payload && !payload.locked);
          syncContextualButtons();
        })
      );

      unsubs.push(
        bus.on(EVENTS.RACE_START, (payload) => {
          beaconUnlocked = false;
          isDragRace = Boolean(payload && payload.type === 'drag');
          syncContextualButtons();
        })
      );

      unsubs.push(
        bus.on(EVENTS.RACE_FINISH, () => {
          isDragRace = false;
          syncContextualButtons();
        })
      );

      unsubs.push(
        bus.on(EVENTS.RACE_ABORT, () => {
          isDragRace = false;
          syncContextualButtons();
        })
      );
    }

    currentlyVisible = !userVisible || !stateAllowed;
    syncContainerVisibility();
    syncContextualButtons();
    recomputeState();
  }

  /**
   * Fixed-step update hook (zero allocations).
   * @param {number} dt - Fixed step duration in seconds.
   */
  function update(dt) {
    void dt;
    if (dirty) {
      pushTouchState();
    }
  }

  /**
   * Render hook (no-op, zero allocations).
   * @param {number} alpha - Interpolation factor in [0, 1).
   */
  function render(alpha) {
    void alpha;
  }

  /**
   * Explicitly shows or hides the touch controls overlay.
   * @param {boolean} visible - Desired visibility.
   * @returns {boolean} Resulting effective visibility.
   */
  function setVisible(visible) {
    userVisible = Boolean(visible);
    syncContainerVisibility();
    return currentlyVisible;
  }

  /**
   * Returns whether touch controls are currently visible.
   * @returns {boolean}
   */
  function isVisible() {
    return currentlyVisible;
  }

  /**
   * Toggles touch controls visibility (used by desktop toggle button).
   * @returns {boolean} New effective visibility state.
   */
  function toggle() {
    return setVisible(!userVisible);
  }

  /**
   * Removes all listeners, clears touch input state, and cleans up DOM nodes.
   */
  function dispose() {
    clearAllPointers();

    for (let i = 0; i < unsubs.length; i++) {
      unsubs[i]();
    }
    unsubs.length = 0;

    for (let i = 0; i < ACTION_COUNT; i++) {
      const btn = buttons[i];
      if (btn) {
        btn.removeEventListener('pointerdown', onButtonPointerDown);
        btn.removeEventListener('pointerup', onButtonPointerRelease);
        btn.removeEventListener('pointercancel', onButtonPointerRelease);
        btn.removeEventListener('pointerleave', onButtonPointerRelease);
        buttons[i] = null;
      }
    }

    if (container) {
      container.removeEventListener('contextmenu', onContextMenu);
      container.classList.remove('is-hidden');
      container.textContent = '';
      container = null;
    }
    dragShiftRowEl = null;

    if (typeof window !== 'undefined') {
      window.removeEventListener('blur', onWindowBlur);
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }

    ctx = null;
  }

  return { init, update, render, dispose, setVisible, isVisible, toggle };
}
