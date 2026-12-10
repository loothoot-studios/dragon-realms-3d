/**
 * Neon toast notifications system ('notifications') mounted in #notification-root.
 * Uses a preallocated pool of DOM toast elements animated solely with transform and opacity.
 * Units: seconds (s), milliseconds (ms).
 */

import { EVENTS } from '../core/events.js';

const MAX_SLOTS = 3;
const QUEUE_CAPACITY = 12;
const DEFAULT_DURATION_SEC = 3.2;
const EXIT_ANIM_SEC = 0.2;

/**
 * Normalizes toast kind to one of the supported visual categories.
 * @param {string | undefined} kind
 * @returns {'info' | 'success' | 'warning' | 'unlock'}
 */
function normalizeKind(kind) {
  if (kind === 'success' || kind === 'warning' || kind === 'unlock') {
    return kind;
  }
  return 'info';
}

/**
 * Creates the Toast Notifications GameSystem.
 * @returns {{
 *   init: (ctx: object) => void,
 *   update: (dt: number) => void,
 *   render: (alpha: number) => void,
 *   dispose: () => void,
 *   notify: (payload: { id?: string, title: string, message: string, kind?: 'info' | 'success' | 'warning' | 'unlock', durationMs?: number }) => void
 * }} Notifications GameSystem instance.
 */
export function createNotifications() {
  /** @type {object | null} */
  let ctx = null;
  /** @type {HTMLElement | null} */
  let rootEl = null;

  /** @type {Array<() => void>} */
  const unsubs = [];

  /**
   * Preallocated DOM slots to avoid runtime element creation.
   * @type {Array<{
   *   active: boolean,
   *   exiting: boolean,
   *   remaining: number,
   *   id: string,
   *   kind: string,
   *   el: HTMLDivElement | null,
   *   titleEl: HTMLDivElement | null,
   *   msgEl: HTMLDivElement | null
   * }>}
   */
  const slots = new Array(MAX_SLOTS);
  for (let i = 0; i < MAX_SLOTS; i++) {
    slots[i] = {
      active: false,
      exiting: false,
      remaining: 0,
      id: '',
      kind: 'info',
      el: null,
      titleEl: null,
      msgEl: null,
    };
  }

  /**
   * Fixed-capacity ring buffer for queued toasts when all slots are busy.
   * @type {Array<{ id: string, title: string, message: string, kind: string, durationSec: number }>}
   */
  const queue = new Array(QUEUE_CAPACITY);
  for (let i = 0; i < QUEUE_CAPACITY; i++) {
    queue[i] = { id: '', title: '', message: '', kind: 'info', durationSec: DEFAULT_DURATION_SEC };
  }
  let queueHead = 0;
  let queueCount = 0;
  let seenInitialDistrict = false;

  /**
   * Builds the preallocated toast DOM elements inside #notification-root.
   */
  function buildDom() {
    if (!rootEl) return;
    rootEl.textContent = '';

    for (let i = 0; i < MAX_SLOTS; i++) {
      const item = document.createElement('div');
      item.className = 'toast-item is-hidden';
      item.setAttribute('role', 'status');
      item.setAttribute('aria-live', 'polite');

      const titleEl = document.createElement('div');
      titleEl.className = 'toast-title';

      const msgEl = document.createElement('div');
      msgEl.className = 'toast-message';

      item.appendChild(titleEl);
      item.appendChild(msgEl);
      rootEl.appendChild(item);

      slots[i].el = item;
      slots[i].titleEl = titleEl;
      slots[i].msgEl = msgEl;
      slots[i].active = false;
      slots[i].exiting = false;
      slots[i].remaining = 0;
    }
  }

  /**
   * Applies kind modifier class on a toast DOM node.
   * @param {HTMLDivElement} el
   * @param {string} kind
   */
  function applyKindClass(el, kind) {
    el.classList.remove('is-kind-success', 'is-kind-warning', 'is-kind-unlock');
    if (kind === 'success') el.classList.add('is-kind-success');
    else if (kind === 'warning') el.classList.add('is-kind-warning');
    else if (kind === 'unlock') el.classList.add('is-kind-unlock');
  }

  /**
   * Activates a specific slot with toast data.
   * @param {number} slotIdx
   * @param {string} id
   * @param {string} title
   * @param {string} message
   * @param {string} kind
   * @param {number} durationSec
   */
  function mountInSlot(slotIdx, id, title, message, kind, durationSec) {
    const slot = slots[slotIdx];
    slot.active = true;
    slot.exiting = false;
    slot.remaining = durationSec;
    slot.id = id;
    slot.kind = kind;

    if (slot.titleEl) slot.titleEl.textContent = title;
    if (slot.msgEl) slot.msgEl.textContent = message;
    if (slot.el) {
      applyKindClass(slot.el, kind);
      slot.el.classList.remove('is-hidden');
      slot.el.classList.add('is-visible');
    }
  }

  /**
   * Dequeues next pending notification into an available slot if possible.
   */
  function drainQueue() {
    while (queueCount > 0) {
      let freeIdx = -1;
      for (let i = 0; i < MAX_SLOTS; i++) {
        if (!slots[i].active) {
          freeIdx = i;
          break;
        }
      }
      if (freeIdx === -1) break;

      const entry = queue[queueHead];
      queueHead = (queueHead + 1) % QUEUE_CAPACITY;
      queueCount--;
      mountInSlot(freeIdx, entry.id, entry.title, entry.message, entry.kind, entry.durationSec);
    }
  }

  /**
   * Enqueues or displays a neon toast notification.
   * @param {{
   *   id?: string,
   *   title: string,
   *   message: string,
   *   kind?: 'info' | 'success' | 'warning' | 'unlock',
   *   durationMs?: number
   * }} payload
   */
  function notify(payload) {
    if (!payload || (!payload.title && !payload.message)) return;
    const id = payload.id ? String(payload.id) : '';
    const title = payload.title ? String(payload.title) : 'AVISO';
    const message = payload.message ? String(payload.message) : '';
    const kind = normalizeKind(payload.kind);
    const durationSec =
      typeof payload.durationMs === 'number' && payload.durationMs > 0
        ? payload.durationMs * 0.001
        : DEFAULT_DURATION_SEC;

    // Deduplicate active toast with same non-empty id by refreshing it in place
    if (id) {
      for (let i = 0; i < MAX_SLOTS; i++) {
        if (slots[i].active && slots[i].id === id) {
          mountInSlot(i, id, title, message, kind, durationSec);
          return;
        }
      }
    }

    for (let i = 0; i < MAX_SLOTS; i++) {
      if (!slots[i].active) {
        mountInSlot(i, id, title, message, kind, durationSec);
        return;
      }
    }

    if (queueCount < QUEUE_CAPACITY) {
      const tail = (queueHead + queueCount) % QUEUE_CAPACITY;
      queue[tail].id = id;
      queue[tail].title = title;
      queue[tail].message = message;
      queue[tail].kind = kind;
      queue[tail].durationSec = durationSec;
      queueCount++;
    }
  }

  /**
   * Initializes DOM slots and subscribes to EventBus notifications.
   * @param {object} context - Shared GameContext.
   */
  function init(context) {
    ctx = context;
    seenInitialDistrict = false;
    queueHead = 0;
    queueCount = 0;

    if (typeof document !== 'undefined') {
      rootEl = document.getElementById('notification-root');
      buildDom();
    }

    const bus = ctx && ctx.bus;
    if (bus && typeof bus.on === 'function') {
      unsubs.push(
        bus.on(EVENTS.NOTIFICATION, (payload) => {
          notify(payload);
        })
      );

      unsubs.push(
        bus.on(EVENTS.DISTRICT_ENTERED, (payload) => {
          if (!payload) return;
          if (!seenInitialDistrict && !payload.prevDistrictId) {
            seenInitialDistrict = true;
            return;
          }
          seenInitialDistrict = true;
          notify({
            id: 'district_' + (payload.districtId || 'zone'),
            title: 'ZONA URBANA',
            message: payload.name || payload.districtId || 'Nuevo distrito',
            kind: 'info',
            durationMs: 2800,
          });
        })
      );

      unsubs.push(
        bus.on(EVENTS.RACE_FINISH, (payload) => {
          if (!payload || !payload.isNewRecord) return;
          notify({
            id: 'record_' + (payload.raceId || 'race'),
            title: '¡NUEVO RÉCORD!',
            message: payload.title || 'Mejor marca personal registrada',
            kind: 'success',
            durationMs: 3600,
          });
        })
      );
    }
  }

  /**
   * Advances toast lifetimes at fixed step with zero allocations.
   * @param {number} dt - Fixed step duration in seconds.
   */
  function update(dt) {
    if (!ctx) return;

    let freedAny = false;
    for (let i = 0; i < MAX_SLOTS; i++) {
      const slot = slots[i];
      if (!slot.active) continue;

      slot.remaining -= dt;
      if (!slot.exiting && slot.remaining <= EXIT_ANIM_SEC) {
        slot.exiting = true;
        if (slot.el) {
          slot.el.classList.remove('is-visible');
        }
      }

      if (slot.remaining <= 0) {
        slot.active = false;
        slot.exiting = false;
        slot.id = '';
        if (slot.el) {
          slot.el.classList.remove('is-visible');
          slot.el.classList.add('is-hidden');
        }
        freedAny = true;
      }
    }

    if (freedAny && queueCount > 0) {
      drainQueue();
    }
  }

  /**
   * Optional render hook (no-op).
   * @param {number} alpha - Interpolation factor in [0, 1).
   */
  function render(alpha) {
    void alpha;
  }

  /**
   * Cleans up EventBus subscriptions and #notification-root DOM.
   */
  function dispose() {
    for (let i = 0; i < unsubs.length; i++) {
      unsubs[i]();
    }
    unsubs.length = 0;

    for (let i = 0; i < MAX_SLOTS; i++) {
      slots[i].active = false;
      slots[i].el = null;
      slots[i].titleEl = null;
      slots[i].msgEl = null;
    }

    if (rootEl) {
      rootEl.textContent = '';
      rootEl = null;
    }
    queueCount = 0;
    ctx = null;
  }

  return { init, update, render, dispose, notify };
}
